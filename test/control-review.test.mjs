import test from 'node:test';
import assert from 'node:assert/strict';
import {ControlIdentity,initControlIdentity} from '../src/control-identity.mjs';
import {ReviewAccounts,hashPassword,passwordMatches,reviewPassword} from '../src/control-review.mjs';
import {Store} from '../src/store.mjs';
import {Ledger} from '../src/billing/ledger.mjs';

function config(){return {projects:{},controlPlane:{enabled:true,bridgeSecret:'test-only-bridge-secret-32-bytes-long',creditPolicy:{reviewed:true,version:'test-v1',trialCredits:12,weights:{direct:1},maxEstimatedMicroUsdPerOperation:0}}};}
const expectCode=code=>error=>error?.code===code;

test('review passwords are long, readable and kept only as scrypt hashes',async()=>{
 const password=reviewPassword();
 assert.match(password,/^[a-hj-km-np-zA-B2-9]{5}(?:-[a-hj-km-np-zA-B2-9]{5}){4}$/);assert.notEqual(reviewPassword(),password);
 const stored=await hashPassword(password);
 assert.match(stored,/^scrypt\$16384\$8\$1\$[A-Za-z0-9_-]{22}\$[A-Za-z0-9_-]{43}$/);assert.ok(!stored.includes(password));
 assert.equal(await passwordMatches(stored,password),true);assert.equal(await passwordMatches(stored,password+'x'),false);
 assert.equal(await passwordMatches('plain-text',password),false);assert.equal(await passwordMatches(stored,undefined),false);
});

test('review accounts: operator-made only, capped workspace, password sign-in that ends with the account',{skip:!process.env.TEST_DATABASE_URL},async()=>{
 assert.match(new URL(process.env.TEST_DATABASE_URL).pathname,/^\/gateway_test_[A-Za-z0-9_]+$/);
 const store=new Store(process.env.TEST_DATABASE_URL);await store.init();await initControlIdentity(store.pool);
 await store.pool.query('TRUNCATE control_users,control_codes,control_rates,control_workspaces CASCADE');
 const settings=config(),sent=[],mail={configured:true,sendCode:async value=>{sent.push(value);}};
 const identity=new ControlIdentity({store,config:settings,mail}),ledger=new Ledger({store,config:settings});
 const accounts=new ReviewAccounts({identity,ledger,actor:'test-operator'});
 const signIn=(email,password,ip='198.51.100.1')=>identity.signInWithPassword({email,password,ip});
 try{
  // A real user's account never gets a password.
  const challenge=await identity.requestCode({email:'person@example.com',ip:'127.0.0.1'});
  const person=await identity.verifyCode({email:'person@example.com',challenge_id:challenge.challenge_id,code:sent.at(-1).code,ip:'127.0.0.1'});
  await assert.rejects(accounts.create({email:'Person@Example.com'}),expectCode('review_account_conflict'));
  await assert.rejects(signIn('person@example.com','anything'),expectCode('password_sign_in_invalid'));
  await assert.rejects(accounts.create({email:'review@example.com',days:91}),expectCode('review_days_invalid'));
  await assert.rejects(accounts.create({email:'review@example.com',credits:20001}),expectCode('review_credits_invalid'));
  await assert.rejects(accounts.create({email:'not an email'}),expectCode('email_invalid'));

  const made=await accounts.create({email:'Review@Example.com',credits:500,days:30});
  assert.equal(made.email,'review@example.com');assert.match(made.workspace,/^cw_/);assert.equal(made.ended_at,null);assert.equal(made.created_by,'test-operator');
  assert.ok(Math.abs(Date.parse(made.expires_at)-Date.now()-30*86400_000)<60_000);
  // The workspace opened as on a first sign-in: the trial, plus the operator's credits (audited).
  assert.equal(made.balance.trial,12);assert.equal(made.balance.credits,512);assert.equal(made.balance.purchased,0);
  assert.deepEqual((await store.pool.query('SELECT credits::int,note,actor FROM credit_adjustments WHERE workspace=$1',[made.workspace])).rows,[{credits:500,note:'Directory review account',actor:'test-operator'}]);
  const user=(await store.pool.query('SELECT id FROM control_users WHERE email=$1',['review@example.com'])).rows[0];
  assert.equal((await identity.projects(user.id)).length,1);
  const stored=(await store.pool.query('SELECT password_hash FROM control_review_logins WHERE user_id=$1',[user.id])).rows[0].password_hash;
  assert.ok(!stored.includes(made.password));
  assert.equal(await identity.isReviewWorkspace(made.workspace),true);
  assert.equal(await identity.isReviewWorkspace((await identity.openWorkspace(person.user.id)).id),false);
  await assert.rejects(accounts.create({email:'review@example.com'}),expectCode('review_account_conflict'));

  // One answer for an unknown email, a wrong password and a malformed email.
  for(const [email,password] of [['nobody@example.com',made.password],['review@example.com','wrong-password'],['not an email',made.password],['review@example.com','']]){
   await assert.rejects(signIn(email,password),expectCode('password_sign_in_invalid'));
  }
  const login=await signIn(' REVIEW@example.com ',made.password);
  assert.equal(login.user.email,'review@example.com');assert.match(login.session.token,/^fxs_[A-Za-z0-9_-]{43}$/);
  assert.equal((await identity.session(login.session.token)).user.id,user.id);
  assert.ok(Date.parse(login.session.expires_at)<=Date.parse(made.expires_at));
  assert.ok((await accounts.list()).find(a=>a.email==='review@example.com').last_sign_in_at);

  // A session never outlives the account.
  await store.pool.query("UPDATE control_review_logins SET expires_at=clock_timestamp()+interval '1 hour' WHERE user_id=$1",[user.id]);
  const short=await signIn('review@example.com',made.password);assert.ok(Date.parse(short.session.expires_at)<=Date.now()+3600_000+5000);

  // Reset: a new password and end date; the old password and every session stop working.
  const reset=await accounts.reset({email:'review@example.com',days:10});
  assert.notEqual(reset.password,made.password);assert.ok(Math.abs(Date.parse(reset.expires_at)-Date.now()-10*86400_000)<60_000);
  await assert.rejects(identity.session(login.session.token),expectCode('unauthorized'));
  await assert.rejects(signIn('review@example.com',made.password),expectCode('password_sign_in_invalid'));
  const again=await signIn('review@example.com',reset.password);

  // An account past its date can't sign in.
  await store.pool.query("UPDATE control_review_logins SET expires_at=clock_timestamp()-interval '1 second' WHERE user_id=$1",[user.id]);
  await assert.rejects(signIn('review@example.com',reset.password),expectCode('password_sign_in_invalid'));
  await store.pool.query("UPDATE control_review_logins SET expires_at=clock_timestamp()+interval '1 day' WHERE user_id=$1",[user.id]);

  // End: sign-in stops, sessions end, and the workspace's keys are revoked.
  const project=(await identity.projects(user.id))[0];
  const key=await identity.createKey(user.id,project.id,{name:'Review app',scopes:['fetch:read','fetch:write']});
  assert.equal((await identity.authenticateKey(key.token)).project,project.id);
  const ended=await accounts.end({email:'review@example.com'});
  assert.ok(ended.ended_at);assert.equal(ended.sessions_ended,1);assert.equal(ended.keys_revoked,1);
  await assert.rejects(identity.session(again.session.token),expectCode('unauthorized'));
  await assert.rejects(identity.authenticateKey(key.token),expectCode('unauthorized'));
  await assert.rejects(signIn('review@example.com',reset.password),expectCode('password_sign_in_invalid'));
  await assert.rejects(accounts.reset({email:'review@example.com'}),expectCode('review_account_ended'));
  await assert.rejects(accounts.end({email:'nobody@example.com'}),expectCode('review_account_not_found'));
  // The person's own sessions were never touched.
  assert.equal((await identity.session(person.session.token)).user.id,person.user.id);

  // Guessing is rate limited per address.
  const other=await accounts.create({email:'second-review@example.com',credits:0});assert.equal(other.balance.credits,12);
  let limited=false;
  for(let i=0;i<25&&!limited;i++){
   try{await signIn('second-review@example.com','guess-'+i,'198.51.100.77');}
   catch(error){if(error.code==='rate_limited')limited=true;else assert.equal(error.code,'password_sign_in_invalid');}
  }
  assert.equal(limited,true);
 }finally{await store.close();}
});
