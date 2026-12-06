# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

- **Dev server**: `bun start` (or `bun dev`)
- **Build**: `bun run build` (runs `astro check`, lint, `astro build`, then `pagefind --site dist`)
- **Lint**: `bun run lint` (oxlint with type-aware checking)
- **Format check**: `bun run format` (oxfmt; `bun run format:write` fixes. Code only, see `.prettierignore`)
- **Preview built site**: `bun run preview` (`astro preview` on `dist/`)
- **Generate photo metadata**: `bun run generate-photo-metadata` (expects `rNNN-fFF.jpg` filenames; seeds `date` from the roll's `shotFrom` or `shotMonth`)
- **Rename photos sequentially**: `bun run rename-photos-sequential`
- **Tests**: `bun test scripts` (includes `content-integrity.test.ts`: photo filename must match its `roll`, `frame` and `image` fields)
- **Roll mapping**: `bun run roll-mapping:hash` refreshes `scripts/roll-mapping/photo-hashes.json` after adding a photo; `bun run roll-mapping:verify` checks `Lightroom/` exports against it (same frame, one roll per folder)
- **Refresh election forecast**: `bun run election:update` (fetches Wikipedia polls, reruns the model, ~50s; `--offline` reuses stored polls, `--as-of YYYY-MM-DD` pins the run date)
- **Backtest election model**: `bun run election:backtest` replays the model on 2017 and 2022 with polls up to 6 months before the first round and scores it against the official results (`--refresh` refetches, `--months-ahead N`, `--window-days N`)

Always run `bun run format`, `bun test scripts` and `bun run build` to verify changes. `build` runs its steps sequentially and stops at the first failure; the same three run in CI (`.github/workflows/ci.yml`). All scripts are TypeScript run by bun, and are linted and type-checked with `src/`. Dependencies are pinned exactly; Dependabot proposes bumps weekly.

## Architecture

This is an Astro 6 (beta) static site for [dammaretz.fr](https://dammaretz.fr), deployed on Netlify. Package manager is **bun**.

### Photo rolls and the Lightroom export

`Lightroom/` (git-ignored, ~2.5GB) holds one folder per developed roll, named `YYYYMMDD`, each containing the full strip as `rawNNNN-flickr.jpg`. That folder layout is the source of truth for **which roll a photo belongs to** and **which frame it is**: the `rNNN` roll number follows folder date order, and `fFF` is the `rawNNNN` index, i.e. the real position on the strip. Only the month of the folder name is used; the day is ignored.

Roll membership was established by difference-hashing every export against every published photo rather than by guessing from tags. If photos are ever re-imported and that mapping needs rebuilding, that is the approach to repeat: `scripts/roll-mapping/` keeps the difference hashes of every published photo (`photo-hashes.json`) so `roll-mapping:verify` can check a fresh export without the original files.

### Content Collections

Defined in `src/content.config.ts` using Astro's glob loader:

- **blog**: Markdown files in `src/content/blog/`. Schema: `title`, `subtitle`, `date`, `series?` (`{ name, order }`, nested so a post cannot declare one without the other), `tags?` (**topics**, e.g. `chess`, `environment`, `trains`). Blog tags and photo tags are **separate namespaces**: blog tags name what a post is about, photo tags name a subject or a place, and no page mixes the two.
- **photography**: YAML files in `src/content/photography/` (each paired with a `.jpg`). Files are named `rNNN-fFF` (roll number, frame position), which is also the photo's URL: `/photography/photo/r014-f07`. Schema: `title` (short display title, used for the page title and search results), `alt` (descriptive alt text for screen readers), `description?`, `date` (**`"YYYY-MM"` string, quoted in YAML**: film scans carry no capture date, so no day is stored; photo pages render it via `formatMonth`), `image`, `roll` (reference to a `rolls` entry), `frame` (1-based position on the strip, scan order), `tags?` (**subject and location only**), `hideFromGallery?` (defaults to `false`; hides the photo from the main gallery but keeps it on tag pages, its own page, and in search).
- **travel**: Markdown files in `src/content/travel/`, one per destination guide. Schema: `title`, `subtitle`, `country`, `coordinates` (`{ latitude, longitude }`), `date`, `updated?`, `photoTags?` (photography tags whose frames get pulled onto the guide; `hideFromGallery` frames are excluded, since a guide is a curated showcase rather than an exhaustive tag listing). Each guide is the **public rewrite of a private Obsidian note**, curated by hand. Nothing is synced from the vault: it holds health, tax, salary, house and named-people notes, so no automation should ever walk it.
- **rolls**: YAML files in `src/content/rolls/` named `rNNN`. Schema: `camera`, `film`, `format` (defaults to `35mm`), `process` (e.g. `color`, `black and white`, `pushed`), `shotMonth?` (`YYYY-MM`, for rolls where only the month is remembered), `shotFrom?`, `shotTo?`, `developed?`. A roll with no date at all is deliberate: it means the real dates are unknown, and `getRollPeriod` renders "date unknown" rather than guessing. Camera, stock, format and process are roll facts and must **not** be duplicated as photo tags. Display names for cameras and stocks live in `CAMERA_LABELS` / `FILM_LABELS` in `src/utils/photography.ts`.

### Pages (file-based routing)

- `src/pages/index.astro` - Homepage
- `src/pages/404.astro` - Not-found page
- `src/pages/search.astro` - Pagefind search page (index only exists on built site; the dev server shows a notice instead)
- `src/pages/blog/[page].astro` - Paginated blog listing
- `src/pages/blog/[slug].astro` - Individual blog post
- `src/pages/blog/series/[series].astro` - All parts of one series, in reading order
- `src/pages/blog/tag/[tag].astro` - Posts filtered by topic tag
- `src/pages/travel/index.astro` - Guide index, grouped by continent
- `src/pages/travel/[slug].astro` - One guide, with a "Print or save as PDF" button and matching film photos
- `src/pages/photography/index.astro` - Photo gallery (masonry, single page, tag index)
- `src/pages/photography/[tag].astro` - Photos filtered by tag
- `src/pages/photography/photo/[id].astro` - Individual photo page
- `src/pages/photography/stats.astro` - Frames-per-month line chart plus camera and film stock counts, all derived from the `rolls` collection. The chart buckets a roll by `shotMonth` (or the month of `shotFrom`) and states how many frames sit on undated rolls instead of hiding them.
- `src/pages/photography/roll/[roll].astro` - Every published frame of one roll, in frame order
- `src/pages/oxid.astro` - Play the Oxid chess engine in the browser (WebAssembly, downloaded by `scripts/fetch-engine.ts`)
- `src/pages/election-2027.astro` - Poll-based forecast of the 2027 French presidential election (see below)
- `src/pages/rss.xml.js` - RSS feed

Redirects: `/blog` -> `/blog/1` (in `astro.config.mjs`). `public/_redirects` maps the 102 pre-roll photo URLs (`/photography/photo/20250822`) onto their `rNNN-fFF` equivalents.

### Search & Social Previews

- **Search**: Pagefind indexes blog posts and photo pages at build time (`data-pagefind-body` marks indexable regions, `data-pagefind-ignore` excludes noise). UI on `/search` via the Pagefind Default UI, loaded from `/pagefind/` (built site only).
- **OG images**: photo pages emit the photo itself (resized via `getImage`) through the `ogImage` prop on `Layout`/`PhotoLayout` into `BaseHead`. Blog posts have no OG image (text-only `summary` card).

### 2027 election forecast

`scripts/election-2027/` is a TypeScript port of a Monte Carlo model (keep it TypeScript, no Python): `parse-polls.ts` reads the Wikipedia poll tables (rowspan/colspan grid, French dates) with `node-html-parser`, `simulate.ts` runs the model with a seeded generator (`random.ts`, seed 2027) so output is reproducible, and `update.ts` writes `src/data/election-2027/`. Raw polls (`polls-*.json`) are committed so the model reruns offline; `forecast.json` is all the page reads. Its `history` reruns the model as of every poll date since 2026-07-08 (Le Pen's candidacy confirmed), skipping days where over 25% of runs hit an untested runoff pairing; each day also carries a low-high band from the 12-setting sensitivity grid (the chart's shaded areas). The portrait beside the odds comes from `PORTRAITS` in the page (Wikimedia Commons, credited); a new favourite without one gets text only. Nothing runs at build time: refresh, review the diff, commit. Page text derives every number from the data. The page deliberately departs from the site look (editorial "Bulletin" layout: Newsreader + Public Sans, warm newsprint palette, 70rem measure); it uses its own `BulletinLayout.astro`, which sets a `bulletin-page` class on `<html>` to override `--foreground-rgb`/`--background-rgb` and `--chrome-width` (the header/footer width, default 44rem), so it only applies there.

`scripts/election-2027/backtest.ts` replays the same model on the 2017 and 2022 French Wikipedia poll pages. `parsePolls(html, { electionYear })` handles their layout: the month and year come from each table's `<caption>` (2017 rows only say `du 17 au 19`), runoff headers carry no party so candidates are the last two columns, and every runoff table counts except post-first-round ones. Stored polls (`src/data/election-backtest/`, family names only) run up to the first round; `simulate` ignores anything after `asOf`, so the cut is enforced there. The model has no Le Pen candidacy date in past years, so `windowStart` is `asOf` minus 150 days. The backtest is also how the error settings were chosen: `CENTRAL_ERROR_SCALE` (0.25) and `CONSOLIDATION` (0.15) are the values at which a candidate's 5-95% band held the real result about nine times in ten at 3, 6 and 12 months out; re-run it before changing them. Model error and consolidation scale with the months to `ELECTION_DATE` (2027-04-18, `horizonScale`, 1 at six months out); a runoff pairing with under 3 polls is estimated through common opponents with 1.5x the error (`imputeRunoffShare`) and dropped only when no poll links it; `lePenFirstRoundBias` exists but defaults to 0, because 2017 and 2022 pull it in opposite directions. Official results live in `backtest-elections.ts`; scoring (first-round gap, probability on the actual winner and runoff pairing, runoff poll-average gap, share given to names that never ran) is in `backtest-score.ts`.

### Print

`src/styles/print.css`, imported only by `src/pages/travel/[slug].astro`, is what makes a travel guide printable: it
hides the header, footer and skip link, forces the light palette regardless of
`prefers-color-scheme`, and reveals link targets with `a[href]::after`. Google Maps and OSM links
are collapsed to `(map link)` instead, because the real URLs run to 300 characters and would wreck
the layout. Guide pages add a print-only header block naming the guide and its URL, so a shared
PDF identifies itself.

### Layouts

- `Layout.astro` - Main layout (header, footer, constrained content area)
- `BulletinLayout.astro` - Election forecast: wraps `Layout`, loads its fonts, owns the palette and 70rem chrome width
- `PhotoLayout.astro` - Photography-specific layout (wraps `Layout`, no footer, unconstrained)

### Styling

Plain CSS with CSS custom properties (no Tailwind). Global styles in `src/styles/global.css`. Font: Metropolis via `@fontsource`.

## Blog Writing Style

When writing or editing blog articles, match this voice:

- **First person, opinionated but grounded.** Use "I believe", "I find", "what concerns me" — own the point of view.
- **Conversational with substance.** Accessible without being dumbed down. Light humor is fine, but never forced.
- **Data-driven storytelling.** Cite specific figures but always translate them into something relatable (e.g. "the annual car emissions of 500 French people", "less than a Hollywood blockbuster's budget").
- **Rhetorical questions as transitions.** Use them to set up counterarguments or twists ("So we're done here, right?").
- **Bold for key stats and takeaways.** Inline links to sources when available.
- **Frustration targets systems, not technology.** Critical of policy failures and institutional inertia, optimistic about innovation.
- **Structure with narrative arc.** H2 for major thematic acts, H3 for subsections. Build toward an insight or conclusion — don't just list facts.
- **Lexical habits**: "I find it remarkable", "what strikes me", "the irony isn't lost on me". Prefer commas or parentheses for asides — avoid em dashes. Series articles close on a forward-looking line in the body; part numbering and previous/next links are rendered from the `series` frontmatter by `SeriesNav.astro`, never hand-written.

## Conventions

- Conventional commits: `<type>[scope]: <description>` (max 60 chars)
- Strict TypeScript (`strict: true`, `noUncheckedIndexedAccess: true`)
- Accessibility (a11y) is a priority
