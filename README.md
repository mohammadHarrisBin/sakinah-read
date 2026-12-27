# Sakinah Read

**Sakinah Read is a calm, private place to practise reading the Quran aloud.** It is for anyone who feels shy reading at home, where family can hear, or at the masjid, where people are around. Open the page, listen to a verse, read it aloud with a soft timer, and move on when you are ready. No account. No server. No one watching.

**Live app:** <https://mohammadharrisbin.github.io/sakinah-read/>

![Sakinah Read: a quiet place to practise reading the Quran aloud](docs/banner.png)

## What it does

- **Al-Fatihah and the whole of Juz 'Amma** (surahs 78 to 114), verse by verse: Uthmani Arabic with verse-end markers, a simple English translation, and a transliteration line.
- **A reciter for every verse.** Pick one of seven reciters. Press Listen to play the verse. When the reciter finishes, the read-aloud timer starts by itself. You can repeat a verse or stop at any time.
- **Read-aloud practice, one verse at a time.** Listen, read, next. The timer is a quiet countdown with no noise, no streaks and no scores. When it ends, the verse is saved for today.
- **Your place is remembered.** The home page has a small Continue card. The surah list shows how far you have read in each surah. A quiet daily count shows how many verses you have read today.
- **Settings that fit you:** reciter, Arabic text size, transliteration on or off, translation on or off, and read-timer length. You can also reset your progress.
- **Works offline after the first visit.** A service worker keeps the app, the fonts and the Quran text on your device.
- **Easy to use with a keyboard or with one hand on a phone.** Arrow keys move between verses and Esc stops the audio or timer. Focus states are clear, colours meet WCAG AA contrast, and reduced-motion settings are respected.

## Screenshots

| Practice, one verse at a time | Home, with your place saved |
| --- | --- |
| ![Reader: Al-Alaq, verse 1, with the read-aloud timer running](docs/reader.png) | ![Home: Continue card and today's count](docs/home.png) |
| **Surahs: Al-Fatihah and Juz 'Amma** | **Settings** |
| ![Surah list with progress](docs/surahs.png) | ![Settings: reciter, text size, transliteration, translation, timer](docs/settings.png) |
| **On a phone** | **End of a surah** |
| ![Reader on a phone](docs/mobile-reader.png) | ![Surah complete page](docs/finish.png) |

## The privacy promise

**Nothing you read, record or tap leaves your device.**

- There is no account, no analytics, no cookies, no tracking and no server of our own.
- Your place, your settings and your daily count are stored in this browser's `localStorage` and are never sent anywhere.
- Sakinah Read does not record your voice. The read-aloud timer only keeps time on your screen.
- The only request to another site is the reciter's audio from `everyayah.com`, and only when you press Listen.
- After the first visit, the app, the fonts and the Quran text work without a connection. Audio still needs a connection; if it cannot load, the app says so in plain words and the timer keeps working.

## Run it locally

There is no build step and no dependency to install. It is plain HTML, CSS and JavaScript with a bundled JSON file.

```bash
# from the project folder
python3 -m http.server 8080
# open http://localhost:8080
```

`npm start` runs the same command. Open it through `http://localhost` and not as a `file://` path: browsers block ES modules and service workers on `file://`.

To try it offline, open the page once, then stop the server and reload. The text and the app still load from the service worker cache.

## Tests and checks

```bash
npm test               # 31 unit tests for data loading and progress logic (node --test, no packages needed)
npm run check:audio    # HEAD every audio URL for every reciter: 7 x 571 = 3,997 URLs
npm run check:audio -- --reciter=alafasy   # one reciter only
npm run build:data     # re-fetch the Quran text set from the source and rewrite data/quran.json
```

- `tests/quran.test.mjs` checks the bundled data: 38 surahs, 571 verses, surah verse counts, the known verses 1:1 and 112:1, the basmala rule, verse-end markers, audio URLs, reciter records and the bundled licence details.
- `tests/progress.test.mjs` checks the progress logic: the daily count, all-time progress, the Continue target across surah boundaries, settings validation, and recovery from broken or missing storage.
- `npm run check:audio` was run on 2026-12-27: all 3,997 URLs returned HTTP 200 with an `audio/mpeg` content type.

## Data: where it comes from and its licence

`data/quran.json` holds Al-Fatihah (surah 1) and Juz 'Amma (surahs 78 to 114): 38 surahs, 571 verses, Hafs numbering. It was built with `scripts/fetch-data.mjs` from the [quran-json](https://quran-json.risanb.com) dataset (CC BY-SA 4.0, [source on GitHub](https://github.com/risan/quran-json)).

| Field | Content | Source | Licence |
| --- | --- | --- | --- |
| `ar` | Arabic text, Uthmani script, Hafs | [Tanzil Project](https://tanzil.net/docs/text_license) Uthmani text, via quran-json | CC BY 3.0. Verbatim copies only, with the Tanzil notice |
| `en` | Simple English translation | *The Quran*, translated by Talal Itani ([ClearQuran](https://www.clearquran.com)), via quran-json | CC BY-ND 4.0. Unmodified; credit: "Translation by Talal Itani, ClearQuran.com" |
| `tr` | Transliteration with diacritics | quran-json English transliteration | CC BY-SA 4.0 |

**Checks.** Verse 1:1 is `بِسْمِ ٱللَّهِ ٱلرَّحْمَٰنِ ٱلرَّحِيمِ`, "In the name of God, the Gracious, the Merciful." Verse 112:1 is shown as `قُلْ هُوَ ٱللَّهُ أَحَدٌ` with the verse-end marker ۝١, "Say, 'He is God, the One.'" Both are checked by the tests.

**The basmala.** Tanzil's Uthmani text opens verse 1 of every surah except Al-Fatihah with the basmala (with a shadda on the ba in surahs 95 and 97). Sakinah Read shows the basmala once above the surah and hides the prefix in verse 1, as printed mushafs do. The stored text is not changed.

**About the transliteration.** The transliteration line comes from quran-json. It is generated by rules from the Kemenag Arabic text and is marked by the project as machine-generated and not yet reviewed by a qualified reader. It is included as a reading aid, with that note shown on the Data & privacy page, and you can turn it off in Settings. No other free transliteration source with a clear licence was found.

**Audio.** Verse audio is linked from [EveryAyah](https://everyayah.com), not stored in this repository. EveryAyah states no licence. Seven reciters are included: Mishary Rashid Alafasy, Mahmoud Khalil Al-Husary, Al-Husary at teaching pace (Mu'allim), Abdul Basit Abdus Samad, Muhammad Siddiq Al-Minshawi, Maher Al Muaiqly and Abu Bakr Ash-Shatri.

**Fonts.** The Quran text and Arabic labels use [Amiri Quran](https://github.com/aliftype/amiri); the interface uses [Newsreader](https://github.com/productiontype/Newsreader). Both are bundled in `fonts/` under the SIL Open Font Licence 1.1; the licence texts are next to the font files.

More detail, including the full Tanzil notice, is in [docs/DATA.md](docs/DATA.md) and on the app's Data & privacy page.

## Project layout

```
index.html              app shell (loads the module, the fonts and the stylesheet)
css/styles.css          all styling: warm paper, Amiri Quran, responsive, reduced motion
js/app.js               pages, routing, audio player, read-aloud timer, settings
js/quran.js             pure helpers: data index, basmala split, verse markers, audio URLs, next/prev
js/progress.js          pure helpers: saved state, daily count, Continue target, settings limits
data/quran.json         38 surahs, 571 verses (Arabic, English, transliteration) + sources and reciters
fonts/                  Amiri Quran, Newsreader and their OFL licence texts
icons/favicon.svg       app icon
sw.js                   service worker cache for offline use
scripts/fetch-data.mjs  rebuilds data/quran.json from quran-json
scripts/check-audio.mjs checks every EveryAyah URL resolves to audio
scripts/banner.html     source of docs/banner.png
tests/                  node --test unit tests
docs/                   screenshots, banner and DATA.md
```

## Deploy on GitHub Pages

The site is static files, so GitHub Pages serves it as it is:

1. Push to the `main` branch.
2. In the repository, open **Settings → Pages** and choose **Deploy from a branch**, branch `main`, folder `/ (root)`.
3. The site is published at `https://<user>.github.io/sakinah-read/`.

All paths are relative, so the app works from a subfolder. The `.nojekyll` file stops Jekyll from touching the files.

## Updating the app

- When you change any app file, bump `VERSION` at the top of `sw.js` (for example to `sakinah-read-v3`). Returning visitors then get the new files instead of the cached copy.
- When the Quran text needs refreshing, run `npm run build:data` and then the tests.
- Do not edit the verse text by hand. It is verbatim Tanzil text and ClearQuran translation under their licences.

## What Sakinah Read does not do

- **It is a practice helper, not a teacher.** It does not listen to you and it does not correct your recitation. For tajweed and correction, sit with a qualified teacher.
- **It is not a source of fatwa.** For rulings, ask a qualified scholar.
- It does not cover the whole Quran; the set is Al-Fatihah and Juz 'Amma.
- It does not record your voice, sync between devices, or keep an account. Progress lives in one browser.
- It does not work as a phone app; it is a web page that you can add to your home screen.

## Licence

The app code is released under the [MIT Licence](LICENSE). Bundled text, audio links and fonts keep their own licences as listed above.
