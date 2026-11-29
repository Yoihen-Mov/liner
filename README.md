# Liner

The social diary for music: log albums, rate them in half-stars, review them, keep lists and a listen-later queue, and follow people whose taste you trust.

This is the v1 web prototype described in the Liner PRD.

## Run it

Requires Node.js 24 or later; `.node-version` pins 26.

```bash
npm install
npm run seed   # fetches ~38 real albums from MusicBrainz and creates demo members (about a minute)
npm run dev    # http://localhost:3000
```

`npm run seed` replaces `db/liner.db`. Sign-in details for the demo members (`demo`, `maya`, `dev`, `sam`, `noor`, `theo`, `june`) are generated on each run and written to `db/demo-accounts.json`. Sign in as `demo` to see a full feed, or create your own account. `demo` is also a moderator, with three sample reports waiting at `/mod`.

Stop the dev server before re-seeding: the seed replaces the database file the server has open.

## Deploy for free (Render + Turso)

The app runs on Render's free web service, and the data lives in a free Turso database (hosted SQLite). Neither needs a card for these tiers, as of November 2026. `render.yaml` is the Render Blueprint.

1. **Turso:** sign up at [turso.tech](https://turso.tech), create a database (any name, such as `liner`) in the location closest to your Render region (Render's default is Oregon, US West), then copy its URL (`libsql://…`) and create a token for it.
2. **Render:** choose **New › Blueprint**, connect this GitHub repository, paste the Turso URL and token into `TURSO_DATABASE_URL` and `TURSO_AUTH_TOKEN`, and click **Apply**. Render builds the app and waits for `/api/health`, which also creates the tables on the first run.
3. Open the `onrender.com` address and sign up.
4. **Make yourself a moderator** from this Mac (Render's free tier has no Shell), using the same two values:

   ```bash
   TURSO_DATABASE_URL=libsql://… TURSO_AUTH_TOKEN=… npm run make-moderator -- <your username>
   ```

5. **Password reset email** (optional, but members can't reset a forgotten password without it). Render's free tier blocks SMTP, so Liner sends through an email service's HTTPS API. In Render › Environment, set `MAIL_FROM` (for example `Liner <hello@yourdomain.com>`) and one key:
   - `BREVO_API_KEY` from [Brevo](https://www.brevo.com): can send from a single address you verify, so it works without owning a domain. Mail from a free address such as Gmail is more likely to land in spam.
   - `RESEND_API_KEY` from [Resend](https://resend.com): needs a domain you own and verify, and delivers better. Its free plan allows 100 emails a day.

   Until one is set, the Forgot password page says email isn't set up yet, and you can make a one-hour reset link yourself, after checking it's really them:

   ```bash
   TURSO_DATABASE_URL=libsql://… TURSO_AUTH_TOKEN=… SITE_URL=https://<your site> npm run reset-link -- <username>
   ```

Every push to `main` deploys again. Good to know:

- **It sleeps.** After 15 minutes without visitors, Render stops the free service; the next visit takes about a minute to wake it. 750 free hours a month is enough to run one service all month.
- **The site starts empty.** `npm run seed` is for local development and refuses to run against Turso or on Render. Albums enter the catalog the first time anyone searches for or opens them.
- **Imports pause while it sleeps** and pick up again the next time the member opens `/import`.
- **Free limits:** Turso's free plan has 5 GB of storage, 500 million row reads and 10 million row writes a month, and one day of point-in-time restore.
- **Turso is being acquired by Supabase** (announced October 2026). Turso says existing databases keep running; pricing could change later.
- **Local development is unchanged.** Without `TURSO_DATABASE_URL`, the app uses `db/liner.db`, and without an email key, reset emails are printed in the dev server's output.
- **Optional environment variables** (Render › Environment): `SITE_URL` once you add a custom domain, so link previews use it; `MUSICBRAINZ_CONTACT` with an email MusicBrainz can reach you at (defaults to the site URL); `LASTFM_API_KEY` to turn on Last.fm imports and Last.fm listening sync (ListenBrainz sync needs no key).
- **If the build can't find Node 26**, add `NODE_VERSION` = `24` in Render. Node 24 has everything the app uses, but it has only been tested on 26.

## What works

| Area | Built |
| --- | --- |
| Catalog | ⌘K search across Liner and all of MusicBrainz, ranked by how well the name matches and how much it's played on ListenBrainz: “tyler” leads with Tyler, The Creator and his most played albums, “blonde” with Frank Ocean’s Blonde, and half-typed words work (“kendr”). The catalog is pre-loaded with the most played music, so most searches answer in milliseconds; album pages with cover, tracklist, average, histogram, friends’ ratings and reviews; artist discographies. Albums import on first visit. |
| Logging | Quick-log sheet: date, half-star rating (tap, drag or arrow keys), like, review, relisten, optional per-track ratings. ⌘Enter saves. Album tracklists show each track’s average and mark standout tracks. |
| Social | Follow members; chronological feed that ends with “You’re caught up”; review likes and comments; notifications for follows, likes and comments; taste match (0–100%) on profiles and in suggestions; album pages lead with the average from people you follow. |
| Imports | `/import`: Spotify extended streaming history (parsed in the browser), any CSV with artist and album columns, and Last.fm (needs `LASTFM_API_KEY` in `.env.local`). Albums are matched to MusicBrainz in the background and land in the diary marked Imported, never in feeds. |
| Listening sync | Settings › Listening sync links a ListenBrainz account (or Last.fm, with `LASTFM_API_KEY`). Public plays are read after a home page visit, at most every 15 minutes, matched to albums (ListenBrainz names the release group; other names are matched against the catalog, then MusicBrainz) and counted per album. The home page suggests albums with 4+ different songs played in the last three weeks and not logged since, with one-tap Log and Not now. Private to the member; unlinking deletes the counts. `src/lib/listening.ts`. |
| Accounts | Sign up with username, email and password. Forgot password sends a single-use link that works for an hour (only its hash is stored); the reply never reveals whether an account exists, and each account gets at most three emails an hour. Resetting signs you out everywhere else. Settings to change your email (asks for your password) and password. |
| Artist photos | Artist pages and search show a photo from Wikimedia Commons, found through Wikidata by MusicBrainz id (`src/lib/artist-photos.ts`). Only public domain, CC0, CC BY and CC BY-SA photos are used, and the artist page always credits the photographer and licence with links, as those licences require. The pre-load fetches photos for popular artists, 100 per request; anyone else gets theirs on the first visit to their page. |
| Everywhere | Page titles and link previews for albums, artists, reviews, profiles and lists; a bottom tab bar on phones. |
| Profiles | Top 5, stats, rating spread, diary by month, reviews, lists. A Stats tab per year or all time: logs per month, ratings, top artists, genres (from MusicBrainz, filled in the background), decades, favourites and most played. |
| Year in Liner | `/u/[username]/year/[year]`: album of the year, top five, top artist, genre and busiest month, how your ratings compare with everyone’s, and your closest taste match, with a story-sized share card. |
| Lists and queue | Ranked or unranked lists, add/remove from album pages; listen-later queue with “open in” links for Spotify, Apple Music, YouTube Music, Bandcamp and Tidal. |
| Discover | Popular this week, highest rated (Bayesian-weighted), fresh reviews, lists, recent releases. |
| Honest scores | Public averages count a member’s ratings once their account is 2 days old with 3 logs (moderators at once); a sudden wave of ratings on one album from accounts under a month old is flagged in the moderator queue, where a moderator can stop those accounts counting, with undo (`src/lib/trust.ts`). Album reviews rank people you follow first, then substance plus likes that fade with age, with one-liners folded into Quick takes. “Rate before you peek” in Settings hides an album’s scores and reviews until you’ve logged it. |
| Trust and safety | “…” menu on every review, comment, list and profile: report, mute, block. Moderator queue at `/mod` (oldest first, flags anything open past 24 hours) with hide, suspend, dismiss and undo. Privacy settings and community guidelines. |
| Share cards | Story-sized (1080×1920) PNG of any rating or review at `/review/[id]/card`, with a share dialog that opens the phone’s share sheet for Instagram and TikTok stories. |

## How it’s built

- **Next.js 16** (App Router, Cache Components). Every page streams its data inside `<Suspense>` with a skeleton; `currentUser()` in `src/lib/auth.ts` marks the request-time boundary.
- **SQLite through libSQL** (`@libsql/client`, wrapped in `src/lib/db.ts`): a local file in development, a Turso database in production. Plain SQL in `src/lib/queries.ts` and `db/schema.sql`; independent queries on a page run in parallel, since each one is a network round trip in production.
- **Server Actions** for every write (`src/lib/actions.ts`), with optimistic UI on toggles.
- **MusicBrainz** (`src/lib/musicbrainz.ts`) is the catalog, rate-limited to one request a second with retry on 503; searches and page loads go ahead of imports and genre backfill, and a search the person has typed past leaves the queue. Covers come from the Cover Art Archive.
- **Search** answers in three steps that rank the same way (`src/lib/rank.ts`: name match, then plays, then logs on Liner):
  - **In the browser, as you type** (`src/lib/browser-search.ts`): the search box downloads the most played few thousand artists and albums once (`/api/search/popular`, about 250 KB compressed, cached) and answers each keystroke in a few milliseconds without asking the server.
  - **Instantly from Liner's own catalog**, through a word index (`search_terms`, `src/lib/catalog-index.ts`). Only index rows starting with what was typed are read, never the whole catalog, because Turso bills by rows read.
  - **Then from all of MusicBrainz**, only when Liner has no good answer or you choose “Search all of MusicBrainz”, re-ranked with listen counts from **ListenBrainz** (`src/lib/listenbrainz.ts`, cached for a day). Answers are cached for six hours.
- **Catalog pre-load** (`src/lib/preload.ts`) fills the catalog with the music people play most, so most searches never wait on MusicBrainz: ListenBrainz's site-wide top 1000 artists and albums over all time, the past year, half year and month, each of those artists' main albums, and type and year from MusicBrainz. It runs in the background on the server, started by the first request after a deploy or a wake, saves progress as it goes (so Render's sleeping doesn't lose work), and refreshes monthly. The first full run takes roughly an hour of server time, spread over however many wakes that takes. `PRELOAD_ARTISTS` caps it (default 3000, `0` turns it off).
- **ListenBrainz has started asking some callers for a login token** on its per-artist lists. Without one, the pre-load falls back to MusicBrainz for those artists (slower, same result). A free token from your ListenBrainz account settings, set as `LISTENBRAINZ_TOKEN`, keeps it fast.
- **Design system** in `src/app/globals.css`, after record shops and radio stations (NTS, Rough Trade, Stones Throw, Warp): paper and ink with one orange; Archivo for everything, extra condensed and heavy for headlines; catalogue-style small print in capitals, with DM Mono for catalogue and track numbers; square corners and hard rules. Handwriting only in the signed Sacramento logo and Caveat shelf-talker notes. Album covers slide their record out on hover. Light by default, dark from the system setting.

## Not built yet

Every P0 requirement in the PRD is built, plus P1 track ratings, imports, notifications and taste match. Still open: limiting deeper stats and the full Year in Liner to Liner Pro, the weekly email digest, Liner Pro billing, and the iOS app. Imports run inside the web server process, so a serverless host (Vercel, Netlify) would need a job queue instead; Render's long-running server is the right shape for now.
