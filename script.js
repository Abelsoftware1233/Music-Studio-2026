/* ===========================
   ABELSOFTWARE123 AI STUDIO
   script.js
=========================== */

'use strict';

// ─── Audio Context ───────────────────────────────────────────────────────────
let audioCtx = null;
function getAudioCtx() {
  if (!audioCtx) audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  return audioCtx;
}

// ─── State ───────────────────────────────────────────────────────────────────
const state = {
  beatBuffer:      null,
  beatSource:      null,
  beatPlaying:     false,
  beatStartTime:   0,
  beatOffset:      0,
  beatDuration:    0,
  pitch:           0,
  filters:         { reverb: false, warmth: false, compress: false, smoothing: false },
  filterIntensity: { reverb: 30, warmth: 50, compress: 60, smoothing: 40 },
  recording:       false,
  recStream:       null,
  mediaRec:        null,
  recChunks:       [],
  recSeconds:      0,
  recTimer:        null,
  stemVolume:      80,
  beatVolume:      70,
  reverbMix:       30,
};

// ─── DOM refs ────────────────────────────────────────────────────────────────
const $ = id => document.getElementById(id);
const beatFileInput  = $('beatFile');
const fileNameEl     = $('fileName');
const waveformWrap   = $('waveformWrap');
const waveCanvas     = $('waveformCanvas');
const playBeatBtn    = $('playBeatBtn');
const beatProgressEl = $('beatProgress');
const beatTimeEl     = $('beatTime');
const pitchSlider    = $('pitchSlider');
const pitchValueEl   = $('pitchValue');
const pitchKeysEl    = $('pitchKeys');
const recordBtn      = $('recordBtn');
const recTimeEl      = $('recTime');
const recStatusEl    = $('recStatus');
const recCanvas      = $('recordCanvas');
const filterControls = $('filterControls');
const stemVolEl      = $('stemVol');
const beatVolEl      = $('beatVol');
const reverbMixEl    = $('reverbMix');
const toastEl        = $('toast');
let   progressInterval = null;

// ─── Toast ───────────────────────────────────────────────────────────────────
function showToast(msg, duration = 2800) {
  toastEl.textContent = msg;
  toastEl.classList.add('show');
  clearTimeout(toastEl._t);
  toastEl._t = setTimeout(() => toastEl.classList.remove('show'), duration);
}

// ─── STEP 1: Beat Upload ─────────────────────────────────────────────────────
const uploadZone = $('uploadZone');
uploadZone.addEventListener('dragover', e => { e.preventDefault(); uploadZone.classList.add('dragging'); });
uploadZone.addEventListener('dragleave', () => uploadZone.classList.remove('dragging'));
uploadZone.addEventListener('drop', e => {
  e.preventDefault(); uploadZone.classList.remove('dragging');
  const file = e.dataTransfer.files[0];
  if (file && file.type.startsWith('audio/')) loadBeat(file);
  else showToast('⚠️ Alleen audiobestanden zijn toegestaan.');
});
beatFileInput.addEventListener('change', e => {
  const file = e.target.files[0];
  if (file) loadBeat(file);
});

async function loadBeat(file) {
  fileNameEl.textContent = file.name;
  showToast('⏳ Beat laden...');
  const ctx = getAudioCtx();
  const arrayBuffer = await file.arrayBuffer();
  try {
    state.beatBuffer   = await ctx.decodeAudioData(arrayBuffer);
    state.beatDuration = state.beatBuffer.duration;
    drawWaveform(state.beatBuffer);
    waveformWrap.classList.add('active');
    beatTimeEl.textContent = formatTime(state.beatDuration);
    showToast('✅ Beat geladen: ' + file.name);
  } catch {
    showToast('❌ Kon dit audiobestand niet laden.');
  }
}

function drawWaveform(buffer) {
  const canvas = waveCanvas;
  const dpr    = window.devicePixelRatio || 1;
  canvas.width  = canvas.offsetWidth  * dpr;
  canvas.height = canvas.offsetHeight * dpr;
  const ctx  = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = canvas.offsetWidth, H = canvas.offsetHeight;
  const data   = buffer.getChannelData(0);
  const step   = Math.ceil(data.length / W);
  const mid    = H / 2;
  ctx.clearRect(0, 0, W, H);
  const grad = ctx.createLinearGradient(0, 0, W, 0);
  grad.addColorStop(0,   'rgba(0,200,255,0.8)');
  grad.addColorStop(0.5, 'rgba(0,150,255,0.9)');
  grad.addColorStop(1,   'rgba(0,200,255,0.8)');
  ctx.strokeStyle = grad;
  ctx.lineWidth   = 1.5;
  ctx.beginPath();
  for (let i = 0; i < W; i++) {
    let min = 1, max = -1;
    for (let j = 0; j < step; j++) {
      const v = data[i * step + j] || 0;
      if (v < min) min = v;
      if (v > max) max = v;
    }
    const y1 = (1 + min) * mid;
    const y2 = (1 + max) * mid;
    ctx.moveTo(i, y1);
    ctx.lineTo(i, y2);
  }
  ctx.stroke();
}

playBeatBtn.addEventListener('click', toggleBeatPlayback);
function toggleBeatPlayback() {
  if (!state.beatBuffer) { showToast('⚠️ Laad eerst een beat.'); return; }
  const ctx = getAudioCtx();
  if (state.beatPlaying) {
    state.beatSource.stop();
    state.beatOffset  = ctx.currentTime - state.beatStartTime;
    state.beatPlaying = false;
    playBeatBtn.textContent = '▶';
    clearInterval(progressInterval);
  } else {
    ctx.resume();
    state.beatSource = ctx.createBufferSource();
    state.beatSource.buffer = state.beatBuffer;

    // Pitch shift via playbackRate (semitone = 2^(1/12))
    state.beatSource.playbackRate.value = Math.pow(2, state.pitch / 12);

    // Filters chain
    const gainNode = ctx.createGain();
    gainNode.gain.value = state.beatVolume / 100;
    let lastNode = state.beatSource;

    if (state.filters.warmth) {
      const bq = ctx.createBiquadFilter();
      bq.type = 'lowshelf'; bq.frequency.value = 300;
      bq.gain.value = (state.filterIntensity.warmth / 100) * 10;
      lastNode.connect(bq); lastNode = bq;
    }
    if (state.filters.compress) {
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -50 + (1 - state.filterIntensity.compress/100)*30;
      comp.knee.value = 40; comp.ratio.value = 12;
      comp.attack.value = 0; comp.release.value = 0.25;
      lastNode.connect(comp); lastNode = comp;
    }
    lastNode.connect(gainNode);
    gainNode.connect(ctx.destination);

    state.beatStartTime = ctx.currentTime - state.beatOffset;
    state.beatSource.start(0, state.beatOffset % state.beatDuration);
    state.beatPlaying = true;
    playBeatBtn.textContent = '⏸';

    state.beatSource.onended = () => {
      if (state.beatPlaying) {
        state.beatPlaying = false;
        state.beatOffset  = 0;
        playBeatBtn.textContent = '▶';
        beatProgressEl.style.width = '0%';
        beatTimeEl.textContent = formatTime(state.beatDuration);
        clearInterval(progressInterval);
      }
    };
    progressInterval = setInterval(updateBeatProgress, 100);
  }
}

function updateBeatProgress() {
  if (!state.beatPlaying || !state.beatBuffer) return;
  const ctx     = getAudioCtx();
  const elapsed = ctx.currentTime - state.beatStartTime;
  const pct     = Math.min((elapsed / state.beatDuration) * 100, 100);
  beatProgressEl.style.width = pct + '%';
  beatTimeEl.textContent = formatTime(state.beatDuration - elapsed);
}

// ─── STEP 2: Pitch ───────────────────────────────────────────────────────────
// Build piano-style note keys C0 to C±1
const notes = ['-12','-11','-10','-9','-8','-7','-6','-5','-4','-3','-2','-1','0','+1','+2','+3','+4','+5','+6','+7','+8','+9','+10','+11','+12'];
notes.forEach(n => {
  const btn = document.createElement('button');
  btn.className = 'pitch-key';
  btn.textContent = n;
  btn.dataset.val = n;
  if (n === '0') btn.classList.add('active');
  btn.addEventListener('click', () => {
    state.pitch = parseInt(n);
    pitchSlider.value = state.pitch;
    pitchValueEl.textContent = state.pitch > 0 ? '+' + state.pitch : state.pitch;
    document.querySelectorAll('.pitch-key').forEach(k => k.classList.remove('active'));
    btn.classList.add('active');
    if (state.beatPlaying) restartBeat();
  });
  pitchKeysEl.appendChild(btn);
});

pitchSlider.addEventListener('input', () => {
  state.pitch = parseInt(pitchSlider.value);
  pitchValueEl.textContent = state.pitch > 0 ? '+' + state.pitch : state.pitch;
  document.querySelectorAll('.pitch-key').forEach(k => {
    k.classList.toggle('active', parseInt(k.dataset.val) === state.pitch);
  });
  if (state.beatPlaying) restartBeat();
});

function restartBeat() {
  const ctx = getAudioCtx();
  state.beatOffset = ctx.currentTime - state.beatStartTime;
  if (state.beatSource) state.beatSource.onended = null;
  try { state.beatSource.stop(); } catch {}
  state.beatPlaying = false;
  playBeatBtn.textContent = '▶';
  clearInterval(progressInterval);
  toggleBeatPlayback();
}

// ─── STEP 3: Filters ────────────────────────────────────────────────────────
const filterDefs = {
  reverb:    { icon:'✨', label:'Reverb Mix',   unit:'%' },
  warmth:    { icon:'🔥', label:'Warmth Gain',  unit:'%' },
  compress:  { icon:'🎙️', label:'Compressie',   unit:'%' },
  smoothing: { icon:'🧬', label:'Smoothing',    unit:'%' },
};

document.querySelectorAll('.filter-btn').forEach(btn => {
  btn.addEventListener('click', () => {
    const f = btn.dataset.filter;
    state.filters[f] = !state.filters[f];
    btn.classList.toggle('active', state.filters[f]);
    renderFilterControls();
    showToast(state.filters[f]
      ? `${filterDefs[f].icon} ${f.toUpperCase()} ingeschakeld`
      : `${f.toUpperCase()} uitgeschakeld`);
  });
});

function renderFilterControls() {
  filterControls.innerHTML = '';
  Object.keys(state.filters).forEach(f => {
    if (!state.filters[f]) return;
    const d   = filterDefs[f];
    const row = document.createElement('div');
    row.className = 'filter-ctrl-row';
    const val = state.filterIntensity[f];
    row.innerHTML = `
      <label>${d.icon} ${d.label}</label>
      <input type="range" class="slider" min="0" max="100" value="${val}" data-filter="${f}">
      <span class="fc-val" id="fcv-${f}">${val}${d.unit}</span>`;
    filterControls.appendChild(row);
    row.querySelector('input').addEventListener('input', e => {
      state.filterIntensity[f] = parseInt(e.target.value);
      $('fcv-' + f).textContent = state.filterIntensity[f] + d.unit;
    });
  });
}

// ─── STEP 4: Recording ──────────────────────────────────────────────────────
let recAnimId = null;
let recAnalyser = null;

recordBtn.addEventListener('click', toggleRecording);

async function toggleRecording() {
  if (!state.recording) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      state.recStream  = stream;
      state.recChunks  = [];
      state.recSeconds = 0;

      // Visualiser
      const ctx      = getAudioCtx();
      const src      = ctx.createMediaStreamSource(stream);
      recAnalyser    = ctx.createAnalyser();
      recAnalyser.fftSize = 128;
      src.connect(recAnalyser);
      drawRecording();

      // MediaRecorder
      const mime = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus' : 'audio/webm';
      state.mediaRec = new MediaRecorder(stream, { mimeType: mime });
      state.mediaRec.ondataavailable = e => { if (e.data.size > 0) state.recChunks.push(e.data); };
      state.mediaRec.onstop = processRecording;
      state.mediaRec.start(200);

      state.recording = true;
      recordBtn.classList.add('recording');
      recordBtn.innerHTML = '<span class="rec-dot"></span> STOP RECORDING';
      recStatusEl.textContent = '🔴 Aan het opnemen...';

      state.recTimer = setInterval(() => {
        state.recSeconds++;
        recTimeEl.textContent = formatTimePad(state.recSeconds);
      }, 1000);

    } catch(err) {
      showToast('❌ Microfoon toegang geweigerd.');
      console.error(err);
    }
  } else {
    stopRecording();
  }
}

function stopRecording() {
  if (!state.recording) return;
  state.recording = false;
  clearInterval(state.recTimer);
  cancelAnimationFrame(recAnimId);
  state.mediaRec.stop();
  state.recStream.getTracks().forEach(t => t.stop());
  recordBtn.classList.remove('recording');
  recordBtn.innerHTML = '<span class="rec-dot"></span> START RECORDING';
  recStatusEl.textContent = '⏳ Verwerken...';
}

function processRecording() {
  const blob = new Blob(state.recChunks, { type: 'audio/webm' });
  state.recBlob = blob;
  recStatusEl.textContent = `✅ Opname klaar (${formatTimePad(state.recSeconds)}) — klaar om te mixen`;
  showToast('✅ Opname opgeslagen!');
  clearRecCanvas();
}

function drawRecording() {
  const canvas = recCanvas;
  const dpr    = window.devicePixelRatio || 1;
  canvas.width  = canvas.offsetWidth  * dpr;
  canvas.height = canvas.offsetHeight * dpr;
  const ctx2 = canvas.getContext('2d');
  const bufLen = recAnalyser.frequencyBinCount;
  const data   = new Uint8Array(bufLen);
  const W = canvas.offsetWidth, H = canvas.offsetHeight;

  function draw() {
    recAnimId = requestAnimationFrame(draw);
    recAnalyser.getByteTimeDomainData(data);
    ctx2.clearRect(0, 0, W * dpr, H * dpr);
    ctx2.lineWidth   = 2.5;
    ctx2.strokeStyle = '#ff4466';
    ctx2.shadowColor = '#ff4466';
    ctx2.shadowBlur  = 8;
    ctx2.beginPath();
    const sliceW = (W * dpr) / bufLen;
    let x = 0;
    for (let i = 0; i < bufLen; i++) {
      const v = data[i] / 128;
      const y = (v * H * dpr) / 2;
      if (i === 0) ctx2.moveTo(x, y);
      else ctx2.lineTo(x, y);
      x += sliceW;
    }
    ctx2.lineTo(W * dpr, (H * dpr) / 2);
    ctx2.stroke();
  }
  draw();
}

function clearRecCanvas() {
  const canvas = recCanvas;
  const ctx2 = canvas.getContext('2d');
  ctx2.clearRect(0, 0, canvas.width, canvas.height);
}

// ─── STEP 5: Mix & Export ────────────────────────────────────────────────────
stemVolEl.addEventListener('input', () => {
  state.stemVolume = parseInt(stemVolEl.value);
  $('stemVolVal').textContent = state.stemVolume + '%';
});
beatVolEl.addEventListener('input', () => {
  state.beatVolume = parseInt(beatVolEl.value);
  $('beatVolVal').textContent = state.beatVolume + '%';
});
reverbMixEl.addEventListener('input', () => {
  state.reverbMix = parseInt(reverbMixEl.value);
  $('reverbMixVal').textContent = state.reverbMix + '%';
});

$('mixBtn').addEventListener('click', async () => {
  if (!state.beatBuffer && !state.recBlob) {
    showToast('⚠️ Laad eerst een beat en neem iets op.'); return;
  }
  showToast('🎚️ Mix preview afspelen...');

  const ctx = getAudioCtx();
  await ctx.resume();

  // Beat
  if (state.beatBuffer) {
    const src  = ctx.createBufferSource();
    src.buffer = state.beatBuffer;
    src.playbackRate.value = Math.pow(2, state.pitch / 12);
    const gain = ctx.createGain();
    gain.gain.value = state.beatVolume / 100;
    src.connect(gain);

    if (state.filters.reverb) {
      const convolver = ctx.createConvolver();
      convolver.buffer = makeImpulse(ctx, state.reverbMix / 100 * 3);
      gain.connect(convolver);
      const rGain = ctx.createGain();
      rGain.gain.value = state.reverbMix / 100;
      convolver.connect(rGain);
      rGain.connect(ctx.destination);
      const dryGain = ctx.createGain();
      dryGain.gain.value = 1 - state.reverbMix / 100;
      gain.connect(dryGain);
      dryGain.connect(ctx.destination);
    } else {
      gain.connect(ctx.destination);
    }
    src.start();
    setTimeout(() => { try { src.stop(); } catch {} }, Math.min(state.beatDuration * 1000, 10000));
  }
});

$('exportBtn').addEventListener('click', async () => {
  if (!state.recBlob && !state.beatBuffer) {
    showToast('⚠️ Niets om te exporteren.'); return;
  }
  showToast('⬇️ Exporteren...');

  // Export recording blob if available, else a simple note
  if (state.recBlob) {
    const url  = URL.createObjectURL(state.recBlob);
    const link = document.createElement('a');
    link.href     = url;
    link.download = 'abelsoftware123-studio-opname.webm';
    link.click();
    URL.revokeObjectURL(url);
    showToast('✅ Opname geëxporteerd!');
  } else {
    // Export beat only
    const ctx   = getAudioCtx();
    const len   = state.beatBuffer.length;
    const offCtx = new OfflineAudioContext(2, len, ctx.sampleRate);
    const src    = offCtx.createBufferSource();
    src.buffer   = state.beatBuffer;
    src.playbackRate.value = Math.pow(2, state.pitch / 12);
    const gain   = offCtx.createGain();
    gain.gain.value = state.beatVolume / 100;
    src.connect(gain); gain.connect(offCtx.destination);
    src.start();
    const rendered = await offCtx.startRendering();
    const wavBlob  = audioBufferToWav(rendered);
    const url      = URL.createObjectURL(wavBlob);
    const link     = document.createElement('a');
    link.href      = url; link.download = 'abelsoftware123-beat-mix.wav';
    link.click(); URL.revokeObjectURL(url);
    showToast('✅ Beat geëxporteerd als WAV!');
  }
});

// ─── Helpers ─────────────────────────────────────────────────────────────────
function formatTime(secs) {
  secs = Math.max(0, Math.round(secs));
  return Math.floor(secs / 60) + ':' + String(secs % 60).padStart(2, '0');
}
function formatTimePad(s) {
  return String(Math.floor(s/60)).padStart(2,'0') + ':' + String(s%60).padStart(2,'0');
}

function makeImpulse(ctx, duration = 2) {
  const sr = ctx.sampleRate;
  const len = sr * duration;
  const buf = ctx.createBuffer(2, len, sr);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    for (let i = 0; i < len; i++)
      d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 2);
  }
  return buf;
}

function audioBufferToWav(buffer) {
  const numCh  = buffer.numberOfChannels;
  const len    = buffer.length;
  const sr     = buffer.sampleRate;
  const ab     = new ArrayBuffer(44 + len * numCh * 2);
  const view   = new DataView(ab);
  const writeStr = (o, s) => { for (let i=0;i<s.length;i++) view.setUint8(o+i, s.charCodeAt(i)); };
  writeStr(0,'RIFF');
  view.setUint32(4, 36 + len * numCh * 2, true);
  writeStr(8,'WAVE'); writeStr(12,'fmt ');
  view.setUint32(16,16,true); view.setUint16(20,1,true);
  view.setUint16(22,numCh,true); view.setUint32(24,sr,true);
  view.setUint32(28,sr*numCh*2,true); view.setUint16(32,numCh*2,true);
  view.setUint16(34,16,true); writeStr(36,'data');
  view.setUint32(40,len*numCh*2,true);
  let offset = 44;
  for (let i = 0; i < len; i++) {
    for (let ch = 0; ch < numCh; ch++) {
      const s = Math.max(-1, Math.min(1, buffer.getChannelData(ch)[i]));
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
      offset += 2;
    }
  }
  return new Blob([ab], { type: 'audio/wav' });
}

// ─── Init ────────────────────────────────────────────────────────────────────
window.addEventListener('resize', () => {
  if (state.beatBuffer) drawWaveform(state.beatBuffer);
});

console.log('%c🎤 Abelsoftware123 AI Studio geladen', 'color:#00c8ff;font-size:14px;font-weight:bold;');
