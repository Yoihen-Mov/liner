import Link from "next/link";
import type { ReactNode } from "react";
import { Avatar } from "./Avatar";
import { CoverArt } from "./CoverArt";
import { Heart, Stars } from "./Stars";
import { ReviewLikeButton } from "./Controls";
import { SafetyMenu } from "./Safety";
import { plural, shortDate, starText, timeAgo, year } from "@/lib/format";
import type { Activity, ListSummary } from "@/lib/queries";

export function Section({ title, link, children }: { title: string; link?: { href: string; label: string }; children: ReactNode }) {
  return (
    <section>
      <h2 className="section-title">
        <span>{title}</span>
        {link ? <Link href={link.href}>{link.label}</Link> : null}
      </h2>
      {children}
    </section>
  );
}

const EXCERPT = 320;

/** One diary entry as it appears in feeds, on album pages and on profiles. */
export function ActivityCard({
  a,
  signedIn,
  meId,
  showUser = true,
  showAlbum = true,
}: {
  a: Activity;
  signedIn: boolean;
  /** The viewer, so others' reviews get a report / mute / block menu. */
  meId?: number;
  showUser?: boolean;
  showAlbum?: boolean;
}) {
  const verb = a.review ? "reviewed" : a.rating ? "rated" : "listened to";
  const long = (a.review?.length ?? 0) > EXCERPT;
  return (
    <article className="activity" style={showAlbum ? undefined : { gridTemplateColumns: "36px minmax(0, 1fr)" }}>
      {showAlbum ? (
        <Link href={`/album/${a.album_id}`} aria-label={a.title}>
          <CoverArt id={a.album_id} title={a.title} />
        </Link>
      ) : (
        <Avatar username={a.username} name={a.display_name} size={36} />
      )}
      <div style={{ minWidth: 0 }}>
        {showUser ? (
          <div className="activity-head">
            {showAlbum ? <Avatar username={a.username} name={a.display_name} size={22} /> : null}
            <span>
              <Link href={`/u/${a.username}`} className="muted-link"><b>{a.display_name}</b></Link> {verb}
            </span>
            <span className="faint">· {timeAgo(a.created_at)}</span>
          </div>
        ) : null}
        {showAlbum ? (
          <>
            <Link href={`/album/${a.album_id}`} className="activity-title muted-link">
              {a.title}
              <span className="year">{year(a.first_release_date)}</span>
            </Link>
            <div className="soft small">{a.artist_credit}</div>
          </>
        ) : null}
        <div className="activity-meta">
          <Stars rating={a.rating} size={14} />
          {a.liked ? <Heart size={13} /> : null}
          {a.relisten ? <span className="chip">Relisten</span> : null}
          {!showUser ? <span className="faint small">{shortDate(a.listened_on)}</span> : null}
        </div>
        {a.review ? (
          <>
            <p className="review-text">
              {long ? `${a.review.slice(0, EXCERPT).trimEnd()}… ` : a.review}
              {long ? <Link href={`/review/${a.log_id}`} className="soft muted-link">Read more</Link> : null}
            </p>
            <div className="review-foot">
              <ReviewLikeButton logId={a.log_id} liked={!!a.liked_by_me} count={a.like_count} signedIn={signedIn} />
              <Link href={`/review/${a.log_id}`}>{plural(a.comment_count, "comment")}</Link>
              {meId && meId !== a.user_id ? (
                <span style={{ marginLeft: "auto" }}>
                  <SafetyMenu target={{ type: "review", id: a.log_id }} author={{ id: a.user_id, username: a.username, name: a.display_name }} />
                </span>
              ) : null}
            </div>
          </>
        ) : null}
      </div>
    </article>
  );
}

export function Histogram({ data, mine, compact = false }: { data: number[]; mine?: number | null; compact?: boolean }) {
  const max = Math.max(1, ...data);
  return (
    <div>
      <div className="histogram" style={compact ? { height: 40 } : undefined} role="img" aria-label={`Ratings spread: ${data.map((n, i) => `${starText(i + 1)} stars ${n}`).join(", ")}`}>
        {data.map((n, i) => (
          <span key={i} className={mine === i + 1 ? "mine" : undefined} style={{ height: `${(n / max) * 100}%` }} title={`${starText(i + 1)}★ · ${n}`} />
        ))}
      </div>
      <div className="histogram-axis">
        <span>½★</span>
        <span>★★★★★</span>
      </div>
    </div>
  );
}

export function ListCard({ list, showAuthor = true }: { list: ListSummary; showAuthor?: boolean }) {
  const covers = list.preview ? list.preview.split(",") : [];
  return (
    <Link href={`/list/${list.id}`} className="list-card">
      <div className="list-stack">
        {covers.length ? (
          covers.map((id) => (
            <div key={id}>
              <CoverArt id={id} title={list.title} />
            </div>
          ))
        ) : (
          <div className="top5-empty" style={{ width: 72 }}>Empty</div>
        )}
      </div>
      <div style={{ minWidth: 0 }}>
        <div className="activity-title">{list.title}</div>
        <div className="soft small">
          {showAuthor ? `${list.display_name} · ` : ""}
          {plural(list.count, "album")}
          {list.ranked ? " · ranked" : ""}
        </div>
        {list.description ? <div className="faint small" style={{ marginTop: 4 }}>{list.description}</div> : null}
      </div>
    </Link>
  );
}

export function OpenIn({ title, artist }: { title: string; artist: string }) {
  const q = encodeURIComponent(`${title} ${artist}`);
  const services = [
    ["Spotify", `https://open.spotify.com/search/${q}`],
    ["Apple Music", `https://music.apple.com/us/search?term=${q}`],
    ["YouTube Music", `https://music.youtube.com/search?q=${q}`],
    ["Bandcamp", `https://bandcamp.com/search?q=${q}`],
    ["Tidal", `https://listen.tidal.com/search?q=${q}`],
  ];
  return (
    <div className="open-in">
      {services.map(([name, href]) => (
        <a key={name} className="btn btn-sm" href={href} target="_blank" rel="noopener noreferrer">
          {name} ↗
        </a>
      ))}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="empty">
      <span className="empty-title">{title}</span>
      {children}
    </div>
  );
}

/* ---------- Skeletons ---------- */

export function GridSkeleton({ count = 12 }: { count?: number }) {
  return (
    <div className="grid">
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          <div className="skel" style={{ aspectRatio: "1" }} />
          <div className="skel skel-line" style={{ width: "80%" }} />
          <div className="skel skel-line" style={{ width: "55%" }} />
        </div>
      ))}
    </div>
  );
}

export function PageSkeleton({ hero = false }: { hero?: boolean }) {
  return (
    <div className="shell page stack" aria-busy="true" aria-label="Loading">
      {hero ? (
        <div className="album-hero">
          <div className="skel" style={{ aspectRatio: "1" }} />
          <div>
            <div className="skel skel-line" style={{ width: 120 }} />
            <div className="skel" style={{ height: 64, width: "70%", margin: "16px 0" }} />
            <div className="skel skel-line" style={{ width: 200 }} />
          </div>
        </div>
      ) : (
        <div className="skel" style={{ height: 52, width: 320 }} />
      )}
      <GridSkeleton count={hero ? 6 : 12} />
    </div>
  );
}
