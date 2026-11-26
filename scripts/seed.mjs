// Seeds a fresh local database with real albums from MusicBrainz and demo members.
// Usage: npm run seed   (replaces db/liner.db)
import { DatabaseSync } from "node:sqlite";
import { readFileSync, rmSync, writeFileSync } from "node:fs";
import { randomBytes, scryptSync } from "node:crypto";
import path from "node:path";

// The seed wipes the database, so it never runs against a deployed one
if (process.env.LINER_DB || process.env.TURSO_DATABASE_URL || process.env.RENDER) {
  console.error("npm run seed replaces the whole database and is for local development only. Not running it here.");
  process.exit(1);
}

const root = path.resolve(import.meta.dirname, "..");
const dbFile = path.join(root, "db", "liner.db");
for (const f of [dbFile, `${dbFile}-wal`, `${dbFile}-shm`]) rmSync(f, { force: true });

const db = new DatabaseSync(dbFile);
db.exec(readFileSync(path.join(root, "db", "schema.sql"), "utf8"));
const run = (sql, ...p) => db.prepare(sql).run(...p);

/* ---------- Catalog ---------- */

const ALBUMS = [
  ["Blonde", "Frank Ocean", "rnb"], ["Channel Orange", "Frank Ocean", "rnb"], ["SOS", "SZA", "rnb"],
  ["The Miseducation of Lauryn Hill", "Lauryn Hill", "rnb"], ["Lemonade", "Beyoncé", "pop"], ["Renaissance", "Beyoncé", "pop"],
  ["To Pimp a Butterfly", "Kendrick Lamar", "hiphop"], ["GNX", "Kendrick Lamar", "hiphop"], ["Illmatic", "Nas", "hiphop"],
  ["Madvillainy", "Madvillain", "hiphop"], ["IGOR", "Tyler, the Creator", "hiphop"],
  ["In Rainbows", "Radiohead", "rock"], ["OK Computer", "Radiohead", "rock"], ["Remain in Light", "Talking Heads", "rock"],
  ["Loveless", "My Bloody Valentine", "rock"], ["The Velvet Underground & Nico", "The Velvet Underground", "rock"],
  ["Rumours", "Fleetwood Mac", "rock"], ["Abbey Road", "The Beatles", "rock"], ["Pet Sounds", "The Beach Boys", "rock"],
  ["Kind of Blue", "Miles Davis", "jazz"], ["A Love Supreme", "John Coltrane", "jazz"], ["Mingus Ah Um", "Charles Mingus", "jazz"],
  ["Currents", "Tame Impala", "indie"], ["Punisher", "Phoebe Bridgers", "indie"], ["Carrie & Lowell", "Sufjan Stevens", "folk"],
  ["Titanic Rising", "Weyes Blood", "indie"], ["Fetch the Bolt Cutters", "Fiona Apple", "indie"], ["Blue", "Joni Mitchell", "folk"],
  ["Random Access Memories", "Daft Punk", "electronic"], ["Discovery", "Daft Punk", "electronic"],
  ["Since I Left You", "The Avalanches", "electronic"], ["Vespertine", "Björk", "electronic"], ["Homogenic", "Björk", "electronic"],
  ["Hounds of Love", "Kate Bush", "pop"], ["Melodrama", "Lorde", "pop"], ["BRAT", "Charli xcx", "pop"],
  ["Norman Fucking Rockwell!", "Lana Del Rey", "pop"], ["MOTOMAMI", "ROSALÍA", "pop"],
];

let last = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function mb(query, attempt = 0) {
  const wait = last + 1200 - Date.now();
  if (wait > 0) await sleep(wait);
  last = Date.now();
  const res = await fetch(`https://musicbrainz.org/ws/2/release-group?query=${encodeURIComponent(query)}&limit=5&fmt=json`, {
    headers: { "User-Agent": "Liner/0.1 ( local prototype )", Accept: "application/json" },
  });
  // 503 is MusicBrainz's rate-limit answer: back off and try again
  if (res.status === 503 && attempt < 5) {
    await sleep(2000 * (attempt + 1));
    return mb(query, attempt + 1);
  }
  if (!res.ok) throw new Error(`MusicBrainz ${res.status}`);
  return res.json();
}

const q = (s) => s.replace(/["\\]/g, " ");
const albums = [];
console.log(`Fetching ${ALBUMS.length} albums from MusicBrainz (about one a second)…`);
for (const [title, artist, tag] of ALBUMS) {
  const data = await mb(`releasegroup:"${q(title)}" AND artist:"${q(artist)}" AND primarytype:album`);
  const rg = (data["release-groups"] ?? []).find((g) => !(g["secondary-types"] ?? []).length) ?? data["release-groups"]?.[0];
  if (!rg) { console.warn(`  not found: ${title} — ${artist}`); continue; }
  const credits = rg["artist-credit"] ?? [];
  const lead = credits[0]?.artist;
  if (lead) {
    run(`INSERT OR IGNORE INTO artists (id, name, sort_name, disambiguation) VALUES (?, ?, ?, ?)`,
      lead.id, lead.name, lead["sort-name"] ?? "", lead.disambiguation ?? "");
  }
  run(
    `INSERT OR IGNORE INTO albums (id, title, artist_id, artist_credit, primary_type, secondary_types, first_release_date)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    rg.id, rg.title, lead?.id ?? null, credits.map((c) => c.name + (c.joinphrase ?? "")).join(""),
    rg["primary-type"] ?? "Album", (rg["secondary-types"] ?? []).join(", "), rg["first-release-date"] ?? "",
  );
  albums.push({ id: rg.id, title: rg.title, tag });
  process.stdout.write(".");
}
console.log(`\nImported ${albums.length} albums.`);

/* ---------- Members ---------- */

let s = 20261123;
const rand = () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = (arr) => arr[Math.floor(rand() * arr.length)];
const shuffle = (arr) => arr.map((v) => [rand(), v]).sort((a, b) => a[0] - b[0]).map(([, v]) => v);
const hash = (pw) => { const salt = randomBytes(16).toString("hex"); return `${salt}:${scryptSync(pw, salt, 64).toString("hex")}`; };

const MEMBERS = [
  ["demo", "Demo Listener", "Trying Liner out. Logging everything I hear this month."],
  ["maya", "Maya Okafor", "Three new albums a week. Mostly R&B, always on headphones."],
  ["dev", "Dev Raman", "Writes a newsletter about records nobody asked about."],
  ["sam", "Sam Lindqvist", "Here for the deep cuts."],
  ["noor", "Noor Haddad", "Jazz first, everything else second."],
  ["theo", "Theo Park", "Indie, ambient, and whatever my friends are into."],
  ["june", "June Alvarez", "Pop with a vinyl problem."],
];
const TASTE = { maya: ["rnb", "pop", "hiphop"], dev: ["rock", "indie", "electronic"], sam: ["hiphop", "electronic", "rock"], noor: ["jazz", "folk", "rnb"], theo: ["indie", "folk", "electronic"], june: ["pop", "rnb", "indie"] };

const accounts = [];
const ids = {};
for (const [username, name, bio] of MEMBERS) {
  const password = randomBytes(9).toString("base64url");
  accounts.push({ username, password });
  ids[username] = Number(run("INSERT INTO users (username, display_name, bio, password_hash) VALUES (?, ?, ?, ?)", username, name, bio, hash(password)).lastInsertRowid);
}

const REVIEWS = [
  "Still finding new corners in this one.",
  "The kind of record that rewards headphones and a long walk.",
  "Front to back, no skips.",
  "Took me three listens. Now I can't stop.",
  "Gorgeous production, but it drags a little in the middle.",
  "A late-night album through and through.",
  "Every few years I come back to this and it hits differently.",
  "Overrated? Maybe. I still keep coming back.",
  "This is what I'd hand someone who says they don't like the genre.",
  "Pure comfort listening.",
  "The sequencing is perfect. Each song sets up the next one.",
  "I wanted to love it more than I did. A few highs, a lot of filler.",
  "Sounds like a summer that hasn't happened yet.",
  "Put this on while cooking and ended up sitting on the kitchen floor just listening.",
  "Ambitious, messy, and better for it.",
  "Short, sharp, nothing wasted.",
];
const COMMENTS = [
  "Completely agree.", "Okay, you've convinced me to give it another go.", "Hard disagree, but I respect it.",
  "Adding this to my queue.", "This is the review I needed today.", "The second half though!",
];

const quality = Object.fromEntries(albums.map((a) => [a.id, 6 + Math.floor(rand() * 4)]));
const now = Date.now();
const day = (daysAgo) => new Date(now - daysAgo * 864e5);
const iso = (d) => d.toISOString().slice(0, 19).replace("T", " ");

function log(user, albumId, daysAgo, withReview) {
  const when = day(daysAgo);
  const rating = Math.max(1, Math.min(10, quality[albumId] + Math.round((rand() - 0.4) * 3)));
  const liked = rating >= 8 && rand() < 0.6 ? 1 : 0;
  const review = withReview ? pick(REVIEWS) : null;
  const id = Number(run(
    `INSERT INTO logs (user_id, album_id, listened_on, rating, liked, review, relisten, created_at) VALUES (?, ?, ?, ?, ?, ?, 0, ?)`,
    ids[user], albumId, iso(when).slice(0, 10), rating, liked, review, iso(when),
  ).lastInsertRowid);
  run(`INSERT INTO ratings (user_id, album_id, rating, liked, updated_at) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT(user_id, album_id) DO UPDATE SET rating = excluded.rating, liked = excluded.liked, updated_at = excluded.updated_at`,
    ids[user], albumId, rating, liked, iso(when));
  return id;
}

for (const [user, tastes] of Object.entries(TASTE)) {
  const mine = shuffle(albums.filter((a) => tastes.includes(a.tag))).concat(shuffle(albums.filter((a) => !tastes.includes(a.tag))).slice(0, 5));
  const count = 14 + Math.floor(rand() * 8);
  mine.slice(0, count).forEach((a) => {
    const daysAgo = rand() < 0.35 ? rand() * 7 : 7 + rand() * 50;
    log(user, a.id, daysAgo, rand() < 0.4);
  });
}
for (const a of shuffle(albums).slice(0, 6)) log("demo", a.id, rand() * 20, rand() < 0.3);

// Reviews get likes and a few comments from other members
const reviewed = db.prepare("SELECT id, user_id FROM logs WHERE review IS NOT NULL").all();
for (const r of reviewed) {
  for (const u of Object.values(ids)) {
    if (u !== r.user_id && rand() < 0.35) run("INSERT OR IGNORE INTO review_likes (log_id, user_id) VALUES (?, ?)", r.id, u);
  }
  if (rand() < 0.3) {
    const commenter = pick(Object.values(ids).filter((u) => u !== r.user_id));
    run("INSERT INTO comments (log_id, user_id, body) VALUES (?, ?, ?)", r.id, commenter, pick(COMMENTS));
  }
}

// Follows: demo follows everyone but sam, so the feed is full and sam shows up as a suggestion
for (const u of ["maya", "dev", "noor", "theo", "june"]) run("INSERT INTO follows (follower_id, followee_id) VALUES (?, ?)", ids.demo, ids[u]);
for (const a of Object.keys(TASTE)) for (const b of Object.keys(TASTE)) {
  if (a !== b && rand() < 0.55) run("INSERT OR IGNORE INTO follows (follower_id, followee_id) VALUES (?, ?)", ids[a], ids[b]);
}

// Top 5 favorites from each member's best ratings
for (const u of Object.keys(ids)) {
  const top = db.prepare("SELECT album_id FROM ratings WHERE user_id = ? ORDER BY rating DESC, updated_at DESC LIMIT ?").all(ids[u], u === "demo" ? 3 : 5);
  top.forEach((r, i) => run("INSERT INTO favorites (user_id, position, album_id) VALUES (?, ?, ?)", ids[u], i + 1, r.album_id));
}

// Listen-later queue for the demo account
const logged = new Set(db.prepare("SELECT album_id FROM logs WHERE user_id = ?").all(ids.demo).map((r) => r.album_id));
for (const a of shuffle(albums.filter((a) => !logged.has(a.id))).slice(0, 4)) run("INSERT INTO queue (user_id, album_id) VALUES (?, ?)", ids.demo, a.id);

// Lists
function list(user, title, description, tags, n) {
  const listId = Number(run("INSERT INTO lists (user_id, title, description, ranked) VALUES (?, ?, ?, 1)", ids[user], title, description).lastInsertRowid);
  shuffle(albums.filter((a) => tags.includes(a.tag))).slice(0, n).forEach((a, i) =>
    run("INSERT INTO list_items (list_id, album_id, position) VALUES (?, ?, ?)", listId, a.id, i + 1));
}
list("maya", "Perfect late-night albums", "For the hour after everyone else has gone to sleep.", ["rnb", "electronic", "indie"], 6);
list("dev", "Desert island five", "If I could only keep five.", ["rock", "indie", "electronic"], 5);
list("noor", "Start here: jazz and its neighbours", "A gentle way in.", ["jazz", "folk"], 5);
list("june", "Pop records that rewired my brain", "", ["pop"], 6);

// Moderation: the demo account is a moderator, with a few sample reports waiting in its queue
run("UPDATE users SET role = 'moderator' WHERE id = ?", ids.demo);
const report = (reporter, type, targetId, reason, details, hoursAgo) =>
  run(
    "INSERT INTO reports (reporter_id, target_type, target_id, reason, details, created_at) VALUES (?, ?, ?, ?, ?, ?)",
    ids[reporter], type, targetId, reason, details, iso(new Date(now - hoursAgo * 36e5)),
  );
const reviewToReport = db.prepare("SELECT id FROM logs WHERE review IS NOT NULL AND user_id = ? LIMIT 1").get(ids.sam);
if (reviewToReport) {
  report("theo", "review", reviewToReport.id, "Spam or scam", "Same text posted on several albums.", 30);
  report("june", "review", reviewToReport.id, "Spam or scam", "", 26);
}
const commentToReport = db.prepare("SELECT id, user_id FROM comments WHERE user_id <> ? LIMIT 1").get(ids.maya);
if (commentToReport) report("maya", "comment", commentToReport.id, "Harassment or bullying", "Felt like a pile-on.", 3);
report("noor", "member", ids.dev, "Impersonation", "Claims to write for a magazine they don't write for.", 1);

// Notifications for what already happened: follows, likes on reviews and comments on reviews
db.exec(`
  INSERT INTO notifications (user_id, actor_id, type, created_at)
    SELECT followee_id, follower_id, 'follow', created_at FROM follows;
  INSERT INTO notifications (user_id, actor_id, type, log_id, created_at)
    SELECT l.user_id, rl.user_id, 'like', rl.log_id, rl.created_at FROM review_likes rl JOIN logs l ON l.id = rl.log_id WHERE rl.user_id <> l.user_id;
  INSERT INTO notifications (user_id, actor_id, type, log_id, comment_id, created_at)
    SELECT l.user_id, c.user_id, 'comment', c.log_id, c.id, c.created_at FROM comments c JOIN logs l ON l.id = c.log_id WHERE c.user_id <> l.user_id;
`);

writeFileSync(path.join(root, "db", "demo-accounts.json"), JSON.stringify(accounts, null, 2) + "\n");
console.log(`Created ${MEMBERS.length} demo members. Their sign-in details are in db/demo-accounts.json.`);
