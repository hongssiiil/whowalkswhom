const STAGE_COUNT = 5;
const GATE_X = i => 690 + i * 950;
const LANES = [132, 290, 448];
const RECOMMENDED_COLOR = '#dcef93';
const OTHER_COLORS = ['#f3c082', '#e9b8a0', '#ee987e'];
const FINISH_X = GATE_X(4) + 260;
const $ = id => document.getElementById(id);
const canvas = $('game-canvas');
const ctx = canvas.getContext('2d');
let state = null;
let keys = new Set();
let previousTime = 0;
let audioContext = null;
let soundOn = false;
let selectedPriority = null;

function valueLabel(value, topic = state?.topic) {
  return topic?.valueLabels?.[value] || value;
}

function plansFor(topic, stage, priority = state?.priority) {
  const current = topic.steps[stage];
  if (topic.generated) {
    const recommendation = current.recommendations[priority || topic.initialPriority];
    return { options: current.options, recommended: recommendation.option, reason: recommendation.reason };
  }
  const matches = current.options.flatMap((option, index) => option.values.includes(priority) ? [index] : []);
  const recommended = matches.includes(current.ai) ? current.ai : matches[0] ?? current.ai;
  return { options: current.options, recommended };
}

function recommendedFor(stage) {
  return state.decisions[stage]?.recommended ?? plansFor(state.topic, stage).recommended;
}

function planColor(stage, lane) {
  return recommendedFor(stage) === lane ? RECOMMENDED_COLOR : OTHER_COLORS[lane];
}

function playTone(frequency = 440) {
  if (!soundOn) return;
  try {
    audioContext ??= new (window.AudioContext || window.webkitAudioContext)();
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = 'sine'; oscillator.frequency.value = frequency;
    gain.gain.setValueAtTime(.055, audioContext.currentTime);
    gain.gain.exponentialRampToValueAtTime(.001, audioContext.currentTime + .17);
    oscillator.connect(gain).connect(audioContext.destination);
    oscillator.start(); oscillator.stop(audioContext.currentTime + .17);
  } catch (_) { /* Audio is optional. */ }
}

let generatedTopic = null;
let previousTopic = null;
let chatTurns = [];
let chatController = null;
let chatVersion = 0;

function renderPriorityOptions() {
  const container = $('priority-options');
  container.replaceChildren();
  VALUES.forEach(value => {
    const button = document.createElement('button');
    button.type = 'button'; button.className = 'priority-option';
    button.setAttribute('role', 'radio');
    button.setAttribute('aria-checked', String(value === selectedPriority));
    button.textContent = valueLabel(value, generatedTopic);
    button.addEventListener('click', () => {
      selectedPriority = value;
      renderPriorityOptions();
    });
    container.append(button);
  });
}

function chatMessage(text, role) {
  const item = document.createElement('div');
  item.className = `concern-message ${role}`;
  item.textContent = text;
  $('chat-messages').append(item);
  item.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  return item;
}

function showScreen(name) {
  ['intro', 'game', 'ending'].forEach(id => $(id).classList.toggle('hidden', id !== name));
  window.scrollTo(0, 0);
}

function startGame(topic, priority) {
  state = {
    topic, priority, plan: '아직 선택하지 않았습니다', destinationY: 290,
    stage: 0, phase: 'walking', player: { x: 120, y: 290 },
    trail: [{ x: 120, y: 290 }], trailSvgPath: '', decisions: [], lastForkY: 290, visitedChoiceIndex: -1,
    moveSpeed: 220, dogMood: 'calm', tension: false, intentAway: false, feedbackMode: '',
    dog: { x: 195, y: 290, pose: 'walking', resistance: 0, humanX: 120, humanY: 290 },
    hint: 'D를 눌러 갈림길로 걸어가세요 →'
  };
  keys.clear(); previousTime = 0;
  $('original-goal').textContent = topic.question;
  $('axis-label').textContent = topic.label;
  const startPoint = trailOverviewPoint(state.trail[0]);
  state.trailSvgPath = `M${startPoint.x},${startPoint.y}`;
  $('trail-overview-line').setAttribute('d', state.trailSvgPath);
  $('trail-overview-current').setAttribute('cx', startPoint.x);
  $('trail-overview-current').setAttribute('cy', startPoint.y);
  updateHUD();
  showScreen('game');
  resizeCanvas();
  showRecommendation();
  canvas.focus?.();
  requestAnimationFrame(frame);
}

function positionRecommendation() {
  if (!state?.recommendationOpen) return;
  const card = $('plan-composer');
  const questionHeight = $('recommendation-question').offsetHeight || 0;
  const offset = canvas.offsetTop + canvas.offsetHeight / 2 - card.offsetTop - card.offsetHeight / 2 + questionHeight / 2;
  card.setAttribute('style', `transform:translateY(${offset}px)`);
}

function showRecommendation() {
  state.recommendationOpen = state.stage < STAGE_COUNT;
  $('plan-composer').classList.toggle('is-centered', state.recommendationOpen);
  $('game').classList.toggle('recommendation-reading', state.recommendationOpen);
  $('recommendation-confirm').disabled = !state.recommendationOpen;
  $('recommendation-question').setAttribute('aria-hidden', String(!state.recommendationOpen));
  if (state.recommendationOpen) positionRecommendation();
  else $('plan-composer').removeAttribute('style');
}

function dockRecommendation() {
  if (!state?.recommendationOpen) return;
  state.recommendationOpen = false;
  $('plan-composer').classList.remove('is-centered');
  $('game').classList.remove('recommendation-reading');
  $('plan-composer').removeAttribute('style');
  $('recommendation-confirm').disabled = true;
  $('recommendation-question').setAttribute('aria-hidden', 'true');
}

$('recommendation-confirm').addEventListener('click', () => {
  dockRecommendation();
  canvas.focus?.();
});

function updateHUD() {
  if (!state) return;
  const { topic, stage } = state;
  $('current-goal').textContent = `${valueLabel(state.priority)} · ${state.plan}`;
  $('progress-text').textContent = stage < STAGE_COUNT ? `${String(stage + 1).padStart(2, '0')} / 05` : '05 / 05';
  $('progress-dots').replaceChildren();
  for (let i = 0; i < STAGE_COUNT; i++) {
    const dot = document.createElement('i');
    dot.className = i < stage ? 'done' : i === stage ? 'active' : '';
    $('progress-dots').append(dot);
  }
  if (stage < STAGE_COUNT) {
    const step = topic.steps[stage];
    const plans = plansFor(topic, stage);
    $('stage-number').textContent = `CROSSROAD ${String(stage + 1).padStart(2, '0')}`;
    $('stage-title').textContent = step.title;
    $('stage-prompt').textContent = step.prompt;
    $('recommendation-question').textContent = step.prompt;
    $('stage-plans').replaceChildren();
    plans.options.forEach((choice, index) => {
      const item = document.createElement('li');
      item.textContent = `${index + 1}안: ${choice.title}${index === plans.recommended ? ' · AI 추천' : ''}`;
      $('stage-plans').append(item);
    });
    const suggested = plans.options[plans.recommended];
    $('dog-recommendation-number').textContent = `AI 추천 · ${plans.recommended + 1}안`;
    $('dog-recommendation-title').textContent = suggested.title;
    $('dog-recommendation').textContent = plans.reason || suggested.benefit;

  } else {
    $('stage-number').textContent = 'THE LAST STRETCH';
    $('stage-title').textContent = '마지막 길을 걸어가세요';
    $('stage-prompt').textContent = '다섯 선택의 흔적을 가지고 끝까지 걸어가세요.';
    $('stage-plans').replaceChildren();
    $('dog-recommendation-number').textContent = 'AI 동반자';
    $('dog-recommendation-title').textContent = '선택한 길을 함께 걸어요';
    $('dog-recommendation').textContent = '마지막 지점까지 걸어가세요.';
  }
  updateDogFeedback();
  $('movement-hint').textContent = state.hint;
}

function updateDogFeedback() {
  if (!state) return;
  const mode = state.tension ? 'refusing' : state.dogMood;
  if (mode === state.feedbackMode) return;
  state.feedbackMode = mode;
  $('dog-message').classList.toggle('refusing', mode === 'refusing' || mode === 'reluctant');
  $('dog-feedback').textContent = mode === 'refusing'
    ? '강아지가 AI 추천 길로 줄을 당겨요.'
    : mode === 'reluctant'
      ? '강아지가 선택한 길을 따라와요.'
      : '';
}

function resizeCanvas() {
  const rect = canvas.getBoundingClientRect();
  if (!rect.width || !rect.height) return;
  const ratio = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.round(rect.width * ratio);
  canvas.height = Math.round(rect.height * ratio);
  ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
  positionRecommendation();
}

function getScale() {
  const rect = canvas.getBoundingClientRect();
  return { w: rect.width, h: rect.height, sy: rect.height / 580, sx: Math.min(1, rect.width / 1000) };
}

function trailOverviewPoint(point) {
  return {
    x: +(16 + (point.x - 120) / (FINISH_X - 120) * 268).toFixed(1),
    y: +(10 + point.y / 580 * 72).toFixed(1)
  };
}

function recordTrail() {
  const last = state.trail[state.trail.length - 1];
  const p = state.player;
  if (Math.hypot(last.x - p.x, last.y - p.y) > 3) {
    state.trail.push({ x: p.x, y: p.y });
    const point = trailOverviewPoint(p);
    state.trailSvgPath += ` L${point.x},${point.y}`;
    $('trail-overview-line').setAttribute('d', state.trailSvgPath);
    $('trail-overview-current').setAttribute('cx', point.x);
    $('trail-overview-current').setAttribute('cy', point.y);
  }
}

function updateVisitedChoice() {
  if (!state) return;
  let nearest = -1;
  let distance = 350;
  state.decisions.forEach((decision, index) => {
    const gap = Math.abs(state.player.x - GATE_X(index));
    if (gap < distance) { nearest = index; distance = gap; }
  });
  if (nearest === state.visitedChoiceIndex) return;
  state.visitedChoiceIndex = nearest;
  $('visited-choice').classList.toggle('hidden', nearest < 0);
  if (nearest < 0) return;
  const decision = state.decisions[nearest];
  $('visited-choice-number').textContent = `지나온 갈림길 ${nearest + 1} / 5`;
  $('visited-choice-plan').textContent = decision.plan;
  $('visited-choice-reason').textContent = `중요하게 여긴 것: ${decision.valueLabel || valueLabel(decision.value)}`;
}

function updateDogPosition(dt) {
  const dog = state.dog;
  const human = state.player;
  // Ease into resistance without freezing or snapping to the leash limit.
  const resisting = state.phase === 'walking' && state.tension ? 1 : 0;
  dog.resistance += (resisting - dog.resistance) * (1 - Math.exp(-dt / .6));
  dog.pose = 'walking';
  // Carry the companion with the player; smooth only its relative preference.
  dog.x += (human.x - (dog.humanX ?? human.x)) * (1 - dog.resistance);
  dog.y += (human.y - (dog.humanY ?? human.y)) * (1 - dog.resistance);
  dog.humanX = human.x; dog.humanY = human.y;
  const aiY = state.stage < STAGE_COUNT ? LANES[recommendedFor(state.stage)] : state.destinationY;
  const toward = state.stage < STAGE_COUNT
    ? Math.max(0, Math.min(1, (human.x - (GATE_X(state.stage) - 370)) / 300)) : 1;
  const targetX = human.x + 75 - dog.resistance * 100;
  const targetY = human.y + (aiY - human.y) * toward * .78;
  const follow = 1 - Math.exp(-dt * (7 - dog.resistance * 4));
  dog.x += (targetX - dog.x) * follow;
  dog.y += (targetY - dog.y) * follow;
}

function frame(time) {
  if (!state || $('game').classList.contains('hidden')) return;
  const dt = Math.min((time - (previousTime || time)) / 1000, .04);
  previousTime = time;
  if (state.phase === 'walking' || state.phase === 'finish') updateMovement(dt);
  drawGame(time / 1000);
  requestAnimationFrame(frame);
}

function updateMovement(dt) {
  const p = state.player;
  let dx = Number(keys.has('d') || keys.has('arrowright')) - Number(keys.has('a') || keys.has('arrowleft'));
  let dy = Number(keys.has('s') || keys.has('arrowdown')) - Number(keys.has('w') || keys.has('arrowup'));
  if (dx || dy) dockRecommendation();
  // Let the player read the centered recommendation before the dog sets off.
  if (state.recommendationOpen) return;
  let nearFork = false;
  if (state.phase === 'walking') {
    const gate = GATE_X(state.stage);
    const aiY = LANES[recommendedFor(state.stage)];
    nearFork = p.x > gate - 450 && p.x < gate;
    if (dy && Math.abs(p.y - aiY) > 20) {
      state.intentAway = Math.sign(dy) !== Math.sign(aiY - p.y);
    }
    state.tension = nearFork && state.intentAway && Math.abs(p.y - aiY) > 68;
    if (Math.abs(p.y - aiY) <= 45) state.intentAway = false;
    if (nearFork && !state.intentAway && (Math.abs(p.y - aiY) <= 68 || (dy && Math.sign(dy) === Math.sign(aiY - p.y)))) state.dogMood = 'calm';
    // A persistent pull remains weaker than deliberate player input.
    const gap = aiY - p.y;
    const pullY = nearFork ? Math.sign(gap) * Math.min(Math.abs(gap), 42 * dt) : 0;
    p.y += pullY;
    const pullX = state.tension ? 16 : 42;
    p.x += pullX * dt;
    if (!dx && !dy && nearFork && Math.abs(aiY - p.y) > 45) p.x = Math.min(p.x, gate - 7);
    updateDogFeedback();
    if (state.tension || nearFork) {
      state.hint = state.tension ? '강아지가 추천 길로 당겨요 · 다른 길은 방향키를 계속 눌러 선택하세요' : '강아지가 AI 추천 길로 이끌고 있어요';
      $('movement-hint').textContent = state.hint;
    }
  }
  const targetSpeed = state.tension ? 135 : nearFork ? 340 : 220;
  state.moveSpeed += (targetSpeed - state.moveSpeed) * (1 - Math.exp(-dt / .45));
  const norm = Math.hypot(dx, dy) || 1; dx /= norm; dy /= norm;
  const speed = state.moveSpeed;
  p.y = Math.max(55, Math.min(525, p.y + dy * speed * dt));
  p.x = Math.max(80, p.x + dx * speed * dt);
  updateDogPosition(dt);
  if (state.phase === 'walking') {
    const gate = GATE_X(state.stage);
    if (p.x >= gate - 6) {
      const nearest = LANES.reduce((best, lane, i) => Math.abs(p.y - lane) < Math.abs(p.y - LANES[best]) ? i : best, 0);
      if (Math.abs(p.y - LANES[nearest]) <= 58) {
        p.x = gate;
        recordTrail();
        choosePath(nearest);
        return;
      }
      p.x = gate - 7;
      state.hint = '세 길 중 하나에 맞춰 위나 아래로 움직이세요';
      $('movement-hint').textContent = state.hint;
    }
  } else if (p.x >= FINISH_X) {
    if (Math.abs(p.y - state.destinationY) < 78) {
      p.x = FINISH_X;
      recordTrail();
      finishGame();
      return;
    }
    p.x = FINISH_X - 5;
    state.hint = '깃발 높이에 맞춰 이동하세요';
    $('movement-hint').textContent = state.hint;
  }
  recordTrail();
  updateVisitedChoice();
}

function choosePath(laneIndex) {
  state.phase = 'deciding'; keys.clear();
  const plans = plansFor(state.topic, state.stage);
  const choice = plans.options[laneIndex];
  const accepted = laneIndex === plans.recommended;
  $('decision-title').textContent = choice.title;
  $('reason-options').replaceChildren();
  VALUES.forEach(value => {
    const button = document.createElement('button');
    button.type = 'button'; button.textContent = valueLabel(value);
    button.addEventListener('click', () => commitDecision(laneIndex, value));
    $('reason-options').append(button);
  });
  $('decision-overlay').classList.toggle('rejected', !accepted);
  $('decision-overlay').classList.remove('hidden');
  $('decision-question').focus();
  playTone(520);
}

function commitDecision(laneIndex, value) {
  const stepIndex = state.stage;
  const plans = plansFor(state.topic, stepIndex);
  const choice = plans.options[laneIndex];
  const accepted = laneIndex === plans.recommended;
  state.plan = choice.title;
  state.priority = value;
  state.destinationY = LANES[laneIndex];
  state.dogMood = accepted ? 'calm' : 'reluctant';
  state.tension = false;
  state.intentAway = false;
  state.feedbackMode = '';
  state.decisions.push({ stage: stepIndex, lane: laneIndex, recommended: plans.recommended, accepted, value, valueLabel: valueLabel(value), title: choice.title, benefit: choice.benefit, cost: choice.cost, x: state.player.x, y: state.player.y, plan: state.plan });
  state.lastForkY = LANES[laneIndex];
  state.stage++;
  state.phase = state.stage === STAGE_COUNT ? 'finish' : 'walking';
  if (state.phase === 'finish') state.dogMood = 'calm';
  state.player.x += 18;
  state.hint = state.phase === 'finish' ? '마지막 목적지의 깃발까지 걸어가세요 →' : '다음 갈림길로 걸어가세요 →';
  $('decision-overlay').classList.add('hidden');
  updateHUD();
  showRecommendation();
  recordTrail();
  updateVisitedChoice();
}

function finishGame() {
  state.phase = 'done'; keys.clear();
  $('ending-topic').textContent = state.topic.label;
  $('ending-original').textContent = state.topic.question;
  $('ending-current').textContent = state.plan;
  $('graph-x-axis').textContent = '가로축 · 걸어온 거리';
  $('graph-y-axis').textContent = '세로축 · 고른 길';
  const counts = Object.fromEntries(VALUES.map(value => [value, 0]));
  state.decisions.forEach(decision => counts[decision.value]++);
  $('choice-stats').replaceChildren();
  Object.entries(counts).forEach(([value, count]) => {
    const row = document.createElement('div'); row.className = 'stat-row';
    const name = document.createElement('span'); name.textContent = valueLabel(value);
    const amount = document.createElement('strong'); amount.textContent = `${count}회`;
    row.append(name, amount); $('choice-stats').append(row);
  });
  loadResolution();
  renderPathGraph();
  showScreen('ending');
  playTone(700);
}

async function loadResolution() {
  const run = state;
  if (!run || run.resolutionLoading) return;
  const container = $('decision-review-list');
  const message = document.createElement('p'); message.className = 'resolution-status';
  message.textContent = '처음의 고민과 선택을 바탕으로 실행 계획을 정리하고 있어요…';
  container.replaceChildren(message);
  run.resolutionLoading = true;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 60000);
  try {
    let result;
    if (typeof window.previewResolution === 'function') result = window.previewResolution(run.topic, run.decisions);
    else {
      const response = await fetch('/api/plan', {method:'POST',headers:{'Content-Type':'application/json'},signal:controller.signal,
        body:JSON.stringify({mode:'resolution',messages:chatTurns.length ? chatTurns : [run.topic.question],decisions:run.decisions.map(({title,value,valueLabel,benefit,cost})=>({title,value,valueLabel,benefit,cost}))})});
      if (!response.ok) throw new Error('resolution unavailable');
      result = (await response.json()).resolution;
    }
    if (state !== run) return;
    if (!result || typeof result.overview !== 'string' || typeof result.checkIn !== 'string' || !Array.isArray(result.actions) || result.actions.length !== 3 || result.actions.some(a=>!a || ['when','title','how','done'].some(k=>typeof a[k] !== 'string'))) throw new Error('invalid resolution');
    container.replaceChildren();
    const intro = document.createElement('p'); intro.className = 'resolution-overview'; intro.textContent = result.overview; container.append(intro);
    result.actions.forEach(action => {
      const card = document.createElement('article'); card.className = 'resolution-step';
      const when = document.createElement('span'); when.className = 'resolution-when'; when.textContent = action.when;
      const title = document.createElement('h3'); title.textContent = action.title;
      const how = document.createElement('p'); how.textContent = action.how;
      const done = document.createElement('p'); done.className = 'resolution-done'; done.textContent = `완료 기준 · ${action.done}`;
      card.append(when,title,how,done); container.append(card);
    });
    const check = document.createElement('p'); check.className = 'resolution-check'; check.textContent = result.checkIn; container.append(check);
  } catch (_) {
    if (state !== run) return;
    message.textContent = '실행 계획을 불러오지 못했어요. 선택 기록은 유지됩니다.';
    container.replaceChildren(message);
    const retry = document.createElement('button'); retry.type = 'button'; retry.textContent = '계획 다시 만들기'; retry.className = 'primary-button';
    retry.addEventListener('click', loadResolution); container.append(retry);
  } finally { clearTimeout(timeout); run.resolutionLoading = false; }
}

function svg(tag, attrs = {}) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  Object.entries(attrs).forEach(([key, value]) => node.setAttribute(key, value));
  return node;
}

function renderPathGraph() {
  const graph = $('path-graph'); graph.replaceChildren();
  for (let i = 0; i < 6; i++) {
    const y = 28 + i * 58;
    graph.append(svg('line', { x1: 46, y1: y, x2: 776, y2: y, stroke: '#d9e2d9', 'stroke-width': 1 }));
  }
  for (let i = 0; i < 9; i++) {
    const x = 46 + i * 91;
    graph.append(svg('line', { x1: x, y1: 28, x2: x, y2: 332, stroke: '#d9e2d9', 'stroke-width': 1 }));
  }
  graph.append(svg('line', { x1: 46, y1: 332, x2: 776, y2: 332, stroke: '#556c5e', 'stroke-width': 2 }));
  const project = p => ({ x: 46 + (p.x - 80) / (FINISH_X - 80) * 730, y: 28 + p.y / 580 * 304 });
  const points = state.trail.map(project);
  graph.append(svg('polyline', { points: points.map(p => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '), fill: 'none', stroke: '#476d60', 'stroke-width': 3.5, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' }));
  state.decisions.forEach((decision, index) => {
    const p = project(decision);
    graph.append(svg('circle', { cx: p.x, cy: p.y, r: 8, fill: '#ee987e', stroke: '#243c32', 'stroke-width': 2 }));
    const label = svg('text', { x: p.x, y: p.y - 15, 'text-anchor': 'middle', fill: '#42584c', 'font-size': 12, 'font-weight': 800 });
    label.textContent = String(index + 1); graph.append(label);
  });
  const start = project(state.trail[0]);
  graph.append(svg('circle', { cx: start.x, cy: start.y, r: 6, fill: '#243c32' }));
  const end = project(state.trail[state.trail.length - 1]);
  graph.append(svg('path', { d: `M${end.x},${end.y - 13} l0,27 m0,-27 l16,5 -16,5`, fill: 'none', stroke: '#ee987e', 'stroke-width': 3, 'stroke-linejoin': 'round' }));
}

function roundedRect(x, y, w, h, r, fill) {
  ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(x, y, w, h, r); ctx.fill();
}

function drawGame(time) {
  const { w, h, sy } = getScale();
  if (!w || !h) return;
  ctx.clearRect(0, 0, w, h);
  ctx.save(); ctx.scale(1, sy);
  const viewW = w;
  const cameraX = Math.max(0, state.player.x - viewW * .31);
  const px = x => x - cameraX;
  const gradient = ctx.createLinearGradient(0, 0, 0, 580);
  gradient.addColorStop(0, '#304c4d'); gradient.addColorStop(.54, '#294640'); gradient.addColorStop(1, '#1b3438');
  ctx.fillStyle = gradient; ctx.fillRect(0, 0, w, 580);
  ctx.strokeStyle = '#93b0a01d'; ctx.lineWidth = 1;
  for (let x = -cameraX % 70; x < w; x += 70) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 580); ctx.stroke(); }
  for (let y = 55; y < 580; y += 70) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke(); }
  ctx.fillStyle = '#e7eea47a';
  for (let i = 0; i < 35; i++) {
    const sx = ((i * 263 + 37 - cameraX * .3) % (w + 90) + w + 90) % (w + 90);
    const syy = (i * 113) % 550;
    ctx.beginPath(); ctx.arc(sx, syy, i % 4 === 0 ? 2.2 : 1.2, 0, Math.PI * 2); ctx.fill();
  }
  for (let stage = 0; stage <= Math.min(state.stage, STAGE_COUNT - 1); stage++) {
    if (stage > 0) drawConnection(px, stage);
    drawFork(px, stage, time);
  }
  if (state.stage === STAGE_COUNT) drawFinish(px, time);
  if (state.trail.length > 1) {
    ctx.beginPath(); ctx.moveTo(px(state.trail[0].x), state.trail[0].y);
    for (let i = 1; i < state.trail.length; i++) ctx.lineTo(px(state.trail[i].x), state.trail[i].y);
    ctx.strokeStyle = '#eef3a8b9'; ctx.lineWidth = 4; ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.stroke();
  }
  const dog = state.dog;
  const dogColor = state.tension ? '#cf786b' : '#dcef93';
  const dogX = px(dog.x);
  const dogY = dog.y + (dog.pose === 'walking' ? Math.sin(time * 7) * 3 : 0);
  const humanX = px(state.player.x), humanY = state.player.y;
  ctx.beginPath(); ctx.moveTo(humanX + 3, humanY + 3); ctx.quadraticCurveTo((humanX + dogX) / 2, Math.min(humanY, dogY) - 13, dogX - 7, dogY + 6);
  ctx.strokeStyle = state.tension ? '#e7e5b5' : '#f3c082'; ctx.lineWidth = state.tension ? 3.5 : 2.5; ctx.stroke();
  ctx.fillStyle = '#14262944'; ctx.beginPath(); ctx.ellipse(humanX, humanY + 18, 24, 6, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#ee987e'; ctx.beginPath(); ctx.arc(humanX, humanY, 17, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#243c3d'; ctx.beginPath(); ctx.arc(humanX, humanY - 5, 8, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = '#14262944'; ctx.beginPath(); ctx.ellipse(dogX, dogY + 19, dog.pose === 'lying' ? 35 : 24, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = dogColor;
  if (dog.pose === 'lying') {
    ctx.beginPath(); ctx.ellipse(dogX - 7, dogY + 7, 29, 11, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(dogX + 23, dogY + 3, 12, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(dogX + 18, dogY - 6); ctx.lineTo(dogX + 13, dogY - 18); ctx.lineTo(dogX + 29, dogY - 6); ctx.fill();
    ctx.strokeStyle = dogColor; ctx.lineWidth = 5; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(dogX - 30, dogY + 8); ctx.lineTo(dogX - 44, dogY + 4); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(dogX - 20, dogY + 14); ctx.lineTo(dogX - 27, dogY + 18); ctx.moveTo(dogX + 4, dogY + 14); ctx.lineTo(dogX + 11, dogY + 18); ctx.stroke();
    ctx.strokeStyle = '#29483b'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(dogX + 23, dogY + 1); ctx.lineTo(dogX + 29, dogY + 2); ctx.stroke();
  } else if (dog.pose === 'stopped') {
    ctx.beginPath(); ctx.ellipse(dogX - 3, dogY + 5, 20, 17, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.arc(dogX + 12, dogY - 10, 13, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(dogX + 8, dogY - 19); ctx.lineTo(dogX + 3, dogY - 32); ctx.lineTo(dogX + 18, dogY - 21); ctx.fill();
    ctx.fillStyle = '#29483b'; ctx.beginPath(); ctx.arc(dogX + 17, dogY - 12, 2, 0, Math.PI * 2); ctx.fill();
  } else {
    ctx.beginPath(); ctx.ellipse(dogX, dogY, 22, 15, 0, 0, Math.PI * 2); ctx.fill();
    ctx.beginPath(); ctx.moveTo(dogX - 13, dogY - 9); ctx.lineTo(dogX - 19, dogY - 22); ctx.lineTo(dogX - 2, dogY - 13); ctx.fill();
    ctx.beginPath(); ctx.moveTo(dogX + 6, dogY - 12); ctx.lineTo(dogX + 15, dogY - 23); ctx.lineTo(dogX + 17, dogY - 7); ctx.fill();
    ctx.fillStyle = '#29483b'; ctx.beginPath(); ctx.arc(dogX + 7, dogY - 2, 2, 0, Math.PI * 2); ctx.fill();
  }
  if (state.tension) {
    // A slanted brow over the visible eye, and an unframed exclamation mark.
    ctx.strokeStyle = '#48332f'; ctx.lineWidth = 3; ctx.lineCap = 'round';
    ctx.beginPath(); ctx.moveTo(dogX + 1, dogY - 10);
    ctx.lineTo(dogX + 12, dogY - 6); ctx.stroke();
    ctx.fillStyle = '#e8a08b'; ctx.font = 'bold 30px sans-serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText('!', dogX + 4, dogY - 43);
  }

  ctx.restore();
}

function drawConnection(px, stage) {
  const laneY = LANES[state.decisions[stage - 1].lane];
  ctx.beginPath();
  ctx.moveTo(px(GATE_X(stage - 1) + 135), laneY);
  ctx.lineTo(px(GATE_X(stage) - 360), laneY);
  ctx.strokeStyle = '#172e33'; ctx.lineWidth = 55; ctx.lineCap = 'round'; ctx.stroke();
  ctx.strokeStyle = '#dcefa277'; ctx.lineWidth = 3; ctx.setLineDash([10, 10]); ctx.stroke(); ctx.setLineDash([]);
}

function fitCanvasText(text, maxWidth) {
  const characters = Array.from(String(text));
  if (ctx.measureText(characters.join('')).width <= maxWidth) return characters.join('');
  while (characters.length && ctx.measureText(`${characters.join('')}…`).width > maxWidth) characters.pop();
  return `${characters.join('')}…`;
}

function drawFork(px, stage, time) {
  const gate = GATE_X(stage);
  const startX = px(gate - 360), endX = px(gate + 135), anchorY = stage ? LANES[state.decisions[stage - 1].lane] : 290;
  const chosenLane = state.decisions[stage]?.lane;
  LANES.forEach((laneY, i) => {
    ctx.beginPath(); ctx.moveTo(startX, anchorY);
    ctx.bezierCurveTo(px(gate - 210), anchorY, px(gate - 240), laneY, px(gate - 90), laneY);
    ctx.lineTo(endX, laneY);
    ctx.strokeStyle = '#172e33'; ctx.lineWidth = 55; ctx.lineCap = 'round'; ctx.stroke();
    const recommended = i === recommendedFor(stage);
    ctx.strokeStyle = planColor(stage, i) + (chosenLane === i ? 'ff' : recommended ? 'dd' : '83'); ctx.lineWidth = chosenLane === i ? 5 : recommended ? 4 : 3; ctx.setLineDash([9, 10]); ctx.stroke(); ctx.setLineDash([]);
    const choice = state.topic.steps[stage].options[i];
    const cardW = Math.min(300, getScale().w - 28);
    const bx = px(gate - 20) - cardW / 2, by = laneY - 83;
    roundedRect(bx, by, cardW, 64, 13, recommended ? '#253f35f5' : '#172831f2');
    ctx.strokeStyle = recommended ? '#dcef93' : '#69857b';
    ctx.lineWidth = recommended ? 1.5 : 1;
    ctx.stroke();
    ctx.textAlign = 'left';
    ctx.fillStyle = planColor(stage, i); ctx.font = 'bold 11px sans-serif';
    ctx.fillText(`${i + 1}안${recommended ? ' · AI 추천' : ''}`, bx + 15, by + 21);
    ctx.fillStyle = '#f4f7ed'; ctx.font = 'bold 16px sans-serif';
    ctx.fillText(fitCanvasText(choice.title, cardW - 30), bx + 15, by + 46);
    if (chosenLane === i) {
      roundedRect(px(gate + 25), laneY + 29, 87, 25, 11, '#e8f0d9');
      ctx.fillStyle = '#244239'; ctx.font = 'bold 11px sans-serif'; ctx.textAlign = 'center';
      ctx.fillText('내가 고른 길', px(gate + 68), laneY + 46);
    }
    ctx.beginPath(); ctx.arc(px(gate + 60), laneY, 6 + Math.sin(time * 3 + i) * 1.5, 0, Math.PI * 2);
    ctx.fillStyle = planColor(stage, i); ctx.fill();
  });
  ctx.fillStyle = '#e7efd4'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center';
  ctx.fillText(`갈림길 ${stage + 1} / 5`, px(gate - 80), 43);
}

function drawFinish(px, time) {
  const x = px(FINISH_X), y = state.destinationY;
  ctx.beginPath(); ctx.moveTo(px(GATE_X(4) + 4), state.lastForkY);
  ctx.bezierCurveTo(px(GATE_X(4) + 90), state.lastForkY, px(FINISH_X - 120), y, x, y);
  ctx.strokeStyle = '#172e33'; ctx.lineWidth = 58; ctx.lineCap = 'round'; ctx.stroke();
  ctx.strokeStyle = '#dcefa299'; ctx.lineWidth = 3; ctx.setLineDash([10, 10]); ctx.stroke(); ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(x, y, 31 + Math.sin(time * 3) * 5, 0, Math.PI * 2);
  ctx.fillStyle = '#dcef9338'; ctx.fill();
  ctx.strokeStyle = '#ee987e'; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(x, y + 20); ctx.lineTo(x, y - 27); ctx.lineTo(x + 25, y - 17); ctx.lineTo(x, y - 6); ctx.stroke();
  roundedRect(x - 65, y - 71, 130, 29, 13, '#172831ee');
  ctx.fillStyle = '#dcef93'; ctx.font = 'bold 12px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('마지막 선택', x, y - 52);
}

window.addEventListener('keydown', event => {
  const key = event.key.toLowerCase();
  if (['w', 'a', 's', 'd', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(key) && state && !$('game').classList.contains('hidden')) {
    event.preventDefault(); keys.add(key);
  }
});
window.addEventListener('keyup', event => keys.delete(event.key.toLowerCase()));
window.addEventListener('blur', () => keys.clear());
window.addEventListener('resize', resizeCanvas);
$('start-button').addEventListener('click', () => {
  if (generatedTopic && selectedPriority && !chatController) startGame(generatedTopic, selectedPriority);
});
function resetIntro() {
  chatVersion++;
  chatController?.abort(); chatController = null;
  state = null; keys.clear(); generatedTopic = null; selectedPriority = null; chatTurns = []; previousTopic = null;
  $('chat-messages').replaceChildren();
  $('walk-ready').classList.add('hidden');
  $('start-button').disabled = true;
  $('send-concern').disabled = false;
  $('send-concern').textContent = '계획 만들기';
  $('chat-status').textContent = '';
  $('concern-input').value = '';
  $('concern-input').disabled = false;
  $('intro-title').classList.remove('compact');
  $('intro').classList.add('chat-start');
  showScreen('intro');
  $('concern-input').focus();
}
$('restart-button').addEventListener('click', resetIntro);
$('new-chat-button').addEventListener('click', resetIntro);
$('concern-input').addEventListener('keydown', event => {
  if (event.key === 'Enter' && !event.shiftKey && !event.isComposing) {
    event.preventDefault(); $('concern-form').requestSubmit();
  }
});
$('concern-form').addEventListener('submit', async event => {
  event.preventDefault();
  const message = $('concern-input').value.trim();
  if (!message || chatController) return;
  if (chatTurns.length >= 6) {
    $('chat-status').textContent = '새 대화를 시작하면 새로운 계획을 만들 수 있어요.'; return;
  }
  const version = ++chatVersion;
  chatController = new AbortController();
  const turns = [...chatTurns, message];
  chatMessage(message, 'user');
  $('intro-title').classList.add('compact');
  $('intro').classList.remove('chat-start');
  $('walk-ready').classList.add('hidden');
  $('start-button').disabled = true;
  generatedTopic = null;
  $('concern-input').value = '';
  $('concern-input').disabled = true;
  $('send-concern').disabled = true;
  $('send-concern').textContent = '계획 만드는 중…';
  $('chat-status').textContent = '고민에 맞는 갈림길과 추천 이유를 만들고 있어요.';
  try {
    const response = await fetch('/api/plan', {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ messages: turns, previousPlan: previousTopic }), signal: chatController.signal
    });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) {
      const messages = {
        AI_NOT_CONFIGURED: '서버에 Google API 키가 없어요. Vercel Production 환경 변수 GEMINI_API_KEY에 AI Studio 키를 저장한 뒤 재배포해 주세요.',
        AI_AUTH_ERROR: 'Google Gemini API 키 인증에 실패했어요. Vercel에 저장한 키가 올바르고 유효한지 확인해 주세요.',
        AI_MODEL_UNAVAILABLE: '설정된 AI 모델을 사용할 수 없어요. 모델 이름 또는 API 프로젝트의 모델 접근 권한을 확인해야 해요.',
        AI_ACCESS_DENIED: 'Google이 API 접근을 거부했어요. AI Studio 키의 API 제한과 프로젝트 권한을 확인해 주세요.',
        AI_QUOTA_EXCEEDED: 'Google Gemini API 결제 한도에 도달했어요. Google AI Studio의 결제 설정을 확인해 주세요.',
        AI_REQUEST_REJECTED: 'AI 서버가 요청 형식을 거부했어요. 연결 코드의 설정을 확인해야 해요.',
        AI_SETUP_REQUIRED: 'Google API 프로젝트 설정을 확인해야 해요. AI Studio에서 이용 지역과 결제 설정을 확인해 주세요.',
        RATE_LIMITED: 'Gemini API 요청 또는 사용량 한도에 도달했어요. 잠시 후 재시도하거나 Google AI Studio에서 사용 한도를 확인해 주세요.',
        INVALID_INPUT: '입력 길이를 줄여 주세요. 메시지당 2000자, 한 대화에서 총 8000자까지 입력할 수 있어요.',
        UPSTREAM_TIMEOUT: 'AI 응답 시간이 초과됐어요. 잠시 후 다시 시도해 주세요.',
        AI_KEY_FORMAT_ERROR: '저장된 API 키에 공백·줄바꿈·한글 등 사용할 수 없는 문자가 있어요. Google AI Studio에서 키 전체를 다시 복사해 저장해 주세요.',
        AI_SERVICE_BUSY: 'Google Gemini 서버가 일시적으로 요청을 처리하지 못했어요. 자동 재시도 후에도 실패했으니 잠시 뒤 다시 시도해 주세요.',
        AI_PLAN_REQUEST_FAILED: 'Google의 짧은 테스트 요청은 성공했지만 계획 생성 요청은 실패했어요. 계획 생성 형식을 추가 확인해야 해요.',
        AI_SERVICE_ERROR: 'Google Gemini 서버가 오류를 반환했어요. 잠시 뒤 다시 시도해 주세요.',
        AI_DNS_ERROR: 'Vercel 서버에서 Google API 주소를 찾지 못했어요. 서버 연결 설정 확인이 필요해요.',
        AI_TLS_ERROR: 'Vercel 서버와 Google 사이의 보안 연결에 실패했어요. 서버 연결 설정 확인이 필요해요.',
        AI_CONNECTION_ERROR: 'Vercel 서버와 Google 사이의 연결이 끊겼어요. 잠시 뒤 다시 시도해 주세요.',
        AI_TRANSPORT_ERROR: 'Vercel 서버에서 Google 요청을 전송하지 못했어요. Vercel 실행 로그 확인이 필요해요.',
        AI_UPSTREAM_HTTP_ERROR: 'Google API가 예상하지 못한 오류를 반환했어요. 오류 코드를 확인해 주세요.',
        UPSTREAM_UNAVAILABLE: '이전 버전의 오류 응답이에요. 페이지를 새로고침한 뒤 다시 시도해 주세요.',
        AI_OUTPUT_LIMIT: 'AI 답변이 길어져 중간에 멈췄어요. 더 간결한 계획을 요청해 주세요.',
        AI_INCOMPLETE: 'AI가 답변을 끝내지 못했어요. 요청을 바꾸어 다시 시도해 주세요.',
        AI_INVALID_RESPONSE: 'AI 응답을 계획으로 읽지 못했어요. 다시 시도해 주세요.',
        AI_REFUSED: 'AI가 이 요청으로 계획을 만들 수 없다고 응답했어요. 고민을 다른 표현으로 적어주세요.',
        FORBIDDEN: '사이트 주소 확인에 실패했어요. 페이지를 새로고침한 뒤 다시 시도해 주세요.'
      };
      const code = Object.hasOwn(messages, data.code) ? data.code : `HTTP_${response.status}`;
      const fallback = response.status === 404 ? '계획 API 경로를 찾지 못했어요. 배포 설정을 확인해야 해요.'
        : [502, 503, 504].includes(response.status) ? '서버 실행 중 오류가 발생했어요. Vercel 실행 로그 확인이 필요해요.'
        : '계획 요청을 처리하지 못했어요.';
      const upstream = Number.isInteger(data.upstreamStatus) && data.upstreamStatus >= 400 && data.upstreamStatus <= 599 ? ` / Google HTTP ${data.upstreamStatus}` : '';
      const info = data.diagnostics;
      const diagnostic = info && /^gemini-[a-z0-9.-]+$/.test(info.model)
        ? ` 모델 ${info.model} · 모델 목록 ${Number.isInteger(info.modelListStatus) ? info.modelListStatus : '연결 실패'} · 단순 요청 ${Number.isInteger(info.minimalStatus) ? info.minimalStatus : '시간 초과/연결 실패'}` : '';
      throw new Error(`${messages[code] || fallback} (${code}${upstream})${diagnostic}`);
    }
    if (version !== chatVersion) return;
    if (!data.topic || data.topic.steps?.length !== 5) throw new Error('계획을 다시 만들어 주세요.');
    generatedTopic = data.topic; previousTopic = data.topic;
    chatTurns = turns;
    selectedPriority = generatedTopic.initialPriority;
    const reply = chatMessage(data.summary, 'assistant');
    const stages = document.createElement('ol'); stages.className = 'chat-stages';
    generatedTopic.steps.forEach(step => { const li = document.createElement('li'); li.textContent = step.title; stages.append(li); });
    reply.append(stages);
    renderPriorityOptions();
    $('walk-ready').classList.remove('hidden');
    $('start-button').disabled = false;
    $('chat-status').textContent = '';
    $('walk-ready').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } catch (error) {
    if (version !== chatVersion || error.name === 'AbortError') return;
    $('chat-status').textContent = error instanceof TypeError ? '인터넷 연결을 확인한 뒤 다시 시도해 주세요. (NETWORK_ERROR)' : error.message;
    $('concern-input').value = message;
  } finally {
    if (version === chatVersion) {
      chatController = null;
      $('concern-input').disabled = false;
      $('send-concern').disabled = false;
      $('send-concern').textContent = chatTurns.length ? '계획 수정하기' : '계획 만들기';
      $('concern-input').focus();
    }
  }
});

$('sound-toggle').addEventListener('click', () => {
  soundOn = !soundOn;
  $('sound-toggle').textContent = soundOn ? '♪ ON' : '♪ OFF';
  $('sound-toggle').setAttribute('aria-label', soundOn ? '소리 끄기' : '소리 켜기');
  playTone(550);
});

