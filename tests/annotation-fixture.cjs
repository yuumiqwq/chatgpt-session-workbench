'use strict';
const id = '12345678-abcd-4000-8000-123456789abc';
const tag = ':codex-annotation{index="1" id="' + id + '"}';
function reply() {
  return { id, author:{role:'assistant'}, channel:'final', recipient:'all', end_turn:true, status:'finished_successfully',
    content:{content_type:'text', parts:['Title\n\n' + tag + '\n\nRest']},
    metadata:{is_complete:true, finish_details:{type:'stop'}, model_dil_v2:{fallbackMarkdown:'Title\n\n\\:codex-annotation',
      recoveryDiagnostics:[{action:'recovered_parse',code:'unterminated_braced_value',line:3,column:18}]}} };
}
module.exports = { id, tag, reply };
