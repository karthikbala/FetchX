import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID,randomBytes,generateKeyPairSync,createHmac} from 'node:crypto';
import pg from 'pg';
import {Store} from '../src/store.mjs';
import {ControlStripe} from '../src/control-stripe.mjs';
import {Purchases} from '../src/billing/purchases.mjs';
import {Ledger} from '../src/billing/ledger.mjs';
import {PACK_OFFERS,BROKER_PATH,RELAY_PATH,STRIPE_VERSION} from '../src/control-stripe-broker-protocol.mjs';
import {paymentWorker} from '../payments-worker/worker.mjs';

const origin='https://billing.example',brokerOrigin='https://payments.example',relayUrl='https://gateway.example'+RELAY_PATH;
const id=prefix=>prefix+'_'+randomBytes(12).toString('hex');
const now=()=>Math.floor(Date.now()/1000);

test('INR UPI and USD reconcile through the actual Worker into one balance',{skip:!process.env.TEST_DATABASE_URL},async t=>{
 const database=new URL(process.env.TEST_DATABASE_URL);assert.match(database.pathname,/^\/gateway_test_[A-Za-z0-9_]+$/);
 const schema='inr_'+randomUUID().replaceAll('-',''),admin=new pg.Pool({connectionString:database.href,max:1});
 await admin.query('CREATE SCHEMA '+schema);database.searchParams.set('options','-csearch_path='+schema);
 const store=new Store(database.href);await store.init();
 t.after(async()=>{await store.close();await admin.query('DROP SCHEMA '+schema+' CASCADE');await admin.end();});
 // Two accounts, each with a workspace (1,000 trial credits) and one project.
 const projects=['cp_'+randomUUID(),'cp_'+randomUUID()],workspaces=['cw_'+randomUUID(),'cw_'+randomUUID()];
 for(const [n,project] of projects.entries())await store.tx(async c=>{
  const user=randomUUID();await c.query('INSERT INTO control_users(id,email) VALUES($1,$2)',[user,'inr-'+user+'@example.test']);
  await c.query('INSERT INTO control_workspaces(id,owner,trial_credits) VALUES($1,$2,1000)',[workspaces[n],user]);
  await c.query("INSERT INTO control_projects(id,user_id,workspace,name) VALUES($1,$2,$3,'INR fixture')",[project,user,workspaces[n]]);
 });
 const {privateKey,publicKey}=generateKeyPairSync('ed25519'),secret=randomBytes(32).toString('base64url'),webhookSecret='whsec_SyntheticInrOnly';
 const catalog=Object.entries(PACK_OFFERS).map(([id,offer])=>({id,...offer,name:offer.credits.toLocaleString('en-US')+' credits',priceId:'price_'+id.replaceAll('-',''),version:'inr-v1'}));
 const stripeConfig={enabled:true,inrSalesEnabled:true,mode:'live',accountId:'acct_inrfixture',transport:'broker',commercialReviewed:true,allowedWorkspaces:workspaces,
  catalog,brokerUrl:brokerOrigin+BROKER_PATH,brokerReturnOrigin:origin,brokerAuthSecret:secret,relayPublicKeys:{fixture:publicKey.export({type:'spki',format:'der'}).toString('base64')}};
 const config={controlPlane:{enabled:true,origins:[origin],stripe:stripeConfig}};
 const env={STRIPE_MODE:'live',STRIPE_ACCOUNT_ID:stripeConfig.accountId,STRIPE_API_KEY:'rk_live_SyntheticInrFixtureOnly',STRIPE_WEBHOOK_SECRET:webhookSecret,
  BROKER_AUTH_SECRET:secret,RELAY_KEY_ID:'fixture',STRIPE_RELAY_ED25519_PKCS8:privateKey.export({type:'pkcs8',format:'der'}).toString('base64'),
  STRIPE_PRICE_IDS:JSON.stringify(Object.fromEntries(catalog.map(p=>[p.id,p.priceId]))),CHECKOUT_RETURN_ORIGIN:origin,GATEWAY_RELAY_URL:relayUrl,
  BROKER_RATE_LIMIT:{limit:async()=>({success:true})},BROKER_WRITE_RATE_LIMIT:{limit:async()=>({success:true})}};
 const objects=new Map(),wire=[],sessions=[],byKey=new Map();let stripe;
 const price=offer=>({id:offer.priceId,object:'price',livemode:true,active:true,currency:offer.currency,unit_amount:offer.amountMinor,type:'one_time',billing_scheme:'per_unit',recurring:null});
 const worker=paymentWorker(async(url,options)=>{
  assert.equal(options.redirect,'manual');
  if(url===relayUrl){await stripe.webhookRelay(Buffer.from(options.body),Object.fromEntries(new Headers(options.headers)));return Response.json({received:true});}
  assert.ok(url.startsWith('https://api.stripe.com/v1/'));const path=url.slice('https://api.stripe.com/v1'.length);
  assert.equal(options.headers['Stripe-Version'],STRIPE_VERSION);
  if(options.method==='GET'){
   if(path==='/account')return Response.json({object:'account',id:stripeConfig.accountId});
   const offer=catalog.find(p=>path==='/prices/'+p.priceId);if(offer)return Response.json(price(offer));
   if(path.startsWith('/checkout/sessions?')){const intent=new URLSearchParams(path.split('?')[1]).get('payment_intent');return Response.json({object:'list',has_more:false,data:sessions.filter(s=>s.payment_intent===intent)});}
   assert.ok(objects.has(path),'missing fake Stripe object '+path);return Response.json(objects.get(path));
  }
  assert.equal(options.method,'POST');const key=options.headers['Idempotency-Key'];
  if(byKey.has(key)){assert.equal(byKey.get(key).body,options.body);return Response.json(byKey.get(key).value);}
  const form=new URLSearchParams(options.body);let value;
  const expire=/^\/checkout\/sessions\/([^/]+)\/expire$/.exec(path);
  if(expire){
   assert.equal(options.body,'');assert.equal(key,'fetchx-expire-'+expire[1]);wire.push({expire:expire[1],key});
   const session=objects.get('/checkout/sessions/'+expire[1]);
   if(session?.status!=='open')return Response.json({error:{type:'invalid_request_error'}},{status:400});
   Object.assign(session,{status:'expired'});delete session.url;byKey.set(key,{body:'',value:session});return Response.json(session);
  }
  if(path==='/customers')value={id:id('cus'),object:'customer',livemode:true,metadata:{fetchx_customer:form.get('metadata[fetchx_customer]')}};
  else{
   assert.equal(path,'/checkout/sessions');const offer=catalog.find(p=>p.priceId===form.get('line_items[0][price]'));assert.ok(offer);
   assert.equal(form.has('payment_method_types[0]'),false);assert.equal(form.get('allowed_payment_method_types[0]'),offer.paymentMethod);
   assert.equal(form.get('adaptive_pricing[enabled]'),'false');wire.push({body:options.body,key,offer:offer.id});
   value={id:id('cs_live'),object:'checkout.session',livemode:true,mode:'payment',client_reference_id:form.get('client_reference_id'),customer:form.get('customer'),
    currency:offer.currency,amount_subtotal:offer.amountMinor,amount_total:offer.amountMinor,status:'open',payment_status:'unpaid',payment_intent:null,
    payment_method_types:[offer.paymentMethod],success_url:origin+'/app/billing?checkout=success',cancel_url:origin+'/app/billing?checkout=cancelled',
    automatic_tax:{enabled:false},allow_promotion_codes:false,total_details:{amount_tax:0,amount_discount:0,amount_shipping:0}};
   value.url='https://checkout.stripe.com/g/pay/'+value.id+'#synthetic-only';sessions.push(value);
  }
  objects.set(path+'/'+value.id,value);byKey.set(key,{body:options.body,value});return Response.json(value);
 });
 const ledger=new Ledger({store,config});
 stripe=new ControlStripe({store,config,purchases:new Purchases({store}),
 fetchStripe:async(url,options)=>{assert.equal(url,brokerOrigin+BROKER_PATH);return worker.fetch(new Request(url,options),env);}});
 const start=(offer,key=randomUUID(),country,workspace=workspaces[0])=>stripe.checkout({workspace,key,planId:offer,origin,country});
 const deliver=async(type,object)=>{
  const event={id:id('evt'),object:'event',livemode:true,type,data:{object}},raw=JSON.stringify(event),time=now();
  const signature='t='+time+',v1='+createHmac('sha256',webhookSecret).update(time+'.'+raw).digest('hex');
  const response=await worker.fetch(new Request(brokerOrigin+'/webhooks/stripe',{method:'POST',headers:{'Content-Type':'application/json','Stripe-Signature':signature},body:raw}),env);
  assert.equal(response.status,200);return {event,result:await stripe.reconcile({eventId:event.id})};
 };
 const settle=session=>{
  const offer=catalog.find(p=>p.currency===session.currency&&p.amountMinor===session.amount_total),intentId=id('pi'),chargeId=id(session.currency==='inr'?'py':'ch');
  const intent={id:intentId,object:'payment_intent',livemode:true,customer:session.customer,metadata:{fetchx_checkout:session.client_reference_id},
   amount:offer.amountMinor,amount_received:offer.amountMinor,currency:offer.currency,status:'succeeded',latest_charge:chargeId};
  const charge={id:chargeId,object:'charge',livemode:true,customer:session.customer,payment_intent:intentId,amount:offer.amountMinor,amount_captured:offer.amountMinor,
   currency:offer.currency,paid:true,captured:true,created:now(),amount_refunded:0,refunded:false,disputed:false,payment_method_details:{type:offer.paymentMethod}};
  Object.assign(session,{status:'complete',payment_status:'paid',payment_intent:intentId,url:null});
  objects.set('/payment_intents/'+intentId,intent);objects.set('/charges/'+chargeId,charge);
  objects.set('/checkout/sessions/'+session.id+'/line_items?limit=2',{object:'list',has_more:false,data:[{object:'item',quantity:1,currency:offer.currency,
   amount_subtotal:offer.amountMinor,amount_total:offer.amountMinor,amount_tax:0,amount_discount:0,price:price(offer)}]});
  return {session,intent,charge};
 };
 const usage=()=>ledger.balance(projects[0]);const last=()=>sessions.at(-1);let usd,inr;
 await t.test('a saved USD checkout survives a change of geography',async()=>{
  stripeConfig.catalog=[catalog.find(p=>p.id==='credits-10000')];const key=randomUUID();await start('credits-10000',key);
  const body=(await store.pool.query('SELECT request_body FROM control_stripe_orders')).rows[0].request_body;
  stripeConfig.catalog=catalog;assert.equal((await start('credits-10000',key,'IN')).currency,'usd');
  assert.equal((await store.pool.query('SELECT request_body FROM control_stripe_orders')).rows[0].request_body,body);
  usd=settle(last());assert.equal((await deliver('checkout.session.completed',usd.session)).result.applied,1);assert.equal((await usage()).purchased,10000);
  assert.equal((await usage()).available,11000,'the trial and the purchase share one balance');
 });
 await t.test('INR UPI validates canonical evidence and grants once after actual success',async()=>{
  const india=await stripe.billing(workspaces[0],{country:'IN'});assert.equal(india.currency,'inr');assert.deepEqual(india.currencies,['inr','usd']);
  assert.deepEqual(india.plans.map(p=>p.currency+'/'+p.payment_method),[...Array(4).fill('inr/upi'),...Array(4).fill('usd/card')]);assert.ok(india.plans.every(p=>p.can_purchase));
  await assert.rejects(start('credits-10000-inr'),{code:'stripe_plan_invalid'});await assert.rejects(start('credits-10000-inr',randomUUID(),'US'),{code:'stripe_plan_invalid'});
  await start('credits-10000-inr',randomUUID(),'IN');const session=last();assert.equal(session.currency,'inr');assert.equal(session.amount_total,17500);
  Object.assign(session,{status:'complete',url:null});assert.equal((await deliver('checkout.session.completed',session)).result.applied,1);assert.equal((await usage()).purchased,10000);
  inr=settle(session);assert.match(inr.charge.id,/^py_/);assert.match(usd.charge.id,/^ch_/);inr.charge.payment_method_details.type='card';const rejected=await deliver('checkout.session.async_payment_succeeded',session);assert.equal(rejected.result.pending,1);assert.equal((await usage()).purchased,10000);
  inr.charge.payment_method_details.type='upi';assert.equal((await stripe.reconcile({eventId:rejected.event.id})).applied,1);
  await deliver('checkout.session.completed',session);await deliver('checkout.session.async_payment_succeeded',session);assert.equal((await usage()).purchased,20000);
  const grant=(await store.pool.query('SELECT currency,amount_minor,credits FROM paid_credit_grants WHERE checkout_session_id=$1',[session.id])).rows[0];
  assert.deepEqual(grant,{currency:'inr',amount_minor:17500,credits:'10000'});
 });
 await t.test('a visitor in India can pay by card in USD through the same card checkout',async()=>{
  const workspace=workspaces[1],balance=()=>ledger.balance(projects[1]),before=(await balance()).purchased;
  const india=await stripe.billing(workspace,{country:'IN'});assert.ok(india.plans.some(p=>p.id==='credits-50000'&&p.payment_method==='card'&&p.can_purchase));
  const key=randomUUID(),created=await start('credits-50000',key,'IN',workspace);assert.equal(created.currency,'usd');assert.equal(created.amount_minor,800);
  const session=last(),sent=new URLSearchParams(wire.at(-1).body);
  assert.equal(session.currency,'usd');assert.equal(sent.get('allowed_payment_method_types[0]'),'card');assert.equal(sent.has('allowed_payment_method_types[1]'),false);
  const saved=(await store.pool.query('SELECT request_body FROM control_stripe_orders WHERE operation_key=$1',[key])).rows[0].request_body;
  assert.equal(new URLSearchParams(saved).get('payment_method_types[0]'),'card');
  const paid=settle(session);paid.charge.payment_method_details.type='upi';
  const rejected=await deliver('checkout.session.completed',session);assert.equal(rejected.result.pending,1);assert.equal((await balance()).purchased,before,'a UPI charge cannot fund a USD card pack');
  paid.charge.payment_method_details.type='card';assert.equal((await stripe.reconcile({eventId:rejected.event.id})).applied,1);
  assert.equal((await balance()).purchased,before+50000);assert.equal((await stripe.status(workspace,key)).state,'paid');
  const grant=(await store.pool.query('SELECT currency,amount_minor,credits FROM paid_credit_grants WHERE checkout_session_id=$1',[session.id])).rows[0];
  assert.deepEqual(grant,{currency:'usd',amount_minor:800,credits:'50000'});
  assert.ok((await stripe.billing(workspace,{country:'IN'})).can_checkout);
 });
 await t.test('UPI refund status is read fresh and clearing its hold cannot clear an existing dispute',async()=>{
  const refund={id:id('pyr'),object:'refund',amount:1,currency:'inr',charge:inr.charge.id,payment_intent:inr.intent.id,status:'pending'};objects.set('/refunds/'+refund.id,refund);
  await deliver('refund.created',refund);assert.equal((await usage()).held,true);assert.equal((await usage()).purchased,20000);
  const dispute={id:id('dp'),object:'dispute',livemode:true,charge:usd.charge.id,status:'needs_response'};objects.set('/disputes/'+dispute.id,dispute);
  await deliver('charge.dispute.created',dispute);refund.status='failed';await deliver('refund.failed',refund);await deliver('refund.created',refund);
  assert.equal((await usage()).held,true);dispute.status='won';await deliver('charge.dispute.closed',dispute);assert.equal((await usage()).held,false);assert.equal((await usage()).purchased,20000);
  const success={...refund,id:id('pyr'),status:'pending'};objects.set('/refunds/'+success.id,success);await deliver('refund.created',success);success.status='succeeded';
  await deliver('refund.updated',success);await deliver('refund.created',success);assert.equal((await usage()).held,false);assert.equal((await usage()).purchased,10000);
 });
 await t.test('INR sales can pause independently while USD sales and saved INR Checkout recovery remain available',async()=>{
  const key=randomUUID();await start('credits-10000-inr',key,'IN');const session=last();stripeConfig.inrSalesEnabled=false;
  const india=await stripe.billing(workspaces[0],{country:'IN'}),usa=await stripe.billing(workspaces[1],{country:'US'});
  // India keeps paying by card in USD while INR is paused.
  assert.equal(india.currency,'usd');assert.deepEqual(india.currencies,['usd']);assert.ok(india.plans.every(p=>p.currency==='usd'&&p.can_purchase));
  assert.equal(india.can_resume_checkout,true);assert.equal(india.can_checkout,false,'the saved INR checkout stays the open one');
  assert.equal((await start('credits-10000-inr',key,'IN')).checkout_url,session.url);assert.equal(usa.can_checkout,true);
  session.status='expired';session.url=null;await deliver('checkout.session.expired',session);
  await assert.rejects(start('credits-10000-inr',randomUUID(),'IN'),{code:'stripe_checkout_disabled'});
  const card=await stripe.billing(workspaces[0],{country:'IN'});assert.equal(card.can_checkout,true);assert.equal(card.checkout_unavailable_reason,undefined);
  stripeConfig.catalog=catalog.filter(p=>p.currency==='inr');
  const none=await stripe.billing(workspaces[0],{country:'IN'});assert.equal(none.currency,'inr');assert.equal(none.plans.length,4);assert.ok(none.plans.every(p=>!p.can_purchase));
  assert.equal(none.checkout_unavailable_reason,'stripe_currency_unavailable');
  stripeConfig.catalog=catalog;stripeConfig.inrSalesEnabled=true;
 });
 await t.test('through the Worker, a buyer in India ends a saved INR checkout and pays by card in USD instead',async()=>{
  const key=randomUUID();await start('credits-10000-inr',key,'IN');const session=last();
  const saved=await stripe.billing(workspaces[0],{country:'IN'});assert.equal(saved.can_cancel_checkout,true);assert.equal(saved.can_checkout,false);
  const ended=await stripe.cancel({workspace:workspaces[0],key});assert.equal(ended.state,'expired');assert.equal(session.status,'expired');
  assert.deepEqual(wire.at(-1),{expire:session.id,key:'fetchx-expire-'+session.id});
  assert.equal((await stripe.cancel({workspace:workspaces[0],key})).state,'expired');
  const card=await start('credits-10000',randomUUID(),'IN');assert.equal(card.currency,'usd');assert.ok(card.checkout_url);
  // A Session that already completed (UPI payment in flight) is reported, never ended.
  const paying=last(),payingKey=(await stripe.billing(workspaces[0],{country:'IN'})).pending_checkout.idempotency_key;
  Object.assign(paying,{status:'complete'});delete paying.url;const before=wire.length;
  assert.equal((await stripe.cancel({workspace:workspaces[0],key:payingKey})).state,'awaiting_webhook');
  assert.equal(wire.length,before,'the Worker reads the Session and sends no expire');
  assert.equal((await stripe.status(workspaces[0],payingKey)).state,'awaiting_payment');
  await assert.rejects(stripe.cancel({workspace:workspaces[1],key:payingKey}),{code:'stripe_checkout_not_found'});
  paying.status='expired';await deliver('checkout.session.expired',paying);
 });
 await t.test('UPI QR failure keeps an open Checkout recoverable until real Session expiry',async()=>{
  const key=randomUUID();await start('credits-10000-inr',key,'IN');const session=last(),intentId=id('pi');session.payment_intent=intentId;
  objects.set('/payment_intents/'+intentId,{id:intentId,object:'payment_intent',livemode:true,customer:session.customer,metadata:{fetchx_checkout:session.client_reference_id},
   amount:17500,amount_received:0,currency:'inr',status:'requires_payment_method',latest_charge:null});
  assert.equal((await deliver('payment_intent.payment_failed',{id:intentId,object:'payment_intent'})).result.applied,1);
  assert.equal((await stripe.status(workspaces[0],key)).state,'awaiting_payment');assert.equal((await start('credits-10000-inr',key,'IN')).checkout_url,session.url);
  session.status='expired';session.url=null;await deliver('checkout.session.expired',session);assert.equal((await stripe.status(workspaces[0],key)).state,'expired');
 });
 await t.test('confirmed asynchronous failed payment is terminal and grants no credits',async()=>{
  const key=randomUUID();await start('credits-10000-inr',key,'IN');const session=last(),intentId=id('pi');Object.assign(session,{status:'complete',payment_intent:intentId,url:null});
  objects.set('/payment_intents/'+intentId,{id:intentId,object:'payment_intent',livemode:true,customer:session.customer,metadata:{fetchx_checkout:session.client_reference_id},
   amount:17500,amount_received:0,currency:'inr',status:'requires_payment_method',latest_charge:null});
  assert.equal((await deliver('checkout.session.async_payment_failed',session)).result.applied,1);assert.equal((await stripe.status(workspaces[0],key)).state,'failed');
  assert.equal((await usage()).purchased,10000);assert.ok((await stripe.billing(workspaces[0],{country:'IN'})).can_checkout);
 });
});
