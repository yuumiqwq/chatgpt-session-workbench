'use strict';
const test = require('node:test'), assert = require('node:assert/strict'), vm = require('node:vm');
const W = require('../work-execution.js'), readWorkViewport = require('../work-rendered-turn.js');
const {fixture,uuid} = require('./chatgpt-fixture.cjs');
const route = 'chatgpt:'+uuid(60), bound = uuid(3), prior = [uuid(1),uuid(2)], answer = uuid(103), exchange = uuid(203);
const history = {author:'assistant',phase:'generating',messageId:'work-'+bound+'-assistant',userMessageId:'work-'+bound+'-user',observedAt:100};
const activity = {phase:'unresolved',messageId:history.messageId};
const rendered = {state:'complete',route,turnId:bound,answer,exchange,completedAt:140,earlierTurns:prior};
function response(at) {
  return {route,latestPage:true,sequence:3,requestedAt:at,current:answer,messages:[
    ...prior.map(id=>({id,role:'user',exchange:uuid(20)})),{id:bound,role:'user',exchange},
    {id:answer,role:'assistant',complete:true,publicAnswer:true,exchange,parent:bound,answerCreatedAt:135}]};
}
const confirm = (s,h=history,a=activity,old=prior) => W.boundCompletion(s,route,h,a,110,170,old);
test('retained history is usable only when its mounted turns precede the submitted turn',()=>{
  const view=response(149);
  assert.equal(confirm({view}).source,'history');
  assert.equal(confirm({view},history,activity,[uuid(99)]),null);
  const latest=view.messages.pop(); view.messages.splice(1,0,view.messages.pop());view.messages.push(latest);
  assert.equal(confirm({view}),null);
});
test('local completion supersedes a read made while the turn was still running',()=>{
  const view=response(120);view.messages.at(-1).complete=false;
  for(const snapshot of [{rendered},{rendered,view,requestedAt:120},{rendered,pending:true,requestedAt:115}])
    assert.deepEqual(confirm(snapshot),{answer,completedAt:140,exchange,source:'rendered-turn'});
  assert.equal(confirm({rendered,view:{...view,requestedAt:150},requestedAt:150}),null);
  assert.equal(confirm({rendered,pending:true,requestedAt:150}),null);
  assert.equal(confirm({rendered,pending:true,requestedAt:null}),null);
});
test('a later matching server final can corroborate the renderer when the answer ID predates Stop',()=>{
  const view=response(155);view.messages.at(-1).answerCreatedAt=80;
  assert.equal(confirm({rendered,view,requestedAt:155}).source,'rendered-turn');
  assert.equal(confirm({view}),null);
  view.messages.at(-1).exchange=undefined;
  assert.equal(confirm({rendered,view,requestedAt:155}),null);
});
test('a short latest page corroborates a committed reply without repeating the entire viewport',()=>{
  const view=response(155);
  view.messages.shift();
  assert.equal(confirm({view}),null);
  assert.deepEqual(confirm({rendered,view,requestedAt:155}),
    {answer,completedAt:140,exchange,source:'rendered-turn'});
  assert.equal(confirm({rendered:{state:'busy'},view,requestedAt:155}),null);
  assert.equal(confirm({rendered:{...rendered,answer:uuid(104)},view,requestedAt:155}),null);
  const last=view.messages.at(-1);
  last.complete=false;
  assert.equal(confirm({rendered,view,requestedAt:155}),null);
  last.complete=true;
  last.exchange=view.messages.at(-2).exchange=uuid(204);
  assert.equal(confirm({rendered,view,requestedAt:155}),null);
});
test('current execution and identity checks apply independently to the rendered final',()=>{
  assert.equal(confirm({view:response(145),rendered:{state:'busy'}}),null);
  for(const change of [{completedAt:109},{completedAt:180},{route:'chatgpt:'+uuid(7)},{turnId:uuid(7)},{exchange:''},{answer:'invalid'}])
    assert.equal(confirm({rendered:{...rendered,...change}}),null);
  for(const phase of ['running','complete','awaiting_permission']) assert.equal(confirm({rendered},history,{...activity,phase}),null);
  for(const id of [history.messageId,history.userMessageId,answer]) assert.equal(confirm({rendered},{...history,retiredMessageIds:[id]}),null);
  assert.equal(confirm({rendered},history,{...activity,messageId:uuid(99)}),null);
  assert.equal(confirm({rendered,view:response(145),requestedAt:145},history,activity,[uuid(99)]),null);
  assert.equal(confirm({rendered:{...rendered,answer:uuid(104)},view:response(145)}),null);
});
test('only known, completed Work turns open a history-replay check',()=>{
  const g=fixture(),D=g.context.BookmarkChatDOM;
  g.work(1);const last=g.work(2);
  const gap=known=>D.missingWorkTail(g.document,D.messages(g.document),activity.messageId,history.userMessageId,known);
  assert.deepEqual(Array.from(gap(()=>true).earlierTurns),prior);
  assert.equal(gap(user=>user==='work-'+prior[1]+'-user'),null);
  last.turn.setAttribute('data-talvt-turn-state','pending');
  assert.equal(gap(()=>true),null);
  last.turn.setAttribute('data-talvt-turn-state','complete');
  g.work(3);
  assert.equal(gap(()=>true),null);
});
function page() {
  const id=route.slice(8);
  const turn={status:'complete',workCompletedAtMs:140.75,messageIds:[bound,answer],items:[
    {type:'user-message',messageId:bound},{type:'assistant-message',completed:true,phase:'final_answer',messageId:answer,
      latestMessageId:answer,turnExchangeId:exchange,content:'Private fixture text'}]};
  const row={conversationId:id,turnKey:bound,isMostRecentTurn:true,hasStreamingFinalText:false,turn};
  const props={conversationId:id,composerConversationId:id,isTurnActive:false,entries:[
    ...prior.map(turnKey=>({conversationId:id,turnKey,isMostRecentTurn:false})),row]};
  const transcript={getAttribute:()=>id,getClientRects:()=>[{}],checkVisibility:()=>true,
    closest:selector=>selector==='[data-app-shell-active-page]'?{getAttribute:()=>'true'}:null};
  const root={stateNode:{}},owner={return:root,memoizedProps:props},host={return:owner,stateNode:transcript};
  const otherRoot={stateNode:root.stateNode,alternate:root};
  const otherOwner={return:otherRoot,alternate:owner,memoizedProps:{...props,isTurnActive:true}};
  const otherHost={return:otherOwner,alternate:host,stateNode:transcript};
  root.alternate=otherRoot;owner.alternate=otherOwner;host.alternate=otherHost;
  otherRoot.child=otherOwner;otherOwner.child=otherHost;
  root.child=owner;owner.child=host;root.stateNode.current=root;transcript.__reactFiber$fixture=otherHost;
  const scopes=[transcript],document={querySelectorAll:()=>scopes};
  const context=vm.createContext({document,location:{pathname:'/c/'+id}});
  const read=vm.runInContext('('+readWorkViewport.toString()+')',context);
  return {get:()=>JSON.parse(JSON.stringify(read(route,bound,prior))),turn,row,props,root,otherRoot,owner,scopes};
}
test('the app state comes from the committed tree even when the DOM points at the alternate',()=>{
  const s=page();assert.deepEqual(s.get().rendered,rendered);
  assert.ok(!JSON.stringify(s.get()).includes('Private fixture text'));
  s.root.stateNode.current=s.otherRoot;assert.equal(s.get().rendered.state,'busy');
  s.root.stateNode.current=s.root;s.owner.child=null;assert.equal(s.get().rendered,null);
});
for(const [label,change] of Object.entries({
  'ambiguous primary transcript':s=>s.scopes.push(s.scopes[0]),
  'newer question':s=>s.props.entries.push({...s.row,turnKey:uuid(11)}),
  'active chat':s=>s.props.isTurnActive=true,
  'queued continuation':s=>s.props.awaitingGptContinuation=true,
  'wrong conversation':s=>s.row.conversationId=uuid(33),
  'historical answer only':s=>s.props.entries.pop(),
  'foreign visible turn':s=>s.props.entries.shift(),
  'open permission':s=>s.turn.status='pending',
  'partial response':s=>s.row.hasStreamingFinalText=true,
  'newer message':s=>s.turn.messageIds.push(uuid(105)),
  'supplemental submit':s=>s.turn.items.splice(1,0,{type:'user-message',messageId:uuid(11)}),
  'reasoning only':s=>s.turn.items.at(-1).phase='commentary',
  'empty final':s=>s.turn.items.at(-1).content='  ',
  'no completion timestamp':s=>s.turn.workCompletedAtMs=null
})) test('virtualized row cannot supply a final for '+label,()=>{
  const s=page();change(s);assert.notEqual(s.get().rendered?.state,'complete');
});
