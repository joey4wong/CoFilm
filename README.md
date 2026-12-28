# CoFilm

A static, browser-only OneDrive movie library. GitHub Pages serves native JavaScript modules and CSS; no framework, install step, server, or bundler is required.

## Structure
- `app.js`: the pages (Home, Movies, film, person, search), the library, watch state and sign-in.
- `lib/player.mjs`: opening and closing a film, resume, subtitle timing, player keys. It gets what it needs from the page through `connectPlayer()`.
- `lib/od-source.mjs`: OneDrive read-ahead for the player. `lib/subtitles.mjs`: subtitle files and subtitles inside MP4s.
- `lib/metadata.mjs`: TMDB and Cinemeta lookups with their cache. `lib/graph.mjs`: OneDrive requests, with retries when it is busy.
- `lib/cloth.mjs`: the big picture of the home page and of each film's page printed on cloth, where the browser has WebGPU. On a computer it can be pulled; on a phone held upright it only sways, and rests while the page scrolls. Everything else shows the still picture. `vendor/html-in-canvas-polyfill/`: the published cloth plugin it runs, unchanged (MIT; `SOURCE.json` records the SHA-256).
- `lib/glass.mjs`: Liquid Glass lenses. `lib/rails.mjs`: cast and poster rails. `lib/base.mjs`: small shared helpers.
- `lib/catalog.mjs`: shared filename parsing, stable library keys, title matching and cache rules.
- `lib/sync.mjs`: watch state shared between devices (merge rules, saving) and the film list for the ratings job.
- `style.css`: the one (dark) look.
- `scripts/ratings.mjs`: IMDb (via Cinemeta), Rotten Tomatoes (critics; audience when there is no critics score) and Douban lookups, run by GitHub Actions.
- `vendor/movi-player/`: self-hosted copy of the pinned player (`element.js` embeds its WASM; `SOURCE.json` records the SHA-256).
- `scripts/vendor-movi.mjs`: refreshes that copy. Upgrade with `node scripts/vendor-movi.mjs <version>`, which also updates `MOVI_VERSION` and the checksum in `index.html`; `npm run check` fails if the two or the checksum disagree.
- `scripts/reviews.mjs`: finds each film's RogerEbert.com review: link from the Internet Archive's address list, critic and headline from the site's RSS feeds, stars (out of four) from Metacritic's critic scores or the film's Wikipedia article. The site refuses automated page requests and forbids copying, so its pages are never fetched and no review text is stored.
- `scripts/ratings-store.mjs`: rating file rules: fail-closed reading, merging, and when a film is due again.

The multi-megabyte Movi player is downloaded only after PLAY/RESUME, not during ordinary browsing. It loads from this site (`vendor/movi-player/<version>/`, ~3.7 MB gzipped); if that fails or takes longer than 12 seconds, the byte-identical file on jsDelivr is used instead, and the browser refuses it unless its checksum matches. An MKV always opens at 0.1 s and a resumed one jumps from there: a first jump to 0 or into the middle would make the engine search the whole file (6-15 s instead of 1-3 s). Cached titles appear before OneDrive revalidation; fresh metadata is not fetched or processed twice.

## Using the site
- **Movies page**: every film on a helix, newest first; filter by genre, decade, country, 4K only or Unwatched to get a grid. The choice lasts for this visit.
- **Detail page**: on a computer it fits one screen, like Home; a long story scrolls inside its own lines.
- **Watched**: a film counts as watched after half a minute of its last 8%, or when it plays to the end. This feeds the Unwatched filter. The home page and the posters never show what was watched or how far; a film's own page only offers RESUME.
- **Other devices**: resume points, subtitle offsets and watched marks follow the Microsoft account.
- **Subtitles**: a subtitle file needs the video's file name, or the same full title and year.
- **Versions**: several files of one film share a page; choose one there. The best picture is the default.
- **Install as an app**: iPhone/iPad Safari, Share > Add to Home Screen. Android Chrome, menu > Install app. It opens full screen with the cat icon. The service worker caches nothing, so every release arrives immediately.
- **Player keys**: Space pause/play, F fullscreen, M mute, Up/Down volume, Left/Right skip 10 seconds, Z/X subtitles 0.5 s earlier/later (with Shift 0.1 s; also the −/+ buttons at the top, remembered per file). Cmd/Ctrl/Alt combinations are left to the browser.

## Check changes
A release needs a new `?v=` number, so browsers fetch the changed files: run `npm run release`. The number is written in `index.html` only; its import map passes it on to every module in `lib/`. A new module must be added to the import map and the preloads there; the tests check this.

Use Node.js 22+ and run `npm run check`. There are no npm dependencies to install. This checks syntax, local HTML assets and the automated tests. The same checks run on pushes and pull requests.

## Letterboxd ratings
Letterboxd gives no API access to personal projects, so its average comes from [MDBList](https://mdblist.com), which is free for personal use. Open `#settings`, expand Metadata settings and paste an MDBList API key. The key is kept only in `keys.json` in CoFilm's OneDrive app folder. A film is looked up when its page opens and the answer stays on the device for a week. Without a key the rating is simply not shown.

## Ratings job
`.github/workflows/ratings.yml` asks GitHub Actions to run `scripts/ratings.mjs` every 20 minutes (GitHub delays or skips many scheduled runs). It lists the OneDrive Films folder itself, identifies new uploads, and writes `ratings.json` to CoFilm's app folder; no computer or open page is involved. New films are looked up at the next run, recent films daily, older films weekly. Force a full refresh with Actions > Update ratings > Run workflow.

- **Access**: a Microsoft refresh token with the same two permissions as the site, stored encrypted (AES-256-GCM) in `job/token.enc.json`. The key exists only as the repository secret `COFILM_JOB_KEY`. Microsoft replaces the token as it is used; the job commits the new one weekly.
- **Revoke**: delete the secret, and remove CoFilm at https://account.live.com/consent/Manage.
- **Public logs**: the job prints counts only, never titles or IDs.
- **Erotic genre**: force films in or out by IMDb ID in the `overrides` lists of `ratings.json`.

## Privacy and access
CoFilm signs in with a personal Microsoft account using authorization code with PKCE and delegated Graph access. Sign-in runs in a hidden frame first; if Microsoft needs the user, computers get a small window that closes itself, so the page (and a pinned tab) never navigates. Touch devices go to Microsoft in the same tab. It reads that account's own root Films folder and can write only to its own app folder (OneDrive > Apps). No anonymous link or client secret is needed. This public Pages shell cannot access any files unless Microsoft authorizes the signed-in account. Tokens and the file index stay in the browser tab's session storage; download URLs are requested when playing and not saved there. Watch state is kept on the device and in the app folder; player preferences stay on the device. The optional API keys (TMDB, MDBList) are in `keys.json` in the app folder, so they are entered once for every device; the TMDB key also has a copy on each device.

## Deliberately unchanged
Playback range caching, resume positions, sidecar and embedded MP4 (mov_text) subtitle loading, movie-grid columns, cast paging and poster-arrow click isolation keep their behaviour. Further module extraction should be incremental, not a framework migration.
