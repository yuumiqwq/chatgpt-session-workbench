// Observe the page's own Work history response; never initiate an API request.
(function(root){
  'use strict';
  if(root.top!==root||root.__workbenchExecutionSnapshot||typeof root.fetch!=='function')return;
  const W=root.BookmarkWorkExecution,P=root.BookmarkNetworkMetadata;
  const original=root.fetch,views=new Map(),requests=new Map();let sequence=0,active=0;
  const route=()=>/^\/(?:g\/[a-zA-Z0-9_-]+\/)?c\/([0-9a-f-]{36})\/?$/i.exec(root.location.pathname)?.[1]?.toLowerCase();
  const read=id=>id==='chatgpt:'+route()?views.get(id)||null:null;
  function readLatest(id){
    const view=read(id);
    return view && view.sequence===requests.get(id)?.order ? view : null;
  }
  Object.defineProperty(root,'__workbenchExecutionSnapshot',{value:Object.freeze({read,readLatest,
    latestRequestAt:id=>id==='chatgpt:'+route()?requests.get(id)?.at:null,hasRequest:id=>id==='chatgpt:'+route() && requests.has(id)})});
  async function capture(response,id,request){
    if(!response.ok||!response.headers.get('content-type')?.includes('application/json')||active>=2)return;
    const maximum=8*1024*1024;
    if(Number(response.headers.get('content-length'))>maximum)return;
    let reader,timer;active++;
    try{
      reader=response.clone().body.getReader();const decoder=new TextDecoder();let text='',size=0,expired=false;
      const timeout=new Promise((_,reject)=>{timer=setTimeout(()=>{expired=true;reject(Error('snapshot-timeout'));},8000);});
      while(!expired){
        const chunk=await Promise.race([reader.read(),timeout]);if(chunk.done)break;
        size+=chunk.value.byteLength;if(size>maximum)throw Error('snapshot-budget');text+=decoder.decode(chunk.value,{stream:true});
      }
      text+=decoder.decode();
      const view=W.snapshot(P.projectJSON(text,W.SHAPE,{maxItems:4096,maxTokens:500000}),id);
      if(view&&route()===id&&request.order>=(views.get(view.route)?.sequence||0)){
        const last=view.messages.at(-1);
        const inProgressRequestedAt=last.publicAnswer && request.priorId===last.id && request.priorExchange===last.exchange && request.inProgressAt;
        view.messages.forEach(Object.freeze);
        Object.freeze(view.messages);
        views.set(view.route,Object.freeze({...view,sequence:request.order,requestedAt:request.at,
          ...(inProgressRequestedAt?{inProgressRequestedAt}:{})}));
        while(views.size>4)views.delete(views.keys().next().value);
        root.postMessage({channel:'session-bookmarks-work-execution',route:view.route},root.location.origin);
      }
    }catch{}finally{clearTimeout(timer);if(reader)try{void reader.cancel().catch(()=>{});}catch{}active--;}
  }
  root.fetch=function(...args){
    const result=Reflect.apply(original,this,args);
    try{
      const input=args[0],init=args[1],raw=typeof input==='string'?input:input instanceof URL?input.href:input instanceof Request?input.url:null;
      // Do not evaluate option getters a second time or inspect authorization headers.
      const method=init&&Object.getOwnPropertyDescriptor(init,'method');
      if(method&&!Object.hasOwn(method,'value'))return result;
      const verb=method?.value||(input instanceof Request?input.method:'GET');
      if(typeof verb!=='string'||verb.toUpperCase()!=='GET'||!raw)return result;
      const url=new URL(raw,root.location.origin),match=/^\/backend-api\/conversations\/([0-9a-f-]{36})$/i.exec(url.pathname);
      if(url.origin!==root.location.origin||!match||match[1].toLowerCase()!==route()||
          [...url.searchParams.keys()].some(key=>!['num_turns','include_has_versions'].includes(key)))return result;
      const id=match[1].toLowerCase(),key='chatgpt:'+id,previous=readLatest(key);
      // An outstanding or failed newer request supersedes the old response
      // for live completion. The last successful read still serves DOM pairing.
      const prior=previous?.messages.at(-1);
      const request={order:++sequence,at:Date.now(),priorId:prior?.id,priorExchange:prior?.exchange,
        inProgressAt:prior?.inProgress?previous.requestedAt:previous?.inProgressRequestedAt};
      requests.delete(key);requests.set(key,request);
      while(requests.size>4)requests.delete(requests.keys().next().value);
      void result.then(response=>capture(response,id,request),()=>{}).catch(()=>{});
    }catch{}
    return result;
  };
})(globalThis);
