import { Suspense } from "react";
import Link from "next/link";
import Image from "next/image";
import photo from "../../public/handle-with-care.jpg";
import { currentUser, type User } from "@/lib/auth";
import { feed, popularAlbums, queueFor, recentReviews, suggestedMembers, tasteMatch } from "@/lib/queries";
import { AlbumGrid, AlbumTile } from "@/components/AlbumTile";
import { ActivityCard, Empty, PageSkeleton, Section } from "@/components/Blocks";
import { CoverArt } from "@/components/CoverArt";
import { Avatar } from "@/components/Avatar";
import { FollowButton, LogButton } from "@/components/Controls";
import { NotNowButton } from "@/components/Listening";
import { agoText, plural, year } from "@/lib/format";
import { linkedService, playSuggestions, SERVICE_NAMES, syncListening, type ListenService, type PlaySuggestion } from "@/lib/listening";
import { after } from "next/server";
import { lastfmEnabled } from "@/lib/imports";

export default function Home() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <HomeContent />
    </Suspense>
  );
}

async function HomeContent() {
  const me = await currentUser();
  return me ? <Feed me={me} /> : <Landing />;
}

async function Landing() {
  const [popular, reviews] = await Promise.all([popularAlbums(12), recentReviews(0, 3)]);
  return (
    <div className="shell">
      <section className="hero">
        <div className="hero-head">
          <div className="stripes" aria-hidden>
            <span />
            <span />
            <span />
          </div>
          <h1 className="display">Share the music you like with everyone, everywhere.</h1>
          <div className="hero-cat">
            <span>LNR-001</span>
            <span>The social diary for music</span>
            <span>Log · Rate · Review · Share</span>
          </div>
        </div>
        <div className="hero-body">
          <figure className="hero-photo">
            <Image
              src={photo}
              alt="Two framed prints of a hand holding a blue vinyl record, above the rule: always handle your record by its edges."
              sizes="(max-width: 900px) 100vw, 680px"
              placeholder="blur"
              priority
            />
            <figcaption className="hand">rule no. 1: handle with care</figcaption>
          </figure>
          <div>
            <p className="hero-lede">
              Liner is a diary for the records in your life. Log what you hear, rate it, write about it, and find what to play
              next through people whose taste you trust.
            </p>
            <div className="row">
              <Link href="/signup" className="btn btn-primary" style={{ height: 46, padding: "0 22px" }}>Start your diary</Link>
              <Link href="/discover" className="btn" style={{ height: 46, padding: "0 22px" }}>Explore</Link>
            </div>
            <ol className="sides" aria-label="What you can do on Liner">
              <li><span className="n">A1</span><span>Log every album you play, with the day you played it</span></li>
              <li><span className="n">A2</span><span>Rate it in half-stars, and track by track if you like</span></li>
              <li><span className="n">B1</span><span>Write your own liner notes</span></li>
              <li><span className="n">B2</span><span>Follow people whose taste you trust</span></li>
            </ol>
          </div>
        </div>
      </section>
      <div className="stack" style={{ paddingBottom: 96 }}>
        <Section title="Popular this week" link={{ href: "/discover", label: "Discover more" }}>
          <AlbumGrid>
            {popular.map((a) => (
              <AlbumTile key={a.id} album={a} avg={a.avg} />
            ))}
          </AlbumGrid>
        </Section>
        <Section title="Just reviewed">
          <div className="divided">
            {reviews.map((r) => (
              <ActivityCard key={r.log_id} a={r} signedIn={false} />
            ))}
          </div>
        </Section>
      </div>
    </div>
  );
}

async function Feed({ me }: { me: User }) {
  const [items, queued, popular, members, service] = await Promise.all([
    feed(me.id), queueFor(me.id), popularAlbums(6), suggestedMembers(me.id, 3), linkedService(me.id),
  ]);
  const played = service ? await playSuggestions(me.id) : [];
  // New plays are read after the page is sent (at most every 15 minutes), so they're here next visit
  if (service) after(() => syncListening(me.id));
  const queue = queued.slice(0, 3);
  const suggestions = await Promise.all(members.map(async (m) => ({ ...m, match: (await tasteMatch(me.id, m.id)).score })));
  return (
    <div className="shell page">
      <div className="two-col">
        <div>
          {service && played.length ? <BeenPlaying albums={played} service={service} /> : null}
          <h1 className="page-title">From people you follow</h1>
          <p className="meta feed-note">Newest first · No algorithm</p>
          {items.length ? (
            <>
              <div className="divided">
                {items.map((a) => (
                  <ActivityCard key={a.log_id} a={a} signedIn meId={me.id} />
                ))}
              </div>
              <p className="caught-up">You’re caught up.</p>
            </>
          ) : (
            <Empty title="Your feed is quiet">
              <p style={{ margin: 0 }}>Follow a few people and their logs and reviews will show up here.</p>
            </Empty>
          )}
        </div>
        <aside className="stack" style={{ gap: 40, position: "sticky", top: "calc(var(--nav-h) + 24px)" }}>
          {queue.length ? (
            <Section title="Up next in your queue" link={{ href: "/queue", label: "All" }}>
              <div className="divided">
                {queue.map((a) => (
                  <div key={a.id} className="row" style={{ padding: "10px 0", gap: 12 }}>
                    <Link href={`/album/${a.id}`} style={{ width: 48, flex: "none" }}>
                      <CoverArt id={a.id} title={a.title} />
                    </Link>
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <div className="tile-title">{a.title}</div>
                      <div className="tile-sub">{a.artist_credit}</div>
                    </div>
                    <LogButton signedIn quiet label="Log" target={{ id: a.id, title: a.title, artist: a.artist_credit, year: year(a.first_release_date) }} />
                  </div>
                ))}
              </div>
            </Section>
          ) : null}
          {suggestions.length ? (
            <Section title="People to follow">
              <div className="divided">
                {suggestions.map((m) => (
                  <div key={m.id} className="row" style={{ padding: "10px 0", gap: 12 }}>
                    <Avatar username={m.username} name={m.display_name} size={40} />
                    <div style={{ minWidth: 0, flex: 1 }}>
                      <Link href={`/u/${m.username}`} className="tile-title muted-link" style={{ display: "block" }}>{m.display_name}</Link>
                      <div className="tile-sub">
                        {m.match !== null ? `${m.match}% taste match · ${m.logs} logs` : `${m.logs} logs`}
                      </div>
                    </div>
                    <FollowButton userId={m.id} following={false} signedIn />
                  </div>
                ))}
              </div>
            </Section>
          ) : null}
          {service ? null : (
            <Section title="Log faster">
              <p className="soft small" style={{ margin: "0 0 12px" }}>
                Link ListenBrainz{lastfmEnabled() ? " or Last.fm" : ""} and Liner suggests the albums you’ve been playing, ready to log.
              </p>
              <Link href="/settings" className="btn btn-sm">Link your listening</Link>
            </Section>
          )}
          <Section title="Popular this week" link={{ href: "/discover", label: "More" }}>
            <div className="grid" style={{ gridTemplateColumns: "repeat(3, 1fr)", gap: 12 }}>
              {popular.map((a) => (
                <Link key={a.id} href={`/album/${a.id}`} title={`${a.title} — ${a.artist_credit}`}>
                  <CoverArt id={a.id} title={a.title} />
                </Link>
              ))}
            </div>
          </Section>
        </aside>
      </div>
    </div>
  );
}

/** Albums the member has been playing on their linked account and hasn't logged yet. */
function BeenPlaying({ albums, service }: { albums: PlaySuggestion[]; service: ListenService }) {
  return (
    <section className="been-playing" aria-labelledby="been-playing">
      <h2 id="been-playing" className="section-title">
        <span>You’ve been playing</span>
        <Link href="/settings">From {SERVICE_NAMES[service]}</Link>
      </h2>
      <div className="divided">
        {albums.map((a) => (
          <div key={a.id} className="row played-row">
            <Link href={`/album/${a.id}`} style={{ width: 56, flex: "none" }}>
              <CoverArt id={a.id} title={a.title} />
            </Link>
            <div style={{ minWidth: 0, flex: 1 }}>
              <Link href={`/album/${a.id}`} className="tile-title muted-link" style={{ display: "block" }}>{a.title}</Link>
              <div className="tile-sub">{a.artist_credit}</div>
              <div className="faint small">
                {plural(a.plays, "play")} · {plural(a.song_count, "song")} · played {agoText(a.last_played)}
              </div>
            </div>
            <div className="played-actions">
              <LogButton
                signedIn
                quiet
                target={{
                  id: a.id,
                  title: a.title,
                  artist: a.artist_credit,
                  year: year(a.first_release_date),
                  hasLogged: !!a.has_logged,
                  rating: a.rating,
                  liked: !!a.liked,
                  listenedAt: a.last_played,
                }}
              />
              <NotNowButton albumId={a.id} title={a.title} />
            </div>
          </div>
        ))}
      </div>
      <p className="faint small" style={{ margin: "10px 0 0" }}>Only you see this.</p>
    </section>
  );
}
