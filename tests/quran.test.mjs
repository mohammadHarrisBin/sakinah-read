import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  audioUrl,
  ayahMarker,
  buildQuran,
  getSurah,
  getVerse,
  nextRef,
  pad3,
  prevRef,
  splitBasmala,
  toArabicDigits,
  verseKey,
} from '../js/quran.js';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const raw = JSON.parse(await readFile(resolve(ROOT, 'data/quran.json'), 'utf8'));
const quran = buildQuran(raw);

const BASMALA = 'بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ';

test('the data set covers Al-Fatihah and Juz Amma only', () => {
  assert.equal(quran.surahs.length, 38);
  assert.deepEqual(quran.order, [1, ...Array.from({ length: 37 }, (_, i) => 78 + i)]);
  assert.equal(quran.totalVerses, 571);
  assert.equal(quran.meta.surahCount, 38);
  assert.equal(quran.meta.verseCount, 571);
});

test('verse counts match the Hafs numbering', () => {
  const counts = {
    1: 7, 78: 40, 79: 46, 80: 42, 81: 29, 82: 19, 83: 36, 84: 25, 85: 22, 86: 17, 87: 19,
    88: 26, 89: 30, 90: 20, 91: 15, 92: 21, 93: 11, 94: 8, 95: 8, 96: 19, 97: 5, 98: 8,
    99: 8, 100: 11, 101: 11, 102: 8, 103: 3, 104: 9, 105: 5, 106: 4, 107: 7, 108: 3,
    109: 6, 110: 3, 111: 5, 112: 4, 113: 5, 114: 6,
  };
  for (const surah of quran.surahs) {
    assert.equal(surah.verseCount, counts[surah.id], `surah ${surah.id}`);
    assert.deepEqual(surah.verses.map((v) => v.n), Array.from({ length: counts[surah.id] }, (_, i) => i + 1));
  }
  assert.equal(Object.values(counts).reduce((a, b) => a + b, 0), 571);
});

test('known verse 1:1 is the basmala', () => {
  assert.equal(quran.meta.bismillah, BASMALA);
  const v = getVerse(quran, 1, 1);
  assert.equal(v.ar, BASMALA);
  assert.equal(v.displayAr, BASMALA, 'Al-Fatihah keeps the basmala in verse 1');
  assert.equal(v.en, 'In the name of God, the Gracious, the Merciful.');
  assert.equal(v.tr, 'Bismillāhir-raḥmānir-raḥīm');
});

test('known verse 112:1 keeps the Uthmani text and shows without the basmala prefix', () => {
  const v = getVerse(quran, 112, 1);
  assert.equal(v.ar, `${BASMALA} قُلْ هُوَ ٱللَّهُ أَحَدٌ`);
  assert.equal(v.displayAr, 'قُلْ هُوَ ٱللَّهُ أَحَدٌ');
  assert.equal(v.en, 'Say, “He is God, the One.');
  assert.equal(v.tr, 'Qul huwallāhu aḥad');
  assert.equal(getVerse(quran, 112, 2).displayAr, 'ٱللَّهُ ٱلصَّمَدُ');
});

test('every verse 1 in surahs 78-114 opens with the basmala in the stored text, and only verse 1 is stripped for display', () => {
  const tail = BASMALA.split(' ').slice(1).join(' '); // ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ
  for (const surah of quran.surahs) {
    if (surah.id === 1) continue;
    const stored = surah.verses[0].ar;
    assert.ok(stored.startsWith(BASMALA) || stored.indexOf(tail) === stored.indexOf(' ') + 1, `surah ${surah.id} verse 1 opens with the basmala`);
    const hidden = stored.length - surah.verses[0].displayAr.length;
    assert.ok(hidden === BASMALA.length + 1 || hidden === BASMALA.length + 2, `surah ${surah.id} hides only the basmala and the space after it`);
    assert.ok(!/\u0651?سْمِ/.test(surah.verses[0].displayAr.slice(0, 12)), `surah ${surah.id} display keeps no basmala`);
    for (const v of surah.verses.slice(1)) assert.equal(v.displayAr, v.ar);
  }
  // At-Tin and Al-Qadr carry Tanzil's shadda form of the basmala; the header still shows the plain basmala.
  for (const id of [95, 97]) {
    const v = getVerse(quran, id, 1);
    assert.equal(v.displayAr, v.ar.split(' ').slice(4).join(' '), `surah ${id} verse 1 without the basmala`);
    assert.ok(!v.displayAr.includes(tail.slice(0, 12)), `surah ${id} verse 1 keeps no basmala words`);
  }
});

test('every verse has Arabic, English and transliteration text', () => {
  const arabic = /[\u0600-\u06FF]/;
  for (const surah of quran.surahs) {
    for (const v of surah.verses) {
      assert.ok(arabic.test(v.ar), `${surah.id}:${v.n} Arabic`);
      assert.ok(/[A-Za-z]/.test(v.en), `${surah.id}:${v.n} English`);
      assert.ok(/[A-Za-z]/.test(v.tr), `${surah.id}:${v.n} transliteration`);
      assert.ok(!arabic.test(v.tr), `${surah.id}:${v.n} transliteration must not contain Arabic letters`);
      assert.ok(!/<\/?[a-z]/i.test(v.ar + v.en + v.tr), `${surah.id}:${v.n} must be plain text`);
    }
  }
});

test('splitBasmala is careful with text that is only the basmala', () => {
  assert.deepEqual(splitBasmala(BASMALA, 1, BASMALA), { text: BASMALA, hadBasmala: false });
  assert.deepEqual(splitBasmala(BASMALA, 112, BASMALA), { text: BASMALA, hadBasmala: false });
  assert.deepEqual(splitBasmala(`${BASMALA} قُلْ`, 112, BASMALA), { text: 'قُلْ', hadBasmala: true });
  assert.deepEqual(splitBasmala('قُلْ', 112, BASMALA), { text: 'قُلْ', hadBasmala: false });
});

test('verse markers use the Arabic End of Ayah sign and Arabic-Indic digits', () => {
  assert.equal(toArabicDigits(1), '١');
  assert.equal(toArabicDigits('112'), '١١٢');
  assert.equal(toArabicDigits('3:45'), '٣:٤٥');
  assert.equal(ayahMarker(1), '\u06DD١');
  assert.equal(ayahMarker(28), '\u06DD٢٨');
  assert.equal(getVerse(quran, 78, 28).marker, '\u06DD٢٨');
});

test('audio URLs point at everyayah.com with three-digit surah and verse', () => {
  const alafasy = quran.reciterById.get('alafasy');
  assert.equal(audioUrl(alafasy, 1, 1), 'https://everyayah.com/data/Alafasy_128kbps/001001.mp3');
  assert.equal(audioUrl(alafasy, 112, 1), 'https://everyayah.com/data/Alafasy_128kbps/112001.mp3');
  assert.equal(audioUrl(quran.reciterById.get('husary'), 114, 6), 'https://everyayah.com/data/Husary_128kbps/114006.mp3');
  assert.equal(audioUrl('https://example.test/data/X/', 78, 1), 'https://example.test/data/X/078001.mp3');
  assert.equal(pad3(7), '007');
  assert.throws(() => audioUrl({}, 1, 1));
});

test('all reciters have the fields the app needs, with unique ids', () => {
  assert.ok(quran.reciters.length >= 3);
  assert.equal(new Set(quran.reciters.map((r) => r.id)).size, quran.reciters.length);
  for (const r of quran.reciters) {
    assert.ok(r.id && r.name && r.arabic && r.baseUrl.startsWith('https://everyayah.com/data/'));
    assert.ok(r.urlTemplate.includes('{surah:03d}{ayah:03d}'));
    assert.equal(audioUrl(r, 1, 1), `${r.baseUrl}/001001.mp3`);
  }
  assert.ok(quran.reciterById.has('alafasy'));
});

test('nextRef and prevRef walk through the set across surah boundaries', () => {
  assert.deepEqual(nextRef(quran, 1, 1), { surah: 1, verse: 2 });
  assert.deepEqual(nextRef(quran, 1, 7), { surah: 78, verse: 1 });
  assert.deepEqual(nextRef(quran, 112, 4), { surah: 113, verse: 1 });
  assert.equal(nextRef(quran, 114, 6), null);
  assert.deepEqual(prevRef(quran, 1, 2), { surah: 1, verse: 1 });
  assert.equal(prevRef(quran, 1, 1), null);
  assert.deepEqual(prevRef(quran, 78, 1), { surah: 1, verse: 7 });
  assert.deepEqual(prevRef(quran, 113, 1), { surah: 112, verse: 4 });
  assert.equal(nextRef(quran, 2, 1), null, 'surahs outside the set are not in the index');
  assert.equal(getSurah(quran, 2), null);
  assert.equal(getVerse(quran, 1, 8), null);
  assert.equal(verseKey(112, 1), '112:1');
});

test('buildQuran rejects malformed data', () => {
  assert.throws(() => buildQuran(null), /missing/i);
  assert.throws(() => buildQuran({ meta: {}, surahs: [] }), /no surahs/i);
  assert.throws(() => buildQuran({ meta: {}, surahs: [{ id: 1, name: 'A', verses: [{ n: 1, ar: 'a', en: 'b' }] }] }), /basmala/i);
  assert.throws(() => buildQuran({ meta: { bismillah: 'x' }, surahs: [{ id: 1, name: 'A', verses: [{ n: 2, ar: 'a', en: 'b' }] }] }), /contiguous/i);
  assert.throws(() => buildQuran({ meta: { bismillah: 'x' }, surahs: [{ id: 1, name: 'A', verses: [{ n: 1, ar: '', en: 'b' }] }] }), /missing text/i);
  assert.throws(
    () => buildQuran({
      meta: { bismillah: 'x' },
      surahs: [
        { id: 1, name: 'A', verses: [{ n: 1, ar: 'a', en: 'b' }] },
        { id: 1, name: 'B', verses: [{ n: 1, ar: 'a', en: 'b' }] },
      ],
    }),
    /Duplicate/i,
  );
});

test('source and licence details are bundled with the data', () => {
  const fields = quran.meta.sources.map((s) => s.field);
  assert.deepEqual(fields, ['ar', 'en', 'tr', 'audio']);
  const ar = quran.meta.sources.find((s) => s.field === 'ar');
  assert.match(ar.license, /CC BY 3\.0/);
  assert.match(ar.notice, /Tanzil Quran Text/);
  const en = quran.meta.sources.find((s) => s.field === 'en');
  assert.match(en.license, /CC BY-ND 4\.0/);
  assert.match(en.name, /Talal Itani/);
  const tr = quran.meta.sources.find((s) => s.field === 'tr');
  assert.match(tr.note, /not been reviewed/i);
  assert.equal(quran.meta.dataset.license, 'CC BY-SA 4.0');
});
