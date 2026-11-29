(function(root){
  'use strict';
  const KEY='sessionBookmarksCollectionLeases';
  const M=typeof module!=='undefined'&&module.exports?require('./model.js'):root.BookmarkModel;
  const pageId=tab=>{try{const p=M.normalizeURL(tab.pendingUrl||tab.url);return p.kind==='chatgpt'?p.id:null;}catch{return null;}};

  // Web Locks are an explicit browser freezing exemption. The shared lock has
  // no polling loop and belongs only to a document collecting a saved chat.
  function createPageLease({locks,name,Abort=globalThis.AbortController,alive=()=>true,ttlMs=180000}){
    let current=null,status='idle',timer;
    const supported=typeof locks?.request==='function'&&typeof Abort==='function';
    function set(enabled){
      if(!enabled||!alive()){
        clearTimeout(timer);timer=null;
        const previous=current;current=null;status='idle';
        if(previous){previous.abort.abort();previous.release?.();}
        return;
      }
      if(!supported)return;
      clearTimeout(timer);timer=setTimeout(()=>set(false),ttlMs);
      if(current)return;
      const ticket={abort:new Abort(),release:null};current=ticket;status='pending';
      try{
        Promise.resolve(locks.request(name,{mode:'shared',signal:ticket.abort.signal},()=>{
          if(current!==ticket)return;
          status='held';return new Promise(resolve=>{ticket.release=resolve;});
        })).catch(()=>{if(current===ticket)status='unavailable';}).finally(()=>{
          if(current===ticket){current=null;if(status!=='unavailable')status='idle';}
        });
      }catch{current=null;status='unavailable';}
    }
    return {set,snapshot:()=>({supported,status})};
  }

  // Session storage survives worker eviction but not browser-session tab-ID
  // reuse. Only flags changed from true to false by this service are restored.
  function createService({browser,repository}){
    let loaded,running,revision=0;
    const leases=new Map();
    async function load(){
      if(!loaded)loaded=(async()=>{
        const data=(await browser.storage.session?.get?.(KEY))?.[KEY];
        for(const item of Array.isArray(data)?data:[])if(Number.isInteger(item?.tabId)&&item.previous===true)leases.set(item.tabId,{tabId:item.tabId,previous:true});
      })().catch(error=>{loaded=null;throw error;});
      await loaded;
    }
    const save=()=>browser.storage.session.set({[KEY]:[...leases.values()]});
    async function cycle(token){
      await load();
      const [{state},tabs]=await Promise.all([repository.dispatch('load',{activeOnly:true}),browser.tabs.query({})]);
      const ids=new Set(state.bookmarks.filter(b=>b.kind==='chatgpt').map(b=>b.id));
      const eligible=t=>t&&!t.incognito&&ids.has(pageId(t));
      const live=new Set(tabs.map(t=>t.id));
      let changed=false;
      for(const id of leases.keys())if(!live.has(id)){leases.delete(id);changed=true;}
      if(changed)await save();
      const candidates=tabs.filter(t=>eligible(t)?t.autoDiscardable===true:leases.has(t.id));
      for(const candidate of candidates){
        if(token!==revision)return;
        let tab;
        try{tab=await browser.tabs.get(candidate.id);}catch{continue;}
        if(token!==revision)return;
        if(eligible(tab)){
          if(tab.autoDiscardable!==true)continue;
          leases.set(tab.id,{tabId:tab.id,previous:true});await save();
          if(token!==revision)return;
          tab=await browser.tabs.get(tab.id).catch(()=>null);
          if(token!==revision)return;
          if(!eligible(tab)||tab.autoDiscardable!==true)continue;
          try{await browser.tabs.update(tab.id,{autoDiscardable:false});}catch{/* Retry on the next event or alarm. */}
        }else if(leases.has(tab.id)){
          if(tab.autoDiscardable===false){
            try{await browser.tabs.update(tab.id,{autoDiscardable:true});}catch{continue;}
          }
          leases.delete(tab.id);await save();
        }
      }
    }
    function sync(){
      revision++;
      if(running)return running;
      if(!browser.tabs?.query||!browser.tabs?.update||!browser.storage.session?.set)return Promise.resolve();
      running=(async()=>{let token;do{token=revision;await cycle(token);}while(token!==revision);})().finally(()=>{running=null;});
      return running;
    }
    return {sync,snapshot:async()=>{await load();return [...leases.values()];}};
  }
  const api={KEY,createPageLease,createService};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.BookmarkCollectionLifecycle=api;
})(globalThis);
