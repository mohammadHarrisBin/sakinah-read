import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildQuran } from '../js/quran.js';
import {
  DEFAULT_SETTINGS,
  LIMITS,
  STORAGE_KEY,
  clockLabel,
  continueTarget,
  dailyCount,
  defaultState,
  isVerseRead,
  loadState,
  progressLabel,
  recordVerseRead,
  sanitizeState,
  saveState,
  secondsLabel,
  setLast,
  setSettings,
  surahProgress,
  surahReadCount,
  todayKey,
  totalReadCount,
} from '../js/progress.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const quran = buildQuran(JSON.parse(await readFile(resolve(ROOT, 'data/quran.json'), 'utf8')));

function memoryStorage(initial = {}) {
  const data = { ...initial };
  return {
    data,
    getItem: (k) => (k in data ? data[k] : null),
    setItem: (k, v) => { data[k] = String(v); },
  };
}

const TODAY = '2026-12-27';

test('todayKey uses the local calendar date', () => {
  assert.equal(todayKey(new Date(2026, 11, 27, 23, 59)), '2026-12-27');
  assert.equal(todayKey(new Date(2026, 0, 5, 0, 1)), '2026-01-05');
});

test('default state has sensible settings and no progress', () => {
  const s = defaultState();
  assert.equal(s.last, null);
  assert.deepEqual(s.read, {});
  assert.equal(s.daily.date, null);
  assert.equal(s.settings.reciter, 'alafasy');
  assert.equal(s.settings.readSeconds, DEFAULT_SETTINGS.readSeconds);
  assert.equal(DEFAULT_SETTINGS.readSeconds, 20);
  assert.equal(LIMITS.arabicSize.min, 28);
  assert.equal(dailyCount(s, TODAY), 0);
  assert.equal(totalReadCount(s), 0);
});

test('recording a verse marks it read and counts it once for today', () => {
  let s = defaultState();
  s = recordVerseRead(s, 112, 1, TODAY);
  assert.equal(isVerseRead(s, 112, 1), true);
  assert.equal(isVerseRead(s, 112, 2), false);
  assert.equal(dailyCount(s, TODAY), 1);
  assert.equal(totalReadCount(s), 1);

  // Repeating the same verse on the same day does not inflate the daily count.
  s = recordVerseRead(s, 112, 1, TODAY);
  assert.equal(dailyCount(s, TODAY), 1);

  s = recordVerseRead(s, 112, 2, TODAY);
  assert.equal(dailyCount(s, TODAY), 2);
  assert.equal(totalReadCount(s), 2);
  assert.equal(surahReadCount(s, 112), 2);
});

test('the daily count starts again on a new day, while all-time progress stays', () => {
  let s = recordVerseRead(defaultState(), 1, 1, '2026-12-26');
  s = recordVerseRead(s, 1, 2, '2026-12-26');
  assert.equal(dailyCount(s, '2026-12-26'), 2);
  assert.equal(dailyCount(s, TODAY), 0);

  // Reading a previously read verse on a new day counts for the new day.
  s = recordVerseRead(s, 1, 1, TODAY);
  assert.equal(dailyCount(s, TODAY), 1);
  assert.equal(totalReadCount(s), 2);
  assert.deepEqual(s.daily, { date: TODAY, keys: ['1:1'] });
});

test('recordVerseRead does not mutate the old state', () => {
  const before = recordVerseRead(defaultState(), 1, 1, TODAY);
  const snapshot = JSON.stringify(before);
  const after = recordVerseRead(before, 1, 2, TODAY);
  assert.equal(JSON.stringify(before), snapshot);
  assert.equal(dailyCount(after, TODAY), 2);
  assert.equal(dailyCount(before, TODAY), 1);
});

test('surah progress and labels', () => {
  let s = defaultState();
  assert.deepEqual(surahProgress(s, 112, 4), { read: 0, total: 4, complete: false });
  assert.equal(progressLabel(s, 112, 4), 'Not started');

  s = recordVerseRead(s, 112, 1, TODAY);
  assert.deepEqual(surahProgress(s, 112, 4), { read: 1, total: 4, complete: false });
  assert.equal(progressLabel(s, 112, 4), '1 of 4 read');

  for (const n of [2, 3, 4]) s = recordVerseRead(s, 112, n, TODAY);
  assert.deepEqual(surahProgress(s, 112, 4), { read: 4, total: 4, complete: true });
  assert.equal(progressLabel(s, 112, 4), 'Complete');

  // A stale or over-counted read map is capped at the surah length.
  const extra = recordVerseRead(s, 112, 5, TODAY);
  assert.deepEqual(surahProgress(extra, 112, 4), { read: 4, total: 4, complete: true });
});

test('continueTarget starts at Al-Fatihah when nothing is saved', () => {
  assert.deepEqual(continueTarget(defaultState(), quran), { surah: 1, verse: 1, fresh: true });
});

test('continueTarget returns the saved verse while it is unread', () => {
  let s = setLast(defaultState(), 78, 12);
  assert.deepEqual(continueTarget(s, quran), { surah: 78, verse: 12, fresh: false });

  s = recordVerseRead(s, 78, 12, TODAY);
  assert.deepEqual(continueTarget(s, quran), { surah: 78, verse: 13, fresh: false });
});

test('continueTarget moves to the next unread verse and across surahs', () => {
  let s = recordVerseRead(setLast(defaultState(), 112, 4), 112, 4, TODAY);
  assert.deepEqual(continueTarget(s, quran), { surah: 113, verse: 1, fresh: false });

  // Verses 113:1 and 113:2 were already read earlier; skip them.
  s = recordVerseRead(s, 113, 1, '2026-12-20');
  s = recordVerseRead(s, 113, 2, '2026-12-20');
  assert.deepEqual(continueTarget(s, quran), { surah: 113, verse: 3, fresh: false });
});

test('continueTarget reports done when every verse after the saved place is read', () => {
  let s = setLast(defaultState(), 114, 6);
  for (const v of quran.surahs.find((x) => x.id === 114).verses) s = recordVerseRead(s, 114, v.n, TODAY);
  const target = continueTarget(s, quran);
  assert.equal(target.done, true);
  assert.equal(target.surah, 114);
  assert.equal(target.verse, 6);
});

test('continueTarget ignores a saved place outside the set', () => {
  const s = setLast(defaultState(), 2, 255);
  assert.deepEqual(continueTarget(s, quran), { surah: 1, verse: 1, fresh: true });
  const s2 = setLast(defaultState(), 112, 99);
  assert.deepEqual(continueTarget(s2, quran), { surah: 1, verse: 1, fresh: true });
});

test('setLast stores plain numbers', () => {
  const s = setLast(defaultState(), '78', '3');
  assert.deepEqual(s.last, { surah: 78, verse: 3 });
});

test('settings are validated and clamped', () => {
  const known = quran.reciters.map((r) => r.id);
  let s = setSettings(defaultState(), { reciter: 'husary', arabicSize: 52, showTranslation: false, readSeconds: 35 }, known);
  assert.deepEqual(s.settings, {
    reciter: 'husary',
    arabicSize: 52,
    showTransliteration: true,
    showTranslation: false,
    readSeconds: 35,
  });

  s = setSettings(s, { arabicSize: 500, readSeconds: 1 }, known);
  assert.equal(s.settings.arabicSize, 64);
  assert.equal(s.settings.readSeconds, 5);

  s = setSettings(s, { arabicSize: 'nonsense', readSeconds: -3, reciter: 'unknown-reciter' }, known);
  assert.equal(s.settings.arabicSize, DEFAULT_SETTINGS.arabicSize, 'NaN falls back to the default');
  assert.equal(s.settings.readSeconds, 5, 'a number below the range is clamped');
  assert.equal(s.settings.reciter, 'alafasy');
  assert.equal(setSettings(s, { readSeconds: 'nonsense' }).settings.readSeconds, DEFAULT_SETTINGS.readSeconds);

  assert.equal(setSettings(s, { arabicSize: 33.4 }).settings.arabicSize, 33, 'rounds to a whole pixel');
  assert.equal(setSettings(s, { arabicSize: 29 }).settings.arabicSize, 29, 'values inside the range are kept');
});

test('sanitizeState repairs corrupt or partial stored data', () => {
  assert.deepEqual(sanitizeState(null), defaultState());
  assert.deepEqual(sanitizeState('nope'), defaultState());
  assert.deepEqual(sanitizeState({ settings: null, last: 'x', read: [], daily: { date: 'yesterday', keys: 'no' } }), defaultState());

  const s = sanitizeState({
    version: 99,
    settings: { reciter: 'maher', arabicSize: 999, showTranslation: 'yes', showTransliteration: false, readSeconds: 60, extra: 1 },
    last: { surah: 1, verse: 0 },
    read: { '1:1': true, 'bad': true, '1:2': 'yes', '078:003': true },
    daily: { date: '2026-12-27', keys: ['1:1', '1:1', 'nope', 5] },
  }, quran.reciters.map((r) => r.id));
  assert.equal(s.version, 1);
  assert.deepEqual(s.settings, {
    reciter: 'maher',
    arabicSize: 64,
    showTransliteration: false,
    showTranslation: true,
    readSeconds: 60,
  });
  assert.equal(s.last, null, 'verse 0 is not a valid place');
  assert.deepEqual(Object.keys(s.read).sort(), ['078:003', '1:1']);
  assert.deepEqual(s.daily, { date: '2026-12-27', keys: ['1:1'] });
});

test('loadState and saveState round-trip through a Storage-like object', () => {
  const storage = memoryStorage();
  assert.deepEqual(loadState(storage, { today: TODAY }), defaultState());
  assert.equal(storage.getItem(STORAGE_KEY), null);

  let s = recordVerseRead(defaultState(), 1, 1, TODAY);
  s = setLast(s, 1, 2);
  s = setSettings(s, { reciter: 'minshawi', arabicSize: 48 }, ['minshawi', 'alafasy']);
  assert.equal(saveState(storage, s), true);
  assert.ok(storage.getItem(STORAGE_KEY));

  const loaded = loadState(storage, { today: TODAY, knownReciters: ['minshawi', 'alafasy'] });
  assert.deepEqual(loaded, s);
  assert.equal(loaded.last.verse, 2);
  assert.equal(dailyCount(loaded, TODAY), 1);
});

test('loadState recovers from broken JSON and saveState reports storage failures', () => {
  const broken = memoryStorage({ [STORAGE_KEY]: '{not json' });
  assert.deepEqual(loadState(broken, { today: TODAY }), defaultState());

  const throwing = {
    getItem() { throw new Error('blocked'); },
    setItem() { throw new Error('quota'); },
  };
  assert.deepEqual(loadState(throwing, { today: TODAY }), defaultState());
  assert.equal(saveState(throwing, defaultState()), false);
});

test('a stored reciter that no longer exists falls back to the default', () => {
  const s = sanitizeState({ settings: { reciter: 'removed' } }, ['alafasy', 'husary']);
  assert.equal(s.settings.reciter, 'alafasy');
  const kept = sanitizeState({ settings: { reciter: 'husary' } }, ['alafasy', 'husary']);
  assert.equal(kept.settings.reciter, 'husary');
});

test('secondsLabel and clockLabel read naturally', () => {
  assert.equal(secondsLabel(20), '20 seconds');
  assert.equal(secondsLabel(1), '1 second');
  assert.equal(secondsLabel(60), '1 minute');
  assert.equal(secondsLabel(90), '1 minute 30 seconds');
  assert.equal(clockLabel(20), '0:20');
  assert.equal(clockLabel(9.2), '0:10');
  assert.equal(clockLabel(0), '0:00');
  assert.equal(clockLabel(-5), '0:00');
  assert.equal(clockLabel(75), '1:15');
});
