# Liner

The social diary for music: log albums, rate them in half-stars, review them, keep lists and a listen-later queue, and follow people whose taste you trust.

This is the v1 web prototype described in the Liner PRD.

## Run it

Requires Node.js 24 or later (it uses the built-in `node:sqlite`); `.node-version` pins 26.

```bash
npm install
npm run seed   # fetches ~38 real albums from MusicBrainz and creates demo members (about a minute)
npm run dev    # http://localhost:3000
```

`npm run seed` replaces `db/liner.db`. Sign-in details for the demo members (`demo`, `maya`, `dev`, `sam`, `noor`, `theo`, `june`) are generated on each run and written to `db/demo-accounts.json`. Sign in as `demo` to see a full feed, or create your own account. `demo` is also a moderator, with three sample reports waiting at `/mod`.

Stop the dev server before re-seeding: the seed replaces the database file the server has open.

## Deploy to Render

`render.yaml` is a Render Blueprint: one Node web service with a 1 GB persistent disk that holds the SQLite database at `/var/data/liner.db`. It costs about $7.25 a month (the $7 `0.5c-512mb` instance plus $0.25 for the disk). Disks need a paid instance, so the free tier won't work.

1. Push this folder to a GitHub repository (private is fine).
2. In the Render Dashboard, choose **New › Blueprint**, connect the repository and click **Apply**. Render runs `npm ci && npm run build`, then `npm run start`, and waits for `/api/health` to answer.
3. Open the `onrender.com` URL and sign up.
4. To moderate, open the service's **Shell** tab and run `npm run make-moderator -- <your username>`. Reports then appear at `/mod`.

Every push to the default branch deploys again. Good to know:

- **The site starts empty.** `npm run seed` is for local development and refuses to run on Render. Albums enter the catalog the first time anyone searches for or opens them.
- **Only `/var/data` persists.** Render snapshots the disk daily and keeps snapshots for 7 days. The disk isn't mounted during the build, so the build never opens the database.
- **Deploys have a few seconds of downtime.** A service with a disk stops the old instance before starting the new one, and it can't scale past one instance. Moving to Postgres removes both limits.
- **Optional environment variables** (Dashboard › Environment): `SITE_URL` once you add a custom domain, so link previews use it; `MUSICBRAINZ_CONTACT` with an email MusicBrainz can reach you at (defaults to the site URL); `LASTFM_API_KEY` to turn on Last.fm imports.
- **If the build can't find Node 26**, add `NODE_VERSION` = `24` in the Dashboard. Node 24 has everything the app uses, but it has only been tested on 26.

## What works

| Area | Built |
| --- | --- |
| Catalog | ⌘K search across Liner and all of MusicBrainz; album pages with cover, tracklist, average, histogram, friends’ ratings and reviews; artist discographies. Albums import on first visit. |
| Logging | Quick-log sheet: date, half-star rating (tap, drag or arrow keys), like, review, relisten, optional per-track ratings. ⌘Enter saves. Album tracklists show each track’s average and mark standout tracks. |
| Social | Follow members; chronological feed that ends with “You’re caught up”; review likes and comments; notifications for follows, likes and comments; taste match (0–100%) on profiles and in suggestions; album pages lead with the average from people you follow. |
| Imports | `/import`: Spotify extended streaming history (parsed in the browser), any CSV with artist and album columns, and Last.fm (needs `LASTFM_API_KEY` in `.env.local`). Albums are matched to MusicBrainz in the background and land in the diary marked Imported, never in feeds. |
| Everywhere | Page titles and link previews for albums, artists, reviews, profiles and lists; a bottom tab bar on phones. |
| Profiles | Top 5, stats, rating spread, diary by month, reviews, lists. A Stats tab per year or all time: logs per month, ratings, top artists, genres (from MusicBrainz, filled in the background), decades, favourites and most played. |
| Year in Liner | `/u/[username]/year/[year]`: album of the year, top five, top artist, genre and busiest month, how your ratings compare with everyone’s, and your closest taste match, with a story-sized share card. |
| Lists and queue | Ranked or unranked lists, add/remove from album pages; listen-later queue with “open in” links for Spotify, Apple Music, YouTube Music, Bandcamp and Tidal. |
| Discover | Popular this week, highest rated (Bayesian-weighted), fresh reviews, lists, recent releases. |
| Trust and safety | “…” menu on every review, comment, list and profile: report, mute, block. Moderator queue at `/mod` (oldest first, flags anything open past 24 hours) with hide, suspend, dismiss and undo. Privacy settings and community guidelines. |
| Share cards | Story-sized (1080×1920) PNG of any rating or review at `/review/[id]/card`, with a share dialog that opens the phone’s share sheet for Instagram and TikTok stories. |

## How it’s built

- **Next.js 16** (App Router, Cache Components). Every page streams its data inside `<Suspense>` with a skeleton; `currentUser()` in `src/lib/auth.ts` marks the request-time boundary.
- **SQLite** via `node:sqlite`, with plain SQL in `src/lib/queries.ts` and `db/schema.sql`, kept close to portable so it can move to Postgres.
- **Server Actions** for every write (`src/lib/actions.ts`), with optimistic UI on toggles.
- **MusicBrainz** (`src/lib/musicbrainz.ts`) is the catalog, rate-limited to one request a second with retry on 503. Covers come from the Cover Art Archive.
- **Design system** in `src/app/globals.css`: dark and light themes from the system setting, Instrument Serif and Inter, one orange accent.

## Not built yet

Every P0 requirement in the PRD is built, plus P1 track ratings, imports, notifications and taste match. Still open: limiting deeper stats and the full Year in Liner to Liner Pro, rating-manipulation detection (T2), the weekly email digest, Liner Pro billing, and the iOS app. Imports run inside the web server process, so a serverless host (Vercel, Netlify) would need a job queue and a hosted database instead; Render's long-running server is the right shape for now.
