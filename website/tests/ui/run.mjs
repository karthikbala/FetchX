import {spawn} from 'node:child_process';
import {once} from 'node:events';
const port='4330';
const base='http://127.0.0.1:'+port;
// /api/status reads D1, so the local preview database needs the migrations.
const migrate=spawn(process.execPath,['node_modules/wrangler/bin/wrangler.js','d1','migrations','apply','fetchx-enquiries-preview','--local'],{stdio:'ignore',env:{...process.env,CI:'1'}});
if((await once(migrate,'exit'))[0]!==0)throw new Error('Local D1 migrations failed.');
const server=spawn(process.execPath,['node_modules/wrangler/bin/wrangler.js','pages','dev','dist','--ip','127.0.0.1','--port',port,'--log-level','error','--show-interactive-dev-session=false'],{stdio:'inherit'});
const environment={...process.env,TEST_BASE_URL:base,TEST_OUTPUT_DIR:process.env.TEST_OUTPUT_DIR||'.local/browser-reports'};
try{
 let ready=false;
 for(let attempt=0;attempt<120;attempt++){
  try{const response=await fetch(base);if(response.ok){ready=true;break;}}catch{}
  if(server.exitCode!==null)throw new Error('Static preview failed to start.');
  await new Promise(resolve=>setTimeout(resolve,250));
 }
 if(!ready)throw new Error('Static preview did not become ready.');
 for(const script of ['site-check.mjs','docs-check.mjs','install-check.mjs','product-check.mjs','admin-feedback-check.mjs','stripe-check.mjs','inr-pricing-check.mjs','google-check.mjs','github-check.mjs','connect-check.mjs','form-check.mjs']){
  const child=spawn(process.execPath,['tests/ui/'+script],{env:environment,stdio:'inherit'});
  const [code]=await once(child,'exit');if(code!==0)throw new Error(script+' failed.');
 }
}finally{server.kill('SIGTERM');}
