import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createFakePluginHost,makeThreadResponse,makeTurnFailedEvent} from '@get-bb/plugin-sdk/testing';
import plugin from './dist/server.js';
for (const [name, settings, overrides] of [
 ['disabled does not access provider',{},{}],
 ['unlisted thread does not access provider',{enabled:true,threads:'different'},{}],
 ['non-Codex thread cannot spend',{enabled:true,threads:'thr_test'},{providerId:'claude-code',status:'error'}],
 ['idle thread cannot spend',{enabled:true,threads:'thr_test'},{providerId:'codex',status:'idle'}]
]) test(name,async()=>{
 let reads=0;
 const host=createFakePluginHost({pluginId:'quota-reset',settings,sdk:{threads:{get:async()=>{reads++;return makeThreadResponse({id:'thr_test',...overrides});}}}});
 try {
  await plugin(host.bb);
  await host.harness.emitThreadEvent('turn.failed',makeTurnFailedEvent({threadId:'thr_test',errorInfo:{category:'rate-limit',httpStatusCode:429}}));
  const s=await host.harness.callRpc('status',null);
  assert.equal(s.state.reserved,0);
  assert.equal(s.state.operations.length,0);
  assert.equal(reads,name.startsWith('disabled')||name.startsWith('unlisted')?0:1);
 } finally {await host.harness.dispose();}
});

import {mkdtemp,writeFile,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
for (const scenario of ['success','pool','mismatch','uncertain']) test(`redemption workflow: ${scenario}`,async()=>{
 const dir=await mkdtemp(join(tmpdir(),'quota-reset-test-'));
 const previous={BB_CLI:process.env.BB_CLI,CODEX_BIN:process.env.CODEX_BIN};
 const marker=join(dir,'consumed');
 const pool=join(dir,'pool');
 const codex=join(dir,'codex');
 await writeFile(pool,`#!/usr/bin/env node\nconsole.log(JSON.stringify({routing:{codex:${scenario==='pool'}},parent:null}));\n`,{mode:0o700});
 await writeFile(codex,`#!/usr/bin/env node
const fs=require('node:fs');
const readline=require('node:readline');
const marker=${JSON.stringify(marker)};
readline.createInterface({input:process.stdin}).on('line',line=>{
 const m=JSON.parse(line);let result={};
 if(m.method==='initialized')return;
 if(m.method==='account/read')result={account:{type:'chatgpt',email:${JSON.stringify(scenario==='mismatch'?'other@example.com':'fixture@example.com')}}};
 if(m.method==='account/rateLimits/read')result={rateLimits:{primary:{usedPercent:fs.existsSync(marker)?0:100,resetsAt:Math.floor(Date.now()/1000)+60}},rateLimitResetCredits:{availableCount:1}};
 if(m.method==='account/rateLimitResetCredit/consume'){
  fs.appendFileSync(marker,m.params.idempotencyKey+'\\n');
  ${scenario==='uncertain'?'process.exit(0);':''}
  result={outcome:'reset'};
 }
 console.log(JSON.stringify({id:m.id,result}));
});
`,{mode:0o700});
 process.env.BB_CLI=pool;process.env.CODEX_BIN=codex;
 let retries=0;
 const host=createFakePluginHost({pluginId:'quota-reset',settings:{enabled:true,threads:'thr_test',accountEmail:'fixture@example.com',expiresAt:new Date(Date.now()+600000).toISOString()},sdk:{threads:{get:async()=>makeThreadResponse({id:'thr_test',providerId:'codex',status:'error',environmentId:'env_test',updatedAt:42}),retry:async()=>{retries++;return {}; }},environments:{get:async()=>({hostId:'host_test'})},system:{config:async()=>({primaryHostId:'host_test'})}}});
 try {
  await plugin(host.bb);
  const event=makeTurnFailedEvent({threadId:'thr_test',errorInfo:{category:'rate-limit',httpStatusCode:429}});
  await host.harness.emitThreadEvent('turn.failed',event);
  await host.harness.emitThreadEvent('turn.failed',event);
  const {state}=await host.harness.callRpc('status',null);
  assert.equal(retries,scenario==='success'?1:0);
  assert.equal(state.reserved,['success','uncertain'].includes(scenario)?1:0);
  if(scenario==='success'||scenario==='uncertain')assert.equal((await readFile(marker,'utf8')).trim().split('\\n').length,1);
  if(scenario==='uncertain')assert.equal(state.operations[0].phase,'unknown');
 } finally {
  await host.harness.dispose();
  for(const [k,v] of Object.entries(previous)){if(v===undefined)delete process.env[k];else process.env[k]=v;}
  await rm(dir,{recursive:true,force:true});
 }
});
