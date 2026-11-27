import type { Metadata } from "next";
import { albumMeta } from "@/lib/meta";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { ensureAlbum } from "@/lib/musicbrainz";
import { albumReviews, albumStats, friendsAverage, friendsRatings, getAlbum, getTracks, myAlbumState, myListsFor, trackStats } from "@/lib/queries";
import { CoverArt } from "@/components/CoverArt";
import { Heart, Stars } from "@/components/Stars";
import { Avatar } from "@/components/Avatar";
import { ActivityCard, Empty, Histogram, OpenIn, PageSkeleton, Section } from "@/components/Blocks";
import { AddToList, LogButton, PinButton, QueueButton } from "@/components/Controls";
import { duration, plural, shortDate, starText, year } from "@/lib/format";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return albumMeta(id);
}

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ peek?: string }> };

export default function AlbumPage({ params, searchParams }: Props) {
  return (
    <Suspense fallback={<PageSkeleton hero />}>
      <AlbumContent params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function AlbumContent({ params, searchParams }: Props) {
  const [{ id }, { peek }] = await Promise.all([params, searchParams]);
  const me = await currentUser();
  let found = false;
  try {
    found = await ensureAlbum(id);
  } catch {
    // MusicBrainz is unreachable: fall back to whatever we already have
    found = !!(await getAlbum(id));
  }
  const album = found ? await getAlbum(id) : undefined;
  if (!album) notFound();

  const [tracks, stats, mine, friends, circle, tstats, reviews, lists] = await Promise.all([
    getTracks(id),
    albumStats(id),
    me ? myAlbumState(id, me.id) : null,
    me ? friendsRatings(id, me.id) : [],
    me ? friendsAverage(id, me.id) : null,
    trackStats(id, me?.id ?? 0),
    albumReviews(id, me?.id ?? 0),
    me ? myListsFor(me.id, id) : [],
  ]);
  // "Rate before you peek": until they've logged it, the member sees no scores or reviews unless they ask
  const hidden = !!me?.blind_ratings && !mine?.logs && peek !== "1";
  const reviewCount = reviews.following.length + reviews.everyone.length + reviews.quick.length;
  const trackMap = new Map(tstats.map((s) => [`${s.disc}-${s.position}`, s]));
  // Standout tracks: the three best-rated with at least two ratings and four stars or more
  const standouts = new Set(
    tstats
      .filter((s) => !hidden && s.count >= 2 && (s.avg ?? 0) >= 4)
      .sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0) || b.count - a.count)
      .slice(0, 3)
      .map((s) => `${s.disc}-${s.position}`),
  );
  const trackNote = (key: string) => {
    const s = trackMap.get(key);
    if (!s) return "";
    const others = s.avg !== null && !hidden ? `★ ${s.avg.toFixed(1)}` : "";
    const yours = s.mine ? `you ${starText(s.mine)}` : "";
    return [others, yours].filter(Boolean).join(" · ");
  };
  const totalMs = tracks.reduce((s, t) => s + (t.length_ms ?? 0), 0);
  const discs = [...new Set(tracks.map((t) => t.disc))];
  const multiDisc = discs.length > 1;
  const kind = [album.primary_type || "Release", album.secondary_types].filter(Boolean).join(" · ");
  const target = {
    id,
    title: album.title,
    artist: album.artist_credit,
    year: year(album.first_release_date),
    hasLogged: !!mine?.logs,
    rating: mine?.rating ?? null,
    liked: mine?.liked ?? false,
  };

  return (
    <div className="shell page stack">
      <section className="album-hero">
        <div className="sleeve sleeve-peek">
          <span className="sleeve-disc" aria-hidden />
          <CoverArt id={id} title={album.title} size={500} priority />
        </div>
        <div>
          <div className="eyebrow">
            {kind}
            {album.first_release_date ? ` · ${shortDate(album.first_release_date)}` : ""}
          </div>
          <h1 className="album-title">{album.title}</h1>
          <div className="album-artist">
            {album.artist_id ? (
              <Link href={`/artist/${album.artist_id}`}>{album.artist_credit}</Link>
            ) : (
              album.artist_credit
            )}
          </div>

          {hidden ? (
            <div className="peek-note">
              <div className="score-label">Rate before you peek</div>
              <p className="soft small" style={{ margin: "6px 0 0" }}>
                Scores, friends’ ratings and reviews stay hidden until you’ve logged this, so your rating is yours.{" "}
                <Link className="muted-link" href={`/album/${id}?peek=1`} style={{ color: "var(--text)" }}>Show them anyway</Link>
              </p>
            </div>
          ) : (
          <div className="scores">
            {me ? (
              <div className="score-block">
                <div className="score-label">People you follow</div>
                <div className="score">
                  {circle ? (
                    <>
                      <span className="score-num score-num-hot">{circle.avg.toFixed(1)}</span>
                      <div>
                        <Stars rating={Math.round(circle.avg * 2)} size={16} />
                        <div className="faint small" style={{ marginTop: 4 }}>
                          from {circle.count === 1 ? "1 person" : `${circle.count} people`} you follow
                        </div>
                      </div>
                    </>
                  ) : (
                    <span className="soft small">No one you follow has rated this yet.</span>
                  )}
                </div>
              </div>
            ) : null}
            <div className="score-block">
              {me ? <div className="score-label">Everyone on Liner</div> : null}
              <div className="score">
                {stats.avg ? (
                  <>
                    <span className={`score-num ${me ? "score-num-sm" : ""}`}>{stats.avg.toFixed(1)}</span>
                    <div>
                      <Stars rating={Math.round(stats.avg * 2)} size={me ? 13 : 16} />
                      <div className="faint small" style={{ marginTop: 4 }}>
                        {plural(stats.count, "rating")} · {plural(stats.likes, "like")} · {plural(stats.listeners, "listener")}
                      </div>
                    </div>
                    <div className="score-hist">
                      <Histogram data={stats.histogram} mine={mine?.rating} compact />
                    </div>
                  </>
                ) : (
                  <span className="soft small">No ratings yet. Be the first.</span>
                )}
              </div>
            </div>
          </div>
          )}

          <div className="album-actions">
            <LogButton target={target} signedIn={!!me} />
            {me ? (
              <>
                <QueueButton albumId={id} queued={mine!.queued} />
                <AddToList albumId={id} lists={lists} />
                <PinButton albumId={id} pinned={mine!.pinned} />
              </>
            ) : null}
          </div>
          {mine && mine.logs ? (
            <p className="soft small" style={{ margin: "14px 0 0", display: "flex", alignItems: "center", gap: 8 }}>
              You’ve logged this {mine.logs === 1 ? "once" : `${mine.logs} times`}
              {mine.rating ? <> · your rating <Stars rating={mine.rating} size={12} /></> : null}
              {mine.liked ? <Heart size={12} /> : null}
            </p>
          ) : null}
        </div>
      </section>

      <div className="two-col">
        <div className="stack">
          {friends.length && !hidden ? (
            <Section title="Friends who rated it">
              <div className="friends">
                {friends.map((f) => (
                  <Link key={f.username} href={`/u/${f.username}`} className="friend">
                    <Avatar username={f.username} name={f.display_name} size={44} link={false} />
                    <span style={{ display: "flex", alignItems: "center", gap: 3 }}>
                      {f.rating ? `★ ${starText(f.rating)}` : "—"}
                      {f.liked ? <Heart size={10} /> : null}
                    </span>
                  </Link>
                ))}
              </div>
            </Section>
          ) : null}

          <Section title="Reviews">
            {hidden ? (
              <p className="soft small" style={{ margin: 0 }}>
                {reviewCount ? `${plural(reviewCount, "review")} waiting for after you’ve logged it.` : "No reviews yet."}
              </p>
            ) : reviewCount ? (
              <>
                {reviews.following.length ? (
                  <>
                    <div className="review-group">From people you follow</div>
                    <div className="divided">
                      {reviews.following.map((r) => (
                        <ActivityCard key={r.log_id} a={r} signedIn={!!me} meId={me?.id} showAlbum={false} />
                      ))}
                    </div>
                  </>
                ) : null}
                {reviews.everyone.length ? (
                  <>
                    {reviews.following.length ? <div className="review-group">From everyone</div> : null}
                    <div className="divided">
                      {reviews.everyone.map((r) => (
                        <ActivityCard key={r.log_id} a={r} signedIn={!!me} meId={me?.id} showAlbum={false} />
                      ))}
                    </div>
                  </>
                ) : null}
                {reviews.quick.length ? (
                  // One-liners sit folded away, so they can't bury the reviews people took time over
                  <details className="quick-takes" open={!reviews.following.length && !reviews.everyone.length}>
                    <summary>Quick takes · {reviews.quick.length}</summary>
                    <div className="divided">
                      {reviews.quick.map((r) => (
                        <ActivityCard key={r.log_id} a={r} signedIn={!!me} meId={me?.id} showAlbum={false} />
                      ))}
                    </div>
                  </details>
                ) : null}
              </>
            ) : (
              <Empty title="No reviews yet">
                <p style={{ margin: 0 }}>Log it and add a few words to write the first one.</p>
              </Empty>
            )}
          </Section>
        </div>

        <aside className="stack" style={{ gap: 40 }}>
          <Section title="Listen on">
            <OpenIn title={album.title} artist={album.artist_credit} />
          </Section>
          <Section title={tracks.length ? `Tracklist · ${tracks.length} tracks${totalMs ? ` · ${Math.round(totalMs / 60000)} min` : ""}` : "Tracklist"}>
            {tracks.length ? (
              discs.map((disc) => (
                <div key={disc}>
                  {multiDisc ? <div className="disc">Disc {disc}</div> : null}
                  <ol className="tracklist">
                    {tracks
                      .filter((t) => t.disc === disc)
                      .map((t) => (
                        <li key={`${t.disc}-${t.position}`} className={standouts.has(`${t.disc}-${t.position}`) ? "standout" : undefined}>
                          <span className="n">{t.position}</span>
                          <span className="tt">
                            {t.title}
                            {standouts.has(`${t.disc}-${t.position}`) ? <span className="standout-chip">standout!</span> : null}
                          </span>
                          <span className="avg">{trackNote(`${t.disc}-${t.position}`)}</span>
                          <span className="t">{duration(t.length_ms)}</span>
                        </li>
                      ))}
                  </ol>
                </div>
              ))
            ) : (
              <p className="faint small">No tracklist on MusicBrainz yet.</p>
            )}
          </Section>
          <p className="faint small">
            Catalog data from{" "}
            <a className="muted-link" href={`https://musicbrainz.org/release-group/${id}`} target="_blank" rel="noopener noreferrer">MusicBrainz</a>
            {" "}· cover from the Cover Art Archive.
          </p>
        </aside>
      </div>
    </div>
  );
}
