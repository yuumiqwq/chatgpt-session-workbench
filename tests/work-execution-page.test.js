'use strict';
const test=require('node:test'),assert=require('node:assert/strict'),vm=require('node:vm'),fs=require('node:fs'),path=require('node:path');
const W=require('../work-execution.js'),P=require('../network-metadata.js'),{uuid}=require('./chatgpt-fixture.cjs');
const source=fs.readFileSync(path.join(__dirname,'../work-execution-page.js'),'utf8');
const route='chatgpt:'+uuid(1),url='https://chatgpt.com/backend-api/conversations/'+uuid(1)+'?num_turns=10&include_has_versions=true';
const payload={conversation_id:uuid(1),current_node:uuid(3),page_info:{end_cursor:uuid(3),has_next_page:false},messages:[{id:uuid(3),author:{role:'assistant'},status:'finished_successfully',end_turn:true,
  metadata:{parent_id:uuid(2),turn_exchange_id:uuid(9)},content:{parts:['NEVER_EMIT_CONTENT']}}]};
const tick=()=>new Promise(resolve=>setTimeout(resolve,2));
async function until(read){for(let i=0;i<300;i++){const value=read();if(value)return value;await tick();}assert.fail('snapshot timeout');}
function harness(fetch){
  const notifications=[],context=vm.createContext({fetch,URL,Request,TextDecoder,setTimeout,clearTimeout,
    BookmarkWorkExecution:W,BookmarkNetworkMetadata:P,location:{origin:'https://chatgpt.com',pathname:'/c/'+uuid(1)},postMessage:m=>notifications.push(m)});
  context.top=context;vm.runInContext(source,context);
  return {context,notifications,read:()=>context.__workbenchExecutionSnapshot.read(route)};
}
test('page observer preserves native call, promise and response while exporting only metadata',async()=>{
  const calls=[],response=Response.json(payload),promise=Promise.resolve(response),receiver={};
  const h=harness(function(...args){calls.push({self:this,args});return promise;});const init={method:'GET'};
  assert.equal(h.context.fetch.call(receiver,url,init),promise);assert.equal(await promise,response);
  const result=await until(h.read);assert.equal(calls.length,1);assert.equal(calls[0].self,receiver);assert.deepEqual(calls[0].args,[url,init]);
  assert.ok(!JSON.stringify(result).includes('NEVER_EMIT_CONTENT'));assert.equal(h.notifications.length,1);
  assert.deepEqual(await response.json(),payload);
});
for(const [name,request,init] of [
  ['foreign host',url.replace('chatgpt.com','example.com')],['foreign chat',url.replace(uuid(1),uuid(2))],
  ['history pagination',url+'&before='+uuid(2)],['unrelated endpoint','https://chatgpt.com/backend-api/accounts/check'],
  ['post',url,{method:'POST'}]
])test('page observer ignores '+name,async()=>{
  let clones=0;const response=Response.json(payload);response.clone=()=>{clones++;throw Error();};
  const h=harness(()=>Promise.resolve(response));await h.context.fetch(request,init);await tick();assert.equal(clones,0);assert.equal(h.read(),null);
});
test('observer never re-evaluates a method accessor',async()=>{
  let reads=0;const h=harness((url,init)=>{void init.method;return Promise.resolve(Response.json(payload));});
  await h.context.fetch(url,{get method(){reads++;return 'GET';}});await tick();assert.equal(reads,1);assert.equal(h.read(),null);
});
test('older parallel response cannot overwrite the latest snapshot',async()=>{
  let resolveOld,resolveNew,calls=0;const old=new Promise(r=>{resolveOld=r;}),fresh=new Promise(r=>{resolveNew=r;});
  const h=harness(()=>calls++===0?old:fresh);h.context.fetch(url);h.context.fetch(url);
  resolveNew(Response.json({...payload,current_node:uuid(4),page_info:{end_cursor:uuid(4),has_next_page:false},messages:[{...payload.messages[0],id:uuid(4)}]}));await until(h.read);
  resolveOld(Response.json(payload));await tick();await tick();assert.equal(h.read().current,uuid(4));
});
test('navigation during response capture discards the old route',async()=>{
  let resolve;const h=harness(()=>new Promise(r=>{resolve=r;}));h.context.fetch(url);h.context.location.pathname='/c/'+uuid(2);
  resolve(Response.json(payload));await tick();await tick();assert.equal(h.read(),null);assert.equal(h.notifications.length,0);
});

test('project conversation route captures the same history response',async()=>{
 const h=harness(()=>Promise.resolve(Response.json(payload)));
 h.context.location.pathname='/g/g-p-course-final/c/'+uuid(1);
 await h.context.fetch(url);const result=await until(h.read);assert.equal(result.route,route);assert.equal(result.current,uuid(3));
});
test('malformed JSON and advertised oversized response never supply a snapshot',async()=>{
  for(const response of [new Response('{',{headers:{'content-type':'application/json'}}),new Response('{}',{headers:{'content-type':'application/json','content-length':'99999999'}})]){
    const h=harness(()=>Promise.resolve(response));await h.context.fetch(url);await tick();await tick();assert.equal(h.read(),null);
  }
});

test('live completion uses only the most recent request, even when a newer read fails',async()=>{
  const pending=[],h=harness(()=>new Promise((resolve,reject)=>pending.push({resolve,reject})));
  const latest=()=>h.context.__workbenchExecutionSnapshot.readLatest(route);
  h.context.fetch(url);pending[0].resolve(Response.json(payload));await until(latest);
  const first=latest();assert.ok(first.requestedAt>0);
  h.context.fetch(url);assert.equal(latest(),null);assert.equal(h.read(),first);
  h.context.fetch(url);pending[1].resolve(Response.json(payload));await until(()=>h.read()?.sequence===2);
  assert.equal(latest(),null);pending[2].resolve(new Response(null,{status:503}));await tick();assert.equal(latest(),null);
  h.context.fetch(url);pending[3].reject(Error('offline'));await tick();assert.equal(latest(),null);
  h.context.fetch(url);pending[4].resolve(Response.json(payload));await until(latest);assert.equal(latest().sequence,5);
});

test('a public final retains a witnessed in-progress read only for the same message and exchange',async()=>{
  let data;
  const h=harness(()=>Promise.resolve(Response.json(data)));
  const read=async(m,seq)=>{
    data={...payload,current_node:m.id,page_info:{end_cursor:m.id,has_next_page:false},messages:[m]};
    await h.context.fetch(url);await until(()=>h.read()?.sequence===seq);return h.read();
  };
  const final={...payload.messages[0],channel:'final',recipient:'all',content:{content_type:'text',parts:['private final text']}};
  const first=await read({...final,status:'in_progress',end_turn:false},1);
  assert.equal((await read(final,2)).inProgressRequestedAt,first.requestedAt);
  assert.equal((await read(final,3)).inProgressRequestedAt,first.requestedAt);
  assert.equal((await read({...final,id:uuid(4)},4)).inProgressRequestedAt,undefined);
  await read({...final,status:'in_progress',end_turn:false},5);
  assert.equal((await read({...final,metadata:{turn_exchange_id:uuid(8)}},6)).inProgressRequestedAt,undefined);
  assert.ok(!JSON.stringify(h.read()).includes('private final text'));
});
