"use client";

import { useEffect, useState, useTransition } from "react";
import { CoverArt } from "./CoverArt";
import { StarInput } from "./StarInput";
import { loadTracksForLog, saveLog, type LogTrack } from "@/lib/actions";

export type LogTarget = {
  id: string;
  title: string;
  artist: string;
  year?: string;
  hasLogged?: boolean;
  rating?: number | null;
  liked?: boolean;
  /** When it was last played (ISO), from listening sync: the date starts on that day. */
  listenedAt?: string;
};

const localDay = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
const localToday = () => localDay(new Date());

/** The quick-log sheet: date, half-star rating, like, optional review. Built to take under five seconds. */
export function LogSheet({
  target,
  onClose,
  onSaved,
}: {
  target: LogTarget;
  onClose: () => void;
  onSaved: (toast: { message: string; href?: string; linkText?: string }) => void;
}) {
  const [date, setDate] = useState(() => {
    const played = target.listenedAt ? localDay(new Date(target.listenedAt)) : "";
    const today = localToday();
    return played && played <= today ? played : today;
  });
  const [rating, setRating] = useState<number | null>(target.rating ?? null);
  const [liked, setLiked] = useState(!!target.liked);
  const [review, setReview] = useState("");
  const [relisten, setRelisten] = useState(!!target.hasLogged);
  const [showReview, setShowReview] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, start] = useTransition();
  const [tracks, setTracks] = useState<LogTrack[] | null>(null);
  const [loadingTracks, startTracks] = useTransition();
  const [trackRatings, setTrackRatings] = useState<Record<string, number | null>>({});

  const openTracks = () =>
    startTracks(async () => {
      const list = await loadTracksForLog(target.id);
      setTracks(list);
      setTrackRatings(Object.fromEntries(list.map((t) => [`${t.disc}-${t.position}`, t.rating])));
    });

  const save = () =>
    start(async () => {
      setError(null);
      const rated = (tracks ?? [])
        .map((t) => ({ disc: t.disc, position: t.position, rating: trackRatings[`${t.disc}-${t.position}`] }))
        .filter((t): t is { disc: number; position: number; rating: number } => t.rating != null);
      const res = await saveLog({ albumId: target.id, listenedOn: date, rating, liked, review, relisten, trackRatings: rated });
      if (!res.ok) return setError(res.error);
      onSaved({
        message: `Logged ${target.title}`,
        href: `/review/${res.logId}`,
        linkText: "View and share",
      });
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) save();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <>
      <div className="overlay" onClick={onClose} />
      <div className="sheet" role="dialog" aria-modal="true" aria-label={`Log ${target.title}`}>
        <div className="sheet-head">
          <CoverArt id={target.id} title={target.title} />
          <div style={{ minWidth: 0 }}>
            <div className="eyebrow">{target.hasLogged ? "Log again" : "I listened to…"}</div>
            <div className="sheet-title">{target.title}</div>
            <div className="soft small">
              {target.artist}
              {target.year ? ` · ${target.year}` : ""}
            </div>
          </div>
          <button className="icon-btn" onClick={onClose} aria-label="Close">
            <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" strokeWidth="2" strokeLinecap="round" /></svg>
          </button>
        </div>

        <div className="sheet-row" style={{ paddingTop: 18, paddingBottom: 18 }}>
          <StarInput value={rating} onChange={setRating} autoFocus />
          <button className="like-toggle" aria-pressed={liked} onClick={() => setLiked(!liked)}>
            <svg width="16" height="16" viewBox="0 0 24 24" aria-hidden>
              <path
                d="M12 21s-7.5-4.6-9.6-9.3C.9 8.3 3 4.5 6.7 4.5c2.2 0 3.6 1.2 5.3 3.1 1.7-1.9 3.1-3.1 5.3-3.1 3.7 0 5.8 3.8 4.3 7.2C19.5 16.4 12 21 12 21z"
                fill={liked ? "currentColor" : "none"}
                stroke="currentColor"
                strokeWidth="1.8"
              />
            </svg>
            {liked ? "Liked" : "Like"}
          </button>
        </div>
        {/* One rating per album across all its editions, so it should be about the music (Discogs' averages mix in pressings) */}
        <p className="faint small" style={{ margin: "-10px 0 0" }}>Rate the music itself, not the edition, pressing or packaging.</p>

        <div className="sheet-row">
          <label className="label" htmlFor="log-date">Listened on</label>
          <div className="row">
            <label className="check">
              <input type="checkbox" checked={relisten} onChange={(e) => setRelisten(e.target.checked)} />
              Relisten
            </label>
            <input id="log-date" className="date-input" type="date" value={date} max={localToday()} onChange={(e) => setDate(e.target.value)} />
          </div>
        </div>

        <div className="sheet-row" style={{ display: "block" }}>
          {showReview ? (
            <textarea
              className="textarea"
              placeholder="What did you think?"
              value={review}
              onChange={(e) => setReview(e.target.value)}
              autoFocus
              maxLength={10000}
            />
          ) : (
            <button className="btn btn-quiet" style={{ paddingLeft: 0 }} onClick={() => setShowReview(true)}>
              + Add a review
            </button>
          )}
        </div>

        <div className="sheet-row" style={{ display: "block" }}>
          {tracks === null ? (
            <button className="btn btn-quiet" style={{ paddingLeft: 0 }} onClick={openTracks} disabled={loadingTracks}>
              {loadingTracks ? "Loading tracks…" : "+ Rate tracks"}
            </button>
          ) : tracks.length ? (
            <div className="track-rates">
              <div className="label" style={{ marginBottom: 6 }}>Rate tracks · optional</div>
              {tracks.map((t) => {
                const key = `${t.disc}-${t.position}`;
                return (
                  <div key={key} className="track-rate">
                    <span className="faint small" style={{ fontVariantNumeric: "tabular-nums" }}>{t.position}</span>
                    <span className="track-rate-title">{t.title}</span>
                    <StarInput
                      compact
                      size={18}
                      gap={3}
                      label={`Rating for ${t.title}`}
                      value={trackRatings[key] ?? null}
                      onChange={(v) => setTrackRatings((r) => ({ ...r, [key]: v }))}
                    />
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="faint small" style={{ margin: 0 }}>No tracklist on MusicBrainz for this album yet.</p>
          )}
        </div>

        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button className="btn btn-primary btn-block" onClick={save} disabled={saving} style={{ marginTop: 8 }}>
          {saving ? "Saving…" : "Save to diary"}
        </button>
        <p className="faint small" style={{ textAlign: "center", margin: "10px 0 0" }}>
          ⌘ Enter to save · Esc to close
        </p>
      </div>
    </>
  );
}
