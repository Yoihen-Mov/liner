"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { importHistory, importLastfm, type FormState } from "@/lib/actions";

type Item = { artist: string; album: string; listenedOn: string; rating?: number | null };
type Parsed = { items: Item[]; note: string } | { error: string };

const MAX = 300;
const MIN_PLAY_MS = 30_000; // Spotify counts a stream from 30 seconds
const MIN_ALBUM_MS = 20 * 60_000; // an album counts once you've spent 20 minutes with it

/* ---------- Spotify extended streaming history ---------- */

type SpotifyEntry = {
  ts?: string;
  ms_played?: number;
  master_metadata_album_album_name?: string | null;
  master_metadata_album_artist_name?: string | null;
  endTime?: string;
  artistName?: string;
  msPlayed?: number;
};

async function parseSpotify(files: FileList): Promise<Parsed> {
  const albums = new Map<string, { artist: string; album: string; ms: number; last: string }>();
  let basicOnly = 0;
  for (const file of Array.from(files)) {
    let entries: SpotifyEntry[];
    try {
      entries = JSON.parse(await file.text());
    } catch {
      return { error: `${file.name} isn’t a Spotify history file (it isn’t valid JSON).` };
    }
    if (!Array.isArray(entries)) return { error: `${file.name} isn’t a Spotify history file.` };
    for (const e of entries) {
      const album = e.master_metadata_album_album_name?.trim();
      const artist = e.master_metadata_album_artist_name?.trim();
      if (!album || !artist) {
        if (e.endTime && e.artistName) basicOnly++;
        continue;
      }
      if ((e.ms_played ?? 0) < MIN_PLAY_MS || !e.ts) continue;
      const key = `${artist.toLowerCase()}\u0000${album.toLowerCase()}`;
      const day = e.ts.slice(0, 10);
      const a = albums.get(key) ?? { artist, album, ms: 0, last: day };
      a.ms += e.ms_played ?? 0;
      if (day > a.last) a.last = day;
      albums.set(key, a);
    }
  }
  if (!albums.size && basicOnly) {
    return { error: "These files are Spotify’s basic history, which doesn’t include album names. Request “Extended streaming history” instead." };
  }
  const ranked = [...albums.values()].filter((a) => a.ms >= MIN_ALBUM_MS).sort((a, b) => b.ms - a.ms);
  if (!ranked.length) return { error: "We didn’t find any album you’ve listened to for 20 minutes or more." };
  return {
    items: ranked.slice(0, MAX).map((a) => ({ artist: a.artist, album: a.album, listenedOn: a.last })),
    note: `${ranked.length.toLocaleString()} albums you’ve played for 20+ minutes${ranked.length > MAX ? `; we’ll import your top ${MAX}` : ""}.`,
  };
}

/* ---------- CSV ---------- */

function parseCsvRows(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { row.push(field); field = ""; }
    else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++;
      row.push(field); field = "";
      if (row.some((f) => f.trim())) rows.push(row);
      row = [];
    } else field += c;
  }
  row.push(field);
  if (row.some((f) => f.trim())) rows.push(row);
  return rows;
}

const localToday = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function parseCsv(file: File): Promise<Parsed> {
  const rows = parseCsvRows(await file.text());
  if (rows.length < 2) return { error: "The file needs a header row and at least one album." };
  const header = rows[0].map((h) => h.trim().toLowerCase());
  const find = (...names: string[]) => header.findIndex((h) => names.includes(h));
  const ai = find("artist", "artist name", "artists");
  const bi = find("album", "album name", "release", "title");
  const di = find("date", "listened", "listened on", "listened_on", "logged", "date listened");
  const ri = find("rating", "stars", "score");
  if (ai < 0 || bi < 0) return { error: "We need columns named artist and album. Date and rating are optional." };
  const items: Item[] = [];
  let skipped = 0;
  for (const r of rows.slice(1)) {
    const artist = r[ai]?.trim();
    const album = r[bi]?.trim();
    let listenedOn = di >= 0 ? (r[di] ?? "").trim() : localToday();
    if (di >= 0 && !/^\d{4}-\d{2}-\d{2}$/.test(listenedOn.slice(0, 10))) {
      const t = Date.parse(listenedOn);
      listenedOn = Number.isNaN(t) ? "" : new Date(t).toISOString();
    }
    listenedOn = listenedOn.slice(0, 10);
    let rating: number | null = null;
    if (ri >= 0 && r[ri]?.trim()) {
      const n = Number(r[ri].trim());
      if (n > 0 && n <= 5) rating = Math.round(n * 2);
      else if (n > 5 && n <= 10) rating = Math.round(n);
    }
    if (!artist || !album || !listenedOn) { skipped++; continue; }
    items.push({ artist, album, listenedOn, rating });
  }
  if (!items.length) return { error: "None of the rows had both an artist and an album." };
  return {
    items: items.slice(0, MAX),
    note: `${items.length.toLocaleString()} albums${skipped ? `, ${skipped} rows skipped` : ""}${items.length > MAX ? `; we’ll import the first ${MAX}` : ""}.`,
  };
}

/* ---------- Shared upload flow ---------- */

function FileImport({ source, accept, multiple, parse, cta }: {
  source: "spotify" | "csv";
  accept: string;
  multiple?: boolean;
  parse: (files: FileList) => Promise<Parsed>;
  cta: string;
}) {
  const [parsed, setParsed] = useState<Parsed | null>(null);
  const [reading, setReading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [started, setStarted] = useState(false);
  const [pending, start] = useTransition();

  const onFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setError(null);
    setStarted(false);
    setReading(true);
    setParsed(await parse(files));
    setReading(false);
  };

  const begin = () =>
    start(async () => {
      if (!parsed || "error" in parsed) return;
      const res = await importHistory(source, parsed.items);
      if (!res.ok) setError(res.error);
      else { setStarted(true); setParsed(null); }
    });

  return (
    <div className="stack" style={{ gap: 12 }}>
      <input type="file" accept={accept} multiple={multiple} className="file-input" onChange={(e) => onFiles(e.target.files)} />
      {reading ? <p className="soft small" style={{ margin: 0 }}>Reading your files…</p> : null}
      {parsed && "error" in parsed ? <p className="form-error" role="alert" style={{ margin: 0 }}>{parsed.error}</p> : null}
      {parsed && "items" in parsed ? (
        <div className="row" style={{ flexWrap: "wrap" }}>
          <span className="small" style={{ flex: 1, minWidth: 180 }}>Found {parsed.note}</span>
          <button className="btn btn-primary btn-sm" onClick={begin} disabled={pending}>{pending ? "Starting…" : cta}</button>
        </div>
      ) : null}
      {error ? <p className="form-error" role="alert" style={{ margin: 0 }}>{error}</p> : null}
      {started ? <p className="soft small" style={{ margin: 0 }}>Import started. Progress appears above.</p> : null}
    </div>
  );
}

export function SpotifyImport() {
  return <FileImport source="spotify" accept=".json,application/json" multiple parse={parseSpotify} cta="Import albums" />;
}

export function CsvImport() {
  return <FileImport source="csv" accept=".csv,text/csv" parse={(files) => parseCsv(files[0])} cta="Import albums" />;
}

export function LastfmImport() {
  const [state, action, pending] = useActionState<FormState, FormData>(importLastfm, undefined);
  return (
    <form action={action} className="row" style={{ flexWrap: "wrap" }}>
      <input name="username" className="input" placeholder="Last.fm username" required style={{ flex: 1, minWidth: 160 }} autoCapitalize="none" />
      <button className="btn btn-primary" disabled={pending}>{pending ? "Reading scrobbles…" : "Import"}</button>
      {state?.error ? <p className="form-error" role="alert" style={{ margin: 0, width: "100%" }}>{state.error}</p> : null}
    </form>
  );
}

/** Refreshes the page every two seconds while an import is running, so progress stays current. */
export function ImportAutoRefresh({ active }: { active: boolean }) {
  const router = useRouter();
  useEffect(() => {
    if (!active) return;
    const id = setInterval(() => router.refresh(), 2000);
    return () => clearInterval(id);
  }, [active, router]);
  return null;
}
