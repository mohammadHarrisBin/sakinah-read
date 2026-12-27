// Reading progress and settings logic. Pure functions over a plain state object,
// so the same code runs in the browser (with localStorage) and in the tests.

export const STORAGE_KEY = 'sakinah-read:v1';
export const STATE_VERSION = 1;

export const DEFAULT_SETTINGS = Object.freeze({
  reciter: 'alafasy',
  arabicSize: 40,
  showTransliteration: true,
  showTranslation: true,
  readSeconds: 20,
});

export const LIMITS = Object.freeze({
  arabicSize: Object.freeze({ min: 28, max: 64, step: 2 }),
  readSeconds: Object.freeze({ min: 5, max: 90, step: 5 }),
});

/** Local calendar day as YYYY-MM-DD (not UTC, so "today" matches the reader's day). */
export function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function defaultState() {
  return {
    version: STATE_VERSION,
    settings: { ...DEFAULT_SETTINGS },
    last: null,
    read: {},
    daily: { date: null, keys: [] },
  };
}

function clampInt(value, { min, max }, fallback) {
  const n = Math.round(Number(value));
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function isPositiveInt(n) {
  return Number.isInteger(n) && n >= 1;
}

/** Accept any parsed JSON and return a valid state. Unknown or broken fields fall back to defaults. */
export function sanitizeState(raw, knownReciters) {
  const base = defaultState();
  if (!raw || typeof raw !== 'object') return base;

  const s = raw.settings && typeof raw.settings === 'object' ? raw.settings : {};
  const reciterOk = typeof s.reciter === 'string' && s.reciter.length > 0 && s.reciter.length <= 64
    && (!knownReciters || knownReciters.includes(s.reciter));
  base.settings = {
    reciter: reciterOk ? s.reciter : DEFAULT_SETTINGS.reciter,
    arabicSize: clampInt(s.arabicSize, LIMITS.arabicSize, DEFAULT_SETTINGS.arabicSize),
    showTransliteration: typeof s.showTransliteration === 'boolean' ? s.showTransliteration : DEFAULT_SETTINGS.showTransliteration,
    showTranslation: typeof s.showTranslation === 'boolean' ? s.showTranslation : DEFAULT_SETTINGS.showTranslation,
    readSeconds: clampInt(s.readSeconds, LIMITS.readSeconds, DEFAULT_SETTINGS.readSeconds),
  };

  if (raw.last && isPositiveInt(raw.last.surah) && isPositiveInt(raw.last.verse)) {
    base.last = { surah: raw.last.surah, verse: raw.last.verse };
  }

  if (raw.read && typeof raw.read === 'object' && !Array.isArray(raw.read)) {
    for (const [key, value] of Object.entries(raw.read)) {
      if (value === true && /^\d{1,3}:\d{1,3}$/.test(key)) base.read[key] = true;
    }
  }

  const d = raw.daily && typeof raw.daily === 'object' ? raw.daily : null;
  if (d && typeof d.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(d.date) && Array.isArray(d.keys)) {
    base.daily = {
      date: d.date,
      keys: [...new Set(d.keys.filter((k) => typeof k === 'string' && /^\d{1,3}:\d{1,3}$/.test(k)))],
    };
  }

  return base;
}

/** Read state from a Storage-like object. Broken JSON or storage errors give a fresh state. */
export function loadState(storage, { today = todayKey(), knownReciters } = {}) {
  let parsed = null;
  try {
    const text = storage?.getItem(STORAGE_KEY);
    if (text) parsed = JSON.parse(text);
  } catch {
    parsed = null;
  }
  return sanitizeState(parsed, knownReciters);
}

/** Save state. Returns true when the write succeeded (private mode or a full quota can fail). */
export function saveState(storage, state) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/** Change one or more settings; values are validated and clamped. */
export function setSettings(state, patch, knownReciters) {
  return sanitizeState({ ...state, settings: { ...state.settings, ...patch } }, knownReciters);
}

/** Remember the verse the reader is looking at, for the "Continue" card. */
export function setLast(state, surah, verse) {
  return { ...state, last: { surah: Number(surah), verse: Number(verse) } };
}

function keyOf(surah, verse) {
  return `${Number(surah)}:${Number(verse)}`;
}

/**
 * Mark a verse as read. Adds it to the set of verses read today (once per day)
 * and to the all-time set. Returns a new state.
 */
export function recordVerseRead(state, surah, verse, today = todayKey()) {
  const key = keyOf(surah, verse);
  const dailyKeys = state.daily.date === today ? state.daily.keys : [];
  const read = state.read[key] ? state.read : { ...state.read, [key]: true };
  return {
    ...state,
    read,
    daily: {
      date: today,
      keys: dailyKeys.includes(key) ? [...dailyKeys] : [...dailyKeys, key],
    },
  };
}

/** Has this verse ever been marked as read? */
export function isVerseRead(state, surah, verse) {
  return state.read[keyOf(surah, verse)] === true;
}

/** Number of verses read today. A stored count from an earlier day reads as 0. */
export function dailyCount(state, today = todayKey()) {
  return state.daily.date === today ? state.daily.keys.length : 0;
}

/** How many verses of a surah have been marked as read. */
export function surahReadCount(state, surah) {
  const prefix = `${Number(surah)}:`;
  let count = 0;
  for (const key of Object.keys(state.read)) {
    if (key.startsWith(prefix)) count += 1;
  }
  return count;
}

/** Verses of a surah read (capped at the surah length) and whether all of them are read. */
export function surahProgress(state, surah, verseCount) {
  const read = Math.min(surahReadCount(state, surah), verseCount);
  return { read, total: verseCount, complete: read >= verseCount };
}

/** Total verses marked as read across the whole set. */
export function totalReadCount(state) {
  return Object.keys(state.read).length;
}

/**
 * Where "Continue" should take the reader.
 *
 * - No saved place yet: first surah in the set, verse 1, `fresh: true`.
 * - Saved place not yet marked as read: go back to that verse.
 * - Saved place already marked as read: go to the next verse that is not read,
 *   across surah boundaries. When nothing is left, `done: true`.
 *
 * `quran` only needs `order` (surah ids in reading order) and `surahById` (with verseCount).
 */
export function continueTarget(state, quran) {
  const first = quran.order[0];
  if (!state.last) return { surah: first, verse: 1, fresh: true };
  const start = { surah: state.last.surah, verse: state.last.verse };
  const surah = quran.surahById.get(start.surah);
  if (!surah || start.verse > surah.verseCount) return { surah: first, verse: 1, fresh: true };

  if (!isVerseRead(state, start.surah, start.verse)) return { ...start, fresh: false };

  let s = start.surah;
  let v = start.verse;
  for (;;) {
    if (v < quran.surahById.get(s).verseCount) {
      v += 1;
    } else {
      const next = quran.order[quran.order.indexOf(s) + 1];
      if (next === undefined) return { surah: start.surah, verse: start.verse, fresh: false, done: true };
      s = next;
      v = 1;
    }
    if (!isVerseRead(state, s, v)) return { surah: s, verse: v, fresh: false };
  }
}

/** Short label used on cards and in the surah list. */
export function progressLabel(state, surah, verseCount) {
  const { read, total, complete } = surahProgress(state, surah, verseCount);
  if (complete) return 'Complete';
  if (read === 0) return 'Not started';
  return `${read} of ${total} read`;
}

/** "20 seconds", "1 minute", "1 minute 30 seconds" for timer controls. */
export function secondsLabel(seconds) {
  const n = Math.round(Number(seconds));
  if (n < 60) return `${n} second${n === 1 ? '' : 's'}`;
  const m = Math.floor(n / 60);
  const r = n % 60;
  const mPart = `${m} minute${m === 1 ? '' : 's'}`;
  return r ? `${mPart} ${r} seconds` : mPart;
}

/** mm:ss for the countdown display. */
export function clockLabel(seconds) {
  const n = Math.max(0, Math.ceil(Number(seconds)));
  const m = Math.floor(n / 60);
  const r = n % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}
