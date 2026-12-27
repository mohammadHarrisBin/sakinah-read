// Pure helpers for the bundled Quran text set. Used by the browser app and by the tests.

export const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/** Convert Western digits in a number or string to Arabic-Indic digits (for verse markers). */
export function toArabicDigits(value) {
  return String(value).replace(/[0-9]/g, (d) => ARABIC_INDIC_DIGITS[Number(d)]);
}

/** Three-digit zero pad for EveryAyah file names (001, 078, 114). */
export function pad3(n) {
  return String(n).padStart(3, '0');
}

/** Stable key for one verse, e.g. "112:1". */
export function verseKey(surah, verse) {
  return `${Number(surah)}:${Number(verse)}`;
}

/**
 * EveryAyah audio URL for one verse.
 * `reciter` may be a reciter object from the data file or a base URL string.
 */
export function audioUrl(reciter, surah, verse) {
  const base = typeof reciter === 'string' ? reciter : reciter?.baseUrl;
  if (!base) throw new Error('A reciter with a baseUrl is required.');
  return `${base.replace(/\/+$/, '')}/${pad3(surah)}${pad3(verse)}.mp3`;
}

/**
 * Tanzil's Uthmani text includes the basmala at the start of verse 1 in every surah
 * except Al-Fatihah. We show the basmala once above the surah instead, so verse 1
 * is displayed without the prefix. The stored text is not changed.
 */
export function splitBasmala(text, surahId, basmala) {
  if (Number(surahId) === 1 || !basmala) return { text, hadBasmala: false };
  if (typeof text !== 'string') return { text, hadBasmala: false };
  // Tanzil writes "بِّسْمِ" (shadda on the ba) in surahs 95 and 97. Accept both forms.
  const [firstWord, ...restWords] = basmala.split(' ');
  const shaddaForm = `${firstWord.slice(0, 1)}\u0651${firstWord.slice(1)}`;
  for (const candidate of [basmala, `${shaddaForm} ${restWords.join(' ')}`]) {
    if (text.startsWith(candidate)) {
      const rest = text.slice(candidate.length).replace(/^\s+/, '');
      if (rest) return { text: rest, hadBasmala: true };
    }
  }
  return { text, hadBasmala: false };
}

/** The verse-end marker, e.g. "۝١" (Arabic End of Ayah sign + Arabic-Indic number). */
export function ayahMarker(verse) {
  return `\u06DD${toArabicDigits(verse)}`;
}

/**
 * Build a read-only index over the raw data/quran.json file.
 * Throws a clear error when the data does not have the expected shape.
 */
export function buildQuran(raw) {
  if (!raw || typeof raw !== 'object') throw new Error('Quran data is missing.');
  if (!Array.isArray(raw.surahs) || raw.surahs.length === 0) throw new Error('Quran data has no surahs.');
  if (!raw.meta || typeof raw.meta.bismillah !== 'string') throw new Error('Quran data has no basmala.');

  const basmala = raw.meta.bismillah;
  const surahById = new Map();
  let totalVerses = 0;

  const surahs = raw.surahs.map((s) => {
    if (!Number.isInteger(s.id) || typeof s.name !== 'string' || !Array.isArray(s.verses) || s.verses.length === 0) {
      throw new Error(`Surah entry is malformed: ${JSON.stringify(s?.id ?? s)}`);
    }
    if (surahById.has(s.id)) throw new Error(`Duplicate surah id ${s.id}.`);
    const verses = s.verses.map((v, i) => {
      if (v.n !== i + 1) throw new Error(`Surah ${s.id}: verse numbering is not contiguous at ${v.n}.`);
      if (typeof v.ar !== 'string' || !v.ar || typeof v.en !== 'string' || !v.en) {
        throw new Error(`Surah ${s.id}: verse ${v.n} is missing text.`);
      }
      const { text: displayAr } = splitBasmala(v.ar, s.id, basmala);
      totalVerses += 1;
      return Object.freeze({
        n: v.n,
        ar: v.ar,
        displayAr,
        en: v.en,
        tr: typeof v.tr === 'string' ? v.tr : '',
        marker: ayahMarker(v.n),
      });
    });
    const surah = Object.freeze({
      id: s.id,
      name: s.name,
      arabic: s.arabic ?? '',
      meaning: s.meaning ?? '',
      revelation: s.revelation ?? '',
      verseCount: verses.length,
      verses: Object.freeze(verses),
      showBasmala: s.id !== 1,
    });
    surahById.set(s.id, surah);
    return surah;
  });

  const reciters = Array.isArray(raw.reciters) ? raw.reciters.map((r) => Object.freeze({ ...r })) : [];
  const reciterById = new Map(reciters.map((r) => [r.id, r]));

  return Object.freeze({
    meta: raw.meta,
    basmala,
    surahs: Object.freeze(surahs),
    order: Object.freeze(surahs.map((s) => s.id)),
    totalVerses,
    surahById,
    reciters: Object.freeze(reciters),
    reciterById,
  });
}

export function getSurah(quran, surahId) {
  return quran?.surahById.get(Number(surahId)) ?? null;
}

export function getVerse(quran, surahId, verse) {
  const surah = getSurah(quran, surahId);
  const n = Number(verse);
  if (!surah || !Number.isInteger(n) || n < 1 || n > surah.verseCount) return null;
  return surah.verses[n - 1];
}

/** Next verse in the set (moves to the next surah at the end of a surah). */
export function nextRef(quran, surahId, verse) {
  const surah = getSurah(quran, surahId);
  const n = Number(verse);
  if (!surah || n < 1 || n > surah.verseCount) return null;
  if (n < surah.verseCount) return { surah: surah.id, verse: n + 1 };
  const i = quran.order.indexOf(surah.id);
  const nextId = quran.order[i + 1];
  return nextId === undefined ? null : { surah: nextId, verse: 1 };
}

/** Previous verse in the set (moves to the end of the previous surah at verse 1). */
export function prevRef(quran, surahId, verse) {
  const surah = getSurah(quran, surahId);
  const n = Number(verse);
  if (!surah || n < 1 || n > surah.verseCount) return null;
  if (n > 1) return { surah: surah.id, verse: n - 1 };
  const i = quran.order.indexOf(surah.id);
  const prevId = quran.order[i - 1];
  if (prevId === undefined) return null;
  return { surah: prevId, verse: getSurah(quran, prevId).verseCount };
}
