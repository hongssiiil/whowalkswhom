import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import handler from '../api/plan.js';

// All API calls are mocked: no credentials or paid network requests are used.
const values = ['안정', '성장', '자율', '관계'];
const plan = {
  valueLabels: {'안정':'수입의 지속성','성장':'적성 발견','자율':'일하는 방식','관계':'주변의 지지'}, summary: '맞춤 계획입니다.', label: '진로', question: '진로가 고민인가요?', initialPriority: '안정',
  steps: Array.from({ length: 5 }, (_, i) => ({
    title: `갈림길 ${i + 1}`, prompt: '무엇을 해볼까요?',
    options: Array.from({ length: 3 }, (_, j) => ({ title: `행동 ${j + 1}`, benefit: '좋은 점', cost: '감수할 점', values: [values[j]] })),
    recommendations: Object.fromEntries(values.map((v, j) => [v, { option: j % 3, reason: `${v}에 맞는 이유 ${i}` }]))
  }))
};
let requestBody, requestHeaders, requestUrl, calls = 0;
const success = (output = plan) => {
  globalThis.fetch = async (url, req) => {
    if (url.includes('/models?')) return { ok: true, status: 200, json: async () => ({ models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }, { name: 'models/gemini-2.5-flash', supportedGenerationMethods: ['generateContent'] }] }) };
    calls++; requestUrl = url; requestHeaders = req.headers; requestBody = JSON.parse(req.body);
    return { ok: true, json: async () => ({ candidates: [{ finishReason: 'STOP', content: { parts: [
      { thought: true, text: 'mock non-answer part' }, { text: JSON.stringify(output) }
    ] } }] }) };
  };
};
const run = async (body = { messages: ['진로 고민'] }, overrides = {}) => {
  let status, data;
  const res = { setHeader() {}, status(s) { status = s; return this; }, json(d) { data = d; return this; } };
  await handler({ method: 'POST', headers: { host: 'example.test', origin: 'https://example.test' }, body, ...overrides }, res);
  return { status, data };
};
for (const name of ['GEMINI_API_KEY', 'GOOGLE_API_KEY', 'open_ai_key', 'OPENAI_API_KEY', 'GEMINI_MODEL']) delete process.env[name];
success();
assert.equal((await run()).status, 503);
process.env.OPENAI_API_KEY = 'sk-test-never-forward';
assert.equal((await run()).status, 503); assert.equal(calls, 0);
process.env.open_ai_key = ' test-google-key ';
const valid = await run();
assert.equal(valid.status, 200);
assert.deepEqual(valid.data.topic.valueLabels,plan.valueLabels);
assert.equal(requestHeaders['x-goog-api-key'], 'test-google-key');
assert(!requestHeaders.authorization);
assert.equal(requestUrl, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent');
assert(!requestUrl.includes('test-google-key'));
assert.equal(requestBody.generationConfig.responseMimeType, 'application/json');
assert.equal(requestBody.generationConfig.responseJsonSchema.properties.steps.minItems, undefined);
assert.equal(requestBody.generationConfig.responseJsonSchema.properties.steps.items.type, 'object');
assert(requestBody.systemInstruction.parts[0].text.includes('갈림길'));
assert.equal(requestBody.contents[0].parts[0].text, '진로 고민');
assert.equal(valid.data.topic.steps.length, 5);
process.env.GOOGLE_API_KEY = 'google-key'; await run(); assert.equal(requestHeaders['x-goog-api-key'], 'google-key');
process.env.GEMINI_API_KEY = '한글 테스트'; assert.equal((await run()).data.code, 'AI_KEY_FORMAT_ERROR');
process.env.GEMINI_API_KEY = 'preferred-key'; await run(); assert.equal(requestHeaders['x-goog-api-key'], 'preferred-key');
process.env.GEMINI_MODEL = 'gemini-custom'; await run(); assert(requestUrl.endsWith('/gemini-custom:generateContent'));
assert.equal(requestBody.generationConfig.thinkingConfig, undefined);
process.env.GEMINI_MODEL = '../invalid'; assert.equal((await run()).data.code, 'AI_MODEL_UNAVAILABLE'); delete process.env.GEMINI_MODEL;
assert.equal((await run({ messages: ['진로 고민', '추가 상황', '두 번째 단계 수정'], previousPlan: valid.data.topic })).status, 200);
assert.deepEqual(requestBody.contents.map(x => x.role), ['user', 'model', 'user']);
assert(requestBody.contents[0].parts[0].text.includes('추가 상황'));
assert.equal(JSON.parse(requestBody.contents[1].parts[0].text).id, 'personal');
assert.equal(requestBody.contents[2].parts[0].text, '두 번째 단계 수정');
const before = calls;
for (const body of [{ messages: [] }, { messages: [' '] }, { messages: ['x'.repeat(2001)] },
  { messages: ['ok', 'edit'], previousPlan: { ...valid.data.topic, steps: [null, null, null, null, null] } }]) assert.equal((await run(body)).status, 400);
assert.equal(calls, before);
assert.equal((await run(undefined, { method: 'GET' })).status, 405);
assert.equal((await run(undefined, { headers: { host: 'example.test', origin: 'https://wrong.test' } })).status, 403);
const original = plan.steps; plan.steps = original.slice(0, 4); assert.equal((await run()).status, 502); plan.steps = original;
plan.steps[0].recommendations['안정'].option = 4; assert.equal((await run()).status, 502); plan.steps[0].recommendations['안정'].option = 0;
globalThis.fetch = async () => { throw Object.assign(new Error(), { name: 'TimeoutError' }); };
assert.equal((await run()).data.code, 'UPSTREAM_TIMEOUT');
const logs = []; const originalError = console.error; console.error = (...args) => logs.push(args);
for (const [status, error, expected] of [
  [400, { status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }], message: 'test-sensitive-value' }, 'AI_AUTH_ERROR'],
  [401, { status: 'UNAUTHENTICATED' }, 'AI_AUTH_ERROR'],
  [403, { status: 'PERMISSION_DENIED' }, 'AI_ACCESS_DENIED'],
  [404, { status: 'NOT_FOUND' }, 'AI_MODEL_UNAVAILABLE'],
  [400, { status: 'FAILED_PRECONDITION' }, 'AI_SETUP_REQUIRED'],
  [400, { status: 'INVALID_ARGUMENT' }, 'AI_REQUEST_REJECTED'],
  [402, {}, 'AI_QUOTA_EXCEEDED'],
  [429, { status: 'RESOURCE_EXHAUSTED' }, 'RATE_LIMITED'],
  [503, { status: 'UNAVAILABLE' }, 'AI_SERVICE_BUSY']
]) {
  globalThis.fetch = async () => ({ ok: false, status, json: async () => ({ error }) });
  const result = await run(); assert.equal(result.data.code, expected); assert(!JSON.stringify(result).includes('test-sensitive-value'));
}
console.error = originalError; assert(!JSON.stringify(logs).includes('test-sensitive-value')); assert(!JSON.stringify(logs).includes('preferred-key'));
for (const [body, expected] of [
  [{ candidates: [{ finishReason: 'MAX_TOKENS' }] }, 'AI_OUTPUT_LIMIT'],
  [{ candidates: [{ finishReason: 'SAFETY' }] }, 'AI_REFUSED'],
  [{ promptFeedback: { blockReason: 'SAFETY' } }, 'AI_REFUSED'],
  [{ candidates: [{ finishReason: 'OTHER' }] }, 'AI_INCOMPLETE'],
  [{ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: 'not JSON' }] } }] }, 'AI_INVALID_RESPONSE'],
  [{ candidates: [] }, 'AI_INVALID_RESPONSE']
]) { globalThis.fetch = async () => ({ ok: true, json: async () => body }); assert.equal((await run()).data.code, expected); }
let diagnosticCalls = 0;
globalThis.fetch = async (url, req) => {
  if (url.includes('/models?')) return { ok: true, status: 200, json: async () => ({ models: [{ name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] }] }) };
  const body = JSON.parse(req.body); diagnosticCalls++;
  if (body.contents[0].parts[0].text === 'Reply with OK.') return { ok: true, status: 200, json: async () => ({ candidates: [] }) };
  return { ok: false, status: 503, json: async () => ({ error: { status: 'UNAVAILABLE', message: 'Schema processing unavailable' } }) };
};
const diagnosticResult = await run();
assert.equal(diagnosticCalls, 4);
assert.equal(diagnosticResult.data.code, 'AI_PLAN_REQUEST_FAILED');
assert.equal(diagnosticResult.data.diagnostics.minimalStatus, 200);
assert.equal(diagnosticResult.data.diagnostics.modelListStatus, 200);
assert.equal(diagnosticResult.data.diagnostics.reason, 'SCHEMA');
assert(!JSON.stringify(diagnosticResult).includes('preferred-key'));
console.log('PASS: Gemini request, key migration, schema, follow-up context, validation and errors');
const resolution = {overview:'진로를 작은 경험으로 확인해 보세요.',actions:Array.from({length:3},(_,i)=>({when:'이번 주',title:`실행 ${i+1}`,how:'관심 있는 일을 작게 경험하고 기록하세요.',done:'기록 한 장'})),checkIn:'일주일 뒤 다시 살펴보세요.'};
const decisions = plan.steps.map(step=>({...step.options[0],value:'성장'}));
success(resolution);
assert.deepEqual((await run({mode:'resolution',messages:['진로 고민'],decisions})).data.resolution,resolution);
assert(requestBody.contents.at(-1).parts.at(-1).text.includes('selectedActions'));
assert(requestBody.systemInstruction.parts[0].text.includes('처음 입력한 고민'));
assert.equal((await run({mode:'resolution',messages:['고민'],decisions:[]})).status,400);
success({...resolution,actions:[]});
assert.equal((await run({mode:'resolution',messages:['고민'],decisions})).data.code,'AI_INVALID_RESPONSE');
console.log('PASS: personalized resolution uses concern and selected actions, validates inputs and output');


const html=fs.readFileSync('./dist/index.html','utf8');const js=fs.readFileSync('./dist/game.js','utf8');
const ids=[...html.matchAll(/id="([^"]+)"/g)].map(m=>m[1]);assert.equal(ids.length,new Set(ids).size);
for(const [,id] of js.matchAll(/\$\('([^']+)'\)/g))assert(ids.includes(id),`missing ${id}`);
class Element {constructor(){this.value='';this.children=[];this.listeners={};this.attrs={};this.classes=new Set();this.classList={add:(...cs)=>cs.forEach(c=>this.classes.add(c)),remove:(...cs)=>cs.forEach(c=>this.classes.delete(c)),contains:c=>this.classes.has(c),toggle:(c,v)=>v?this.classes.add(c):this.classes.delete(c)}}addEventListener(n,f){this.listeners[n]=f}setAttribute(k,v){this.attrs[k]=v}removeAttribute(k){delete this.attrs[k]}replaceChildren(...xs){this.children=[...xs]}append(...xs){this.children.push(...xs)}focus(){}scrollIntoView(){}getContext(){return {setTransform(){}}}getBoundingClientRect(){return {width:900,height:580}}}
const elements=Object.fromEntries(ids.map(id=>[id,new Element()]));
let webBody;
const context=vm.createContext({setTimeout,clearTimeout,document:{getElementById:id=>elements[id],createElement:()=>new Element(),createElementNS:()=>new Element()},window:{addEventListener(){},scrollTo(){},devicePixelRatio:1},requestAnimationFrame(){},AbortController,fetch:async(_,req)=>{webBody=JSON.parse(req.body);return {ok:true,json:async()=>valid.data}},console});
vm.runInContext(fs.readFileSync('./dist/scenarios.js','utf8')+'\n'+js,context);
elements['concern-input'].value='진로 고민';await elements['concern-form'].listeners.submit({preventDefault(){}});
assert.equal(webBody.messages[0],'진로 고민');assert.equal(elements['chat-messages'].children.length,2);assert.equal(elements['start-button'].disabled,false);
elements['concern-input'].value='두 번째 단계 수정';await elements['concern-form'].listeners.submit({preventDefault(){}});assert.equal(webBody.previousPlan.id,'personal');
for(const v of values){const rec=vm.runInContext(`plansFor(generatedTopic,0,'${v}')`,context);assert.equal(rec.reason,plan.steps[0].recommendations[v].reason)}
assert.deepEqual(elements['priority-options'].children.map(x=>x.textContent),Object.values(plan.valueLabels));
elements['start-button'].listeners.click();assert.equal(elements['stage-title'].textContent,'갈림길 1');assert.equal(elements['dog-recommendation'].textContent,'안정에 맞는 이유 0');
assert.equal(elements['dog-recommendation-number'].textContent, 'AI 추천 · 1안');
assert.equal(elements['dog-recommendation-title'].textContent, '행동 1');
assert(elements['plan-composer'].classList.contains('is-centered'));
elements['recommendation-confirm'].listeners.click();
assert(!elements['plan-composer'].classList.contains('is-centered'));
const companion = vm.runInContext(`(() => {
  showRecommendation(); keys.add('d');
  const dogX = state.dog.x, playerX = state.player.x;
  updateMovement(1 / 60); keys.clear();
  return {dogDelta: state.dog.x - dogX, playerDelta: state.player.x - playerX,
    open: state.recommendationOpen};
})()`, context);
assert(Math.abs(companion.dogDelta - companion.playerDelta) < .001);
assert.equal(companion.open, false);
console.log('PASS: companion follows immediately; confirmation and movement dock the recommendation');
const painted = [];
context.painted = painted;
vm.runInContext(`
  Object.assign(ctx, {
    beginPath() {}, moveTo() {}, bezierCurveTo() {}, lineTo() {}, stroke() {}, setLineDash() {},
    roundRect() {}, fill() {}, arc() {},
    measureText: text => ({ width: Array.from(text).length * 16 }),
    fillText: text => painted.push(text)
  });
  drawFork(x => x, 0, 0);
`, context);
for (const title of ['행동 1', '행동 2', '행동 3']) assert(painted.includes(title));
assert(painted.includes('1안 · AI 추천'));
assert(vm.runInContext("fitCanvasText('아주 긴 선택지 이름을 표시할 때도 카드 너비를 넘지 않습니다', 270)", context).endsWith('…'));
vm.runInContext("state.priority = '자율'; updateHUD();", context);
assert.equal(elements['dog-recommendation-number'].textContent, 'AI 추천 · 3안');
assert.equal(elements['dog-recommendation-title'].textContent, '행동 3');
assert.equal(elements['dog-recommendation'].textContent, '자율에 맞는 이유 0');
assert(!html.includes('plan-composer-options'));
// Resistance must slow continuously, keep both characters moving, and recover smoothly.
const motion = vm.runInContext(`(() => {
  state.player = {x: 300, y: 132};
  state.dog = {x: 375, y: 132, pose: 'walking', resistance: 0};
  state.moveSpeed = 340; state.intentAway = true; keys.add('d');
  const samples = [];
  for (let i = 0; i < 60; i++) {
    const x = state.player.x, dogX = state.dog.x;
    updateMovement(1 / 60);
    samples.push({speed: state.moveSpeed, step: state.player.x - x,
      dogStep: Math.abs(state.dog.x - dogX), pose: state.dog.pose});
  }
  const slow = state.moveSpeed;
  keys.add('s'); updateMovement(1 / 60);
  const recovered = state.moveSpeed;
  keys.clear();
  return {samples, slow, recovered, connection: GATE_X(1) - 360 - (GATE_X(0) + 135)};
})()`, context);
assert(motion.samples.every(s => s.step > 0 && s.pose === 'walking' && s.dogStep < 10));
assert(motion.samples[0].speed > 320);
assert(motion.slow > 135 && motion.slow < 170);
assert(motion.recovered > motion.slow && motion.recovered - motion.slow < 15);
assert(motion.connection >= 400 && motion.connection < 600);
console.log('PASS: smooth resistance, uninterrupted motion, recovery, wider fork spacing');
const pulling = vm.runInContext(`(() => {
  startGame(generatedTopic, '자율');
  const waitingX = state.player.x; updateMovement(.04);
  const waited = state.player.x === waitingX;
  dockRecommendation();
  for (let i = 0; i < 1200 && state.phase === 'walking'; i++) updateMovement(1/60);
  const idleChoice = $('decision-title').textContent;
  const recommendedTitle = plansFor(state.topic, 0).options[recommendedFor(0)].title;
  startGame(generatedTopic, '자율'); dockRecommendation();
  state.player = {x: 580, y: 132}; state.intentAway = true;
  keys.add('d');
  for (let i = 0; i < 300 && state.phase === 'walking'; i++) updateMovement(1/60);
  const otherChoice = $('decision-title').textContent;
  keys.clear();
  return {waited, idleChoice, recommendedTitle, otherChoice, phase: state.phase};
})()`, context);
assert(pulling.waited);
assert.equal(pulling.idleChoice, pulling.recommendedTitle);
assert.equal(pulling.phase, 'deciding');
assert.deepEqual(elements['reason-options'].children.map(x=>x.textContent),Object.values(plan.valueLabels));
assert.notEqual(pulling.otherChoice, pulling.recommendedTitle);
console.log('PASS: reading pause, idle AI selection, player can resist and choose another path');
context.window.previewResolution = () => resolution;
vm.runInContext(`
  startGame(generatedTopic, '성장');
  for(let i=0;i<5;i++) commitDecision(i%3, VALUES[i%4]);
  finishGame();
`, context);
assert.equal(elements['decision-review-list'].children.length,5);
assert.equal(elements['choice-stats'].children.length,4);
assert(elements['path-graph'].children.length > 0);
assert.equal(elements['decision-review-list'].children[0].textContent,resolution.overview);
assert.equal(elements['decision-review-list'].children.filter(x=>x.className==='resolution-step').length,3);
assert(!html.includes('다섯 갈림길 돌아보기'));
assert(!html.includes('compact-plan'));
assert(!html.includes('walk-details'));
assert(!elements.game.classList.contains('recommendation-reading'));
console.log('PASS: graph and statistics preserved; only review replaced with resolution');
delete context.window.previewResolution;
context.fetch = async () => ({ok:true,json:async()=>({resolution})});
await vm.runInContext('loadResolution()',context);
assert.equal(elements['decision-review-list'].children[0].textContent,resolution.overview);
context.fetch = async () => ({ok:false});
await vm.runInContext('loadResolution()',context);
assert.equal(elements['decision-review-list'].children[1].textContent,'계획 다시 만들기');
elements['new-chat-button'].listeners.click();assert.equal(elements['chat-messages'].children.length,0);assert.equal(elements['start-button'].disabled,true);
context.fetch=async()=>({ok:false,status:502,json:async()=>({code:'AI_AUTH_ERROR'})});
elements['concern-input'].value='다시 시도';await elements['concern-form'].listeners.submit({preventDefault(){}});assert(elements['chat-status'].textContent.includes('AI_AUTH_ERROR'));assert.equal(elements['concern-input'].value,'다시 시도');
console.log('PASS: DOM ids, chat submission, refinement, priority reasons, game start, reset');

context.fetch = async () => ({ ok: false, status: 502, json: async () => ({ code: 'AI_SERVICE_BUSY', upstreamStatus: 503 }) });
elements['concern-input'].value = '재시도'; await elements['concern-form'].listeners.submit({ preventDefault() {} });
assert(elements['chat-status'].textContent.includes('AI_SERVICE_BUSY / Google HTTP 503'));
