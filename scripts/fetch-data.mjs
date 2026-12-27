#!/usr/bin/env node
// Rebuilds data/quran.json from the quran-json dataset (https://quran-json.risanb.com).
//
//   node scripts/fetch-data.mjs
//
// The set covers Al-Fatihah (surah 1) and Juz 'Amma (surahs 78 to 114).
// Sources and licences are written into data/quran.json and described in README.md.

import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = process.env.QURAN_JSON_BASE ?? 'https://quran-json.risanb.com';
const OUT = resolve(ROOT, 'data/quran.json');

export const SURAH_IDS = [1, ...Array.from({ length: 37 }, (_, i) => 78 + i)];

// Common English spellings and meanings. Arabic names come from the dataset.
const NAMES = {
  1: ['Al-Fatihah', 'The Opening'],
  78: ['An-Naba', 'The News'],
  79: ["An-Nazi'at", 'Those Who Pull Out'],
  80: ["'Abasa", 'He Frowned'],
  81: ['At-Takwir', 'The Folding Up'],
  82: ['Al-Infitar', 'The Cleaving'],
  83: ["Al-Mutaffifin", 'Those Who Deal in Fraud'],
  84: ['Al-Inshiqaq', 'The Splitting Open'],
  85: ['Al-Buruj', 'The Great Constellations'],
  86: ['At-Tariq', 'The Night-Comer'],
  87: ["Al-A'la", 'The Most High'],
  88: ['Al-Ghashiyah', 'The Overwhelming'],
  89: ['Al-Fajr', 'The Dawn'],
  90: ['Al-Balad', 'The City'],
  91: ['Ash-Shams', 'The Sun'],
  92: ['Al-Layl', 'The Night'],
  93: ['Ad-Duha', 'The Morning Brightness'],
  94: ['Ash-Sharh', 'The Relief'],
  95: ['At-Tin', 'The Fig'],
  96: ["Al-'Alaq", 'The Clot'],
  97: ['Al-Qadr', 'The Power'],
  98: ['Al-Bayyinah', 'The Clear Proof'],
  99: ['Az-Zalzalah', 'The Earthquake'],
  100: ["Al-'Adiyat", 'The Racers'],
  101: ["Al-Qari'ah", 'The Calamity'],
  102: ['At-Takathur', 'The Rivalry in Worldly Increase'],
  103: ["Al-'Asr", 'The Passing of Time'],
  104: ['Al-Humazah', 'The Slanderer'],
  105: ['Al-Fil', 'The Elephant'],
  106: ['Quraysh', 'Quraysh'],
  107: ["Al-Ma'un", 'The Small Kindnesses'],
  108: ['Al-Kawthar', 'The Abundance'],
  109: ['Al-Kafirun', 'The Disbelievers'],
  110: ['An-Nasr', 'The Help'],
  111: ['Al-Masad', 'The Palm Fibre'],
  112: ['Al-Ikhlas', 'The Sincerity'],
  113: ['Al-Falaq', 'The Daybreak'],
  114: ['An-Nas', 'Mankind'],
};

// Every folder below was confirmed to return audio/mpeg with HTTP 200
// (npm run check:audio checks every verse of every reciter).
export const RECITERS = [
  {
    id: 'alafasy',
    name: 'Mishary Rashid Alafasy',
    arabic: 'مشاري راشد العفاسي',
    style: 'Murattal',
    folder: 'Alafasy_128kbps',
  },
  {
    id: 'husary',
    name: 'Mahmoud Khalil Al-Husary',
    arabic: 'محمود خليل الحصري',
    style: 'Murattal',
    folder: 'Husary_128kbps',
  },
  {
    id: 'husary-muallim',
    name: 'Mahmoud Khalil Al-Husary — teaching pace',
    arabic: 'محمود خليل الحصري — المعلم',
    style: "Mu'allim (slow, for learning)",
    folder: 'Husary_Muallim_128kbps',
  },
  {
    id: 'abdulbasit',
    name: 'Abdul Basit Abdus Samad',
    arabic: 'عبد الباسط عبد الصمد',
    style: 'Murattal',
    folder: 'Abdul_Basit_Murattal_192kbps',
  },
  {
    id: 'minshawi',
    name: 'Muhammad Siddiq Al-Minshawi',
    arabic: 'محمد صديق المنشاوي',
    style: 'Murattal',
    folder: 'Minshawy_Murattal_128kbps',
  },
  {
    id: 'maher',
    name: 'Maher Al Muaiqly',
    arabic: 'ماهر المعيقلي',
    style: 'Murattal',
    folder: 'MaherAlMuaiqly128kbps',
  },
  {
    id: 'shatri',
    name: 'Abu Bakr Ash-Shatri',
    arabic: 'أبو بكر الشاطري',
    style: 'Murattal',
    folder: 'Abu_Bakr_Ash-Shaatree_128kbps',
  },
].map((r) => ({
  ...r,
  baseUrl: `https://everyayah.com/data/${r.folder}`,
  urlTemplate: `https://everyayah.com/data/${r.folder}/{surah:03d}{ayah:03d}.mp3`,
}));

async function getJson(path) {
  const url = `${BASE}${path}`;
  let lastError;
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, 500 * attempt));
    }
  }
  throw new Error(`Could not fetch ${url}: ${lastError?.message}`);
}

async function main() {
  console.log(`Fetching from ${BASE} ...`);
  const [chapters, manifest] = await Promise.all([
    getJson('/chapters.json'),
    getJson('/manifest.json'),
  ]);

  const chapterMeta = new Map(chapters.map((c) => [c.id, c]));
  const basmala = manifest.scripts.find((s) => s.id === 'uthmani')?.bismillah?.text;
  if (!basmala) throw new Error('The uthmani bismillah was not found in the manifest.');

  const surahs = [];
  let tanzilNotice = null;
  let totalVerses = 0;

  for (const id of SURAH_IDS) {
    const [arabic, english, translit] = await Promise.all([
      getJson(`/text/uthmani/chapters/${id}.json`),
      getJson(`/translations/en-itani/chapters/${id}.json`),
      getJson(`/transliteration/en/chapters/${id}.json`),
    ]);

    const meta = chapterMeta.get(id);
    if (!meta) throw new Error(`Missing chapter metadata for surah ${id}.`);
    if (arabic.id !== id || english.id !== id || translit.id !== id) {
      throw new Error(`Chapter file id mismatch for surah ${id}.`);
    }
    if (arabic.notice) tanzilNotice ??= arabic.notice;

    const count = meta.total_verses;
    for (const [label, file] of [['Arabic', arabic], ['English', english], ['Transliteration', translit]]) {
      if (file.verses.length !== count) {
        throw new Error(`Surah ${id}: ${label} has ${file.verses.length} verses, expected ${count}.`);
      }
    }

    const enByN = new Map(english.verses.map((v) => [v.id, v.translation]));
    const trByN = new Map(translit.verses.map((v) => [v.id, v.transliteration]));
    const [name, meaning] = NAMES[id];

    const verses = arabic.verses.map((v) => {
      const ar = String(v.text ?? '').trim();
      const en = String(enByN.get(v.id) ?? '').trim();
      const tr = String(trByN.get(v.id) ?? '').trim();
      if (!ar || !en || !tr) {
        throw new Error(`Surah ${id}: verse ${v.id} is missing text (ar=${!!ar}, en=${!!en}, tr=${!!tr}).`);
      }
      return { n: v.id, ar, en, tr };
    });

    totalVerses += verses.length;
    surahs.push({
      id,
      name,
      arabic: meta.name,
      meaning,
      revelation: meta.type === 'meccan' ? 'Meccan' : 'Medinan',
      datasetTransliteration: meta.transliteration,
      verses,
    });
    console.log(`  ${String(id).padStart(3)} ${name.padEnd(16)} ${verses.length} verses`);
  }

  // Known-verse checks against the printed Mushaf (Hafs).
  const fatiha1 = surahs[0].verses[0].ar;
  if (fatiha1 !== basmala) throw new Error(`Check failed: 1:1 is "${fatiha1}".`);
  const ikhlas1 = surahs.find((s) => s.id === 112).verses[0].ar;
  if (!ikhlas1.endsWith('قُلْ هُوَ ٱللَّهُ أَحَدٌ')) {
    throw new Error(`Check failed: 112:1 is "${ikhlas1}".`);
  }

  const data = {
    meta: {
      title: 'Sakinah Read — Quran text set',
      scope: "Al-Fatihah (surah 1) and Juz 'Amma (surahs 78–114), Hafs numbering",
      surahCount: surahs.length,
      verseCount: totalVerses,
      retrieved: new Date().toISOString().slice(0, 10),
      bismillah: basmala,
      bismillahNote:
        "Tanzil's Uthmani text opens verse 1 of every surah (except Al-Fatihah) with the basmala. In surahs 95 and 97 the ba of the basmala carries a shadda in that text. Sakinah Read shows the basmala once above the surah, so verse 1 is displayed without the prefix. The Arabic text stored here is unchanged.",
      dataset: {
        name: 'quran-json',
        url: 'https://quran-json.risanb.com',
        repository: 'https://github.com/risan/quran-json',
        license: 'CC BY-SA 4.0',
        licenseUrl: 'https://creativecommons.org/licenses/by-sa/4.0/',
      },
      sources: [
        {
          field: 'ar',
          label: 'Arabic text',
          name: 'Tanzil Project — Uthmani text (Hafs)',
          url: 'https://tanzil.net/docs/text_license',
          license: 'CC BY 3.0 — verbatim copies only, with the Tanzil notice',
          notice: tanzilNotice,
        },
        {
          field: 'en',
          label: 'English translation',
          name: 'ClearQuran — simple English translation by Talal Itani',
          url: 'https://www.clearquran.com',
          license: 'CC BY-ND 4.0 — unmodified; credit: “Translation by Talal Itani, ClearQuran.com”',
        },
        {
          field: 'tr',
          label: 'Transliteration',
          name: 'quran-json English transliteration (with diacritics)',
          url: 'https://quran-json.risanb.com/transliteration/en/',
          license: 'CC BY-SA 4.0',
          note: 'Machine-generated from the Kemenag Arabic text by the quran-json project. It has not been reviewed by a qualified reader. Use it as a reading aid only.',
        },
        {
          field: 'audio',
          label: 'Verse audio',
          name: 'EveryAyah.com per-verse recitations',
          url: 'https://everyayah.com',
          license: 'Linked only. EveryAyah states no licence. No audio is stored in this repository; it is fetched from everyayah.com when you tap Listen.',
        },
      ],
    },
    reciters: RECITERS,
    surahs,
  };

  await mkdir(dirname(OUT), { recursive: true });
  await writeFile(OUT, formatData(data), 'utf8');
  console.log(`Wrote ${OUT} — ${surahs.length} surahs, ${totalVerses} verses.`);
}

// Readable output: metadata and surah headers are indented, each verse sits on one line.
export function formatData(data) {
  const lines = ['{'];
  lines.push(`  "meta": ${JSON.stringify(data.meta, null, 2).split('\n').join('\n  ')},`);
  lines.push('  "reciters": [');
  data.reciters.forEach((r, i) => {
    lines.push(`    ${JSON.stringify(r)}${i < data.reciters.length - 1 ? ',' : ''}`);
  });
  lines.push('  ],');
  lines.push('  "surahs": [');
  data.surahs.forEach((s, si) => {
    const { verses, ...head } = s;
    lines.push('    {');
    for (const [k, v] of Object.entries(head)) lines.push(`      ${JSON.stringify(k)}: ${JSON.stringify(v)},`);
    lines.push('      "verses": [');
    verses.forEach((v, vi) => {
      lines.push(`        ${JSON.stringify(v)}${vi < verses.length - 1 ? ',' : ''}`);
    });
    lines.push('      ]');
    lines.push(`    }${si < data.surahs.length - 1 ? ',' : ''}`);
  });
  lines.push('  ]');
  lines.push('}');
  return `${lines.join('\n')}\n`;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}
