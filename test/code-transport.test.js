'use strict';
const fs = require('node:fs'), path = require('node:path'), vm = require('node:vm');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const { EventEmitter } = require('node:events');
const filename = path.join(__dirname,'../src/engine/worker.js');
const req = createRequire(filename), source=fs.readFileSync(filename,'utf8');
const data = obj => 'data: '+JSON.stringify(obj)+'\n\n';
const answer = data({choices:[{delta:{content:'Completo'},finish_reason:'stop'}]})+'data: [DONE]\n\n';
function harness(wire, status=200) {
  const events=[], httpRequests=[];
  const parentPort=new EventEmitter(); parentPort.postMessage=ev=>events.push(ev);
  const proc = Object.assign(new EventEmitter(),{parentPort,pid:123,cwd:()=>__dirname,platform:process.platform,env:{}});
  const http={request(url,opts,callback){
    const request=new EventEmitter(); request.write=()=>{}; request.destroy=()=>{};
    request.end=()=>queueMicrotask(()=>{
      httpRequests.push(url);
      const response=Object.assign(new EventEmitter(),{statusCode:status,headers:{},complete:true,resume(){}});
      callback(response);
      const chunk=wire.shift();
      if (chunk instanceof Error) response.emit('error',chunk);
      else { response.emit('data',Buffer.from(chunk)); response.emit('end'); }
    }); return request;
  }};
  const context=vm.createContext({require:name=>['http','https'].includes(name)?http:req(name),process:proc,__dirname:path.dirname(filename),console,Buffer,URL,AbortController,
    setTimeout:(fn,ms)=>setTimeout(fn,Math.min(ms,3)),clearTimeout});
  vm.runInContext(source,context,{filename});
  return {...vm.runInContext('({streamCompletion,streamWithRetry,waitRetry})',context), events,httpRequests};
}
const auth={origin:'http://fixture.test',token:'fixture'};
const params=()=>({model:'deiza-solid-5',effort:'low',messages:[],signal:new AbortController().signal});
(async()=>{
  const noOutput=harness([data({error:{message:'Deiza no está disponible en este momento.',type:'server_error'}}),answer]);
  assert.equal((await noOutput.streamWithRetry(auth,params())).text,'Completo');
  assert.equal(noOutput.httpRequests.length,2);
  const cut=harness([data({choices:[{delta:{content:'Prefijo '}}]})+data({error:{message:'Desconectado',type:'server_error'}}),answer]);
  const partial=await cut.streamWithRetry(auth,params());
  assert.equal(partial.finishReason,'incomplete'); assert.equal(partial.text,'Prefijo ');
  assert.equal(cut.httpRequests.length,1,'partial requests are returned to the loop, never replayed');
  const tool=harness([data({choices:[{delta:{tool_calls:[{index:0,id:'w1',function:{name:'write_file',arguments:'{"path":"index.js","content":'}}]}}]})+data({error:{message:'socket reset',type:'server_error'}})]);
  const fragment=await tool.streamWithRetry(auth,params());
  assert.equal(fragment.finishReason,'incomplete'); assert.equal(fragment.toolCalls.length,1);
  assert.equal(tool.httpRequests.length,1);
  const quota=harness([JSON.stringify({error:'usage_limit'})],429);
  await assert.rejects(quota.streamWithRetry(auth,params()),/USAGE_LIMIT/);
  assert.equal(quota.httpRequests.length,1);
  const abort=new AbortController(), waiting=noOutput.waitRetry(30000,abort.signal);
  abort.abort(); await assert.rejects(waiting,/ABORTED/);
  console.log('PASS: temporary SSE errors reconnect, partial text/tools are retained without replay, quotas stop, Stop interrupts backoff immediately.');
})().catch(e=>{console.error(e);process.exitCode=1});
