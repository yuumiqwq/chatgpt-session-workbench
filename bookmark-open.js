(function(root){
  'use strict';
  const M=typeof module!=='undefined'&&module.exports?require('./model.js'):root.BookmarkModel;
  const N=typeof module!=='undefined'&&module.exports?require('./navigation.js'):root.BookmarkNavigation;
  function create({browser,repository,selection,sourceEpoch,groupCreated,ready=async()=>{},isOwnedTemporary=()=>false,now=Date.now,wait=ms=>new Promise(r=>setTimeout(r,ms))}){
    const pending=new Map(),created=new Set(),openingTabs=new Map();
    const key='sessionBookmarksOpenTrace';let writing=Promise.resolve(),buffer=[];
    const clean=row=>Object.fromEntries(Object.entries(row||{}).filter(([k,v])=>
      ['at','tabId','windowId','revision','temporaryCount'].includes(k)?Number.isSafeInteger(v):
      k==='fresh'?typeof v==='boolean':k==='id'?typeof v==='string'&&/^chatgpt:[a-f0-9-]{36}$/.test(v):
      ['stage','reason','phase'].includes(k)&&typeof v==='string'&&/^[a-z0-9-]{1,60}$/.test(v)));
    function record(id,stage,fields={}){
      writing=writing.catch(()=>{}).then(async()=>{
        const row=clean({id,stage,at:now(),...fields});
        if(['opened','selection-attempt'].includes(stage)){buffer=[...buffer,row].slice(-20);return;}
        const previous=(await browser.storage.local.get(key))[key];
        const rows=Array.isArray(previous)?previous.slice(-19).map(clean):[];
        await browser.storage.local.set({[key]:[...rows,...buffer,row].slice(-20)});buffer=[];
      });
      return writing.catch(()=>{});
    }
    async function snapshot(id){
      try {await writing.catch(()=>{});const rows=(await browser.storage.local.get(key))[key];
        return {schema:1,implementation:'selected-page-v2',events:[...(Array.isArray(rows)?rows:[]),...buffer].slice(-20).map(clean).filter(r=>!id||r.id===id)};
      }catch{return {schema:1,implementation:'selected-page-v2',reason:'storage-unavailable',events:[]};}
    }
    const navigate=N.createNavigator(browser,{exclude:isOwnedTemporary,onCreated:async(tab,url)=>{await groupCreated(tab.id,url);created.add(tab.id);}});
    async function execute(id,windowId){
      await record(id,'received',{windowId});await ready();
      const state=await repository.dispatch('load'),bookmark=state.state.bookmarks.find(b=>b.id===id&&b.kind==='chatgpt');
      if(!bookmark)throw Error('收藏已变化');
      const window=await browser.windows.get(windowId);
      if(!window.focused||window.type!=='normal'||window.incognito)throw Error('请选择收藏所在窗口');
      const ticket={nonce:crypto.randomUUID(),id,url:bookmark.url,revision:bookmark.replyState?.revision||0,activity:bookmark.activity||null,at:now()};
      const temporaryCount=(await browser.tabs.query({})).filter(t=>{try{return M.normalizeURL(t.pendingUrl||t.url).id===id&&isOwnedTemporary(t);}catch{return false;}}).length;
      const tab=await navigate(bookmark.url),fresh=created.delete(tab.id);
      await record(id,'opened',{tabId:tab.id,fresh,temporaryCount,revision:ticket.revision});
      // Navigation may reuse a page in another window. Subsequent selection and
      // cancellation checks belong to that destination, selected by this click.
      windowId=tab.windowId;
      const departedActivity=bookmark.activity?M.departedUnboundActivity(bookmark,await browser.tabs.query({})):null;
      if(!M.canSelectReply(bookmark,tab.id,departedActivity) || !bookmark.activity && (bookmark.replyState?.author!=='assistant' || bookmark.replyState.phase!=='generating')){
        await record(id,'skipped',{reason:'state-not-eligible'});
        return {opened:true,recovery:'not-eligible'};
      }
      // Clicking a saved bookmark explicitly selects the reused page too. Bind
      // that exact page (including project routes); never navigate it or infer
      // branch order from passive DOM observations. The selection transaction
      // preserves the previous state and rechecks document/revision/peers.
      if(!fresh){
        if(tab.pendingUrl || M.normalizeURL(tab.url).id!==id){await record(id,'deferred',{reason:'selection-source-changed'});return {opened:true,recovery:'deferred'};}
        ticket.url=tab.url;
      }
      openingTabs.set(id,{tabId:tab.id,windowId,url:ticket.url});
      let documentId,epoch=fresh?undefined:sourceEpoch(tab.id),contentId,routeEpoch;
      let canceled=null,checking=false,phase='waiting-page',selectionIntent=null,interactionRetries=0;
      const cancel=reason=>{canceled ||= reason;};
      const subscriptions=[];
      const listen=(event,fn)=>{if(event?.addListener){event.addListener(fn);subscriptions.push([event,fn]);}};
      listen(browser.tabs.onActivated,info=>{if(checking && (info.windowId===undefined||info.windowId===windowId) && info.tabId!==tab.id)cancel('selection-tab-changed');});
      listen(browser.windows.onFocusChanged,id=>{if(checking && id!==windowId)cancel('selection-focus-changed');});
      for(const event of [browser.tabs.onRemoved,browser.tabs.onDetached])listen(event,id=>{if(id===tab.id)cancel('selection-tab-removed-or-moved');});
      listen(browser.tabs.onUpdated,(id,changes)=>{if(id!==tab.id)return;
        if(changes.url && changes.url!==ticket.url)cancel('selection-url-changed');
        if(documentId && changes.status==='loading')cancel('selection-document-loading');
      });
      const bounded=promise=>{let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('read-timeout')),2500);})]).finally(()=>clearTimeout(timer));};
      async function guard(waitForFocus=false){
        if(canceled)throw Error(canceled);
        if(now()-ticket.at>30000)throw Error('intent-expired');
        const live=await browser.tabs.get(tab.id),w=await browser.windows.get(windowId);
        if(live.windowId!==windowId||w.type!=='normal'||live.frozen||live.discarded||
          (live.pendingUrl||live.url)!==ticket.url || epoch!==undefined&&sourceEpoch(tab.id)!==epoch)throw Error('intent-invalidated');
        if(!live.active||!w.focused){if(waitForFocus)return false;throw Error('selection-not-foreground');}
        return true;
      }
      // The original trusted click may wait for initial navigation/focus. Once a
      // receiver read begins, activation races cancel it; a bound document never
      // survives a reload. No navigation or focus change is performed by this loop.
      try {for(let attempt=0;attempt<60;attempt++){
        try{
          if(!await guard(true)){phase='waiting-foreground';await wait(500);continue;}
          const live=await browser.tabs.get(tab.id);phase='waiting-page';
          if(live.pendingUrl){await wait(500);continue;}
          const frames=await bounded(browser.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},injectImmediately:true,func:()=>location.href}));
          const frame=frames.find(f=>f.frameId===0);
          if(!frame?.documentId||frame.result!==ticket.url||documentId&&documentId!==frame.documentId)throw Error('document-changed');
          documentId=frame.documentId;epoch??=sourceEpoch(tab.id);
          let status;checking=true;phase='reading-receiver';
          try{status=await bounded(browser.tabs.sendMessage(tab.id,{channel:'session-bookmarks-refresh',action:'selection-state',id,requestId:ticket.nonce}));}
          catch(error){if(/receiving end does not exist|could not establish connection/i.test(error.message)){checking=false;if(['selection-tab-changed','selection-focus-changed'].includes(canceled))canceled=null;await wait(500);continue;}throw error;}
          if(!status||status.id!==id||status.requestId!==ticket.nonce||!Number.isSafeInteger(status.routeEpoch)||status.routeEpoch<1||fresh&&status.routeEpoch!==1||status.blocked||fresh&&status.interacted||
            contentId&&status.documentId!==contentId||routeEpoch!==undefined&&status.routeEpoch!==routeEpoch)throw Error('page-not-eligible');
          contentId=status.documentId;routeEpoch=status.routeEpoch;
          if(!contentId)throw Error('missing-document');
          if(!status.eligible){if(canceled)throw Error(canceled);checking=false;phase=status.readyState==='loading'?'waiting-document':'waiting-reply';await wait(500);continue;}
          await guard();
          phase='verifying-selection';await record(id,'selection-attempt',{tabId:tab.id});
          selectionIntent||={id,tabId:tab.id,baseRevision:ticket.revision,baseActivity:ticket.activity,browserDocumentId:documentId,
            documentId:contentId,routeEpoch,guard,trigger:'bookmark-open',intentId:ticket.nonce};
          const result=await selection.run(windowId,selectionIntent);
          await record(id,result.accepted?'accepted':'unchanged',{tabId:tab.id});
          return {opened:true,recovery:result.accepted?'accepted':'unchanged'};
        }catch(error){
          // A scroll or click can invalidate the first receipt without changing
          // the chosen reply. Start a new transaction under the same click intent;
          // it retains the original pair, document, revision and focus guards.
          if(error.message==='selection-user-interaction' && !canceled && interactionRetries<3 && now()-ticket.at<28000){
            interactionRetries++;await record(id,'retrying',{phase,reason:error.message});await wait(400);continue;
          }
          await record(id,'deferred',{phase,reason:/^[a-z-]{1,60}$/.test(error.message)?error.message:
          ({'请仅保留一个该会话标签':'duplicate-user-tabs','页面已变化':'selection-source-changed','当前回复尚不可同步':'selection-receipt-invalid',
            '打开状态已变化':'selection-revision-changed','页面读取超时':'selection-read-timeout','当前状态暂不可同步':'selection-state-ineligible'})[error.message]||'selection-rejected'});return {opened:true,recovery:'deferred'};}
      }
      await record(id,'expired',{phase,reason:'initial-render-timeout'});
      return {opened:true,recovery:'expired'};
      } finally {for(const [event,fn] of subscriptions)event.removeListener?.(fn);}
    }
    function open(id,windowId){
      if(!pending.has(id)){const task=execute(id,windowId).catch(async error=>{await record(id,'failed',{reason:'open-failed'});throw error;}).finally(()=>{pending.delete(id);openingTabs.delete(id);});pending.set(id,task);}
      const task=pending.get(id),opening=openingTabs.get(id);
      if(!opening||opening.windowId!==windowId)return task;
      // Only another explicit panel click may bring its own pending fresh tab
      // forward. The polling loop never activates tabs or focuses windows.
      return (async()=>{
        try {
          const live=await browser.tabs.get(opening.tabId),window=await browser.windows.get(windowId);
          if(live.windowId===windowId&&(live.pendingUrl||live.url)===opening.url&&window.type==='normal'&&!window.incognito){
            if(!live.active)await browser.tabs.update(live.id,{active:true});
            if(!window.focused)await browser.windows.update(windowId,{focused:true});
          }
        }catch{}return task;
      })();
    }
    return {open,snapshot};
  }
  const api={create};if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.BookmarkOpenRecovery=api;
})(globalThis);
