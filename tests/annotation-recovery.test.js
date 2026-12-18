'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { missingTail } = require('../annotation-recovery.js');
const { id, tag, reply } = require('./annotation-fixture.cjs');
test('recover only from the diagnosed opening brace, retaining later annotation references', () => {
  const m = reply();
  m.content.parts[0] += '\n' + tag;
  assert.equal(missingTail(m,id),tag + '\n\nRest\n' + tag);
  assert.equal(missingTail(m,'other'),undefined);
});
for (const [name, change] of Object.entries({
  'fixed parser': m => delete m.metadata.model_dil_v2.recoveryDiagnostics,
  'corrected fallback with stale diagnostic': m => m.metadata.model_dil_v2.fallbackMarkdown += '\nRest',
  'different error': m => m.metadata.model_dil_v2.recoveryDiagnostics[0].code = 'other',
  'unrelated brace': m => m.metadata.model_dil_v2.recoveryDiagnostics[0].column++,
  'wrong line': m => m.metadata.model_dil_v2.recoveryDiagnostics[0].line++,
  'no continuation': m => m.content.parts[0] = 'Title\n\n' + tag + ' ' + tag,
  'unclosed tag': m => m.content.parts[0] = 'Title\n\n' + tag.slice(0,-1) + '\nRest',
  'quoted code': m => m.content.parts[0] = '~~~\n\n' + tag + '\nRest\n~~~',
  'new format': m => delete m.metadata.model_dil_v2,
  'user text': m => m.author.role = 'user',
  'hidden message': m => m.metadata.is_visually_hidden_from_conversation = true,
  'tool output': m => m.recipient = 'tool',
  'nonfinal': m => m.channel = 'commentary',
  'partial message': m => m.metadata.is_complete = false,
  'stopped stream': m => m.metadata.finish_details.type = 'length',
  'streaming': m => m.status = 'in_progress',
  'mixed content': m => m.content.parts.push({type:'image'})
})) test('leave native response intact for ' + name, () => {
  const m = reply();
  change(m);
  assert.equal(missingTail(m,id),undefined);
});
