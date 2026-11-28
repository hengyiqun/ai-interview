const PRESET_TOPICS = [
  'Data Structures & Algorithms',
  'System Design',
  'OOP & Design Patterns',
  'Databases & SQL',
  'Web & APIs',
  'Behavioral',
];

const $ = (id) => document.getElementById(id);
const els = {
  setup: $('setup'), interview: $('interview'), chips: $('chips'),
  customForm: $('custom-form'), customInput: $('custom-input'),
  start: $('start'), setupStatus: $('setup-status'),
  avatar: $('avatar'), status: $('status'), mic: $('mic'), newBtn: $('new'),
  replay: $('replay'), end: $('end'), textForm: $('text-form'),
  textInput: $('text-input'), transcript: $('transcript'),
};
const sendBtn = els.textForm.querySelector('button');

const state = {
  selected: new Set(),
  level: 'junior',
  sessionId: null,
  lastAudio: null,
  player: null,
  recorder: null,
  stream: null,
  ended: false,
};

// ---------- Setup ----------
function addChip(topic, selected = false) {
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'chip';
  btn.textContent = topic;
  btn.setAttribute('aria-pressed', String(selected));
  if (selected) state.selected.add(topic);
  btn.addEventListener('click', () => {
    const on = !state.selected.has(topic);
    if (on) state.selected.add(topic);
    else state.selected.delete(topic);
    btn.setAttribute('aria-pressed', String(on));
    updateStart();
  });
  els.chips.append(btn);
}
PRESET_TOPICS.forEach((t) => addChip(t));

function updateStart() {
  els.start.disabled = state.selected.size === 0;
}

els.customForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const topic = els.customInput.value.trim();
  if (!topic) return;
  const existing = [...els.chips.children].find((c) => c.textContent.toLowerCase() === topic.toLowerCase());
  if (existing) {
    if (existing.getAttribute('aria-pressed') !== 'true') existing.click();
  } else {
    addChip(topic, true);
  }
  els.customInput.value = '';
  updateStart();
});

document.querySelectorAll('.seg').forEach((seg) => {
  seg.addEventListener('click', () => {
    state.level = seg.dataset.level;
    document.querySelectorAll('.seg').forEach((s) => {
      const on = s === seg;
      s.classList.toggle('active', on);
      s.setAttribute('aria-checked', String(on));
    });
  });
});

els.start.addEventListener('click', async () => {
  els.start.disabled = true;
  els.setupStatus.textContent = 'Starting your interview…';
  try {
    const data = await api('/api/session', json({ topics: [...state.selected], level: state.level }));
    state.sessionId = data.sessionId;
    state.ended = false;
    state.lastAudio = null;
    els.transcript.replaceChildren();
    els.setupStatus.textContent = '';
    showView('interview');
    addBubble('coach', data.coachText);
    await playReply(data.audio);
  } catch (err) {
    els.setupStatus.textContent = err.message;
    updateStart();
  }
});

// ---------- Interview ----------
function showView(name) {
  els.setup.hidden = name !== 'setup';
  els.interview.hidden = name !== 'interview';
}

function setStatus(text) {
  els.status.textContent = text;
}

function idleStatus() {
  setStatus(state.ended ? 'Session ended' : 'Your turn — tap the mic to answer');
}

function setControls(enabled) {
  const live = enabled && !state.ended;
  els.mic.disabled = !live;
  els.end.disabled = !live;
  els.textInput.disabled = !live;
  sendBtn.disabled = !live;
  els.replay.disabled = !enabled || !state.lastAudio;
}

function addBubble(who, text, extra = '') {
  const div = document.createElement('div');
  div.className = `bubble ${who} ${extra}`.trim();
  const label = document.createElement('span');
  label.className = 'who';
  label.textContent = who === 'coach' ? (extra === 'summary' ? 'Coach · Feedback' : 'Coach') : 'You';
  div.append(label, document.createTextNode(text));
  els.transcript.append(div);
  els.transcript.scrollTop = els.transcript.scrollHeight;
}

// Call for every new coach reply so Replay always matches the latest bubble.
function playReply(audio) {
  state.lastAudio = audio ?? null;
  return play(state.lastAudio);
}

function play(audio) {
  if (!audio) {
    idleStatus();
    setControls(true);
    return Promise.resolve();
  }
  state.player?.pause();
  setControls(false);
  setStatus('Speaking…');
  els.avatar.classList.add('speaking');
  return new Promise((resolve) => {
    const player = new Audio('data:audio/mpeg;base64,' + audio);
    state.player = player;
    let finished = false;
    const done = () => {
      if (finished) return;
      finished = true;
      if (state.player === player) {
        els.avatar.classList.remove('speaking');
        idleStatus();
        setControls(true);
      }
      resolve();
    };
    player.addEventListener('ended', done);
    player.addEventListener('error', done);
    // Autoplay blocked or decode failed: fall back to the text bubble.
    player.play().catch(done);
  });
}

els.replay.addEventListener('click', () => play(state.lastAudio));

els.mic.addEventListener('click', async () => {
  if (state.recorder?.state === 'recording') {
    state.recorder.stop();
    return;
  }
  // Lock every control while the permission prompt may be open, so a second
  // tap can't open a second stream and End/Send can't race the recording.
  if (state.startingMic) return;
  state.startingMic = true;
  setControls(false);
  setStatus('Waiting for the microphone…');
  try {
    state.stream ??= await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch {
    setStatus('Microphone unavailable — type your answer below instead.');
    setControls(true);
    els.textInput.focus();
    return;
  } finally {
    state.startingMic = false;
  }
  if (!state.sessionId || state.ended) {
    releaseMic();
    return;
  }
  els.mic.disabled = false;
  const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus') ? 'audio/webm;codecs=opus' : '';
  const recorder = new MediaRecorder(state.stream, mimeType ? { mimeType } : undefined);
  const chunks = [];
  recorder.addEventListener('dataavailable', (e) => {
    if (e.data.size) chunks.push(e.data);
  });
  recorder.addEventListener('stop', () => {
    els.mic.classList.remove('recording');
    els.mic.setAttribute('aria-label', 'Tap to answer');
    const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
    sendTurn(() =>
      api(`/api/turn?sessionId=${encodeURIComponent(state.sessionId)}`, {
        method: 'POST',
        headers: { 'Content-Type': blob.type },
        body: blob,
      }),
    );
  });
  state.recorder = recorder;
  recorder.start();
  els.mic.classList.add('recording');
  els.mic.setAttribute('aria-label', 'Tap to finish answering');
  els.end.disabled = true;
  els.textInput.disabled = true;
  sendBtn.disabled = true;
  els.replay.disabled = true;
  setStatus('Listening… tap to finish');
});

els.textForm.addEventListener('submit', (e) => {
  e.preventDefault();
  const text = els.textInput.value.trim();
  if (!text) return;
  els.textInput.value = '';
  sendTurn(() => api('/api/text-turn', json({ sessionId: state.sessionId, text })));
});

async function sendTurn(request) {
  setControls(false);
  setStatus('Thinking…');
  try {
    const data = await request();
    addBubble('you', data.userText);
    addBubble('coach', data.coachText);
    await playReply(data.audio);
  } catch (err) {
    handleError(err);
  }
}

els.end.addEventListener('click', async () => {
  setControls(false);
  setStatus('Preparing your feedback…');
  try {
    const data = await api('/api/end', json({ sessionId: state.sessionId }));
    state.ended = true;
    releaseMic();
    addBubble('coach', data.coachText, 'summary');
    try {
      renderScorecard(data.scorecard, data.scorecardNote);
    } catch (err) {
      console.error(err);
      renderScorecard(null, 'Scorecard unavailable this time.');
    }
    els.mic.hidden = true;
    els.newBtn.hidden = false;
    await playReply(data.audio);
  } catch (err) {
    handleError(err);
  }
});

// ---------- Scorecard ----------
function el(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

function scoreRow({ name, score, note }) {
  const row = el('div', 'sc-row');
  const bar = el('div', 'sc-bar');
  bar.setAttribute('role', 'img');
  bar.setAttribute('aria-label', `${score} out of 5`);
  for (let i = 1; i <= 5; i++) bar.append(el('span', i <= score ? 'on' : ''));
  row.append(el('span', 'sc-name', name), bar, el('span', 'sc-score', String(score)), el('span', 'sc-note', note));
  return row;
}

function renderScorecard(scorecard, note) {
  const card = el('section', 'scorecard');
  card.setAttribute('aria-label', 'Scorecard');
  const header = el('div', 'sc-header');
  header.append(el('h3', '', 'Scorecard'));
  if (!scorecard) {
    card.append(header, el('p', 'sc-empty', note || 'Scorecard unavailable this time.'));
  } else {
    header.append(el('span', 'sc-overall', `${scorecard.overall.toFixed(1)} / 5`));
    card.append(header);
    scorecard.rubric.forEach((r) => card.append(scoreRow(r)));
    if (scorecard.topics.length) {
      card.append(el('h4', '', 'Topics'));
      scorecard.topics.forEach((t) => card.append(scoreRow(t)));
    }
    card.append(el('h4', '', 'Focus next'));
    const list = el('ul', 'sc-focus');
    scorecard.focusAreas.forEach((f) => list.append(el('li', '', f)));
    card.append(list);
  }
  els.transcript.append(card);
  card.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

els.newBtn.addEventListener('click', resetToSetup);

function handleError(err) {
  if (err.status === 404) {
    alert(err.message);
    resetToSetup();
    return;
  }
  setStatus(err.message);
  setControls(true);
}

function releaseMic() {
  state.stream?.getTracks().forEach((t) => t.stop());
  state.stream = null;
}

function resetToSetup() {
  state.player?.pause();
  state.player = null;
  els.avatar.classList.remove('speaking');
  releaseMic();
  state.sessionId = null;
  state.lastAudio = null;
  state.ended = false;
  els.mic.hidden = false;
  els.newBtn.hidden = true;
  setStatus('Ready');
  showView('setup');
  updateStart();
}

// ---------- HTTP ----------
function json(body) {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
}

async function api(path, init) {
  let res;
  try {
    res = await fetch(path, init);
  } catch {
    throw Object.assign(new Error('Network error — is the server running?'), { status: 0 });
  }
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw Object.assign(new Error(data.error || `Request failed (${res.status})`), { status: res.status });
  }
  return data;
}
