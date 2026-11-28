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
  lastClips: [],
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
    const { player } = await streamCoach('/api/session', json({ topics: [...state.selected], level: state.level }), {
      onSession(id) {
        state.sessionId = id;
        state.ended = false;
        state.lastClips = [];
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
  els.replay.disabled = !enabled || state.lastClips.length === 0;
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
}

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
    sendTurn(`/api/turn?sessionId=${encodeURIComponent(state.sessionId)}`, {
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
  sendTurn('/api/text-turn', json({ sessionId: state.sessionId, text }), { restoreText: text });
});

async function sendTurn(path, init, { restoreText } = {}) {
  setControls(false);
  setStatus('Thinking…');
  try {
    const { player } = await streamCoach(path, init);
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
  try {
    const { player, final } = await streamCoach('/api/end', json({ sessionId: state.sessionId }), {
      bubbleExtra: 'summary',
    });
    state.ended = true;
    releaseMic();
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
  stopPlayback();
  els.avatar.classList.remove('speaking');
  releaseMic();
  state.sessionId = null;
  state.lastClips = [];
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
            onSession?.(event.sessionId);
            break;
          case 'user':
            added.push(addBubble('you', event.text));
            break;
          case 'text':
            if (!coachBubble) added.push((coachBubble = addBubble('coach', '', bubbleExtra)));
            appendToBubble(coachBubble, event.delta);
            break;
          case 'audio':
            player.add(event.data);
            break;
          case 'done':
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
