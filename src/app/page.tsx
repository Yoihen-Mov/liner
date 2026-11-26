import { Suspense } from "react";
import Link from "next/link";
import { currentUser, type User } from "@/lib/auth";
import { feed, popularAlbums, queueFor, recentReviews, suggestedMembers, tasteMatch } from "@/lib/queries";
import { AlbumGrid, AlbumTile } from "@/components/AlbumTile";
import { ActivityCard, Empty, PageSkeleton, Section } from "@/components/Blocks";
import { CoverArt } from "@/components/CoverArt";
import { Avatar } from "@/components/Avatar";
import { FollowButton, LogButton } from "@/components/Controls";
import { year } from "@/lib/format";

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
        <div>
          <div className="eyebrow">The social diary for music</div>
          <h1 className="display" style={{ margin: "18px 0 22px" }}>
            Every record,
            <br />
            remembered.
          </h1>
          <p className="soft" style={{ fontSize: 19, maxWidth: 520, margin: "0 0 32px" }}>
            Log what you hear, rate it in half-stars, write about it, and find what to play next through people whose taste you trust.
          </p>
          <div className="row">
            <Link href="/signup" className="btn btn-primary" style={{ height: 46, padding: "0 22px" }}>Start your diary</Link>
            <Link href="/discover" className="btn" style={{ height: 46, padding: "0 22px" }}>Explore</Link>
          </div>
        </div>
        <div className="hero-covers" aria-hidden>
          {popular.slice(0, 9).map((a) => (
            <CoverArt key={a.id} id={a.id} title={a.title} priority />
          ))}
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
  const [items, queued, popular, members] = await Promise.all([feed(me.id), queueFor(me.id), popularAlbums(6), suggestedMembers(me.id, 3)]);
  const queue = queued.slice(0, 3);
  const suggestions = await Promise.all(members.map(async (m) => ({ ...m, match: (await tasteMatch(me.id, m.id)).score })));
  return (
    <div className="shell page">
      <div className="two-col">
        <div>
          <h1 className="page-title" style={{ marginBottom: 8 }}>From people you follow</h1>
          <p className="soft" style={{ margin: "0 0 12px" }}>Newest first. No algorithm.</p>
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
                    <LogButton signedIn label="Log" target={{ id: a.id, title: a.title, artist: a.artist_credit, year: year(a.first_release_date) }} />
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
