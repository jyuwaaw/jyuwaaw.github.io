# Personal Site

An [Astro](https://astro.build) personal site: projects, writing (essays and
notes, English with optional Chinese variants), two photo albums, and a small
toy. Fully static, deployed to GitHub Pages.

## Quick start (local)

Needs Node 22 or newer.

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # unit tests for the gallery pipeline and theme bootstrap
npm run build      # static site in dist/
```

## Where things live

| Path | What it is |
|---|---|
| `posts/*.md` | Posts. Format is documented in `posts/add-a-post.md`. |
| `src/data/site.ts` | Name, role, email and profile links. |
| `src/data/projects.ts` | Projects for the home page and `/projects/`, grouped by shelf, filterable by track. |
| `src/data/timeline.ts` | The About timeline, the skills list, and the `signals` behind the timing diagram. |
| `src/content.config.ts` | Post schema. A misspelled `category` or malformed tag fails the build. |
| `src/lib/posts-loader.ts` | Reads `posts/`, splits each file at its `<!-- zh -->` marker into an English and a Chinese entry. |
| `src/pages/` | One file per route. |
| `src/components/` | Astro components, plus React islands: `PhotoGallery.jsx`, `roast/` and `transcribe/`. |
| `src/styles/global.css` | Design tokens and all shared styles. `gallery.css` is loaded only by the two albums. |
| `lib/`, `scripts/` | Framework-independent gallery pipeline, theme bootstrap and their tests. |
| `workers/homescreen/` | Cloudflare Worker behind Roast My Homescreen, Note for Note and the optional AI actions in 入戏帖. |
| `tools/transcribe-eval/` | The accuracy measurements behind Note for Note, and the scripts to repeat them. |
| `workers/photo-likes/` | Cloudflare Worker + D1 migrations behind Photography likes, and likes and view counts for toys. |
| `lib/toys.mjs` | The toys on `/play/`. One entry gives a toy its card, like button and view count. |

## Posts

Add a `.md` file to `posts/` with frontmatter (`title`, `date`, plus optional
`category`, `excerpt`, `section`, `tags`, `series`, `source`, and
`title_zh`/`excerpt_zh` + an `<!-- zh -->` body marker for a Chinese variant)
and it appears automatically. New posts are listed under Notes on `/blog/`;
`section: writing` lists a post under Essays and on the home page. `category`
is one of `learning` / `projects` / `meta` (defaults to `meta`); tags are
lowercase kebab-case and get pages at `/blog/tag/<tag>/`.

Permalinks are `/blog/<slug>/`, whatever the section. A post with a Chinese
variant also gets `/zh/blog/<slug>/`; the two pages link to each other and
declare each other as `hreflang` alternates. The marker has to be on its own
line, outside a code fence. `/writing/` redirects to `/blog/`. `/rss.xml` lists
the English posts.

### Languages

Most pages are in English. A page that also has a Chinese edition (a post with
a variant, Playlists) hands both addresses to `Base` as `alternates`, and the
header then shows an EN / 中文 switch: the one place a visitor changes language,
shown only where there is another edition to go to. A page that exists in
Chinese only (the two toys and the score library) has no switch and passes
`lang="zh-Hans"` to `Base`, so the browser is told what it is reading; the
header and footer, which are always in English, say so themselves. A toy's
page is titled in Chinese with its English name small beside it.

Inline SVG diagrams in posts are styled with the site's CSS variables
(`--accent`, `--surface`, `--text`, `--muted`, `--faint`, `--border-2`,
`--accent-dim`, `--sans`, `--mono`). Those names are part of the content
contract: renaming one in `global.css` breaks existing diagrams.

## The timing diagram

The home and About pages draw the career path as a waveform: one signal per
line of work, high while it was active. It is generated at build time from
`signals` in `src/data/timeline.ts`; edit the dates there. A year-only start
(`from: '2024'`) is drawn as a hatched "started some time that year" stretch,
and `to: null` keeps the signal high up to the build date.

## Photography

### Homepage cover selection

Run `npm run photos:manage` and open <http://127.0.0.1:4325/manage/covers/>.
Choose photographs from the published Photography album and arrange them in
playback order. “预览首页” previews the slideshow with the current draft. “保存到本地首页”
writes the selected filenames to `src/data/cover-photos.json` for the next site
build and deployment. The editor and its save endpoint exist only in this local
manager. The first photograph is the opening cover. When there are multiple
photos, the slideshow advances every seven seconds and loops. Visitors can
pause, step through the selection, or swipe on touchscreens. Reduced-motion
visitors start paused. A single selection or a visit without JavaScript shows
a static cover.

Desktop and landscape layouts use a 3:2 print. Phones in portrait use a 4:5
print. The optional `coverPosition` in `lib/photography.json` sets a photo’s
CSS crop position in either frame. Opening the photo shows its full composition.

Export selected photos into **`public/photography/`**. JPEG, PNG, WebP, and AVIF
files appear automatically on `/photography/` when the site rebuilds; no code edits
are needed. The default Style view follows the visitor’s local
time at page load: 06:00–10:59 favors soft light, 11:00–17:59 sunlight, and
18:00–05:59 night scenes and quiet shadows. It reorders all photos without hiding
any, and stays stable while browsing. Light groups are curated from the image
content, not inferred from capture timestamps. Date ↓ and Date ↑ sort by embedded
capture time, newest or oldest first, always with undated photos last. Export dates are never used.
The preparation command generates cached WebP previews (1440px) and large views
(2560px) in `public/photography/_web/`. Originals are unchanged. The generated
previews and a GPS-free source manifest in `lib/generated/` are committed.
Originals stay local and are ignored by Git; `postbuild` removes original-image
copies from `dist/` so deployment contains only the web versions. A clean checkout
builds from the manifest; caption edits still apply. Run `npm run gallery:prepare`
after adding or replacing photos, then commit its manifests and `_web/` assets.
Page requests, including in development, read only this prepared catalog; they
never scan or decode local originals. If dev is already running, run the preparation
command and refresh to see new photos. `npm run build` also runs preparation automatically.

### Add, replace, or remove photos

Use one PR per batch, starting from current `main`:

1. Create a branch (`git switch -c photos/autumn-trip`) and export the selected
   photos into `public/photography/` or `public/Mechanic/`. A fresh checkout only
   needs the **new** originals: existing manifest entries are preserved.
2. Add optional location, camera, date, alt text, and light/style overrides in
   `lib/photography.json` or `lib/mechanic.json`. Unknown values can stay blank.
3. Run `npm run gallery:prepare`, `npm test`, and `npm run build`. Check locally
   with `npm run dev`.
4. Commit the changed caption JSON, generated manifests, and `_web/` assets.
   Originals and temporary image files are ignored. Open a PR; check the diff
   and CI before merging. Merge to `main` publishes the site through Actions.

**Adding** merges by exact filename and never removes existing published photos.
Use distinct filenames for different images (phone cameras often reuse names).
**Replacing** uses the same filename with new image bytes; only that photo updates.
Preview identity uses a content hash, so changing a timestamp does not regenerate
an entire album. Existing preview URLs are adopted during the initial migration.
**Removing** is explicit: set `"exclude": true` on that filename in the caption
JSON, then run `gallery:prepare`. This removes its published entry and unused
previews but leaves the original intact; the exclusion also prevents accidental
re-import. Do not remove a photo merely by deleting its local original. To restore,
remove the exclusion and supply its original again, or revert the deletion commit.
To empty a collection, mark each published filename excluded and prepare it.

Only the compressed public versions belong in Git. Keep original/master files
in your photo library or backup. Replacing images repeatedly grows Git history;
if the gallery grows substantially, move image storage to an object store/CDN
and keep metadata and website code in Git. A PR remains useful in either setup.

Optional captions go in `lib/photography.json`, matched by filename:

```json
[
  {
    "filename": "01-coast.jpg",
    "title": "Coast",
    "alt": "A description of what is in the photograph",
    "location": "Optional display location",
    "year": "Optional year",
    "camera": "Sony A7M3",
    "style": "Open skies",
    "light": "sunlit",
    "order": 0,
    "capturedAt": "2024-06-17T20:22:06"
  }
]
```

The curated style and order live in this file. `light` is one of `soft`, `sunlit`,
`golden`, `night`, or `low`; photos without it appear under More photographs. New unclassified photos appear
under Unsorted. `capturedAt` optionally corrects missing or inaccurate camera dates.
Titles default to a shortened filename (repeated DJI export timestamps are omitted).
Original filenames remain intact and identify captions. Camera and exposure details
come from EXIF; optional `camera` overrides let you fill in missing models. Camera
codes are displayed as readable names, such as ILCE-7M3 → Sony A7M3.
Location appears on a separate line when available. An explicit `location` overrides
embedded IPTC/XMP City, State, and Country fields; an empty string hides it.
Location overrides derived from GPS are city-level labels with provenance in
`locationSource`; coordinates are not sent to the browser.
Images retain their original proportions in compact justified rows. Capture metadata overlays the lower image edge; filenames are hidden in both
the gallery and the large-image viewer; hover gently zooms within the frame.
Mobile uses a single column, and reduced-motion preferences disable the zoom. Click a photo to view it larger, browse with arrow keys or Previous/Next,
and press Escape to close. The gallery never reads the Photos library directly.
A collection with no published or new non-excluded photos shows a coming-soon message. Development refreshes after files are
added; the static preview needs `npm run build` to show new exports.

## Benji’s Garage

Drop garage photos into **`public/Mechanic/`** (capital M). They appear on
`/mechanic/` in a light/dark garage journal with aligned photo rows. It shares image previews, metadata, and the large-image viewer
with Photography. Optional `label` fields set the journal captions; uncaptioned photos show “Garage notes” rather than filenames.
Optional captions, camera overrides, and ordering go in `lib/mechanic.json`, with
the same fields as Photography. Generated previews in `public/Mechanic/_web/`
are committed alongside its generated manifest, just like Photography.

## Deploy to GitHub Pages

Every push to `main` runs `.github/workflows/deploy.yml`: it installs with
Node 22, runs `npm run build`, and publishes `dist/`. Pull requests run
`validate.yml` (tests + build). In the repo settings, **Pages → Build and
deployment → Source** must be "GitHub Actions".

`astro.config.mjs` sets `site` to `https://jyuwaaw.github.io` and
`trailingSlash: 'always'`. This is a user site (`<username>.github.io`), so no
`base` is set; a project site would need one.

`npm run build` runs `gallery:prepare` first and `clean-gallery-export`
afterwards, so the deployed site contains only the prepared web images. It
also runs `piano:prepare`, which copies the runtime of Note for Note's piano model
out of `node_modules` (see Note for Note below).

## Appearance and typography

The site follows the system color scheme by default. The header menu offers
System, Light and Dark; an explicit choice is remembered in
`benji-appearance-v2`, and a small validated script restores it before first
paint. Colors are defined once in `global.css` with `light-dark()`. Every page uses the same container width (`--maxw`), so the header sits in the same place on all of them.

Astro self-hosts Cormorant Garamond for names and display headings and Source Sans 3
for body text, navigation and captions. Code samples use the system monospace
face. Run `PORTFOLIO_TYPE_PROOF=1 npm run build` to compare heading typefaces
with the same body typography across pages.

### Photography likes

Photography has anonymous shared likes on thumbnails and in the viewer, backed by a separate personal Cloudflare Worker + D1 database. They stay hidden if the backend URL is not set at build time; Garage never shows them. See [setup, verification and adding future photos](docs/photo-likes.md).

## Play

`/play/` lists the small in-browser toys; the home page shows the first two. Each is one entry in `lib/toys.mjs` (`id`, `title`, `blurb`, `href`, optional `language` and `preview`). The card's still image comes from `preview`: `'roast'` renders `src/components/roast/RoastPreview.astro` and `'transcribe'` renders `src/components/transcribe/TranscribePreview.astro`; a new toy needs its own preview component and a line for it in `src/components/ToyCard.astro`.

A toy's like button and view count come from the likes Worker. After adding a toy, run `npm run likes:catalog` and redeploy the Worker; see [docs/photo-likes.md](docs/photo-likes.md).

### 入戏帖

At `/juben/`, search or type a script title, then select the open roles. The selected names determine the number of seats. The form also accepts a custom roster and optional time and place. A solo invitation starts in the role’s voice. A group gets a shared scene with details from the selected roles. The recruitment line has its own paragraph. Preview [方逆](http://127.0.0.1:4389/juben/?demo=lingyun) or [a group](http://127.0.0.1:4389/juben/?demo=lingyun&group=1&view=start) when running the dev server on port 4389.

The 56 scripts use static drafts and 83 reusable illustrations. Each book has its own data file, generated by `lib/juben-payload.mjs`. The matching thumbnail and portrait WebP files live under `public/juben/`. All layout and PNG export happen in the browser. Switching views keeps drafts and selected backgrounds until the page reloads. Uploaded art, manual edits and event details stay local. Run `node tools/juben-offline.mjs /tmp/juben.html` to export a single-file copy with embedded art and presets. The local catalogue is searchable. Online research and paid generation are disabled in this edition.

The message and poster tabs share event details. Each keeps its own writing style, text edits and previous draft. Writing requests accept optional `keywords` (up to 48 characters). A redraw accepts separate `imageKeywords` (up to 64 characters) and generates one background from the catalogue or verified scene. It keeps all lettering and the original thumbnail available. An uploaded image stays in the browser.

Development serves `/api/juben/` on loopback. The published build derives the `/juben` endpoint from `PUBLIC_HOMESCREEN_API_URL`. Deploy the matching homescreen Worker separately. Keep `OPENAI_API_KEY` on the Worker and optionally set a dedicated `JUBEN_PROFILE_SECRET`. The existing D1 table stores daily counters. The default limits are 10 starts per network per UTC day and 30 site-wide for each of images and writing. The independent minute limit protects against bursts.

A custom title or role can be used without search in manual mode. Explicit lookup uses the title and roster for public web search. Adding an impression skips the search. Both approaches cost one writing slot. A new title sent directly to poster creation uses one image slot after a successful lookup. Known titles reuse local art. Signed profiles last 24 hours. A lookup with no suitable source asks for clarification and an unsuccessful render leaves the draft available.

See [workflow and content notes](docs/juben-design.md), [catalogue selection](docs/juben-selection.md) and [costs and limits](docs/juben-costs.md). Run `npm test`, `npm run build` and `npx wrangler deploy --dry-run --config workers/homescreen/wrangler.jsonc` after catalogue changes.

### Share a photograph

Opening a photograph updates the URL to `/photography/?photo=<stable-id>` (also supported by Garage). Opening that URL directly restores the full-size viewer. IDs depend on the collection and source filename, so reordering, metadata edits and image re-encoding do not break links; renaming or removing a source photo does. Next/Previous replace the current viewer URL, while browser Back returns to the wall and Forward restores the last frame. A directly opened shared link closes in place. The viewer's Copy link button copies the current URL, with a selectable-link fallback when clipboard access is blocked. These query URLs work with GitHub Pages static hosting; social previews still use the gallery page metadata.

## Home screen reviews

Open `/roastmyhomescreen/` for Roast My Homescreen. Choose screenshots or drop them on the page. The old `/play/homescreen/` link forwards here.
Private reviews send the full resized screenshots to OpenAI. Masks apply only in share mode.
A masked share card uses a separate review of the flattened redacted images. The PNG is
rendered locally from that review and those same images.

The review endpoint is a Cloudflare Worker in `workers/homescreen/`. From that directory,
use `npx wrangler secret put OPENAI_API_KEY` with the key for your API project and
`npx wrangler deploy`. Set `ALLOWED_ORIGINS` in its configuration to the site's exact origin.
Set the GitHub Actions repository variable `HOMESCREEN_API_URL` to the Worker's full HTTPS
URL ending in `/review` and rebuild Pages. For local development, set the same URL in the
environment variable `PUBLIC_HOMESCREEN_API_URL` (for example in `.env.local`) and include your local
site origin in the development Worker's `ALLOWED_ORIGINS`. Each new analysis calls OpenAI once; repeated downloads of the same share card reuse its review.
A day has at most `REVIEW_DAILY_LIMIT` reviews for everybody (100), counted in the quadrant chart's D1 table under its own prefix; past that the page says to come back tomorrow, and without the count the route does not run. One visitor (an IPv4 address or an IPv6 /64) has `REVIEW_VISITOR_DAILY_LIMIT` of them (10), checked first and kept the way Note for Note keeps a visitor's share: under a keyed digest of the day and the network, deleted once the day has passed.

## Note for Note

Open `/transcribe/` for Note for Note (听音扒谱 on its own page, which is in Chinese): a recording of a solo guitar or piano, at most 30 seconds of it at a time, comes back as a piano roll, a score (with tab for guitar) and a MIDI file. The recording can be an audio file, a video or a screen recording (only its sound is decoded, by the browser), or a take from the microphone made on the page, with the browser's speech clean-up switched off. `lib/transcribe-input.mjs` has the limits; `record.js`, `Recorder.jsx` and `public/transcribe/take.js` are the microphone. A video's sound is read out of the file by `lib/transcribe-sound-track.mjs` rather than by the browser, because Safari's decoder does not open a `.mov`, which is what an iPhone hands a page, and because this way a video of any size can be used: only its index and its sound are read.

- The notes are first found in the browser by [Basic Pitch](https://github.com/spotify/basic-pitch-ts) (`public/models/basic-pitch/`, Apache-2.0). Nothing is uploaded for this.
- **Quick**, the default: the window and those notes go to the Worker's `/transcribe`, where one GPT-6.3 Astra call corrects them and names tempo, meter and key. About 20 seconds and 3 to 14 cents.
- **Deep**, offered after a quick result: the model writes and runs its own analysis code in OpenAI's code interpreter. At high effort that took three to twelve minutes and about a dollar. It runs at medium, which scored the same through Codex in about half the time; its time and cost through the API are not measured yet. It needs `TRANSCRIBE_DEEP_DAILY_LIMIT` above 0; at `"0"` the page does not offer it.
- Deep on a guitar also works out the tuning and the capo from the recording, and gives every note its string and whether it is plucked, hammered on, pulled off, slid to or played as a harmonic. The page draws that as its own tab; the fret is computed from pitch, string and capo, never asked for. A harmonic is written as tabs write it, the fret it is touched at in angle brackets: `<12>`, or `<7>` for one that sounds an octave and a fifth above its string.
- Deep on a piano also works out the sustain pedal, as the times it goes down and comes up. Its notes then end where the keys were let go: playback lets them ring on under the pedal, the roll shows the pedal under the notes, and the MIDI file carries it as controller 64. Through Codex this put 64% of note endings within 100 ms of where the notes really stop, against 36% without it, for about three more minutes a clip; `TRANSCRIBE_PEDAL` set to `"off"` leaves it out.
- **A piano on a computer** goes another way: in Chrome and its relatives and in Safari, where the page can compute on the graphics card, the notes and the sustain pedal come from [Transkun](https://github.com/Yujia-Yan/Transkun) 2.0.1 (MIT), a model trained for piano, run in the browser by [ONNX Runtime Web](https://onnxruntime.ai/). Thirty seconds of music take three to six seconds, after a first download of 30 MB of model and the runtime. Nothing is uploaded for it and it uses none of the day's runs. The model that listens is then the visitor's choice: a button under the result makes the quick call with those notes as its candidates and takes only its tempo, meter and key, never its corrections, and after that the deep route is on offer as it is after any quick run. On the five MAESTRO clips the piano model scores .966 against .713 for the quick route and .939 for the deep one, on recordings like the ones it was trained on. Phones, tablets and Firefox keep the route above (it needs about 2 GB of memory while it runs, and has been checked in Chrome and in Safari on a Mac). Where the model should have run and did not, the page says so and takes the route above on the next click: it had said nothing would be uploaded, so it does not upload in the model's place. `lib/transcribe-piano.mjs` and `lib/transcribe-piano-front.mjs` are the model outside its network, `src/components/transcribe/piano.js` and `piano.worker.js` run it, `public/models/transkun/` holds the network (its README says where it came from), and `npm run piano:prepare`, part of every build, copies the runtime from `node_modules` into `public/vendor/ort/`, which is not committed. `?piano=off`, `?piano=on` and `?piano=wasm` on the page's address are for testing: never, in a browser not yet checked, and on the processor.

Both run as background responses, and the page polls `/transcribe/result`. Daily counts are kept in the quadrant chart's D1 table under their own prefixes, so there is no migration. Three limits stand between a visitor and the bill: five starts a minute for one address (the `REVIEW_LIMIT` binding, shared with the other two tools), one visitor's share of a day (`TRANSCRIBE_VISITOR_DAILY_LIMIT` quick runs and `TRANSCRIBE_VISITOR_DEEP_DAILY_LIMIT` deep ones, 10 and 1), and the day's counts for everybody, which are what caps the cost. The share is there so that one address cannot use up everybody's day in a quarter of an hour; it is checked first, so a refused visitor takes nothing from the day. A visitor is an IPv4 address or an IPv6 /64. Their counts are kept under a keyed digest of the day and that network, not the address, and are deleted once the day has passed: by a timer that runs every day at 00:20 UTC (`triggers` in `wrangler.jsonc`, `scheduled` in `index.mjs`), and whenever a visitor's request is counted. Many addresses can still use up a day; nothing here stops that, and the day's counts keep it from costing more. The limits, models and efforts are the `TRANSCRIBE_*` variables in `workers/homescreen/wrangler.jsonc`; deploy the Worker as described above, and before the page that uses it. A launch can raise the two daily counts for its first days: `TRANSCRIBE_LAUNCH` is the day it starts and `TRANSCRIBE_LAUNCH_LIMITS` the steps, such as `3:90/8,7:60/5,14:40/4` for 90 quick and 8 deep runs a day in the first three days, then 60 and 5 until a week has passed, 40 and 4 until two weeks have, and the usual counts from then on with no further deploy. Days are UTC days. A count set to zero stays zero through a launch.

A result plays back in the page: the recording, the notes, or both together, with a playhead on the roll and on the tab, and a click on either starts from there. A guitar's notes are played on a plucked string the page synthesizes itself, so there are no samples to load.

A visitor can pick a recorded instrument instead: a grand piano, steel-string and nylon guitar, and a few more (`src/components/transcribe/voices.js`). They are played by [smplr](https://github.com/danigb/smplr) (MIT), and nothing of it loads until one is picked: then the library and only the samples the notes need. The piano is the [Splendid Grand Piano](https://github.com/sfzinstruments/SplendidGrandPiano), public-domain Steinway samples; the others are FluidR3_GM (Frank Wen, CC BY 3.0) from [midi-js-soundfonts](https://github.com/gleitz/midi-js-soundfonts). The site serves its own copy of them from `public/voices/` (37 MB: one loudness layer of the piano and six other instruments, each in Ogg and in an encoding Safari decodes), so a visitor's browser asks no other site for anything; `npm run voices:fetch` fills that folder from where the samples are published, and `public/voices/README.md` records the sources and licences. A 30-second piano clip with 25 different pitches needed 21 piano samples, 23–176 kB each and about 2 MB together; any of the others is one file of a little over 2 MB. The browser keeps them in its cache. If the samples do not arrive, the built-in voice plays and the page says so. The choice is remembered in the browser.

`lib/transcribe.mjs` is the contract between page and Worker, `lib/transcribe-score.mjs` lays the notes on a sixteenth grid and writes the ABC and MIDI, `lib/transcribe-tab.mjs` lays out the tab and says where its playhead is, `lib/transcribe-pluck.mjs` makes the string sound, `lib/transcribe-voices.mjs` lists the recorded instruments and their files, and `src/components/transcribe/` is the page (`audio.js` plays, `voices.js` loads the recorded instruments). Why it is built this way, with every number, is in [tools/transcribe-eval/README.md](tools/transcribe-eval/README.md). The example on the page is a real run on a GuitarSet excerpt (CC BY 4.0).

`/transcribe/library/` is the library: pieces transcribed with the deep route, each on a page of its own (`/transcribe/library/<slug>/`) that shows its notes the way a result is shown, with the roll, the score, the tab for a guitar, playback on any voice and the MIDI file. `lib/transcribe-library.mjs` lists the pieces, and the notes of each are `public/transcribe/library/<slug>.json`, fetched when its page opens. To add one, run `node tools/transcribe-eval/library-piece.mjs <run dir> <slug>` on a whole-piece run's `notes.json` and `meta.json` (`--from` and `--to` keep one stretch of it) and give it a line in that list with the numbers the tool prints; `npm test` checks the two agree. Every piece is somebody else's music, heard from a public recording: its page names the composer and the player, links to the recording, says the notes are a draft nobody corrected, and offers to take it down. Only notes are kept, never the recording, and an arrangement its arranger sells or shares as a score is there as a part only.
