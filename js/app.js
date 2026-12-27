// Sakinah Read — app controller.
// Static site, no server, no account. Progress lives in this browser's localStorage.

import {
  audioUrl,
  buildQuran,
  getSurah,
  nextRef,
  prevRef,
} from './quran.js';
import {
  LIMITS,
  clockLabel,
  continueTarget,
  dailyCount,
  defaultState,
  isVerseRead,
  loadState,
  progressLabel,
  recordVerseRead,
  saveState,
  secondsLabel,
  setLast,
  setSettings,
  surahProgress,
  todayKey,
  totalReadCount,
} from './progress.js';

const appEl = document.getElementById('app');

let quran = null;
let state = defaultState();
let reciterIds = [];
let route = { name: 'home' };
let reader = null;
let pendingFocus = null;
let persistFailed = false;

let storage = null;
try {
  storage = window.localStorage;
} catch {
  storage = null;
}

// One shared audio element for recitation. Created once so the event handlers stay attached.
const audio = new Audio();
audio.preload = 'none';
let audioWatchdog = null;

function clearAudioWatchdog() {
  if (audioWatchdog !== null) {
    clearTimeout(audioWatchdog);
    audioWatchdog = null;
  }
}

/* ---------- tiny helpers ---------- */

const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ESCAPES[c]);

const svg = (inner) => `<svg class="ico" viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${inner}</svg>`;

const ICONS = {
  home: svg('<path d="M4 11.5 12 5l8 6.5"/><path d="M6.5 10.5V19h11v-8.5"/>'),
  surahs: svg('<path d="M12 7c-2-1.4-4.6-2-8-2v13c3.4 0 6 .6 8 2 2-1.4 4.6-2 8-2V5c-3.4 0-6 .6-8 2z"/><path d="M12 7v13"/>'),
  settings: svg('<path d="M5 8h14M5 16h14"/><circle cx="9" cy="8" r="2"/><circle cx="15" cy="16" r="2"/>'),
  play: svg('<path d="M8 5.5v13l11-6.5z" fill="currentColor" stroke="none"/>'),
  stop: svg('<rect x="6.5" y="6.5" width="11" height="11" rx="1.5" fill="currentColor" stroke="none"/>'),
  timer: svg('<circle cx="12" cy="13" r="7.5"/><path d="M12 9.5V13l2.5 1.8"/><path d="M9.5 3h5"/>'),
  repeat: svg('<path d="M4 12a8 8 0 0 1 13.7-5.6L20 8.5"/><path d="M20 4.5v4h-4"/><path d="M20 12a8 8 0 0 1-13.7 5.6L4 15.5"/><path d="M4 19.5v-4h4"/>'),
  arrowRight: svg('<path d="M5 12h14M13 6l6 6-6 6"/>'),
  arrowLeft: svg('<path d="M19 12H5M11 6l-6 6 6 6"/>'),
};

function persist() {
  const ok = saveState(storage, state);
  if (!ok) persistFailed = true;
  return ok;
}

/* ---------- routing ---------- */

function parseRoute() {
  const parts = location.hash.replace(/^#\/?/, '').split('/').filter(Boolean);
  if (parts[0] === 'surahs') return { name: 'surahs' };
  if (parts[0] === 'settings') return { name: 'settings' };
  if (parts[0] === 'about') return { name: 'about' };
  if (parts[0] === 'read' && parts[1] !== undefined) {
    return {
      name: 'read',
      surah: Number(parts[1]),
      verse: parts[2] !== undefined ? Number(parts[2]) : null,
    };
  }
  return { name: 'home' };
}

function navigateTo(hash, focusId = null) {
  pendingFocus = focusId;
  if (location.hash === hash) {
    handleRouteChange();
  } else {
    location.hash = hash;
  }
}

function handleRouteChange() {
  leaveReader();
  route = parseRoute();
  const focusId = pendingFocus ?? 'main';
  pendingFocus = null;
  render({ focusId });
}

/* ---------- audio + read-aloud timer ---------- */

function currentReciter() {
  return quran.reciterById.get(state.settings.reciter) ?? quran.reciters[0];
}

function stopTimerSilently() {
  if (!reader) return;
  if (reader.intervalId) {
    clearInterval(reader.intervalId);
    reader.intervalId = null;
  }
  if (reader.phase === 'reading') {
    reader.phase = 'idle';
    reader.remaining = 0;
  }
}

function stopEverything(message = 'Stopped.') {
  if (!reader) return;
  clearInterval(reader.intervalId);
  reader.intervalId = null;
  clearAudioWatchdog();
  audio.pause();
  reader.phase = 'idle';
  reader.remaining = 0;
  reader.status = message;
  reader.statusKind = '';
  syncReaderUI();
}

function leaveReader() {
  if (!reader) return;
  clearInterval(reader.intervalId);
  reader.intervalId = null;
  clearAudioWatchdog();
  audio.pause();
  reader = null;
}

function audioFailed() {
  if (!reader || reader.phase !== 'playing') return;
  clearAudioWatchdog();
  audio.pause();
  reader.phase = 'idle';
  reader.status = 'The reciter’s audio did not load. You may be offline. Press “Read it myself” to practise without it.';
  reader.statusKind = 'error';
  syncReaderUI();
}

async function playVerse() {
  if (!reader) return;
  stopTimerSilently();
  const reciter = currentReciter();
  audio.pause();
  audio.src = audioUrl(reciter, reader.surah, reader.verse);
  reader.phase = 'playing';
  reader.status = `Playing ${reciter.name}, verse ${reader.verse}.`;
  reader.statusKind = '';
  syncReaderUI();

  if (navigator.onLine === false) {
    audioFailed();
    return;
  }
  // If the stream hangs (weak connection, blocked request), fall back to the plain message.
  clearAudioWatchdog();
  audioWatchdog = setTimeout(() => {
    audioWatchdog = null;
    if (reader && reader.phase === 'playing' && audio.readyState < 3) audioFailed();
  }, 10000);
  try {
    await audio.play();
  } catch (error) {
    if (error && error.name === 'AbortError') return; // stopped by the reader
    audioFailed();
  }
}

function onAudioEnded() {
  clearAudioWatchdog();
  if (!reader || reader.phase !== 'playing') return;
  if (reader.repeat) {
    audio.currentTime = 0;
    audio.play().catch((error) => {
      if (error && error.name !== 'AbortError') audioFailed();
    });
    return;
  }
  startReadTimer();
}

function onAudioError() {
  audioFailed();
}

function startReadTimer() {
  if (!reader) return;
  audio.pause();
  clearInterval(reader.intervalId);
  const seconds = state.settings.readSeconds;
  reader.phase = 'reading';
  reader.timerTotal = seconds;
  reader.remaining = seconds;
  reader.endAt = performance.now() + seconds * 1000;
  reader.status = `Reading aloud. ${secondsLabel(seconds)} on the clock.`;
  reader.statusKind = '';
  reader.intervalId = setInterval(tickTimer, 100);
  syncReaderUI();
}

function tickTimer() {
  if (!reader || reader.phase !== 'reading') return;
  reader.remaining = Math.max(0, (reader.endAt - performance.now()) / 1000);
  if (reader.remaining <= 0.02) {
    finishReadTimer();
    return;
  }
  syncReaderUI();
}

function finishReadTimer() {
  if (!reader) return;
  clearInterval(reader.intervalId);
  reader.intervalId = null;
  audio.pause();
  const { surah, verse } = reader;
  const alreadyToday = state.daily.date === todayKey() && state.daily.keys.includes(`${surah}:${verse}`);
  reader.phase = 'done';
  reader.remaining = 0;
  state = recordVerseRead(state, surah, verse, todayKey());
  persist();
  reader.status = alreadyToday
    ? 'Time is up. You have read this verse today. Next verse when you are ready.'
    : 'Time is up. Verse saved for today. Next verse when you are ready.';
  reader.statusKind = 'done';
  syncReaderUI();

  const active = document.activeElement;
  const inReader = !active || active === document.body
    || (active instanceof Element && active.closest('.verse-card, #timer-panel, #status, .flow, .flow-meta, .btn'));
  if (inReader) document.getElementById('btn-next')?.focus({ preventScroll: true });
}

function toggleRead() {
  if (!reader) return;
  if (reader.phase === 'reading') {
    stopTimerSilently();
    reader.status = 'Timer stopped.';
    reader.statusKind = '';
    syncReaderUI();
    return;
  }
  startReadTimer();
}

function toggleRepeat() {
  if (!reader) return;
  reader.repeat = !reader.repeat;
  reader.status = reader.repeat ? 'Repeat is on. This verse will play again when it ends.' : 'Repeat is off.';
  reader.statusKind = '';
  syncReaderUI();
}

function goNext() {
  if (!reader || reader.finished) return;
  leaveReaderAudioOnly();
  state = recordVerseRead(state, reader.surah, reader.verse, todayKey());
  persist();
  const next = nextRef(quran, reader.surah, reader.verse);
  if (next && next.surah === reader.surah) {
    state = setLast(state, next.surah, next.verse);
    persist();
    navigateTo(`#/read/${next.surah}/${next.verse}`, 'verse-card');
  } else {
    // Last verse of the surah: pause on a quiet completion page instead of rushing on.
    reader.finished = true;
    render({ focusId: 'finish-title' });
  }
}

function leaveReaderAudioOnly() {
  if (!reader) return;
  clearInterval(reader.intervalId);
  reader.intervalId = null;
  clearAudioWatchdog();
  audio.pause();
}

function goPrev() {
  if (!reader) return;
  const prev = prevRef(quran, reader.surah, reader.verse);
  if (!prev) return;
  leaveReaderAudioOnly();
  state = setLast(state, prev.surah, prev.verse);
  persist();
  navigateTo(`#/read/${prev.surah}/${prev.verse}`, 'verse-card');
}

/* ---------- reader state ---------- */

function startVerseFor(surah) {
  if (state.last && state.last.surah === surah.id) {
    const lastVerse = Math.min(Math.max(1, state.last.verse), surah.verseCount);
    if (!isVerseRead(state, surah.id, lastVerse)) return lastVerse;
    for (let v = lastVerse + 1; v <= surah.verseCount; v += 1) {
      if (!isVerseRead(state, surah.id, v)) return v;
    }
  }
  for (const verse of surah.verses) {
    if (!isVerseRead(state, surah.id, verse.n)) return verse.n;
  }
  return 1;
}

function prepareReader(surah) {
  let verse = route.verse;
  if (!Number.isInteger(verse) || verse < 1 || verse > surah.verseCount) {
    verse = startVerseFor(surah);
    history.replaceState(null, '', `#/read/${surah.id}/${verse}`);
  }
  route.verse = verse;
  reader = {
    surah: surah.id,
    verse,
    phase: 'idle',
    repeat: false,
    remaining: 0,
    timerTotal: state.settings.readSeconds,
    endAt: 0,
    intervalId: null,
    finished: false,
    status: 'Press Listen to hear the verse. The read-aloud timer starts when the reciter finishes.',
    statusKind: '',
  };
  if (!state.last || state.last.surah !== surah.id || state.last.verse !== verse) {
    state = setLast(state, surah.id, verse);
    persist();
  }
}

function setLabel(button, text) {
  const label = button.querySelector('.btn-label');
  if (label) label.textContent = text;
}

function syncReaderUI() {
  if (!reader || route.name !== 'read') return;
  const byId = (id) => document.getElementById(id);
  const listenBtn = byId('btn-listen');
  if (!listenBtn) return;

  const playing = reader.phase === 'playing';
  const reading = reader.phase === 'reading';
  const done = reader.phase === 'done';

  setLabel(listenBtn, playing ? 'Stop listening' : 'Listen');
  listenBtn.classList.toggle('is-active', playing);

  const readBtn = byId('btn-read');
  setLabel(readBtn, reading ? 'Stop timer' : `Read it myself · ${secondsLabel(state.settings.readSeconds)}`);
  readBtn.classList.toggle('is-active', reading);

  const ready = done || isVerseRead(state, reader.surah, reader.verse);
  const nextBtn = byId('btn-next');
  nextBtn.classList.toggle('btn-primary', ready);
  nextBtn.classList.toggle('btn-outline', !ready);

  const repeatBtn = byId('btn-repeat');
  repeatBtn.setAttribute('aria-pressed', String(reader.repeat));
  repeatBtn.classList.toggle('is-on', reader.repeat);

  const prevBtn = byId('btn-prev');
  prevBtn.disabled = !prevRef(quran, reader.surah, reader.verse);

  const panel = byId('timer-panel');
  panel.hidden = !(reading || done);
  const total = Math.max(1, reader.timerTotal || state.settings.readSeconds);
  const fraction = reading ? Math.max(0, Math.min(1, reader.remaining / total)) : 0;
  byId('timer-fill').style.transform = `scaleX(${fraction})`;
  byId('timer-clock').textContent = reading ? clockLabel(reader.remaining) : clockLabel(0);
  byId('timer-label').textContent = reading ? 'Read aloud at your own pace' : 'Time is up · saved for today';

  const status = byId('status');
  if (status && status.textContent !== reader.status) status.textContent = reader.status;
  if (status) status.dataset.kind = reader.statusKind;
  byId('verse-card')?.classList.toggle('is-done', done);
}

/* ---------- shared markup ---------- */

function header(active) {
  const link = (key, href, label, icon) => {
    const current = active === key;
    return `<a href="${href}" class="nav-link${current ? ' is-current' : ''}"${current ? ' aria-current="page"' : ''}>${icon}<span>${label}</span></a>`;
  };
  return `<header class="site-header">
    <div class="wrap header-inner">
      <a class="brand" href="#/" aria-label="Sakinah Read, home">
        <span class="brand-ar" lang="ar" dir="rtl" aria-hidden="true">سكينة</span>
        <span class="brand-en">Sakinah Read</span>
      </a>
      <nav class="site-nav" aria-label="Main">
        ${link('home', '#/', 'Home', ICONS.home)}
        ${link('surahs', '#/surahs', 'Surahs', ICONS.surahs)}
        ${link('settings', '#/settings', 'Settings', ICONS.settings)}
      </nav>
    </div>
  </header>`;
}

function footer() {
  return `<footer class="site-footer">
    <div class="wrap footer-inner">
      <p class="privacy-line">Nothing you read, record or tap leaves your device.</p>
      <p class="footer-small"><a href="#/about">Data &amp; privacy</a><span class="sep" aria-hidden="true">·</span><a href="#/surahs">Surahs</a><span class="sep" aria-hidden="true">·</span><a href="#/settings">Settings</a></p>
      ${persistFailed ? '<p class="footer-warn">This browser blocked saving your progress. It will be kept for this visit only.</p>' : ''}
    </div>
  </footer>`;
}

/* ---------- pages ---------- */

function homePage() {
  const target = continueTarget(state, quran);
  const today = dailyCount(state, todayKey());
  const total = totalReadCount(state);

  let card;
  if (target.done) {
    card = `<section class="continue-card" aria-labelledby="continue-title">
      <p class="card-label">Alhamdulillah</p>
      <h2 id="continue-title" class="card-title">You have read the whole set.</h2>
      <p class="card-text">Al-Fatihah and Juz 'Amma are complete. Read any surah again whenever you like.</p>
      <div class="card-actions"><a class="btn btn-primary" href="#/surahs">Browse surahs ${ICONS.arrowRight}</a></div>
    </section>`;
  } else {
    const surah = getSurah(quran, target.surah);
    card = `<section class="continue-card" aria-labelledby="continue-title">
      <p class="card-label">${target.fresh ? 'Begin here' : 'Continue'}</p>
      <h2 id="continue-title" class="card-title">${esc(surah.name)} <span class="card-dot" aria-hidden="true">·</span> Verse ${target.verse} of ${surah.verseCount}</h2>
      <p class="card-text">${target.fresh
        ? 'Start with Al-Fatihah. Listen to one verse, read it aloud, then move on when you are ready.'
        : 'Pick up where you stopped. Nothing here is rushed.'}</p>
      <div class="card-actions">
        <a class="btn btn-primary" href="#/read/${surah.id}/${target.verse}">${target.fresh ? 'Start reading' : 'Continue reading'} ${ICONS.arrowRight}</a>
        <a class="btn-quiet" href="#/surahs">All surahs</a>
      </div>
    </section>`;
  }

  return `<div class="page home">
    <section class="hero" aria-labelledby="hero-title">
      <p class="ornament" aria-hidden="true"><span></span><i></i><span></span></p>
      <p class="hero-ar" lang="ar" dir="rtl" aria-hidden="true">سكينة</p>
      <h1 id="hero-title" class="hero-title">Sakinah Read</h1>
      <p class="hero-lead">A quiet place to practise reading the Quran aloud. No one is listening. Take your time.</p>
    </section>

    <div class="wrap-narrow">
      ${card}
      <p class="today-line"><span class="today-dot" aria-hidden="true"></span>Today · <strong>${today}</strong> ${today === 1 ? 'verse' : 'verses'} read<span class="sep" aria-hidden="true">·</span><span class="today-total">${total} of ${quran.totalVerses} verses so far</span></p>
    </div>

    <section class="wrap how" aria-labelledby="how-title">
      <h2 id="how-title" class="section-title">How practice works</h2>
      <ol class="steps">
        <li class="step">
          <span class="step-num" aria-hidden="true">1</span>
          <h3>Listen</h3>
          <p>Hear the verse from a reciter you choose.</p>
        </li>
        <li class="step">
          <span class="step-num" aria-hidden="true">2</span>
          <h3>Read aloud</h3>
          <p>A soft timer holds the space while you read it yourself.</p>
        </li>
        <li class="step">
          <span class="step-num" aria-hidden="true">3</span>
          <h3>Move on</h3>
          <p>Go to the next verse when you are ready. Your place is saved.</p>
        </li>
      </ol>
    </section>

    <section class="wrap-narrow" aria-label="Privacy promise">
      <div class="promise">
        <p class="promise-line">Nothing you read, record or tap leaves your device.</p>
        <p class="promise-text">No account. No tracking. Your place and your daily count are saved only in this browser. The only thing fetched from the internet is the reciter's audio, when you press Listen.</p>
      </div>
    </section>
  </div>`;
}

function surahRow(surah) {
  const progress = surahProgress(state, surah.id, surah.verseCount);
  const percent = Math.round((progress.read / surah.verseCount) * 100);
  return `<li class="surah-item">
    <a class="surah-link" href="#/read/${surah.id}">
      <span class="surah-num" aria-hidden="true">${surah.id}</span>
      <span class="surah-main">
        <span class="surah-name">${esc(surah.name)}</span>
        <span class="surah-meta">${esc(surah.meaning)} · ${surah.verseCount} verses</span>
        <span class="surah-prog">
          <span class="thin-bar" aria-hidden="true"><span style="width:${percent}%"></span></span>
          <span class="surah-prog-text">${progressLabel(state, surah.id, surah.verseCount)}</span>
        </span>
      </span>
      <span class="surah-ar" lang="ar" dir="rtl">${esc(surah.arabic)}</span>
    </a>
  </li>`;
}

function surahsPage() {
  const fatiha = quran.surahs.filter((s) => s.id === 1);
  const juzAmma = quran.surahs.filter((s) => s.id !== 1);
  return `<div class="page wrap surahs-page">
    <header class="page-head">
      <p class="eyebrow">Al-Fatihah and Juz 'Amma · 38 surahs · ${quran.totalVerses} verses</p>
      <h1 id="page-title" tabindex="-1">Surahs</h1>
      <p class="lead">Tap a surah to open it at the first verse you have not read.</p>
    </header>
    <section class="surah-section" aria-labelledby="sec-fatiha">
      <h2 id="sec-fatiha" class="list-title">Al-Fatihah</h2>
      <ol class="surah-list">${fatiha.map(surahRow).join('')}</ol>
    </section>
    <section class="surah-section" aria-labelledby="sec-juz">
      <h2 id="sec-juz" class="list-title">Juz 'Amma <span class="list-title-sub">Surahs 78 to 114</span></h2>
      <ol class="surah-list">${juzAmma.map(surahRow).join('')}</ol>
    </section>
  </div>`;
}

function readerPage(surah) {
  const verse = surah.verses[reader.verse - 1];
  const percent = Math.round((reader.verse / surah.verseCount) * 100);
  const showTr = state.settings.showTransliteration && verse.tr;
  const showEn = state.settings.showTranslation && verse.en;
  const disabledPrev = !prevRef(quran, surah.id, reader.verse) ? ' disabled' : '';

  return `<div class="page reader-page">
    <div class="reader-shell">
      <nav class="reader-back" aria-label="Surah navigation">
        <a class="back-link" href="#/surahs">${ICONS.arrowLeft}<span>Surahs</span></a>
      </nav>

      <header class="reader-head">
        <h1 id="reader-title" class="reader-title" tabindex="-1">${esc(surah.name)} <span class="reader-ar" lang="ar" dir="rtl">${esc(surah.arabic)}</span></h1>
        <p class="reader-sub">Surah ${surah.id} · Verse ${reader.verse} of ${surah.verseCount}</p>
        <div class="thin-bar thin-bar-wide" aria-hidden="true"><span style="width:${percent}%"></span></div>
      </header>

      ${surah.showBasmala ? `<p class="basmala" lang="ar" dir="rtl">${esc(quran.basmala)}</p>` : ''}

      <article class="verse-card" id="verse-card" tabindex="-1" aria-label="Verse ${reader.verse} of ${surah.verseCount}">
        <p class="verse-ar" lang="ar" dir="rtl" style="--arabic-size:${state.settings.arabicSize}px"><span class="verse-text">${esc(verse.displayAr)}</span> <span class="ayah-mark">${verse.marker}</span></p>
        ${showTr ? `<p class="verse-tr" lang="en">${esc(verse.tr)}</p>` : ''}
        ${showEn ? `<div class="verse-rule" aria-hidden="true"></div><p class="verse-en" lang="en">${esc(verse.en)}</p>` : ''}
      </article>

      <div class="timer-panel" id="timer-panel" hidden>
        <div class="timer-head">
          <span class="timer-label" id="timer-label">Read aloud at your own pace</span>
          <span class="timer-clock" id="timer-clock" aria-hidden="true">0:00</span>
        </div>
        <div class="timer-track" aria-hidden="true"><span class="timer-fill" id="timer-fill"></span></div>
      </div>

      <p class="reader-status" id="status" role="status" aria-live="polite"></p>

      <div class="flow" role="group" aria-label="Practice controls">
        <button type="button" class="btn btn-primary flow-btn" id="btn-listen" data-action="listen">
          <span class="ico-wrap"><span class="ico-idle">${ICONS.play}</span><span class="ico-stop">${ICONS.stop}</span></span>
          <span class="btn-label">Listen</span>
        </button>
        <button type="button" class="btn btn-outline flow-btn" id="btn-read" data-action="read">
          <span class="ico-wrap"><span class="ico-idle">${ICONS.timer}</span><span class="ico-stop">${ICONS.stop}</span></span>
          <span class="btn-label">Read it myself · ${secondsLabel(state.settings.readSeconds)}</span>
        </button>
        <button type="button" class="btn btn-outline flow-btn" id="btn-next" data-action="next">
          <span class="btn-label">Next verse</span>
          ${ICONS.arrowRight}
        </button>
      </div>

      <div class="flow-meta">
        <button type="button" class="btn-quiet" id="btn-prev" data-action="prev"${disabledPrev}>${ICONS.arrowLeft}<span>Previous</span></button>
        <button type="button" class="chip" id="btn-repeat" data-action="repeat" aria-pressed="false">${ICONS.repeat}<span>Repeat verse</span></button>
      </div>

      <p class="key-hint">Keyboard: <kbd>←</kbd> previous <span class="sep" aria-hidden="true">·</span> <kbd>→</kbd> next <span class="sep" aria-hidden="true">·</span> <kbd>Esc</kbd> stop</p>
    </div>
  </div>`;
}

function finishPage(surah) {
  const next = nextRef(quran, surah.id, surah.verseCount);
  const nextSurah = next ? getSurah(quran, next.surah) : null;
  const today = dailyCount(state, todayKey());
  return `<div class="page wrap-narrow finish-page">
    <p class="eyebrow">Surah complete</p>
    <h1 id="finish-title" class="finish-title" tabindex="-1">${esc(surah.name)}</h1>
    <p class="finish-ar" lang="ar" dir="rtl">${esc(surah.arabic)}</p>
    <p class="ornament" aria-hidden="true"><span></span><i></i><span></span></p>
    <p class="lead">You reached the end of this surah. Take your time, and come back whenever you like.</p>
    <p class="today-line"><span class="today-dot" aria-hidden="true"></span>Today · <strong>${today}</strong> ${today === 1 ? 'verse' : 'verses'} read</p>
    <div class="finish-actions">
      ${nextSurah
        ? `<a class="btn btn-primary" href="#/read/${nextSurah.id}/1">Continue to ${esc(nextSurah.name)} ${ICONS.arrowRight}</a>`
        : '<a class="btn btn-primary" href="#/surahs">Back to all surahs</a>'}
      <a class="btn btn-outline" href="#/read/${surah.id}/1">Read ${esc(surah.name)} again</a>
    </div>
  </div>`;
}

function settingsPage() {
  const s = state.settings;
  const today = dailyCount(state, todayKey());
  const total = totalReadCount(state);
  const reciters = quran.reciters.map((r) => `<label class="reciter-option">
      <input type="radio" name="reciter" value="${esc(r.id)}" data-setting="reciter"${s.reciter === r.id ? ' checked' : ''}>
      <span class="reciter-text">
        <span class="reciter-name">${esc(r.name)}</span>
        <span class="reciter-sub">${esc(r.style)} <span class="reciter-ar" lang="ar" dir="rtl">${esc(r.arabic)}</span></span>
      </span>
    </label>`).join('');

  return `<div class="page wrap settings-page">
    <header class="page-head">
      <p class="eyebrow">Settings</p>
      <h1 id="page-title" tabindex="-1">Make it comfortable</h1>
      <p class="lead">Changes are saved in this browser only.</p>
    </header>

    <div class="settings-form">
      <section class="setting" aria-labelledby="set-reciter-title">
        <h2 class="setting-title" id="set-reciter-title">Reciter</h2>
        <p class="setting-hint">Used by the Listen button. Audio streams from everyayah.com and needs a connection.</p>
        <div class="reciter-list" role="radiogroup" aria-labelledby="set-reciter-title">${reciters}</div>
      </section>

      <section class="setting" aria-labelledby="set-arabic-title">
        <div class="range-row">
          <h2 class="setting-title" id="set-arabic-title"><label class="field-label" for="set-arabicSize">Arabic text size</label></h2>
          <output class="field-value" id="out-arabicSize" for="set-arabicSize">${s.arabicSize} px</output>
        </div>
        <input class="range" type="range" id="set-arabicSize" data-setting="arabicSize" min="${LIMITS.arabicSize.min}" max="${LIMITS.arabicSize.max}" step="${LIMITS.arabicSize.step}" value="${s.arabicSize}" aria-describedby="hint-arabicSize">
        <p class="setting-hint" id="hint-arabicSize">Size of the Quran text in the reader.</p>
        <p class="size-preview" id="size-preview" lang="ar" dir="rtl" aria-hidden="true" style="--arabic-size:${s.arabicSize}px">${esc(quran.basmala)} <span class="ayah-mark">۝١</span></p>
      </section>

      <section class="setting" aria-labelledby="set-display-title">
        <h2 class="setting-title" id="set-display-title">Text under the Arabic</h2>
        <label class="switch-row" for="set-showTransliteration">
          <span class="switch-text">
            <span class="switch-label">Transliteration</span>
            <span class="switch-hint">A Latin reading line under the Arabic, helpful while you learn.</span>
          </span>
          <input class="switch" type="checkbox" role="switch" id="set-showTransliteration" data-setting="showTransliteration"${s.showTransliteration ? ' checked' : ''}>
        </label>
        <label class="switch-row" for="set-showTranslation">
          <span class="switch-text">
            <span class="switch-label">Translation</span>
            <span class="switch-hint">A simple English translation under the verse.</span>
          </span>
          <input class="switch" type="checkbox" role="switch" id="set-showTranslation" data-setting="showTranslation"${s.showTranslation ? ' checked' : ''}>
        </label>
      </section>

      <section class="setting" aria-labelledby="set-timer-title">
        <div class="range-row">
          <h2 class="setting-title" id="set-timer-title"><label class="field-label" for="set-readSeconds">Read-aloud timer</label></h2>
          <output class="field-value" id="out-readSeconds" for="set-readSeconds">${secondsLabel(s.readSeconds)}</output>
        </div>
        <input class="range" type="range" id="set-readSeconds" data-setting="readSeconds" min="${LIMITS.readSeconds.min}" max="${LIMITS.readSeconds.max}" step="${LIMITS.readSeconds.step}" value="${s.readSeconds}" aria-describedby="hint-readSeconds">
        <p class="setting-hint" id="hint-readSeconds">How long the soft countdown runs after the reciter finishes, or when you press “Read it myself”.</p>
      </section>
    </div>

    <section class="setting data-setting" aria-labelledby="data-title">
      <h2 id="data-title" class="setting-title">Your progress</h2>
      <p class="data-line">Today · <strong>${today}</strong> ${today === 1 ? 'verse' : 'verses'} read</p>
      <p class="data-line">All time · <strong>${total}</strong> of ${quran.totalVerses} verses</p>
      <p class="setting-hint">Saved only in this browser. Clearing site data or using another device starts fresh.</p>
      <div class="data-actions">
        <button type="button" class="btn btn-quiet btn-danger" data-action="reset-progress">Reset progress</button>
      </div>
      <p class="data-status" id="settings-status" role="status" aria-live="polite"></p>
    </section>
  </div>`;
}

function externalLink(url, text) {
  return `<a href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(text)}<span class="sr-only"> (opens in a new tab)</span></a>`;
}

function aboutPage() {
  const meta = quran.meta;
  const sources = meta.sources.map((s) => `<li class="source">
      <p class="source-head"><span class="source-label">${esc(s.label)}</span>${s.url ? externalLink(s.url, s.name) : esc(s.name)}</p>
      <p class="source-line"><span class="source-key">Licence</span> ${esc(s.license)}</p>
      ${s.note ? `<p class="source-line"><span class="source-key">Note</span> ${esc(s.note)}</p>` : ''}
      ${s.notice ? `<blockquote class="tanzil-notice">${esc(s.notice)}</blockquote>` : ''}
    </li>`).join('');

  return `<div class="page wrap-narrow about-page">
    <header class="page-head">
      <p class="eyebrow">Data &amp; privacy</p>
      <h1 id="page-title" tabindex="-1">What is inside, and where it came from</h1>
    </header>

    <div class="promise">
      <p class="promise-line">Nothing you read, record or tap leaves your device.</p>
      <p class="promise-text">Sakinah Read has no account, no analytics, no cookies and no server of its own. Your place, your settings and your daily count are stored in this browser's local storage. They are never sent anywhere. Audio is streamed from everyayah.com only when you press Listen; after the first visit, the text and the app work without a connection.</p>
    </div>

    <section aria-labelledby="about-set">
      <h2 id="about-set">The text set</h2>
      <p>Al-Fatihah (surah 1) and Juz 'Amma (surahs 78 to 114): ${meta.surahCount} surahs and ${meta.verseCount} verses, in Hafs numbering. The text was retrieved on ${esc(meta.retrieved)} from ${externalLink(meta.dataset.url, 'quran-json')} (${esc(meta.dataset.license)}), which collects the sources below.</p>
      <p>${esc(meta.bismillahNote)}</p>
    </section>

    <section aria-labelledby="about-sources">
      <h2 id="about-sources">Sources and licences</h2>
      <ul class="sources">${sources}</ul>
    </section>

    <section aria-labelledby="about-translit">
      <h2 id="about-translit">About the transliteration</h2>
      <p>The transliteration line is the English transliteration with diacritics from quran-json. It is generated by rules from the Kemenag Arabic text. It has not been reviewed by a qualified reader, so treat it as a reading aid only. You can turn it off in Settings.</p>
    </section>

    <section aria-labelledby="about-fonts">
      <h2 id="about-fonts">Fonts and code</h2>
      <p>The Quran text is set in Amiri Quran and the interface in Newsreader. Both are bundled with the app and used under the SIL Open Font Licence 1.1. The app code is released under the MIT Licence. The bundled text keeps the licences listed above.</p>
    </section>

    <section aria-labelledby="about-not">
      <h2 id="about-not">What Sakinah Read is not</h2>
      <p>Sakinah Read is a practice helper. It is not a teacher and not a source of fatwa. It does not listen to you or correct your recitation. For tajweed and correction, sit with a qualified teacher.</p>
    </section>
  </div>`;
}

function bootError() {
  return `<div class="boot" role="alert">
    <p class="boot-title">Sakinah Read could not open its text</p>
    <p class="boot-text">Check your connection and try again. After the first visit, the text is kept for offline use.</p>
    <button type="button" class="btn btn-primary" data-action="reload">Try again</button>
  </div>`;
}

/* ---------- render ---------- */

function render({ focusId = 'main' } = {}) {
  if (!quran) return;
  let page;
  let title;
  let navKey = null;

  if (route.name === 'read') {
    const surah = getSurah(quran, route.surah);
    if (!surah) {
      location.replace('#/');
      return;
    }
    if (!reader) prepareReader(surah);
    navKey = 'surahs';
    if (reader.finished) {
      page = finishPage(surah);
      title = `Surah complete · ${surah.name} — Sakinah Read`;
    } else {
      page = readerPage(surah);
      title = `${surah.name}, verse ${reader.verse} — Sakinah Read`;
    }
  } else if (route.name === 'surahs') {
    page = surahsPage();
    title = 'Surahs — Sakinah Read';
    navKey = 'surahs';
  } else if (route.name === 'settings') {
    page = settingsPage();
    title = 'Settings — Sakinah Read';
    navKey = 'settings';
  } else if (route.name === 'about') {
    page = aboutPage();
    title = 'Data & privacy — Sakinah Read';
  } else {
    page = homePage();
    title = 'Sakinah Read — a quiet place to practise reading the Quran aloud';
    navKey = 'home';
  }

  appEl.innerHTML = `${header(navKey)}<main id="main" tabindex="-1">${page}</main>${footer()}`;
  document.title = title;
  window.scrollTo(0, 0);
  if (route.name === 'read' && reader && !reader.finished) syncReaderUI();
  const target = focusId ? document.getElementById(focusId) : null;
  if (target) target.focus({ preventScroll: true });
}

/* ---------- events ---------- */

function applySetting(key, value) {
  state = setSettings(state, { [key]: value }, reciterIds);
  persist();
  if (key === 'reciter' && reader && reader.phase === 'playing') {
    stopEverything('Reciter changed. Press Listen to hear the new reciter.');
  }
}

function updateRangeReadout(input) {
  const key = input.dataset.setting;
  const value = Number(input.value);
  if (key === 'arabicSize') {
    const out = document.getElementById('out-arabicSize');
    if (out) out.textContent = `${value} px`;
    const preview = document.getElementById('size-preview');
    if (preview) preview.style.setProperty('--arabic-size', `${value}px`);
    input.setAttribute('aria-valuetext', `${value} pixels`);
  } else if (key === 'readSeconds') {
    const out = document.getElementById('out-readSeconds');
    if (out) out.textContent = secondsLabel(value);
    input.setAttribute('aria-valuetext', secondsLabel(value));
  }
}

function resetProgress() {
  const ok = window.confirm('Reset all reading progress in this browser? Your settings will stay.');
  if (!ok) return;
  state = { ...defaultState(), settings: { ...state.settings } };
  persist();
  render({ focusId: 'page-title' });
  const status = document.getElementById('settings-status');
  if (status) status.textContent = 'Progress cleared.';
}

function bindEvents() {
  document.addEventListener('click', (event) => {
    const button = event.target instanceof Element ? event.target.closest('[data-action]') : null;
    if (!button) return;
    const action = button.dataset.action;
    if (action === 'listen') {
      if (reader?.phase === 'playing') stopEverything('Stopped.');
      else playVerse();
    } else if (action === 'read') {
      toggleRead();
    } else if (action === 'next') {
      goNext();
    } else if (action === 'prev') {
      goPrev();
    } else if (action === 'repeat') {
      toggleRepeat();
    } else if (action === 'reset-progress') {
      resetProgress();
    } else if (action === 'reload') {
      location.reload();
    }
  });

  document.addEventListener('input', (event) => {
    const input = event.target;
    if (input instanceof HTMLInputElement && input.type === 'range' && input.dataset.setting) {
      updateRangeReadout(input);
    }
  });

  document.addEventListener('change', (event) => {
    const input = event.target;
    if (!(input instanceof HTMLInputElement)) return;
    const key = input.dataset.setting;
    if (!key) return;
    if (input.type === 'radio') {
      if (input.checked) applySetting(key, input.value);
    } else if (input.type === 'checkbox') {
      applySetting(key, input.checked);
    } else if (input.type === 'range') {
      updateRangeReadout(input);
      applySetting(key, Number(input.value));
    }
  });

  document.addEventListener('keydown', (event) => {
    if (route.name !== 'read' || !reader || reader.finished) return;
    if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return;
    const target = event.target;
    if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|SELECT|TEXTAREA)$/.test(target.tagName))) return;
    if (event.key === 'Escape') {
      if (reader.phase !== 'idle') {
        event.preventDefault();
        stopEverything('Stopped.');
      }
    } else if (event.key === 'ArrowRight') {
      event.preventDefault();
      goNext();
    } else if (event.key === 'ArrowLeft') {
      event.preventDefault();
      goPrev();
    }
  });

  audio.addEventListener('ended', onAudioEnded);
  audio.addEventListener('error', onAudioError);
  audio.addEventListener('playing', clearAudioWatchdog);
  audio.addEventListener('pause', clearAudioWatchdog);
  window.addEventListener('hashchange', handleRouteChange);
}

/* ---------- start ---------- */

function registerServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  const local = location.hostname === 'localhost' || location.hostname === '127.0.0.1';
  if (location.protocol !== 'https:' && !local) return;
  navigator.serviceWorker.register('sw.js').catch(() => {});
}

async function boot() {
  if (location.protocol === 'file:') {
    appEl.innerHTML = `<div class="boot" role="alert">
      <p class="boot-title">Open Sakinah Read through a web address</p>
      <p class="boot-text">Your browser blocks the text file and offline features on file:// addresses. Run a small local server (see the README), or use the published site.</p>
    </div>`;
    return;
  }

  let raw;
  try {
    const response = await fetch('data/quran.json');
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    raw = await response.json();
    quran = buildQuran(raw);
  } catch {
    appEl.innerHTML = bootError();
    bindBootEvents();
    return;
  }

  reciterIds = quran.reciters.map((r) => r.id);
  state = loadState(storage, { today: todayKey(), knownReciters: reciterIds });
  route = parseRoute();
  bindEvents();
  render({ focusId: null });
  if (route.name !== 'read') {
    const main = document.getElementById('main');
    if (main) main.focus({ preventScroll: true });
  }
  registerServiceWorker();
}

function bindBootEvents() {
  appEl.querySelector('[data-action="reload"]')?.addEventListener('click', () => location.reload());
}

boot();
