import {randomUUID} from 'node:crypto';
import {fail} from './policy.mjs';
import {
 STRIPE_BODY_LIMIT,STRIPE_CREATE_WINDOW_MS,STRIPE_UUID,STRIPE_VERSION,StripeProvider,lockStripeSales,stripeHash,stripeHostedUrl,
 stripeId,stripeObject,stripeSettings,stripeWorkspaceAllowed,verifiedStripeEvent,verifiedStripeRelay,
} from './control-stripe-provider.mjs';
import {StripeEvents,checkoutMatches,stripeEventSubject} from './control-stripe-events.mjs';
import {BROKER_MAX_BODY,RELAY_PATH,STRIPE_WEBHOOK_PATH,checkoutForm,customerForm,billingCurrency,billingCurrencies,currencyPaymentMethod} from './control-stripe-broker-protocol.mjs';
// Stripe-hosted Checkout page paths. Stripe moved new sessions from /c/pay/ to
// /g/pay/ (Nov 2026); both stay on checkout.stripe.com with the exact session id.
const STRIPE_HOSTED_PATHS=Object.freeze(['/c/pay/','/g/pay/']);

export async function initControlStripe(pool){
 await pool.query(`
  CREATE TABLE IF NOT EXISTS control_stripe_customers (
   mode text NOT NULL CHECK(mode IN ('test','live')), account_id text NOT NULL, workspace text NOT NULL REFERENCES control_workspaces(id),
   creation_key uuid NOT NULL UNIQUE, api_version text NOT NULL, request_body text NOT NULL, created_at timestamptz NOT NULL DEFAULT now(),
   customer_id text, PRIMARY KEY(mode,workspace), UNIQUE(mode,account_id,customer_id)
  );
  CREATE TABLE IF NOT EXISTS control_stripe_orders (
   id uuid PRIMARY KEY, mode text NOT NULL, account_id text NOT NULL, workspace text NOT NULL, operation_key uuid NOT NULL,
   plan jsonb NOT NULL, return_origin text NOT NULL, api_version text NOT NULL, request_body text,
   created_at timestamptz NOT NULL DEFAULT now(), state text NOT NULL DEFAULT 'creating' CHECK(state IN ('creating','awaiting_payment','complete','expired','failed')),
   session_id text, FOREIGN KEY(mode,workspace) REFERENCES control_stripe_customers(mode,workspace),
   UNIQUE(mode,workspace,operation_key), UNIQUE(mode,account_id,session_id)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS control_stripe_one_open_checkout ON control_stripe_orders(mode,workspace)
   WHERE state IN ('creating','awaiting_payment');
  CREATE TABLE IF NOT EXISTS control_stripe_events (
   mode text NOT NULL CHECK(mode IN ('test','live')), account_id text NOT NULL, event_id text NOT NULL,
   event_type text NOT NULL, subject_id text NOT NULL, payload_hash text NOT NULL,
   state text NOT NULL DEFAULT 'pending' CHECK(state IN ('pending','applied','ignored')),
   attempts integer NOT NULL DEFAULT 0, last_error text, next_attempt timestamptz NOT NULL DEFAULT now(),
   received_at timestamptz NOT NULL DEFAULT now(), processed_at timestamptz,
   PRIMARY KEY(mode,account_id,event_id)
  );
  CREATE INDEX IF NOT EXISTS control_stripe_events_pending ON control_stripe_events(mode,account_id,next_attempt)
   WHERE state='pending';
  CREATE TABLE IF NOT EXISTS control_stripe_purchases (
   mode text NOT NULL, account_id text NOT NULL, session_id text NOT NULL, order_id uuid NOT NULL UNIQUE REFERENCES control_stripe_orders(id),
   workspace text NOT NULL REFERENCES control_workspaces(id), payment_intent_id text NOT NULL, charge_id text NOT NULL,
   state text NOT NULL CHECK(state IN ('paid','test_paid_unapplied','reversed')), paid_at timestamptz NOT NULL,
   PRIMARY KEY(mode,account_id,session_id), UNIQUE(mode,account_id,charge_id), UNIQUE(mode,account_id,payment_intent_id)
  );
  CREATE INDEX IF NOT EXISTS control_stripe_purchases_workspace ON control_stripe_purchases(workspace,mode,account_id,paid_at DESC);
  CREATE TABLE IF NOT EXISTS control_stripe_credit_reversals (
   mode text NOT NULL, account_id text NOT NULL, charge_id text NOT NULL, session_id text NOT NULL, payment_intent_id text NOT NULL,
   workspace text NOT NULL REFERENCES control_workspaces(id), reason text NOT NULL CHECK(reason IN ('refund','dispute_lost')),
   recorded_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(mode,account_id,charge_id)
  );
 `);
}

function checkKey(key){if(typeof key!=='string'||!STRIPE_UUID.test(key))fail('stripe_checkout_key_invalid',400);}
function checkOrigin(control,origin){
 if(typeof origin!=='string'||!control.origins.includes(origin)||
  !(origin.startsWith('https://')||control.allowLoopbackDevelopment===true&&/^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/.test(origin)))fail('origin_rejected',403);
}
function resumeBefore(row,limit){
 if(Date.now()-row.created_at.getTime()>=limit)fail('stripe_checkout_reconciliation_required',409);
}
function planView(plan){return {id:plan.id,name:plan.name,amount_minor:plan.amountMinor,currency:plan.currency,credits:plan.credits};}
function checkoutView(row,state=row.state){return {mode:row.mode,state,plan_id:row.plan.id,currency:row.plan.currency,amount_minor:row.plan.amountMinor,credits:row.plan.credits};}
function savedCheckoutState(row){
 if(row.purchase_state)return row.purchase_state;
 if(row.state==='creating'&&Date.now()-row.created_at.getTime()>=STRIPE_CREATE_WINDOW_MS)return 'reconciliation_required';
 return row.state;
}

export class ControlStripe {
 // purchases: billing/purchases.mjs (grants, revocations, payment holds).
 constructor({store,config,purchases,fetchStripe}){
  this.store=store;this.config=config;this.purchases=purchases;
  this.allowDirect=typeof fetchStripe==='function';
  this.provider=new StripeProvider(fetchStripe);
  this.events=new StripeEvents({store,provider:this.provider,purchases});
 }
 settings(){return stripeSettings(this.config,{allowDirect:this.allowDirect});}
 configuration(workspace){
  const stripe=this.settings();
  if(!stripe||workspace!==undefined&&(!stripe.salesEnabled||!stripeWorkspaceAllowed(stripe,workspace)))fail('stripe_checkout_disabled',404);
  return stripe;
 }
 ready(){return !!this.settings();}
 webhookReady(path){return this.settings()?.transport===(path===RELAY_PATH?'broker':'direct');}
 // Buying credits for a workspace: plans, the open checkout and past purchases.
 async billing(workspace,{country}={}){
  const config=this.settings();
  if(!config)return null;
  // Offer every currency the visitor may pay in whose packs exist and whose sales are open
  // (India: UPI in INR and card in USD). With none open, the local packs show as unavailable.
  const open=currency=>currency==='usd'||config.inrSalesEnabled===true;
  const offered=billingCurrencies(country).filter(currency=>open(currency)&&config.catalog.some(plan=>plan.currency===currency));
  const currencies=offered.length?offered:[billingCurrency(country)];
  const catalog=currencies.flatMap(currency=>config.catalog.filter(plan=>plan.currency===currency));
  const sales=config.salesEnabled&&stripeWorkspaceAllowed(config,workspace),scope=[config.mode,config.accountId,workspace];
  const [drafts,history]=await Promise.all([
   this.store.pool.query(`SELECT id,operation_key,state,plan,created_at FROM control_stripe_orders
    WHERE mode=$1 AND account_id=$2 AND workspace=$3 AND state IN ('creating','awaiting_payment') LIMIT 1`,scope),
   this.store.pool.query(`SELECT p.state,p.paid_at,o.plan FROM control_stripe_purchases p JOIN control_stripe_orders o ON o.id=p.order_id
    WHERE p.mode=$1 AND p.account_id=$2 AND p.workspace=$3 ORDER BY p.paid_at DESC,p.session_id LIMIT 50`,scope),
  ]);
  if(!sales&&!drafts.rowCount&&!history.rowCount)return null;
  const held=sales&&config.mode==='live'&&await this.purchases.paymentHeld(workspace);
  const baseReady=sales&&!held;
  const row=drafts.rows[0];
  const pending=row?{plan_id:row.plan.id,currency:row.plan.currency,amount_minor:row.plan.amountMinor,credits:row.plan.credits,idempotency_key:row.operation_key,state:savedCheckoutState(row)}:null;
  const plans=(sales?catalog:[]).map(plan=>({...planView(plan),payment_method:currencyPaymentMethod(plan.currency),can_purchase:baseReady&&open(plan.currency)}));
  const canResume=!!pending&&baseReady&&pending.state!=='reconciliation_required';
  // An open checkout the buyer can end, to choose another pack or payment method instead.
  const canCancel=!!pending&&sales&&['creating','awaiting_payment'].includes(pending.state);
  const eligible=plans.some(plan=>plan.can_purchase);
  const purchases=history.rows.map(({plan,state,paid_at})=>({
   plan_id:plan.id,name:plan.name,amount_minor:plan.amountMinor,currency:plan.currency,credits:plan.credits,status:state,paid_at,
  }));
  return {mode:config.mode,currency:currencies[0],currencies,plans,pending_checkout:pending,can_checkout:eligible&&!pending,can_manage:false,purchases,
   ...(pending?{can_resume_checkout:canResume,can_cancel_checkout:canCancel}:{}),
   ...(sales&&!eligible&&!canResume?{checkout_unavailable_reason:held?'paid_credit_payment_hold':'stripe_currency_unavailable'}:{})};
 }
 async assertNotHeld(workspace,config,client=this.store.pool){
  if(config.mode!=='live')return;
  if(await this.purchases.paymentHeld(workspace,client))fail('paid_credit_payment_hold',409);
 }
 async find(workspace,config,key,db=this.store.pool){
  return (await db.query(`SELECT o.*,p.state AS purchase_state FROM control_stripe_orders o
   LEFT JOIN control_stripe_purchases p ON p.order_id=o.id
   WHERE o.mode=$1 AND o.account_id=$2 AND o.workspace=$3 AND o.operation_key=$4`,
   [config.mode,config.accountId,workspace,key])).rows[0];
 }
 async status(workspace,key){
  const config=this.configuration();checkKey(key);
  const row=await this.find(workspace,config,key);
  if(!row)fail('stripe_checkout_not_found',404);
  return checkoutView(row,savedCheckoutState(row));
 }
 async prepareOrder(workspace,config,plan,key,origin){
  return this.store.tx(async c=>{
   await lockStripeSales(c,config.mode);
   if(!(await c.query('SELECT id FROM control_workspaces WHERE id=$1 FOR UPDATE',[workspace])).rowCount)fail('workspace_not_found',404);
   const prior=await this.find(workspace,config,key,c);
   if(prior)return prior;
   const customerKey=randomUUID();
   const customerBody=customerForm(customerKey);
   await c.query(`INSERT INTO control_stripe_customers(mode,account_id,workspace,creation_key,api_version,request_body)
    VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(mode,workspace) DO NOTHING`,
    [config.mode,config.accountId,workspace,customerKey,STRIPE_VERSION,customerBody]);
   const binding=(await c.query('SELECT account_id FROM control_stripe_customers WHERE mode=$1 AND workspace=$2',[config.mode,workspace])).rows[0];
   if(binding.account_id!==config.accountId)fail('stripe_account_mismatch',409);
   const open=await c.query(`SELECT 1 FROM control_stripe_orders WHERE mode=$1 AND workspace=$2
    AND state IN ('creating','awaiting_payment') LIMIT 1`,[config.mode,workspace]);
   if(open.rowCount)fail('stripe_checkout_already_open',409);
   await this.assertNotHeld(workspace,config,c);
   return (await c.query(`INSERT INTO control_stripe_orders(id,mode,account_id,workspace,operation_key,plan,return_origin,api_version)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,[randomUUID(),config.mode,config.accountId,workspace,key,plan,origin,STRIPE_VERSION])).rows[0];
  });
 }
 async customer(workspace,config){
  const binding=(await this.store.pool.query('SELECT * FROM control_stripe_customers WHERE mode=$1 AND account_id=$2 AND workspace=$3',
   [config.mode,config.accountId,workspace])).rows[0];
  if(!binding)fail('stripe_account_mismatch',409);
  if(binding.customer_id)return binding.customer_id;
  resumeBefore(binding,STRIPE_CREATE_WINDOW_MS);
  const customer=await this.provider.request(config,'/customers',{body:binding.request_body,key:'fetchx-customer-'+binding.creation_key,version:binding.api_version});
  if(!stripeId(customer?.id,'cus')||!stripeObject(customer,'customer',customer.id,config)||customer.metadata?.fetchx_customer!==binding.creation_key)fail('stripe_customer_mismatch',502);
  const saved=await this.store.pool.query(`UPDATE control_stripe_customers SET customer_id=$2
   WHERE creation_key=$1 AND (customer_id IS NULL OR customer_id=$2) RETURNING customer_id`,[binding.creation_key,customer.id]);
  if(!saved.rowCount)fail('stripe_customer_mismatch',502);
  return customer.id;
 }
 async checkout({workspace,key,planId,origin,country}){
  const config=this.configuration(workspace);checkKey(key);checkOrigin(this.config.controlPlane,origin);
  if(config.transport==='broker'&&origin!==config.brokerReturnOrigin)fail('origin_rejected',403);
  let row=await this.find(workspace,config,key);
  if(row&&(row.plan.id!==planId||row.return_origin!==origin))fail('stripe_checkout_conflict',409);
  if(row&&(row.state==='complete'||row.state==='expired'||row.state==='failed'))return checkoutView(row,savedCheckoutState(row));
  if(!row){
   const plan=config.catalog.find(item=>item.id===planId);
   if(!plan||!billingCurrencies(country).includes(plan.currency))fail('stripe_plan_invalid',400);
   if(plan.currency==='inr'&&config.inrSalesEnabled!==true)fail('stripe_checkout_disabled',404);
   await this.assertNotHeld(workspace,config);
   await this.provider.assertAccount(config);
   await this.provider.assertPrice(config,plan);
   row=await this.prepareOrder(workspace,config,plan,key,origin);
  }
  if(row.plan.id!==planId||row.return_origin!==origin)fail('stripe_checkout_conflict',409);
  if(row.state==='complete'||row.state==='expired'||row.state==='failed')return checkoutView(row,savedCheckoutState(row));
  if(!row.session_id)resumeBefore(row,STRIPE_CREATE_WINDOW_MS);
  await this.assertNotHeld(workspace,config);
  row=await this.find(workspace,config,key);
  if(row.state==='complete'||row.state==='expired'||row.state==='failed')return checkoutView(row,savedCheckoutState(row));
  await this.provider.assertAccount(config);
  const customer=await this.customer(workspace,config);
  if(!row.request_body){
   const body=checkoutForm({orderId:row.id,customerId:customer,priceId:row.plan.priceId,
    expiresAt:Math.floor(row.created_at.getTime()/1000)+3600,returnOrigin:origin,paymentMethod:currencyPaymentMethod(row.plan.currency)});
   row=(await this.store.pool.query(`UPDATE control_stripe_orders SET request_body=COALESCE(request_body,$2)
    WHERE id=$1 AND state='creating' AND session_id IS NULL RETURNING *`,[row.id,body])).rows[0]??await this.find(workspace,config,key);
  }
  if(row.state==='complete'||row.state==='expired'||row.state==='failed')return checkoutView(row,savedCheckoutState(row));
  let session;
  ({row,session}=await this.openSession(workspace,config,key,row,customer));
  if(row.state==='complete'||row.state==='expired'||row.state==='failed')return checkoutView(row,savedCheckoutState(row));
  if(session.status==='expired'){
   await this.store.pool.query("UPDATE control_stripe_orders SET state='expired' WHERE id=$1 AND state='awaiting_payment'",[row.id]);
   return checkoutView(row,'expired');
  }
  if(session.status==='complete')return checkoutView(row,'awaiting_webhook');
  const url=stripeHostedUrl(session.url,'https://checkout.stripe.com',STRIPE_HOSTED_PATHS.map(prefix=>prefix+session.id));
  if(session.status!=='open'||session.payment_status!=='unpaid'||!url)fail('stripe_checkout_unconfirmed',502);
  return {...checkoutView(row),checkout_url:url};
 }
 // Reads the order's Checkout Session, creating it first (same idempotency key) when only the request was saved.
 async openSession(workspace,config,key,row,customer){
  const session=row.session_id
   ?await this.provider.request(config,'/checkout/sessions/'+row.session_id,{version:row.api_version})
   :await this.provider.request(config,'/checkout/sessions',{body:row.request_body,key:'fetchx-checkout-'+row.id,version:row.api_version});
  if(!checkoutMatches(session,row,customer,config))fail('stripe_checkout_unconfirmed',502);
  if(!row.session_id){
   const result=await this.store.pool.query(`UPDATE control_stripe_orders SET session_id=$2,
    state=CASE WHEN state='creating' THEN 'awaiting_payment' ELSE state END
    WHERE id=$1 AND (session_id IS NULL OR session_id=$2) RETURNING *`,[row.id,session.id]);
   if(!result.rowCount)fail('stripe_checkout_unconfirmed',502);
   return {row:result.rows[0],session};
  }
  return {row:await this.find(workspace,config,key),session};
 }
 // Ends the workspace's open checkout so the buyer can choose another pack or payment method.
 // Stripe expires the Session first, so it can no longer be paid; a Session that was already
 // paid or is awaiting an asynchronous (UPI) payment stays open here and is reported as such.
 async cancel({workspace,key}){
  const config=this.configuration(workspace);checkKey(key);
  let row=await this.find(workspace,config,key);
  if(!row)fail('stripe_checkout_not_found',404);
  const settled=()=>row.purchase_state||!['creating','awaiting_payment'].includes(row.state);
  if(settled())return checkoutView(row,savedCheckoutState(row));
  if(!row.session_id){
   // Nothing was sent to Stripe yet: end it here. A checkout request racing this one then finds it expired.
   const dropped=await this.store.pool.query(`UPDATE control_stripe_orders SET state='expired'
    WHERE id=$1 AND state='creating' AND session_id IS NULL AND request_body IS NULL RETURNING *`,[row.id]);
   if(dropped.rowCount)return checkoutView(dropped.rows[0],'expired');
   row=await this.find(workspace,config,key);
   if(settled())return checkoutView(row,savedCheckoutState(row));
   // A create was sent but its answer was lost; past the window only reconciliation can tell.
   if(!row.session_id)resumeBefore(row,STRIPE_CREATE_WINDOW_MS);
  }
  await this.provider.assertAccount(config);
  const customer=await this.customer(workspace,config);
  let session;
  ({row,session}=await this.openSession(workspace,config,key,row,customer));
  if(settled())return checkoutView(row,savedCheckoutState(row));
  if(session.status==='open'){
   const path='/checkout/sessions/'+session.id;
   try{session=await this.provider.request(config,path+'/expire',{body:'',key:'fetchx-expire-'+session.id,version:row.api_version});}
   catch(error){
    // Stripe refuses to expire a Session that completed meanwhile; read what it is now.
    session=await this.provider.request(config,path,{version:row.api_version});
    if(!checkoutMatches(session,row,customer,config)||session.status==='open')throw error;
   }
   if(!checkoutMatches(session,row,customer,config))fail('stripe_checkout_unconfirmed',502);
  }
  if(session.status==='complete')return checkoutView(row,'awaiting_webhook');
  if(session.status!=='expired')fail('stripe_checkout_unconfirmed',502);
  await this.store.pool.query(`UPDATE control_stripe_orders SET state='expired'
   WHERE id=$1 AND state IN ('creating','awaiting_payment') AND session_id=$2`,[row.id,session.id]);
  row=await this.find(workspace,config,key);
  return checkoutView(row,savedCheckoutState(row));
 }
 async webhook(body,signature){
  const config=this.configuration();
  if(config.transport!=='direct')fail('not_found',404);
  const event=verifiedStripeEvent(body,signature,config),subject=stripeEventSubject(event);
  if(subject)await this.saveEvent(config,{eventId:event.id,eventType:event.type,subject,payloadHash:stripeHash(body)});
 }
 async webhookRelay(body,headers){
  const config=this.configuration();
  if(config.transport!=='broker')fail('not_found',404);
  const event=verifiedStripeRelay(body,headers,config);
  await this.saveEvent(config,{eventId:event.event_id,eventType:event.event_type,subject:event.subject_id,payloadHash:event.provider_payload_sha256});
 }
 async saveEvent(config,{eventId,eventType,subject,payloadHash}){
  const received=await this.store.pool.query(`INSERT INTO control_stripe_events(mode,account_id,event_id,event_type,subject_id,payload_hash)
   VALUES($1,$2,$3,$4,$5,$6) ON CONFLICT(mode,account_id,event_id) DO UPDATE SET event_id=EXCLUDED.event_id
   WHERE control_stripe_events.payload_hash=EXCLUDED.payload_hash AND control_stripe_events.event_type=EXCLUDED.event_type
    AND control_stripe_events.subject_id=EXCLUDED.subject_id RETURNING event_id`,
   [config.mode,config.accountId,eventId,eventType,subject,payloadHash]);
  if(!received.rowCount)fail('stripe_event_conflict',409);
 }
 async recoverCheckout({orderId,sessionId}){
  const config=this.configuration();
  const prefix=config.mode==='live'?'cs_live':'cs_test';
  if(!stripeId(sessionId,prefix))fail('stripe_checkout_conflict',409);
  const row=await this.events.order(config,orderId);
  if(!row||!row.customer_id)fail('stripe_checkout_not_found',404);
  await this.provider.assertAccount(config);
  const session=await this.provider.request(config,'/checkout/sessions/'+sessionId);
  if(!checkoutMatches(session,row,row.customer_id,config)||session.id!==sessionId||
   !['open','complete','expired'].includes(session.status))fail('stripe_checkout_conflict',409);
  const saved=await this.store.pool.query(`UPDATE control_stripe_orders SET session_id=$2,state=CASE
   WHEN state IN ('complete','expired','failed') THEN state WHEN $3='expired' THEN 'expired' ELSE 'awaiting_payment' END
   WHERE id=$1 AND (session_id IS NULL OR session_id=$2) RETURNING *`,[row.id,session.id,session.status]);
  if(!saved.rowCount)fail('stripe_checkout_conflict',409);
  const recovered=await this.find(row.workspace,config,row.operation_key);
  return checkoutView(recovered,session.status==='complete'&&recovered.state==='awaiting_payment'?'awaiting_webhook':savedCheckoutState(recovered));
 }
 async reconcile({eventId}={}){
  const config=this.configuration();
  if(eventId!==undefined){
   if(!stripeId(eventId,'evt'))fail('stripe_event_invalid',400);
   const replay=await this.store.pool.query(`UPDATE control_stripe_events SET state='pending',next_attempt=clock_timestamp()
    WHERE mode=$1 AND account_id=$2 AND event_id=$3 AND state IN ('pending','ignored')`,[config.mode,config.accountId,eventId]);
   if(!replay.rowCount)fail('stripe_event_not_replayable',409);
  }
  return this.events.drain(config,{eventId});
 }
}

export const isStripeWebhookRequest=req=>req.method==='POST'&&[STRIPE_WEBHOOK_PATH,RELAY_PATH].includes(req.url);
export function registerStripeWebhook(app,stripe,{autoProcess=true}={}){
 let timer,working;
 app.addHook('onReady',async()=>{
  if(!autoProcess)return;
  timer=setInterval(()=>{
   if(!working&&stripe.ready())working=stripe.reconcile().catch(()=>process.stderr.write('stripe_reconciliation_failed\n')).finally(()=>{working=null;});
  },2000);
  timer.unref();
 });
 app.addHook('onClose',async()=>{clearInterval(timer);await working;});
 app.register(async scope=>{
  scope.removeContentTypeParser('application/json');
  scope.addContentTypeParser('application/json',{parseAs:'buffer'},(_req,body,done)=>done(null,body));
  for(const [path,bodyLimit] of [[STRIPE_WEBHOOK_PATH,STRIPE_BODY_LIMIT],[RELAY_PATH,BROKER_MAX_BODY]]){
   scope.post(path,{bodyLimit,onRequest:async(req,reply)=>{
    reply.header('Cache-Control','no-store');
    if(!isStripeWebhookRequest(req)||!stripe.webhookReady(path))fail('not_found',404);
   }},async req=>{
    if(path===RELAY_PATH)await stripe.webhookRelay(req.body,req.headers);
    else await stripe.webhook(req.body,req.headers['stripe-signature']);
    return {received:true};
   });
  }
 });
}
