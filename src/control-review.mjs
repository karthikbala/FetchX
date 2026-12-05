// Directory review accounts: a password sign-in only for accounts an operator
// creates for the people who review FetchX Studio for the Claude and ChatGPT
// directories. OpenAI's review refuses email codes, magic links and MFA, and
// every other FetchX sign-in is one of those (or Google/GitHub, which can ask
// for a device code). So:
// - Nobody signs up with a password, and a real user's account never gets one:
//   creating a review account refuses an email that already has an account.
// - The password is generated here (125 bits), shown once to the operator and
//   kept only as a scrypt hash.
// - Each account ends on its own date (at most 90 days), and its sessions end
//   then too. Ending it early also revokes the keys its workspace holds, which
//   ends any app's sign-in made with it.
// - Its workspace is capped: the trial plus the credits the operator adds, and
//   checkout is off for it (control.mjs), so a review can never spend more.
// The sign-in form is on its own page (/login/review), not on the public one.
import {randomBytes,randomInt,randomUUID,scrypt as scryptCallback,timingSafeEqual} from 'node:crypto';
import {promisify} from 'node:util';
import {fail} from './policy.mjs';

const scrypt=promisify(scryptCallback);
const SCRYPT={N:16384,r:8,p:1,maxmem:64*1024*1024};
const STORED=/^scrypt\$16384\$8\$1\$([A-Za-z0-9_-]{22})\$([A-Za-z0-9_-]{43})$/;
// No 0/o, 1/l or i: a reviewer copies it from a form.
const ALPHABET='abcdefghjkmnpqrstuvwxyz23456789AB';
export const REVIEW_DAYS={default:45,max:90};
export const REVIEW_CREDITS={default:2000,max:20000};
export const REVIEW_NOTE='Directory review account';

export async function initControlReview(pool){await pool.query(`
 CREATE TABLE IF NOT EXISTS control_review_logins(
  user_id uuid PRIMARY KEY REFERENCES control_users(id),
  password_hash text NOT NULL CHECK(password_hash ~ '^scrypt\\$'),
  note text NOT NULL CHECK(char_length(note) BETWEEN 1 AND 200),
  created_by text NOT NULL,
  expires_at timestamptz NOT NULL,
  ended_at timestamptz,
  last_sign_in_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now());
`);}

// 25 characters in five groups, e.g. "k7mwp-2xq9d-...".
export function reviewPassword(){
 const chars=Array.from({length:25},()=>ALPHABET[randomInt(0,ALPHABET.length)]).join('');
 return chars.match(/.{5}/g).join('-');
}
export async function hashPassword(password){
 const salt=randomBytes(16),key=await scrypt(password,salt,32,SCRYPT);
 return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString('base64url')}$${key.toString('base64url')}`;
}
export async function passwordMatches(stored,password){
 const parts=STORED.exec(stored??'');if(!parts||typeof password!=='string')return false;
 const key=await scrypt(password,Buffer.from(parts[1],'base64url'),32,SCRYPT);
 return timingSafeEqual(key,Buffer.from(parts[2],'base64url'));
}
// Checked when there is no review account for the email, so a wrong email
// takes as long as a wrong password.
let decoy;
const decoyHash=()=>decoy??=hashPassword(randomBytes(24).toString('base64url'));

function days(value){
 const n=value===undefined?REVIEW_DAYS.default:Number(value);
 if(!Number.isSafeInteger(n)||n<1||n>REVIEW_DAYS.max)fail('review_days_invalid');return n;
}
function amount(value){
 const n=value===undefined?REVIEW_CREDITS.default:Number(value);
 if(!Number.isSafeInteger(n)||n<0||n>REVIEW_CREDITS.max)fail('review_credits_invalid');return n;
}
const view=row=>({email:row.email,workspace:row.workspace??null,expires_at:new Date(row.expires_at).toISOString(),
 ended_at:row.ended_at?new Date(row.ended_at).toISOString():null,last_sign_in_at:row.last_sign_in_at?new Date(row.last_sign_in_at).toISOString():null,
 note:row.note,created_by:row.created_by,created_at:new Date(row.created_at).toISOString()});

// Signs a review account in: {user, session} as the other sign-ins return.
// One answer for every failure (unknown email, wrong password, ended).
export async function signInWithPassword(identity,{email,password,ip}){
 identity.settings();ip=identity.ip(ip);
 if(typeof email!=='string'||typeof password!=='string'||!password||password.length>200)fail('password_sign_in_invalid',401);
 try{email=identity.normalizeEmail(email);}catch{fail('password_sign_in_invalid',401);}
 await identity.rate([['password-ip',ip,20,900],['password-email',email,20,900]]);
 const pool=identity.store.pool;
 const row=(await pool.query(`SELECT r.user_id,r.password_hash,r.ended_at IS NULL AND r.expires_at>clock_timestamp() AS current
  FROM control_review_logins r JOIN control_users u ON u.id=r.user_id WHERE u.email=$1`,[email])).rows[0];
 const matched=await passwordMatches(row?.password_hash??await decoyHash(),password);
 if(!row||!matched||!row.current)fail('password_sign_in_invalid',401);
 const token=identity.newSessionToken();
 const result=await identity.store.tx(async c=>{
  // The account may have ended, or its password changed, while the hash was checked.
  const current=(await c.query(`SELECT r.expires_at,u.id,u.email FROM control_review_logins r JOIN control_users u ON u.id=r.user_id
   WHERE r.user_id=$1 AND r.password_hash=$2 AND r.ended_at IS NULL AND r.expires_at>clock_timestamp() FOR UPDATE OF r`,[row.user_id,row.password_hash])).rows[0];
  if(!current)return null;
  await c.query('UPDATE control_review_logins SET last_sign_in_at=clock_timestamp() WHERE user_id=$1',[current.id]);
  const session=await identity.insertSession(c,current.id,token,current.expires_at);
  return {user:{id:current.id,email:current.email},session:{token,expires_at:session.expires_at}};
 });
 if(!result)fail('password_sign_in_invalid',401);return result;
}

// Whether a workspace belongs to a review account (its checkout is off).
export async function isReviewWorkspace(pool,workspace){
 if(typeof workspace!=='string')return false;
 return (await pool.query('SELECT 1 FROM control_review_logins r JOIN control_workspaces w ON w.owner=r.user_id WHERE w.id=$1',[workspace])).rowCount===1;
}

// Operator steps (src/operator.mjs). Each returns what the operator needs; a
// password only from create and reset, once.
export class ReviewAccounts{
 constructor({identity,ledger,actor}){Object.assign(this,{identity,ledger,actor});}
 get pool(){return this.identity.store.pool;}
 async create({email,credits,days:length,note}){
  email=this.identity.normalizeEmail(email);const add=amount(credits),period=days(length);
  note=typeof note==='string'&&note.trim()?note.trim().slice(0,200):REVIEW_NOTE;
  const password=reviewPassword(),hashed=await hashPassword(password);
  const user=await this.identity.store.tx(async c=>{
   await this.identity.lockEmail(c,email);
   if((await c.query('SELECT 1 FROM control_users WHERE email=$1',[email])).rowCount)fail('review_account_conflict',409);
   const created=(await c.query('INSERT INTO control_users(id,email) VALUES($1,$2) RETURNING id,email',[randomUUID(),email])).rows[0];
   await c.query(`INSERT INTO control_review_logins(user_id,password_hash,note,created_by,expires_at)
    VALUES($1,$2,$3,$4,clock_timestamp()+$5*interval '1 day')`,[created.id,hashed,note,this.actor,period]);
   return created;
  });
  // The workspace opens as on a first sign-in: Default project and the trial.
  const workspace=await this.identity.openWorkspace(user.id);
  if(add>0)await this.identity.store.tx(c=>this.ledger.adjust(c,{workspace:workspace.id,credits:add,note,actor:this.actor}));
  const account=await this.row(email);
  return {...view(account),password,balance:await this.ledger.workspaceBalance(workspace.id)};
 }
 async row(email){
  const row=(await this.pool.query(`SELECT r.*,u.email,w.id AS workspace FROM control_review_logins r JOIN control_users u ON u.id=r.user_id
   LEFT JOIN control_workspaces w ON w.owner=r.user_id WHERE u.email=$1`,[email])).rows[0];
  if(!row)fail('review_account_not_found',404);return row;
 }
 async list(){
  const rows=(await this.pool.query(`SELECT r.*,u.email,w.id AS workspace FROM control_review_logins r JOIN control_users u ON u.id=r.user_id
   LEFT JOIN control_workspaces w ON w.owner=r.user_id ORDER BY r.created_at`)).rows;
  const result=[];
  for(const row of rows)result.push({...view(row),balance:row.workspace?await this.ledger.workspaceBalance(row.workspace):null});
  return result;
 }
 // A new password (and, given days, a new end date from now). Signs every session out.
 async reset({email,days:length}){
  email=this.identity.normalizeEmail(email);const period=length===undefined?null:days(length);
  const password=reviewPassword(),hashed=await hashPassword(password);
  await this.identity.store.tx(async c=>{
   const row=(await c.query('SELECT r.user_id,r.ended_at FROM control_review_logins r JOIN control_users u ON u.id=r.user_id WHERE u.email=$1 FOR UPDATE OF r',[email])).rows[0];
   if(!row)fail('review_account_not_found',404);if(row.ended_at)fail('review_account_ended',409);
   await c.query(`UPDATE control_review_logins SET password_hash=$2,expires_at=CASE WHEN $3::int IS NULL THEN expires_at ELSE clock_timestamp()+$3*interval '1 day' END WHERE user_id=$1`,[row.user_id,hashed,period]);
   await c.query('UPDATE control_sessions SET revoked_at=COALESCE(revoked_at,clock_timestamp()) WHERE user_id=$1',[row.user_id]);
  });
  return {...view(await this.row(email)),password};
 }
 // Ends the account now: no more sign-ins, its sessions end, and every key in
 // its workspace is revoked (which ends the sign-ins of apps it connected).
 async end({email}){
  email=this.identity.normalizeEmail(email);
  const counts=await this.identity.store.tx(async c=>{
   const row=(await c.query('SELECT r.user_id FROM control_review_logins r JOIN control_users u ON u.id=r.user_id WHERE u.email=$1 FOR UPDATE OF r',[email])).rows[0];
   if(!row)fail('review_account_not_found',404);
   await c.query('UPDATE control_review_logins SET ended_at=COALESCE(ended_at,clock_timestamp()) WHERE user_id=$1',[row.user_id]);
   const sessions=(await c.query('UPDATE control_sessions SET revoked_at=clock_timestamp() WHERE user_id=$1 AND revoked_at IS NULL',[row.user_id])).rowCount;
   const keys=(await c.query(`UPDATE control_keys SET revoked_at=clock_timestamp() WHERE revoked_at IS NULL AND project IN
    (SELECT p.id FROM control_projects p JOIN control_workspaces w ON w.id=p.workspace WHERE w.owner=$1)`,[row.user_id])).rowCount;
   return {sessions_ended:sessions,keys_revoked:keys};
  });
  return {...view(await this.row(email)),...counts};
 }
}
