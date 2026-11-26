import { Suspense } from "react";
import type { Metadata } from "next";
import { currentUser } from "@/lib/auth";
import { highestRated, newReleases, popularAlbums, recentLists, recentReviews } from "@/lib/queries";
import { AlbumGrid, AlbumTile } from "@/components/AlbumTile";
import { ActivityCard, ListCard, PageSkeleton, Section } from "@/components/Blocks";

export const metadata: Metadata = { title: "Discover" };

export default function DiscoverPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Discover />
    </Suspense>
  );
}

async function Discover() {
  const me = await currentUser();
  const [popular, top, fresh, reviews, lists] = await Promise.all([
    popularAlbums(12),
    highestRated(12),
    newReleases(12),
    recentReviews(me?.id ?? 0, 6),
    recentLists(me?.id ?? 0, 4),
  ]);
  return (
    <div className="shell page stack">
      <header>
        <div className="eyebrow">Discover</div>
        <h1 className="page-title" style={{ marginTop: 10 }}>What people are listening to</h1>
      </header>
      <Section title="Popular this week">
        <AlbumGrid>
          {popular.map((a) => (
            <AlbumTile key={a.id} album={a} note={`${a.n} ${a.n === 1 ? "log" : "logs"}`} />
          ))}
        </AlbumGrid>
      </Section>
      <Section title="Highest rated by members">
        <AlbumGrid>
          {top.map((a, i) => (
            <AlbumTile key={a.id} album={a} rank={i + 1} avg={a.avg} />
          ))}
        </AlbumGrid>
      </Section>
      <div className="two-col">
        <Section title="Fresh reviews">
          <div className="divided">
            {reviews.map((r) => (
              <ActivityCard key={r.log_id} a={r} signedIn={!!me} meId={me?.id} />
            ))}
          </div>
        </Section>
        <Section title="Lists">
          <div className="divided">
            {lists.map((l) => (
              <ListCard key={l.id} list={l} />
            ))}
          </div>
        </Section>
      </div>
      {fresh.length ? (
        <Section title="Recent releases">
          <div className="strip">
            {fresh.map((a) => (
              <AlbumTile key={a.id} album={a} />
            ))}
          </div>
        </Section>
      ) : null}
    </div>
  );
}
