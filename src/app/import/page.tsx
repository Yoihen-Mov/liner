import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { importsFor, lastfmEnabled, resumeImports, unmatchedItems, type ImportRow } from "@/lib/imports";
import { PageSkeleton, Section } from "@/components/Blocks";
import { CsvImport, ImportAutoRefresh, LastfmImport, SpotifyImport } from "@/components/Importers";
import { timeAgo } from "@/lib/format";

export const metadata: Metadata = { title: "Import your history" };

const SOURCE = { spotify: "Spotify", csv: "CSV file", lastfm: "Last.fm" } as const;

export default function ImportPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Import />
    </Suspense>
  );
}

async function Progress({ job }: { job: ImportRow }) {
  const pct = job.total ? Math.round((job.processed / job.total) * 100) : 0;
  const status =
    job.status === "done"
      ? `Done · ${job.matched} of ${job.total} albums added to your diary`
      : job.status === "failed"
        ? `Stopped: ${job.error ?? "something went wrong"}`
        : `Matching albums… ${job.processed} of ${job.total}`;
  const missed = job.status === "done" && job.matched < job.total ? await unmatchedItems(job.id) : [];
  return (
    <div style={{ padding: "16px 0" }}>
      <div className="spread small">
        <span><b>{SOURCE[job.source]}</b> <span className="faint">· {timeAgo(job.created_at)}</span></span>
        <span className="soft">{status}</span>
      </div>
      <div className="progress" role="progressbar" aria-valuemin={0} aria-valuemax={100} aria-valuenow={pct} aria-label={`${SOURCE[job.source]} import`}>
        <span style={{ width: `${pct}%` }} className={job.status === "failed" ? "progress-failed" : undefined} />
      </div>
      {missed.length ? (
        <details className="small soft" style={{ marginTop: 8 }}>
          <summary>{job.total - job.matched} albums we couldn’t match</summary>
          <p style={{ margin: "6px 0 0" }}>{missed.map((m) => `${m.album} — ${m.artist}`).join(" · ")}</p>
        </details>
      ) : null}
    </div>
  );
}

async function Import() {
  const me = await currentUser();
  if (!me) redirect("/signin?next=/import");
  void resumeImports(me.id).catch(() => undefined);
  const jobs = await importsFor(me.id);
  const active = jobs.some((j) => j.status === "queued" || j.status === "running");

  return (
    <div className="shell page stack" style={{ maxWidth: 880 }}>
      <ImportAutoRefresh active={active} />
      <header>
        <div className="eyebrow">Import</div>
        <h1 className="page-title" style={{ marginTop: 10 }}>Bring your listening history</h1>
        <p className="soft" style={{ margin: "8px 0 0", maxWidth: 640 }}>
          Imported albums land in your <Link href={`/u/${me.username}/diary`} className="muted-link" style={{ color: "var(--text)" }}>diary</Link>, marked Imported, on the last day you played them. They never show up in anyone’s feed.
        </p>
      </header>

      {jobs.length ? (
        <Section title="Your imports">
          <div className="divided">
            {jobs.map((j) => (
              <Progress key={j.id} job={j} />
            ))}
          </div>
        </Section>
      ) : null}

      <div className="import-grid">
        <section className="card">
          <h2 className="import-title">Spotify</h2>
          <p className="soft small">
            In Spotify’s Privacy settings, request <b>Extended streaming history</b>. It arrives by email as a zip of JSON files; unzip it and choose the <code>Streaming_History_Audio</code> files here. Files are read on your device; only album names and dates are sent.
          </p>
          <SpotifyImport />
        </section>
        <section className="card">
          <h2 className="import-title">CSV file</h2>
          <p className="soft small">
            Any spreadsheet export with columns named <code>artist</code> and <code>album</code>, plus optional <code>date</code> (YYYY-MM-DD) and <code>rating</code> (0.5 to 5). Ratings never replace ones you’ve already given on Liner.
          </p>
          <CsvImport />
        </section>
        <section className="card">
          <h2 className="import-title">Last.fm</h2>
          {lastfmEnabled() ? (
            <>
              <p className="soft small">Reads your most recent 1,000 scrobbles. Albums with three or more plays are imported.</p>
              <LastfmImport />
            </>
          ) : (
            <p className="soft small">
              Coming soon. This server needs a Last.fm API key first: add <code>LASTFM_API_KEY</code> to <code>.env.local</code> and restart.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}
