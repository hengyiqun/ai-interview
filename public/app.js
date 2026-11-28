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
  history: $('history'), historyList: $('history-list'), clearHistory: $('clear-history'),
  practiceTab: $('practice-tab'), historyTab: $('history-tab'),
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
  mode: 'coaching',
  sessionId: null,
  lastClips: [],
  player: null,
  recorder: null,
  stream: null,
  ended: false,
  transcript: [],
  currentPractice: null,
  limits: null, // {soft, hard} answer-time limits for the session's mode
  nudgeClip: null, // base64 MP3 the coach plays at the hard limit
};

const HISTORY_KEY = 'ai-interview-history';
const MAX_HISTORY_ITEMS = 30;

function readHistory() {
  try {
    const value = JSON.parse(localStorage.getItem(HISTORY_KEY) || '[]');
    return Array.isArray(value) ? value : [];
  } catch {
    return [];
  }
}

function writeHistory(items) {
  try {
    localStorage.setItem(HISTORY_KEY, JSON.stringify(items.slice(0, MAX_HISTORY_ITEMS)));
  } catch {
    // History is an enhancement; a blocked or full localStorage must not stop practice.
  }
}

function modeLabel(mode) {
  return { coaching: 'Coaching', realistic: 'Realistic', drill: 'Drill', exam: 'Exam' }[mode] || 'Coaching';
}

function formatDate(value) {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Unknown date' : date.toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

function renderHistory() {
  const items = readHistory();
  els.historyList.replaceChildren();
  els.clearHistory.hidden = items.length === 0;
  if (items.length === 0) {
    const empty = document.createElement('p');
    empty.className = 'empty-history';
    empty.textContent = 'No completed interviews yet. Your practice sessions will appear here.';
    els.historyList.append(empty);
    return;
  }
  items.forEach((item, index) => {
    const card = document.createElement('article');
    card.className = 'history-card';
    const heading = document.createElement('div');
    heading.className = 'history-card-heading';
    const title = document.createElement('h2');
    title.textContent = item.topics?.join(', ') || 'Interview practice';
    const date = document.createElement('time');
    date.dateTime = item.completedAt || '';
    date.textContent = formatDate(item.completedAt);
    heading.append(title, date);
    const meta = document.createElement('p');
    meta.className = 'history-meta';
    meta.textContent = `${item.level === 'mid' ? 'Mid-level' : 'Junior'} · ${modeLabel(item.mode)} · ${item.transcript?.length || 0} exchanges`;
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'View feedback and transcript';
    const content = document.createElement('div');
    content.className = 'history-details';
    const feedback = document.createElement('p');
    feedback.className = 'history-feedback';
    feedback.textContent = item.feedback || 'No final feedback was recorded.';
    content.append(createScorecard(item.scorecard, item.scorecardNote || 'Scorecard not available for this interview.'), feedback);
    (item.transcript || []).forEach((turn) => {
      const line = document.createElement('p');
      line.className = `history-turn ${turn.role}`;
      const avatar = document.createElement('span');
      avatar.className = `message-avatar ${turn.role === 'user' ? 'user' : 'coach'}`;
      avatar.setAttribute('aria-hidden', 'true');
      avatar.textContent = turn.role === 'user' ? 'Y' : 'A';
      const label = document.createElement('strong');
      label.textContent = turn.role === 'user' ? 'You: ' : 'Coach: ';
      line.append(avatar, label, document.createTextNode(turn.text));
      content.append(line);
    });
    details.append(summary, content);
    const deleteButton = document.createElement('button');
    deleteButton.className = 'btn secondary history-delete';
    deleteButton.type = 'button';
    deleteButton.textContent = 'Delete';
    deleteButton.addEventListener('click', () => {
      const next = readHistory();
      next.splice(index, 1);
      writeHistory(next);
      renderHistory();
    });
    card.append(heading, meta, details, deleteButton);
    els.historyList.append(card);
  });
}

function showTab(tab) {
  const history = tab === 'history';
  els.setup.hidden = history;
  els.history.hidden = !history;
  els.interview.hidden = true;
  els.practiceTab.classList.toggle('active', !history);
  els.historyTab.classList.toggle('active', history);
  els.practiceTab.setAttribute('aria-selected', String(!history));
  els.historyTab.setAttribute('aria-selected', String(history));
  if (history) renderHistory();
}

els.practiceTab.addEventListener('click', () => showTab('practice'));
els.historyTab.addEventListener('click', () => showTab('history'));
els.clearHistory.addEventListener('click', () => {
  if (confirm('Delete all saved interview history?')) {
    writeHistory([]);
    renderHistory();
  }
});
renderHistory();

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
    const group = seg.dataset.level ? 'level' : 'mode';
    state[group] = seg.dataset[group];
    document.querySelectorAll(`.seg[data-${group}]`).forEach((s) => {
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
    const body = json({ topics: [...state.selected], level: state.level, mode: state.mode });
    const { player } = await streamCoach('/api/session', body, {
      onSession(id, limits) {
        state.limits = limits ?? null;
        state.nudgeClip = null;
        state.sessionId = id;
        state.ended = false;
        state.lastClips = [];
        state.transcript = [];
        state.currentPractice = {
          topics: [...state.selected], level: state.level, mode: state.mode, startedAt: new Date().toISOString(),
        };
        els.transcript.replaceChildren();
        els.setupStatus.textContent = '';
        showView('interview');
        setControls(false);
        setStatus('Thinking…');
      },
    });
    await finishReply(player);
  } catch (err) {
    // The greeting failed; start over from setup rather than strand the user
    // in an interview with no question.
    resetToSetup();
    els.setupStatus.textContent = err.message;
  }
});

// ---------- Interview ----------
function showView(name) {
  els.setup.hidden = name !== 'setup';
  els.history.hidden = true;
  els.interview.hidden = name !== 'interview';
  els.practiceTab.hidden = name === 'interview';
  els.historyTab.hidden = name === 'interview';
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
  els.replay.disabled = !enabled || state.lastClips.length === 0;
}

function addBubble(who, text, extra = '') {
  const div = document.createElement('div');
  div.className = `bubble ${who} ${extra}`.trim();
  const avatar = document.createElement('span');
  avatar.className = `message-avatar ${who === 'you' ? 'user' : 'coach'}`;
  avatar.setAttribute('aria-hidden', 'true');
  avatar.textContent = who === 'you' ? 'Y' : 'A';
  const label = document.createElement('span');
  label.className = 'who';
  label.textContent = who === 'coach' ? (extra === 'summary' ? 'Coach · Feedback' : 'Coach') : 'You';
  div.append(avatar, label, document.createTextNode(text));
  els.transcript.append(div);
  els.transcript.scrollTop = els.transcript.scrollHeight;
  return div;
}

function appendToBubble(bubble, text) {
  bubble.lastChild.appendData(text);
  els.transcript.scrollTop = els.transcript.scrollHeight;
}

// Plays a reply's MP3 clips back to back as they arrive. `close()` marks the
// reply complete; `done` resolves once the last clip has finished (or on stop).
// A clip that fails to play (autoplay blocked, decode error) is skipped, so
// the conversation falls back to the text bubble.
function createReplyPlayer() {
  const clips = [];
  let next = 0;
  let current = null;
  let closed = false;
  let stopped = false;
  let resolveDone;
  const done = new Promise((r) => (resolveDone = r));

  function advance() {
    if (stopped || current) return;
    if (next < clips.length) {
      const audio = new Audio('data:audio/mpeg;base64,' + clips[next++]);
      current = audio;
      els.avatar.classList.add('speaking');
      setStatus('Speaking…');
      const finished = () => {
        if (current !== audio) return;
        current = null;
        advance();
      };
      audio.addEventListener('ended', finished);
      audio.addEventListener('error', finished);
      audio.play().catch(finished);
    } else if (closed) {
      els.avatar.classList.remove('speaking');
      resolveDone();
    }
  }

  return {
    clips,
    done,
    add(clip) {
      clips.push(clip);
      advance();
    },
    close() {
      closed = true;
      advance();
    },
    stop() {
      stopped = true;
      current?.pause();
      current = null;
      els.avatar.classList.remove('speaking');
      resolveDone();
    },
  };
}

function stopPlayback() {
  state.player?.stop();
  state.player = null;
}

// Wait for a reply's audio to finish, then hand the turn back to the user.
async function finishReply(player) {
  await player.done;
  if (state.player !== player) return; // superseded by Replay, a new reply or reset
  state.player = null;
  idleStatus();
  setControls(true);
  // Replay leaves a running clock alone; a fresh turn starts it from zero.
  if (!state.ended && !answerClock.active) answerClock.start();
}

// ---------- Answer clock ----------
// Counts the candidate's turn from the moment the coach hands it back until
// the answer is sent (thinking time counts, as in a real interview). Warns at
// the mode's soft limit and plays the coach's time-up clip once at the hard limit.
const answerClock = (() => {
  const clockEl = $('answer-clock');
  const timeEl = $('answer-time');
  const hintEl = $('answer-hint');
  let startedAt = 0;
  let banked = 0; // seconds counted before the latest pause
  let timer = null;
  let nudged = false;
  let nudgeAudio = null;

  const seconds = () => Math.floor(banked + (timer ? (performance.now() - startedAt) / 1000 : 0));
  const fmt = (s) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

  function render() {
    const s = seconds();
    const { soft, hard } = state.limits ?? { soft: Infinity, hard: Infinity };
    const level = s >= hard ? 'over' : s >= soft ? 'warn' : '';
    timeEl.textContent = fmt(s);
    clockEl.classList.toggle('warn', level === 'warn');
    clockEl.classList.toggle('over', level === 'over');
    hintEl.textContent = level === 'over' ? 'Time’s up — wrap up now' : level === 'warn' ? 'Start wrapping up' : '';
    if (level === 'over' && !nudged && state.nudgeClip && !state.player) {
      nudged = true;
      nudgeAudio = new Audio('data:audio/mpeg;base64,' + state.nudgeClip);
      nudgeAudio.play().catch(() => {}); // the red clock still says it
    }
  }

  function run() {
    startedAt = performance.now();
    timer = setInterval(render, 250);
    render();
  }

  let engaged = false; // a turn is being timed (running, or paused while the answer is in flight)

  return {
    get active() {
      return engaged;
    },
    start() {
      this.reset();
      engaged = true;
      clockEl.hidden = false;
      run();
    },
    // Stop counting and return whole seconds, e.g. when the answer is sent.
    // The clock hides so a red "time's up" never lingers while the coach talks.
    pause() {
      if (timer) {
        banked = seconds();
        clearInterval(timer);
        timer = null;
      }
      clockEl.hidden = true;
      return Math.floor(banked);
    },
    // Continue after a failed turn, from where it stopped.
    resume() {
      if (engaged && !timer) {
        clockEl.hidden = false;
        run();
      }
    },
    reset() {
      clearInterval(timer);
      timer = null;
      banked = 0;
      engaged = false;
      nudged = false;
      nudgeAudio?.pause();
      nudgeAudio = null;
      clockEl.hidden = true;
      render();
    },
  };
})();

els.replay.addEventListener('click', () => {
  stopPlayback();
  setControls(false);
  const player = createReplyPlayer();
  state.player = player;
  state.lastClips.forEach((c) => player.add(c));
  player.close();
  finishReply(player);
});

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
    const answerSeconds = answerClock.pause();
    sendTurn(`/api/turn?sessionId=${encodeURIComponent(state.sessionId)}&answerSeconds=${answerSeconds}`, {
      method: 'POST',
      headers: { 'Content-Type': blob.type },
      body: blob,
    });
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
  const answerSeconds = answerClock.pause();
  sendTurn('/api/text-turn', json({ sessionId: state.sessionId, text, answerSeconds }), { restoreText: text });
});

async function sendTurn(path, init, { restoreText } = {}) {
  setControls(false);
  setStatus('Thinking…');
  try {
    const { player } = await streamCoach(path, init);
    answerClock.reset(); // the answer landed; the next turn starts from zero
    await finishReply(player);
  } catch (err) {
    // The server rolled the turn back; give a typed answer back to the user.
    if (restoreText && !els.textInput.value) els.textInput.value = restoreText;
    handleError(err);
  }
}

els.end.addEventListener('click', async () => {
  setControls(false);
  setStatus('Preparing your feedback…');
  answerClock.pause();
  try {
    const { player, final } = await streamCoach('/api/end', json({ sessionId: state.sessionId }), {
      bubbleExtra: 'summary',
    });
    state.ended = true;
    answerClock.reset();
    releaseMic();
    const practice = {
      ...state.currentPractice,
      completedAt: new Date().toISOString(),
      feedback: final.coachText,
      transcript: state.transcript,
      scorecard: final.scorecard || null,
      scorecardNote: final.scorecardNote || null,
    };
    writeHistory([practice, ...readHistory()]);
    try {
      renderScorecard(final.scorecard, final.scorecardNote);
    } catch (err) {
      console.error(err);
      renderScorecard(null, 'Scorecard unavailable this time.');
    }
    els.mic.hidden = true;
    els.newBtn.hidden = false;
    await finishReply(player);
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

function createScorecard(scorecard, note) {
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
  return card;
}

function renderScorecard(scorecard, note) {
  const card = createScorecard(scorecard, note);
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
  answerClock.resume(); // the turn was rolled back; it's still the user's go
}

function releaseMic() {
  state.stream?.getTracks().forEach((t) => t.stop());
  state.stream = null;
}

function resetToSetup() {
  stopPlayback();
  answerClock.reset();
  state.limits = null;
  state.nudgeClip = null;
  els.avatar.classList.remove('speaking');
  releaseMic();
  state.sessionId = null;
  state.lastClips = [];
  state.ended = false;
  state.transcript = [];
  state.currentPractice = null;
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

const requestError = (message, status) => Object.assign(new Error(message), { status });

// POST to a streaming coach route and render it live: the user's bubble, the
// coach's text as it is generated, and audio clips queued as they arrive.
// Resolves with the reply's player (call finishReply) and the done event.
// On any failure, playback stops, this request's bubbles are removed (the
// server has rolled the turn back), and the error is thrown with its status.
async function streamCoach(path, init, { onSession, bubbleExtra = '' } = {}) {
  stopPlayback();
  const player = createReplyPlayer();
  state.player = player;
  const added = [];
  let coachBubble = null;
  let userText = null;
  try {
    let res;
    try {
      res = await fetch(path, init);
    } catch {
      throw requestError('Network error — is the server running?', 0);
    }
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw requestError(data.error || `Request failed (${res.status})`, res.status);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let nl;
      while ((nl = buffer.indexOf('\n')) !== -1) {
        const line = buffer.slice(0, nl).trim();
        buffer = buffer.slice(nl + 1);
        if (!line) continue;
        const event = JSON.parse(line);
        switch (event.type) {
          case 'session':
            onSession?.(event.sessionId, event.limits);
            break;
          case 'user':
            userText = event.text;
            added.push(addBubble('you', event.text));
            break;
          case 'text':
            if (!coachBubble) added.push((coachBubble = addBubble('coach', '', bubbleExtra)));
            appendToBubble(coachBubble, event.delta);
            break;
          case 'nudge':
            state.nudgeClip = event.data;
            break;
          case 'audio':
            player.add(event.data);
            break;
          case 'done':
            // Record for history only once the turn has succeeded; a failed
            // turn is rolled back on the server and never reaches here.
            if (userText !== null) state.transcript.push({ role: 'user', text: userText });
            if (bubbleExtra !== 'summary') state.transcript.push({ role: 'assistant', text: event.coachText });
            state.lastClips = player.clips;
            player.close();
            return { player, final: event };
          case 'error':
            throw requestError(event.error, event.status);
        }
      }
    }
    throw requestError('Connection lost — try again.', 0);
  } catch (err) {
    player.stop();
    if (state.player === player) state.player = null;
    added.forEach((b) => b.remove());
    throw err;
  }
}
