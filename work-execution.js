(function(root){
  'use strict';
  const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
  const uuid=value=>typeof value==='string'&&UUID.test(value)?value.toLowerCase():null;
  const SHAPE={conversation_id:true,current_node:true,page_info:{end_cursor:true,has_next_page:true},messages:{'*':{id:true,author:{role:true},status:true,end_turn:true,
    create_time:true,channel:true,recipient:true,content:{content_type:true,parts:'has-text-part'},metadata:{parent_id:true,turn_exchange_id:true,working_turn_id:true,is_visually_hidden_from_conversation:true}}}};
  function snapshot(data,conversationId){
    const current=uuid(data?.current_node);
    if(!uuid(conversationId)||uuid(data?.conversation_id)!==conversationId||!current||
        !Array.isArray(data.messages)||!data.messages.length||data.messages.length>4096||data.page_info?.has_next_page!==false||
        uuid(data.page_info.end_cursor)!==current||uuid(data.messages.at(-1)?.id)!==current)return null;
    const seen=new Set(),messages=[];
    for(const m of data.messages){
      const id=uuid(m?.id),parent=uuid(m?.metadata?.parent_id),exchange=uuid(m?.metadata?.turn_exchange_id),working=uuid(m?.metadata?.working_turn_id);
      if(!id||seen.has(id))return null;
      const currentAssistant=id===current&&m.author?.role==='assistant';
      const publicAnswer=currentAssistant&&m.status==='finished_successfully'&&m.end_turn===true&&
        m.recipient==='all'&&(m.channel==null||m.channel==='final')&&m.metadata?.is_visually_hidden_from_conversation!==true&&
        ['text','multimodal_text'].includes(m.content?.content_type)&&m.content.parts===true;
      const createdAt=typeof m.create_time==='number'?Math.floor(m.create_time*1000):null;
      seen.add(id);messages.push({id,parent,exchange,working,role:['user','assistant','tool','system'].includes(m.author?.role)?m.author.role:null,
        complete:m.status==='finished_successfully'&&m.end_turn===true,
        ...(m.author?.role==='user'&&Number.isSafeInteger(createdAt)&&createdAt>0?{userCreatedAt:createdAt}:{}),
        ...(currentAssistant&&m.status==='in_progress'?{inProgress:true}:{}),
        ...(publicAnswer?{publicAnswer:true,...(Number.isSafeInteger(createdAt)&&createdAt>0?{answerCreatedAt:createdAt}:{})}:{})});
    }
    return {route:'chatgpt:'+conversationId,current,latestPage:true,messages};
  }
  function normalize(value){
    if(value?.adapter!=='work-execution-v1'||!/^chatgpt:[0-9a-f-]{36}$/.test(value.route||'')||!uuid(value.turnId)||
        !uuid(value.messageId)||!uuid(value.exchangeId)||!/^work-[0-9a-f-]{36}-user$/.test(value.userMessageId||''))return null;
    if(!uuid(value.userMessageId.slice(5,-5))||value.userMessageId==='work-'+value.turnId+'-user'||
        value.workingId!=null&&!uuid(value.workingId))return null;
    return {adapter:'work-execution-v1',route:value.route,turnId:value.turnId,messageId:value.messageId,
      userMessageId:value.userMessageId,exchangeId:value.exchangeId,...(value.workingId?{workingId:value.workingId}:{})};
  }
  function matches(proof,pair){
    return !!normalize(proof)&&pair?.phase==='complete'&&pair.author==='assistant'&&pair.turnId===proof.turnId&&
      pair.messageId==='work-'+proof.turnId+'-assistant'&&pair.userMessageId==='work-'+proof.turnId+'-user'&&
      [proof.turnId,proof.userMessageId.slice(5,-5)].includes(pair.realUserMessageId)&&pair.realMessageId===proof.messageId;
  }
  function executionAssociation(view,pair,userMessageId,terminal=true){
    const user=typeof userMessageId==='string'&&/^work-[0-9a-f-]{36}-user$/.test(userMessageId)?uuid(userMessageId.slice(5,-5)):null;
    if(view?.latestPage!==true||!Array.isArray(view.messages)||view.messages.length>4096||!user||!uuid(pair?.turnId)||user===pair.turnId)return null;
    const nodes=new Map(view.messages.map(m=>[m.id,m]));
    if(nodes.size!==view.messages.length)return null;
    const final=nodes.get(view.current),a=nodes.get(pair.turnId),b=nodes.get(user);
    if(!final || (terminal ? !final.complete||final.role!=='assistant'||final.id!==pair.realMessageId : !['assistant','tool'].includes(final.role)) ||
        a?.role!=='user'||b?.role!=='user'||
        !final.exchange||b.exchange!==final.exchange)return null;
    // An in-flight follow-up can start another exchange within the original
    // rendered working turn. All retained members must carry that explicit
    // working identity, and the saved user's suffix must own the final exchange.
    const working=uuid(final.working),grouped=working&&working!==final.exchange&&a.exchange===working&&a.working===working;
    if(!grouped&&(a.exchange!==final.exchange||[a,b,final].some(m=>m.working&&m.working!==final.exchange)))return null;
    const positions=new Map(view.messages.map((m,i)=>[m.id,i])),start=positions.get(a.id),last=positions.get(final.id);
    if(!(start<positions.get(b.id)&&positions.get(b.id)<last)||last!==view.messages.length-1)return null;
    const execution=view.messages.slice(start);
    // Work's latest-page response omits intermediate tool nodes. Its current
    // node and terminal page cursor establish the displayed branch; every
    // retained member of this ordered execution must agree on its identity.
    // Validate known parent edges, without inventing the omitted nodes.
    if(execution.filter(m=>m.role==='user').at(-1)?.id!==user||execution.some(m=>
        !['user','assistant','tool'].includes(m.role)||
        (grouped ? m.working!==working||!uuid(m.exchange)||positions.get(m.id)>=positions.get(b.id)&&m.exchange!==final.exchange :
          m.exchange!==final.exchange||m.working&&m.working!==final.exchange)||
        positions.has(m.parent)&&(positions.get(m.parent)>=positions.get(m.id)||m.id!==a.id&&positions.get(m.parent)<start)))return null;
    const proof=normalize({adapter:'work-execution-v1',route:view.route,turnId:a.id,messageId:final.id,userMessageId,exchangeId:final.exchange,
      ...(grouped?{workingId:working}:{})});
    return !terminal||matches(proof,pair)?proof:null;
  }
  function completion(view,pair,userMessageId){return executionAssociation(view,pair,userMessageId);}
  function permission(view,turnId,userMessageId){return executionAssociation(view,{turnId},userMessageId,false);}
  // A freshly loaded independent page can verify the already accepted final
  // reply even when the source is scrolled to an older virtualized turn.
  // This only removes an obsolete activity overlay; it never chooses a new head.
  function confirmsSavedHead(view,pair,saved,source){
    if(view?.latestPage!==true||!Array.isArray(view.messages)||view.messages.length>4096||!pair||!source||saved?.author!=='assistant'||saved.phase!=='complete'||
        pair.author!=='assistant'||pair.phase!=='complete'||source.author!=='assistant'||source.phase!=='complete'||
        pair.messageId!==saved.messageId||pair.userMessageId!==saved.userMessageId||pair.realUserMessageId!==pair.turnId||
        pair.messageId!=='work-'+pair.turnId+'-assistant'||pair.userMessageId!=='work-'+pair.turnId+'-user'||
        source.messageId!=='work-'+source.turnId+'-assistant'||source.userMessageId!=='work-'+source.turnId+'-user')return false;
    const nodes=new Map(view.messages.map(m=>[m.id,m]));
    const final=nodes.get(view.current),user=nodes.get(pair.turnId),prior=nodes.get(source.turnId);
    if(nodes.size!==view.messages.length||!final?.complete||final.role!=='assistant'||view.messages.at(-1)!==final||
        final.id!==pair.realMessageId||user?.role!=='user'||prior?.role!=='user'||!final.exchange||user.exchange!==final.exchange)return false;
    const first=view.messages.indexOf(user),older=view.messages.indexOf(prior),positions=new Map(view.messages.map((m,i)=>[m.id,i]));
    if(first<0||older<0||older>first||view.messages.slice(first).some(m=>
        !['user','assistant','tool'].includes(m.role)||m.exchange!==final.exchange||m.working&&m.working!==final.exchange||
        positions.has(m.parent)&&(positions.get(m.parent)>=positions.get(m.id)||m.id!==user.id&&positions.get(m.parent)<first))||
        view.messages.slice(first).filter(m=>m.role==='user').length!==1)return false;
    return true;
  }
  // Work may render only the turn key, without indexing either message in the DOM.
  // The latest public answer and the single user of its execution can still identify that turn.
  function terminalTurn(view, turnId) {
    if (!uuid(turnId) || view?.latestPage !== true || !Array.isArray(view.messages) ||
        !view.messages.length || view.messages.length > 4096) return null;
    const answer = view.messages.at(-1);
    if (!uuid(answer?.id) || answer.id !== view.current || answer.role !== 'assistant' || !answer.complete ||
        !answer.publicAnswer || !uuid(answer.exchange)) return null;
    const members = view.messages.filter(m => m.exchange === answer.exchange);
    const anchor = members[0];
    if (anchor?.role !== 'user' || anchor.id !== turnId || members.filter(m => m.role === 'user').length !== 1) return null;
    const start = view.messages.indexOf(anchor), positions = new Map(view.messages.map((m,i) => [m.id,i]));
    if (positions.size !== view.messages.length || view.messages.slice(start).some((m,i) =>
      !['user','assistant','tool'].includes(m.role) || m.exchange !== answer.exchange || m.working && m.working !== answer.exchange ||
      positions.has(m.parent) && (positions.get(m.parent) >= start+i || i>0 && positions.get(m.parent) < start))) return null;
    return answer.id;
  }
  function boundCompletion(snapshot, route, history, activity, runningSince, now, earlierTurns = []) {
    const {view, rendered, pending, requestedAt} = snapshot;
    if (history?.author!=='assistant' || history.phase!=='generating' || rendered?.state==='busy' ||
        activity?.phase!=='unresolved' || !activity.messageId || !Number.isSafeInteger(history.observedAt) ||
        !Number.isSafeInteger(runningSince) || runningSince<=0) return null;
    const floor=Math.max(history.observedAt,runningSince);
    const user=uuid(/^work-(.+)-user$/.exec(history.userMessageId||'')?.[1]);
    if (!user) return null;
    const renderId='work-'+user+'-assistant';
    const belongs=answer=>uuid(answer) && [renderId,answer].includes(history.messageId) && [renderId,answer].includes(activity.messageId) &&
      !history.retiredMessageIds?.some(id=>[user,history.userMessageId,renderId,answer].includes(id));
    const recent=at=>Number.isSafeInteger(at) && at>=floor && at<=now;
    const renderedFinal=rendered?.state==='complete' && rendered.route===route && rendered.turnId===user && belongs(rendered.answer) &&
      uuid(rendered.exchange) && recent(rendered.completedAt) && earlierTurns.every((id,i)=>rendered.earlierTurns?.[i]===id);
    let serverAnswer=null;
    if (view?.route===route && Number.isSafeInteger(view.sequence) && view.sequence>0 && recent(view.requestedAt)) {
      serverAnswer=terminalTurn(view,user);
      if (serverAnswer && belongs(serverAnswer)) {
        const answer=view.messages.at(-1);
        if (renderedFinal && (serverAnswer!==rendered.answer || answer.exchange!==rendered.exchange)) return null;
        const start=view.messages.findIndex(m=>m.id===user);
        const prior=new Set(view.messages.slice(0,start).filter(m=>m.role==='user').map(m=>m.id));
        // A history page can confirm the reply on its own if it also contains
        // the preceding viewport turns. Short pages can corroborate a render
        // that already verified those turns in the committed transcript.
        if (earlierTurns.every(id=>prior.has(id)) && (recent(answer.answerCreatedAt) || recent(view.inProgressRequestedAt)))
          return {answer:serverAnswer,exchange:answer.exchange,sequence:view.sequence,source:'history'};
      }
    }
    if (!renderedFinal) return null;
    // A request begun after this render can describe a new execution. Wait
    // for its matching final before accepting the older page state.
    if (pending && !Number.isSafeInteger(requestedAt) ||
        requestedAt>=rendered.completedAt && serverAnswer!==rendered.answer) return null;
    return {answer:rendered.answer,completedAt:rendered.completedAt,exchange:rendered.exchange,source:'rendered-turn'};
  }
  function boundAnswer(view,...args) { return boundCompletion({view},...args)?.answer || null; }
  function reloadedBoundTurn(history, activity, tabId, documentId) {
    const turn = uuid(/^work-(.+)-user$/.exec(history?.userMessageId || '')?.[1]);
    if (!turn || history.author !== 'assistant' || history.phase !== 'generating' ||
        history.messageId !== `work-${turn}-assistant` || activity?.phase !== 'unresolved' ||
        activity.permissionToken || activity.messageId !== history.messageId || activity.baseReplyRevision !== history.revision ||
        activity.source?.tabId !== tabId || !documentId || activity.source.documentId === documentId ||
        history.retiredMessageIds?.some(id => [turn, history.messageId, history.userMessageId].includes(id))) return null;
    return turn;
  }
  function reloadedBoundCompletion(snapshot, route, turn, history, floor, now) {
    const {view, rendered} = snapshot;
    if (rendered?.state === 'busy' || view?.route !== route ||
        !Number.isSafeInteger(view.sequence) || view.sequence < 1 ||
        !Number.isSafeInteger(view.requestedAt) || view.requestedAt < floor || view.requestedAt > now) return null;
    const answer = terminalTurn(view, turn);
    if (!answer || history.retiredMessageIds?.includes(answer) ||
        rendered?.state === 'complete' && (rendered.answer !== answer || rendered.exchange !== view.messages.at(-1).exchange)) return null;
    return {answer, sequence:view.sequence, source:'history'};
  }
  const api={SHAPE,snapshot,normalize,matches,completion,permission,confirmsSavedHead,boundAnswer,boundCompletion,terminalTurn,
    reloadedBoundTurn,reloadedBoundCompletion};
  if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.BookmarkWorkExecution=api;
})(globalThis);
