import {createHash,randomBytes,randomInt,randomUUID,timingSafeEqual} from 'node:crypto';
import {GatewayError,fail} from './policy.mjs';

// A request lasts 20 minutes, time for a new user to sign up and approve. The
// device code is 256 bits and the user code allows 5 tries, so a longer window
// does not make either easier to guess.
const TTL=1200;
const RATE_WINDOW=600;
export const CONNECT_INTERVAL=5;
const SCOPES=Object.freeze(['fetch:read','fetch:write','usage:read']);
const UUID=/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i;
const DEVICE_CODE=/^[A-Za-z0-9_-]{43}$/;
const USER_CODE=/^[A-Z0-9]{4}-[A-Z0-9]{4}$/;
const ALPHABET='ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
const MAX_ATTEMPTS=5;
const INELIGIBLE=new Set(['project_not_found','project_disabled','project_template_changed','key_limit']);
const LIMIT_FIELDS=Object.freeze(['credits_per_day','credits_per_month','expires_at','expires_in_days']);
const NO_LIMITS=Object.freeze({credits_per_day:null,credits_per_month:null,expires_at:null});
const state=value=>({state:value});
const hash=value=>createHash('sha256').update(value,'utf8');
const idValid=value=>typeof value==='string'&&UUID.test(value);
const loopback=url=>['localhost','127.0.0.1','[::1]'].includes(url.hostname);
const plain=value=>value!==null&&typeof value==='object'&&!Array.isArray(value);
// Stored limits ({credits_per_day, credits_per_month, expires_at}) as the
// key's columns (control-identity insertKey).
const keyColumns=limits=>({credit_limit_day:limits?.credits_per_day??null,credit_limit_month:limits?.credits_per_month??null,expires_at:limits?.expires_at??null});
const limitsOf=value=>plain(value)?{credits_per_day:value.credits_per_day??null,credits_per_month:value.credits_per_month??null,expires_at:value.expires_at??null}:{...NO_LIMITS};
const RETURN_CODE=/^[a-f0-9]{64}$/;
// The state an app gets back: printable ASCII, up to 4096 characters (ChatGPT's
// app connector sends about 760).
export const RETURN_STATE=/^[\x21-\x7e]{1,4096}$/;
export const CONNECT_SCOPES=SCOPES;
// How long an OAuth authorization code works once the user approves.
export const OAUTH_CODE_TTL=300;
// The key a Connect or OAuth approval creates: named after the app, with the
// scopes and the limits the user approved.
export const connectKeyInput=(row,scopes=SCOPES)=>({name:row.client_name,scopes:[...scopes],...keyColumns(row.key_limits)});
export {limitsOf as connectLimits};

// A return address (return_to): where the approval page sends the browser
// after the user decides, so an app with a web page gets the user back without
// a code to compare or a tab to switch. HTTPS, or HTTP on a loopback address
// (any port) for an app on the user's computer (RFC 8252 7.3). No user
// information or fragment, as OAuth redirect URIs (RFC 9700 4.1).
export function returnAddress(value){
 if(value===undefined||value===null)return null;
 if(typeof value!=='string'||value.length>2048||/[\x00-\x20\x7f]/.test(value))fail('return_to_invalid');
 let url;
 try{url=new URL(value);}catch{fail('return_to_invalid');}
 const local=url.protocol==='http:'&&loopback(url);
 if(!(url.protocol==='https:'||local)||url.username||url.password||url.hash||value.includes('#'))fail('return_to_invalid');
 return url.href;
}

export function connectApiBase(config,origin){
 if(config.enabled!==true||config.agentConnectEnabled!==true||!Array.isArray(config.origins)||!config.origins.includes(origin)||typeof config.apiBaseUrl!=='string')return null;
 try{
  const site=new URL(origin),api=new URL(config.apiBaseUrl);
  const local=config.allowLoopbackDevelopment===true&&loopback(site)&&loopback(api)&&['http:','https:'].includes(site.protocol)&&['http:','https:'].includes(api.protocol);
  const secure=site.protocol==='https:'&&api.protocol==='https:'&&!loopback(site)&&!loopback(api);
  if((local||secure)&&site.origin===origin&&(config.apiBaseUrl===api.origin||config.apiBaseUrl===api.origin+'/'))return api.origin;
 }catch{}
 return null;
}

export async function initControlConnect(pool){
 await pool.query(`
 CREATE TABLE IF NOT EXISTS control_connect_requests(
  id uuid PRIMARY KEY,
  origin text NOT NULL,
  client_name text NOT NULL,
  device_hash text NOT NULL CHECK(device_hash ~ '^[a-f0-9]{64}$'),
  user_code_hash text NOT NULL CHECK(user_code_hash ~ '^[a-f0-9]{64}$'),
  state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','approved','denied','connected')),
  attempts int NOT NULL DEFAULT 0 CHECK(attempts BETWEEN 0 AND ${MAX_ATTEMPTS}),
  user_id uuid REFERENCES control_users(id) ON DELETE CASCADE,
  project text REFERENCES control_projects(id) ON DELETE CASCADE,
  key_id uuid REFERENCES control_keys(id) ON DELETE CASCADE,
  last_poll_at timestamptz,
  requested_limits jsonb,
  key_limits jsonb,
  expires_at timestamptz NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  CHECK((state IN ('approved','connected'))=(project IS NOT NULL)),
  CHECK((state='connected')=(key_id IS NOT NULL)),
  CHECK(state NOT IN ('approved','connected') OR user_id IS NOT NULL)
 );
 CREATE INDEX IF NOT EXISTS control_connect_expiry ON control_connect_requests(expires_at);
 ALTER TABLE control_connect_requests ADD COLUMN IF NOT EXISTS requested_limits jsonb;
 ALTER TABLE control_connect_requests ADD COLUMN IF NOT EXISTS key_limits jsonb;
 ALTER TABLE control_connect_requests ADD COLUMN IF NOT EXISTS return_to text;
 ALTER TABLE control_connect_requests ADD COLUMN IF NOT EXISTS return_state text;
 ALTER TABLE control_connect_requests ADD COLUMN IF NOT EXISTS oauth jsonb;
 `);
}

export class ControlConnect{
 constructor(identity){this.identity=identity;this.store=identity.store;}

 // The limits a client asks for on the key ({credits_per_day, credits_per_month,
 // expires_at or expires_in_days}), checked like a console key's. The user
 // sees them on the approval page and may change or remove them.
 limitsInput(value,{relative=false}={}){
  if(value===undefined||value===null)return {...NO_LIMITS};
  if(!plain(value)||Object.keys(value).some(k=>!(relative?LIMIT_FIELDS:LIMIT_FIELDS.slice(0,3)).includes(k)))fail('key_limits_invalid');
  let {expires_in_days:days,...limits}=value;
  if(days!==undefined&&days!==null){
   if(limits.expires_at!==undefined&&limits.expires_at!==null)fail('key_limits_invalid');
   if(!Number.isSafeInteger(days)||days<1||days>1825)fail('key_expiry_invalid');
   limits.expires_at=new Date(Date.now()+days*86400_000).toISOString();
  }
  const checked=this.identity.keyInput({name:'Connect',scopes:SCOPES,limits});
  return {credits_per_day:checked.credit_limit_day,credits_per_month:checked.credit_limit_month,expires_at:checked.expires_at};
 }

 // return_to (optional): the app's return address, with state echoed back to
 // it (RFC 6749 4.1.2). Such a request needs no code check on the approval
 // page; instead its claim needs the code that only the return address gets.
 async start({client_name,limits,return_to,state:returnState,origin,ip}){
  const input=this.identity.keyInput({name:client_name,scopes:SCOPES});
  const requested=this.limitsInput(limits,{relative:true});
  const returnTo=returnAddress(return_to);
  if(returnState!==undefined&&returnState!==null&&(returnTo===null||typeof returnState!=='string'||!RETURN_STATE.test(returnState)))fail('return_state_invalid');
  await this.identity.rate([['connect-start-ip',this.identity.ip(ip),20,RATE_WINDOW]]);
  const request_id=randomUUID(),device_code=randomBytes(32).toString('base64url');
  const characters=Array.from({length:8},()=>ALPHABET[randomInt(ALPHABET.length)]).join('');
  const user_code=characters.slice(0,4)+'-'+characters.slice(4);
  await this.store.tx(async c=>{
   await c.query(`DELETE FROM control_connect_requests WHERE id IN (SELECT id FROM control_connect_requests
    WHERE expires_at<statement_timestamp()-interval '1 day' ORDER BY expires_at LIMIT 64 FOR UPDATE SKIP LOCKED)`);
   await c.query(`INSERT INTO control_connect_requests(id,origin,client_name,device_hash,user_code_hash,requested_limits,return_to,return_state,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,clock_timestamp()+$9*interval '1 second')`,
    [request_id,origin,input.name,hash(device_code).digest('hex'),this.userCodeHash(request_id,user_code),JSON.stringify(requested),returnTo,returnState??null,TTL]);
  });
  // verification_uri_complete (RFC 8628 3.3.1) carries the user code in the
  // fragment, which browsers never send to a server. The page shows it and asks
  // the user to check that their tool shows the same code.
  // With a return address the link carries no code: the page has nothing to compare.
  return {request_id,device_code,user_code,verification_uri:`${origin}/connect#${request_id}`,
   verification_uri_complete:returnTo?`${origin}/connect#${request_id}`:`${origin}/connect#${request_id}&code=${user_code}`,
   expires_in:TTL,interval:CONNECT_INTERVAL,limits:requested,...(returnTo?{return_to:returnTo}:{})};
 }

 // An OAuth sign-in (src/control-oauth.mjs, GET /oauth/authorize) goes
 // through the same approval page: a request with the client's redirect URI as
 // its return address and `oauth` ({client_id, redirect_uri, code_challenge,
 // resource, scopes, issuer, consent_origin}). It has no device code or user
 // code anyone holds, so /connect/claim can never take it; approving sends the
 // browser back with an authorization code that only POST /oauth/token redeems.
 async startOAuth({client_name,redirect_uri,state:returnState,oauth}){
  const input=this.identity.keyInput({name:client_name,scopes:SCOPES});
  const returnTo=returnAddress(redirect_uri);
  if(returnState!==null&&(typeof returnState!=='string'||!RETURN_STATE.test(returnState)))fail('return_state_invalid');
  const origin=oauth.consent_origin;
  const request_id=randomUUID(),unheld=()=>hash(randomBytes(32).toString('base64url')).digest('hex');
  await this.store.tx(async c=>{
   await c.query(`DELETE FROM control_connect_requests WHERE id IN (SELECT id FROM control_connect_requests
    WHERE expires_at<statement_timestamp()-interval '1 day' ORDER BY expires_at LIMIT 64 FOR UPDATE SKIP LOCKED)`);
   await c.query(`INSERT INTO control_connect_requests(id,origin,client_name,device_hash,user_code_hash,requested_limits,return_to,return_state,oauth,expires_at)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,clock_timestamp()+$10*interval '1 second')`,
    [request_id,origin,input.name,unheld(),unheld(),JSON.stringify(NO_LIMITS),returnTo,returnState,JSON.stringify(oauth),TTL]);
  });
  return {request_id,approval_url:`${origin}/connect#${request_id}`};
 }

 // An OAuth request's authorization code: its id and a MAC only this server makes.
 oauthCode(id){return `${id}.${this.identity.digest('oauth-code',id)}`;}

 userCodeHash(id,code){return this.identity.digest('connect-user-code',`${id}\0${code}`);}
 // The code the return address gets on approval, which the claim must show.
 returnCode(id){return this.identity.digest('connect-return-code',id);}

 // Where the page sends the browser after a decision: the return address with
 // code and state (approved), or error=access_denied and state (denied).
 returnUrl(row,decided){
  if(!row.return_to)return null;
  const url=new URL(row.return_to);
  if(decided==='approved')url.searchParams.set('code',row.oauth?this.oauthCode(row.id):this.returnCode(row.id));
  else url.searchParams.set('error','access_denied');
  if(row.return_state!==null)url.searchParams.set('state',row.return_state);
  // OAuth: which server answered (RFC 9207), so the client can tell.
  if(row.oauth?.issuer)url.searchParams.set('iss',row.oauth.issuer);
  return url.href;
 }

 // What the user reviews: the client, the scopes, and the limits requested
 // (or, once approved, the limits the user approved).
 async review({request_id,origin,userId,ip}){
  await this.identity.rate([['connect-review-ip',this.identity.ip(ip),120,RATE_WINDOW],['connect-review-user',userId,120,RATE_WINDOW]]);
  if(!idValid(request_id))fail('connect_not_found',404);
  const row=(await this.store.pool.query(`SELECT client_name,expires_at,COALESCE(key_limits,requested_limits) AS limits,return_to,oauth,
   CASE WHEN state IN ('pending','approved') AND expires_at<=clock_timestamp() THEN 'expired' ELSE state END AS state
   FROM control_connect_requests WHERE id=$1 AND origin=$2 AND (user_id IS NULL OR user_id=$3)`,[request_id,origin,userId])).rows[0];
  if(!row)fail('connect_not_found',404);
  // return_host: where approving sends the user back, shown as the app's address.
  return {state:row.state,client_name:row.client_name,scopes:row.oauth?.scopes??SCOPES,expires_at:row.expires_at,limits:limitsOf(row.limits),
   ...(row.return_to?{return_host:new URL(row.return_to).host}:{})};
 }

 // Approve or deny. An approved app is connected to the user's workspace: its
 // key spends the workspace's shared credits, within the limits the user
 // approved (limits; left out: the ones requested). The key lives in the app's
 // own project, named after the app (created on the first approval, reused
 // after), so the app's usage shows on its own; project_id puts it in another
 // of the user's projects instead.
 async decision({request_id,user_code,decision,project_id,limits,origin,userId,ip}){
  await this.identity.rate([['connect-decision-ip',this.identity.ip(ip),60,RATE_WINDOW],['connect-decision-user',userId,20,RATE_WINDOW]]);
  if(!idValid(request_id))fail('connect_not_found',404);
  const approving=decision==='approve'&&(project_id===undefined||typeof project_id==='string');
  if(!(approving||decision==='deny'&&project_id===undefined&&limits===undefined))fail('request_invalid');
  const chosen=decision==='approve'?'approved':'denied';
  const approved=approving&&limits!==undefined?this.limitsInput(limits):null;
  let created=null;
  const result=await this.store.tx(async c=>{
   const row=(await c.query(`SELECT * FROM control_connect_requests
    WHERE id=$1 AND origin=$2 AND (user_id IS NULL OR user_id=$3) FOR UPDATE`,[request_id,origin,userId])).rows[0];
   if(!row)fail('connect_not_found',404);
   if(await this.expired(c,row.id))fail('connect_request_closed',409);
   // A request with a return address needs no code here: its key is claimed
   // only with the code that approving sends to that address.
   const codeValid=row.return_to&&user_code===undefined||typeof user_code==='string'&&USER_CODE.test(user_code)&&
    timingSafeEqual(Buffer.from(row.user_code_hash,'hex'),Buffer.from(this.userCodeHash(row.id,user_code),'hex'));
   if(!codeValid||row.attempts>=MAX_ATTEMPTS){
    if(row.state==='pending')await c.query(`UPDATE control_connect_requests SET attempts=attempts+1,
     state=CASE WHEN attempts+1=$2 THEN 'denied' ELSE state END WHERE id=$1`,[row.id,MAX_ATTEMPTS]);
    return null;
   }
   if(row.state!=='pending'){
    // A repeated decision (a retry after a lost answer) gets the same answer.
    const same=project_id===undefined||row.project===project_id;
    if(row.user_id===userId&&same&&(row.state===chosen||row.state==='connected'&&chosen==='approved'))return this.decided(row,chosen);
    fail('connect_request_closed',409);
   }
   let project=project_id??null;
   if(chosen==='approved'&&project===null){
    project=(await c.query(`SELECT p.id FROM control_projects p JOIN control_memberships m ON m.project=p.id
     WHERE m.user_id=$1 AND p.status='active' AND p.name=$2 ORDER BY p.created_at,p.id LIMIT 1`,[userId,row.client_name])).rows[0]?.id??null;
    if(!project){
     created=await this.identity.createProjectInTransaction(c,userId,{name:row.client_name});
     project=created.id;
    }
   }
   if(chosen==='approved')await this.identity.assertCanCreateKey(c,userId,project);
   const keyLimits=chosen==='approved'?JSON.stringify(approved??limitsOf(row.requested_limits)):null;
   // An approved OAuth request's code works for OAUTH_CODE_TTL seconds from now.
   const updated=await c.query(`UPDATE control_connect_requests SET state=$2,project=$3,user_id=$4,key_limits=$5,
    expires_at=CASE WHEN oauth IS NOT NULL AND $2='approved' THEN clock_timestamp()+$6*interval '1 second' ELSE expires_at END
    WHERE id=$1 AND expires_at>clock_timestamp()`,[row.id,chosen,project,userId,keyLimits,OAUTH_CODE_TTL]);
   if(!updated.rowCount)fail('connect_request_closed',409);
   return this.decided(row,chosen);
  });
  if(!result)fail('connect_code_invalid');
  if(created)await this.identity.hydrateProject(created.id);
  return result;
 }

 decided(row,chosen){
  const returnTo=this.returnUrl(row,chosen);
  return returnTo?{state:chosen,return_to:returnTo}:state(chosen);
 }

 async expired(c,id){
  return (await c.query('SELECT expires_at<=clock_timestamp() AS expired FROM control_connect_requests WHERE id=$1',[id])).rows[0].expired;
 }

 // code: for a request with a return address, the code approving sent there
 // (required, whatever the state); other requests take none.
 async claim({request_id,device_code,code,origin,apiBaseUrl,ip}){
  await this.identity.rate([['connect-claim-ip',this.identity.ip(ip),600,RATE_WINDOW]]);
  if(!idValid(request_id)||typeof device_code!=='string'||!DEVICE_CODE.test(device_code))fail('connect_not_found',404);
  if(code!==undefined&&(typeof code!=='string'||!RETURN_CODE.test(code)))fail('connect_code_invalid');
  try{
   return await this.store.tx(async c=>{
    const row=(await c.query(`SELECT * FROM control_connect_requests
     WHERE id=$1 AND origin=$2 AND device_hash=$3 FOR UPDATE`,[request_id,origin,hash(device_code).digest('hex')])).rows[0];
    if(!row||row.oauth)fail('connect_not_found',404);
    if(row.return_to?code===undefined||!timingSafeEqual(Buffer.from(code,'hex'),Buffer.from(this.returnCode(row.id),'hex')):code!==undefined)fail('connect_code_invalid');
    if(await this.expired(c,row.id))return state('expired');
    if(row.state==='denied')return state('denied');
    if(row.state==='pending'){
     const polled=await c.query(`UPDATE control_connect_requests SET last_poll_at=clock_timestamp()
      WHERE id=$1 AND (last_poll_at IS NULL OR last_poll_at<=clock_timestamp()-$2*interval '1 second')`,[row.id,CONNECT_INTERVAL]);
     if(!polled.rowCount)fail('connect_slow_down',429);
     return state('pending');
    }
    let keyId=row.key_id;
    try{
     if(row.state==='connected'){
      await this.identity.projectRow(row.user_id,row.project,c,{lock:true});
      const active=await c.query('SELECT id FROM control_keys WHERE id=$1 AND project=$2 AND revoked_at IS NULL FOR SHARE',[keyId,row.project]);
      if(!active.rowCount)return state('denied');
      if(await this.expired(c,row.id))return state('expired');
     }else{
      const token='fxk_'+hash('fetchx-connect-key-v1\0'+device_code).digest('base64url');
      const key=await this.identity.createKeyInTransaction(c,row.user_id,row.project,{name:row.client_name,scopes:SCOPES,...keyColumns(row.key_limits)},token);
      const updated=await c.query(`UPDATE control_connect_requests SET state='connected',key_id=$2
       WHERE id=$1 AND expires_at>clock_timestamp()`,[row.id,key.id]);
      // If the project lock outlasted the request, roll back the key insert too.
      if(!updated.rowCount)fail('connect_expired');
      keyId=key.id;
     }
    }catch(error){
     if(!(error instanceof GatewayError)||!INELIGIBLE.has(error.code))throw error;
     if(await this.expired(c,row.id))return state('expired');
     if(row.state==='approved')await c.query("UPDATE control_connect_requests SET state='denied',project=NULL WHERE id=$1",[row.id]);
     return state('denied');
    }
    const workspace=(await c.query('SELECT workspace FROM control_projects WHERE id=$1',[row.project])).rows[0].workspace;
    return {state:'connected',workspace_id:workspace,project_id:row.project,key_id:keyId,api_base_url:apiBaseUrl,limits:limitsOf(row.key_limits)};
   });
  }catch(error){
   if(error instanceof GatewayError&&error.code==='connect_expired')return state('expired');
   throw error;
  }
 }
}
