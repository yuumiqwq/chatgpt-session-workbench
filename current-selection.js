(function(root) {
  'use strict';
  const M = typeof module !== 'undefined' && module.exports ? require('./model.js') : root.BookmarkModel;
  const W = typeof module !== 'undefined' && module.exports ? require('./work-execution.js') : root.BookmarkWorkExecution;
  function create({browser, repository, sourceEpoch, isOwnedTemporary=()=>false, now=Date.now, wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}) {
    let running = false;
    let browserEpoch = 0;
    let ignoredRemovals=new Set();
    browser.tabs.onRemoved?.addListener(id=>{if(!ignoredRemovals.has(id))browserEpoch++;});
    for (const event of [browser.tabs.onActivated,browser.tabs.onCreated,browser.tabs.onDetached,
      browser.tabs.onAttached,browser.windows?.onFocusChanged]) event?.addListener(()=>{browserEpoch++;});
    async function run(windowId, intent) {
      if (running) throw Error('同步正在进行');
      running = true;
      try {
        const window = await browser.windows.get(windowId);
        if (!window.focused || window.type !== 'normal' || window.incognito) throw Error('请选择当前会话');
        const selected = await browser.tabs.query({active:true,windowId});
        if (selected.length !== 1) throw Error('请选择当前会话');
        const tab=selected[0], link=M.normalizeURL(tab.url), epoch=sourceEpoch(tab.id), selectionEpoch=browserEpoch;
        if(link.kind!=='chatgpt')throw Error('请选择 ChatGPT 会话');
        const state=await repository.dispatch('load'), bookmark=state.state.bookmarks.find(b=>b.id===link.id);
        const departedActivity=bookmark?.activity?M.departedUnboundActivity(bookmark,await browser.tabs.query({})):null;
        if(!M.canSelectReply(bookmark,tab.id,departedActivity))throw Error('当前状态暂不可同步');
        const baseRevision=bookmark.replyState?.revision||0, baseActivity=bookmark.activity||null, requestId=crypto.randomUUID();
        if(intent && (intent.id!==link.id || intent.tabId!==tab.id || intent.baseRevision!==baseRevision || !M.sameActivity(intent.baseActivity,baseActivity)))throw Error('打开状态已变化');
        let receipt, browserDocumentId;
        const timeout = promise => {
          let timer;return Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('页面读取超时')),2500);})]).finally(()=>clearTimeout(timer));
        };
        async function authorize() {
          if(intent)await intent.guard();
          if(sourceEpoch(tab.id)!==epoch || browserEpoch!==selectionEpoch)throw Error('页面已变化');
          const live=await browser.tabs.get(tab.id), w=await browser.windows.get(windowId);
          if(live.windowId!==windowId || !live.active || live.discarded || live.frozen ||
             live.pendingUrl || !w.focused || w.type!=='normal' || M.normalizeURL(live.url).id!==link.id)throw Error('页面已变化');
          const tabs=await browser.tabs.query({});
          if(departedActivity && !M.sameActivity(departedActivity,M.departedUnboundActivity(bookmark,tabs)))throw Error('selection-source-returned');
          const matches=tabs.filter(t=>{try{return M.normalizeURL(t.pendingUrl||t.url).id===link.id;}catch{return false;}});
          for(const peer of matches)if(isOwnedTemporary(peer))ignoredRemovals.add(peer.id);
          const peers=matches.filter(t=>!isOwnedTemporary(t));
          if(peers.length!==1 || peers[0].id!==tab.id)throw Error('请仅保留一个该会话标签');
          const frames=await timeout(browser.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},injectImmediately:true,func:()=>location.href}));
          const frame=frames.find(item=>item.frameId===0);
          if(!frame?.documentId || M.normalizeURL(frame.result).id!==link.id || browserDocumentId && frame.documentId!==browserDocumentId ||
             intent && frame.documentId!==intent.browserDocumentId)throw Error('页面已变化');
          browserDocumentId=frame.documentId;
          const result=await timeout(browser.tabs.sendMessage(tab.id,{channel:'session-bookmarks-refresh',action:receipt?'selection-verify':'selection-prepare',id:link.id,requestId}));
          if (['selection-dom-changed','selection-layout-changed','selection-user-interaction'].includes(result?.selectionError)) throw Error(result.selectionError);
          if(!result || result.requestId!==requestId || result.id!==link.id || !result.documentId ||
             !Number.isSafeInteger(result.routeEpoch) || !Number.isSafeInteger(result.sequence) ||
             now()-result.sampledAt>6000 || result.sampledAt>now() || result.author!=='assistant' || result.phase!=='complete' ||
             result.messageId!=='work-'+result.turnId+'-assistant' || result.userMessageId!=='work-'+result.turnId+'-user' ||
             receipt && JSON.stringify(result)!==JSON.stringify(receipt))throw Error('当前回复尚不可同步');
          if(intent && (result.documentId!==intent.documentId || result.routeEpoch!==intent.routeEpoch))throw Error('页面已变化');
          if(intent){
            const pair={messageId:result.messageId,userMessageId:result.userMessageId,turnId:result.turnId};
            if(intent.selectedPair && Object.keys(pair).some(key=>pair[key]!==intent.selectedPair[key]))throw Error('selection-pair-changed');
            intent.selectedPair||=pair;
          }
          receipt=result;
          // Final browser identity check follows the receiver's asynchronous read.
          const finalFrames=await timeout(browser.scripting.executeScript({target:{tabId:tab.id,frameIds:[0]},injectImmediately:true,func:()=>location.href}));
          const final=finalFrames.find(item=>item.frameId===0), finalTab=await browser.tabs.get(tab.id), finalWindow=await browser.windows.get(windowId);
          if(final?.documentId!==browserDocumentId || M.normalizeURL(final.result).id!==link.id || sourceEpoch(tab.id)!==epoch || browserEpoch!==selectionEpoch ||
             finalTab.windowId!==windowId || !finalTab.active || finalTab.pendingUrl || !finalWindow.focused)throw Error('页面已变化');
          if(departedActivity && !M.sameActivity(departedActivity,M.departedUnboundActivity(bookmark,await browser.tabs.query({}))))throw Error('selection-source-returned');
        }
        await authorize();await wait(400);await authorize();
        const result=await repository.dispatch('reply-select',{id:link.id,baseRevision,baseActivity,departedActivity,receipt,sourceTabId:tab.id,browserDocumentId,
          ...(intent?{trigger:intent.trigger,intentId:intent.intentId}:{})},undefined,authorize);
        // The commit is already durable. A lost acknowledgment cannot undo an
        // explicit selection; normal subsequent collection still checks ancestry.
        for(let attempt=0;attempt<2;attempt++){
          try { await timeout(browser.tabs.sendMessage(tab.id,{channel:'session-bookmarks-refresh',action:'selection-accept',id:link.id,requestId,current:result.current}));break; } catch {}
        }
        return result;
      } finally {running=false;ignoredRemovals=new Set();}
    }
    async function refresh({id,tabId,sourceTabId,baseRevision,baseActivity,runId,guard,trigger='manual-refresh'}) {
      if(typeof guard!=='function'||!runId)return {accepted:false,reason:'refresh-intent-required'};
      const automatic=trigger==='background-reconcile';
      if(automatic && (!Number.isInteger(sourceTabId)||sourceTabId===tabId))return {accepted:false,reason:'independent-source-required'};
      const state=await repository.dispatch('load'),bookmark=state.state.bookmarks.find(b=>b.id===id);
      const departedActivity=bookmark?.activity?M.departedUnboundActivity(bookmark,await browser.tabs.query({})):null;
      if(!M.canSelectReply(bookmark,sourceTabId,departedActivity)||!M.sameActivity(bookmark?.activity,baseActivity)||
          (bookmark?.replyState?.revision||0)!==baseRevision)return {accepted:false,reason:'state-not-eligible'};
      let receipt,browserDocumentId,sourceReceipt,sourceBrowserDocumentId,preserveHead=false;
      const requestId=runId+':selection:'+crypto.randomUUID(),epoch=sourceEpoch(tabId);
      const originalEpoch=sourceEpoch(sourceTabId);
      const bounded=promise=>{let timer;return Promise.race([promise,new Promise((_,reject)=>{
        timer=setTimeout(()=>reject(Error('selection-read-timeout')),2500);
      })]).finally(()=>clearTimeout(timer));};
      async function authorize(){
        await guard(receipt);
        if(departedActivity && !M.sameActivity(departedActivity,M.departedUnboundActivity(bookmark,await browser.tabs.query({}))))throw Error('selection-source-returned');
        if(sourceEpoch(tabId)!==epoch)throw Error('selection-document-changed');
        const frames=await bounded(browser.scripting.executeScript({target:{tabId,frameIds:[0]},injectImmediately:true,func:()=>location.href}));
        const frame=frames.find(f=>f.frameId===0);
        if(!frame?.documentId||M.normalizeURL(frame.result).id!==id||browserDocumentId&&frame.documentId!==browserDocumentId)
          throw Error('selection-document-changed');
        browserDocumentId=frame.documentId;
        const current=await bounded(browser.tabs.sendMessage(tabId,{channel:'session-bookmarks-refresh',
          action:receipt?'refresh-verify':'refresh-prepare',id,requestId,temporary:true}));
        if(!current||current.selectionError)throw Error(current?.selectionError||'selection-not-ready');
        if(current.id!==id||current.requestId!==requestId||!current.documentId||!Number.isSafeInteger(current.routeEpoch)||
          !Number.isSafeInteger(current.sequence)||now()-current.sampledAt>6000||current.sampledAt>now()||
          current.author!=='assistant'||current.phase!=='complete'||current.messageId!=='work-'+current.turnId+'-assistant'||
          current.userMessageId!=='work-'+current.turnId+'-user'||receipt&&JSON.stringify(current)!==JSON.stringify(receipt))
          throw Error('selection-receipt-invalid');
        receipt=current;
        if(automatic){
          if(sourceEpoch(sourceTabId)!==originalEpoch)throw Error('selection-source-changed');
          const frames=await bounded(browser.scripting.executeScript({target:{tabId:sourceTabId,frameIds:[0]},injectImmediately:true,func:()=>location.href}));
          const frame=frames.find(f=>f.frameId===0);
          if(!frame?.documentId||frame.documentId===browserDocumentId||M.normalizeURL(frame.result).id!==id||
              sourceBrowserDocumentId&&frame.documentId!==sourceBrowserDocumentId)throw Error('selection-source-changed');
          sourceBrowserDocumentId=frame.documentId;
          const proof=await bounded(browser.tabs.sendMessage(sourceTabId,{channel:'session-bookmarks-refresh',
            action:sourceReceipt?'reconcile-source-verify':'reconcile-source-prepare',id,requestId}));
          if(!proof||proof.selectionError||proof.id!==id||proof.requestId!==requestId||!proof.documentId||proof.documentId===receipt.documentId||
              !Number.isSafeInteger(proof.routeEpoch)||!Number.isSafeInteger(proof.sequence)||now()-proof.sampledAt>6000||proof.sampledAt>now()||
              sourceReceipt&&JSON.stringify(proof)!==JSON.stringify(sourceReceipt))throw Error('selection-source-changed');
          const samePair=['author','phase','messageId','userMessageId','turnId'].every(k=>proof[k]===receipt[k]);
          if(!samePair || preserveHead || baseActivity && bookmark.replyState?.messageId===receipt.messageId && baseActivity.messageId!==receipt.messageId){
            const metadata=await bounded(browser.scripting.executeScript({target:{tabId,frameIds:[0]},world:'MAIN',
              func:id=>globalThis.__workbenchExecutionSnapshot?.read(id)||null,args:[id]}));
            const snapshot=metadata.find(f=>f.frameId===0);
            if(!baseActivity||baseActivity.messageId===receipt.messageId||!['running','unresolved'].includes(baseActivity.phase)||
                snapshot?.documentId!==browserDocumentId||snapshot.result?.route!==id||
                !W.confirmsSavedHead(snapshot.result,receipt.executionPair,bookmark.replyState,proof))throw Error('selection-source-changed');
            preserveHead=true;
          }
          sourceReceipt=proof;
        }
        await guard(receipt);
        const finalFrames=await bounded(browser.scripting.executeScript({target:{tabId,frameIds:[0]},injectImmediately:true,func:()=>location.href}));
        const final=finalFrames.find(f=>f.frameId===0);
        if(final?.documentId!==browserDocumentId||M.normalizeURL(final.result).id!==id||sourceEpoch(tabId)!==epoch||
            automatic&&sourceEpoch(sourceTabId)!==originalEpoch)
          throw Error('selection-document-changed');
        if(automatic){
          const frames=await bounded(browser.scripting.executeScript({target:{tabId:sourceTabId,frameIds:[0]},injectImmediately:true,func:()=>location.href}));
          const frame=frames.find(f=>f.frameId===0);
          if(frame?.documentId!==sourceBrowserDocumentId||M.normalizeURL(frame.result).id!==id||sourceEpoch(sourceTabId)!==originalEpoch)
            throw Error('selection-source-changed');
        }
        if(departedActivity && !M.sameActivity(departedActivity,M.departedUnboundActivity(bookmark,await browser.tabs.query({}))))throw Error('selection-source-returned');
      }
      await authorize();await wait(750);await authorize();
      const result=await repository.dispatch('reply-select',{id,baseRevision,baseActivity,departedActivity,receipt,sourceTabId,browserDocumentId,
        trigger:automatic?'background-reconcile':'manual-refresh',intentId:runId,collectorTabId:tabId},undefined,authorize);
      for(let attempt=0;attempt<2;attempt++){
        try{await bounded(browser.tabs.sendMessage(tabId,{channel:'session-bookmarks-refresh',action:'refresh-accept',id,requestId,
          temporary:true,current:result.current}));break;}catch{}
      }
      if(automatic)for(let attempt=0;attempt<2;attempt++){
        try{await bounded(browser.tabs.sendMessage(sourceTabId,{channel:'session-bookmarks-refresh',action:'reconcile-source-accept',
          id,requestId,current:result.current,preserveHead}));break;}catch{}
      }
      return result;
    }
    return {run,refresh};
  }
  const api={create};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.BookmarkCurrentSelection=api;
})(globalThis);
