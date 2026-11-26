import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { memberMeta } from "@/lib/meta";
import { currentUser } from "@/lib/auth";
import { getMember } from "@/lib/queries";
import { backfillGenres, genresPending } from "@/lib/musicbrainz";
import {
  activity, decades, generosity, loggedAlbumIds, mostLogged, ratingSpread, statYears, topArtists, topGenres, topRated, totals,
} from "@/lib/stats";
import { AlbumGrid, AlbumTile } from "@/components/AlbumTile";
import { Empty, Histogram, PageSkeleton, Section } from "@/components/Blocks";
import { BarList, ColumnChart, StatTiles } from "@/components/Charts";
import { GatedProfile, ProfileHeader, profileAccess } from "@/components/ProfileHeader";

type Params = Promise<{ username: string }>;
type Search = Promise<{ year?: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { username } = await params;
  return memberMeta(username, "stats");
}

export default function StatsPage({ params, searchParams }: { params: Params; searchParams: Search }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Stats params={params} searchParams={searchParams} />
    </Suspense>
  );
}

async function Stats({ params, searchParams }: { params: Params; searchParams: Search }) {
  const { username } = await params;
  const { year: requested } = await searchParams;
  const me = await currentUser();
  const member = await getMember(username);
  if (!member) notFound();
  const access = await profileAccess(member, me);
  if (access !== "ok") return <GatedProfile member={member} access={access} />;

  const years = await statYears(member.id);
  const year = requested === "all" ? null : requested && years.includes(Number(requested)) ? Number(requested) : (years[0] ?? null);
  const s = { userId: member.id, year };
  const ids = await loggedAlbumIds(s);
  void backfillGenres(ids);

  const [pending, t, genres, gen, most, perPeriod, favourites, spread, artists, byDecade] = await Promise.all([
    genresPending(ids),
    totals(s),
    topGenres(s),
    generosity(s),
    mostLogged(s),
    activity(s),
    topRated(s, 6),
    ratingSpread(s),
    topArtists(s),
    decades(s),
  ]);
  const isMe = me?.id === member.id;
  const first = member.display_name.split(" ")[0];
  const period = year ? `in ${year}` : "all time";

  return (
    <div className="shell page stack">
      <ProfileHeader member={member} me={me} tab="stats" />

      {years.length ? (
        <nav className="year-chips" aria-label="Choose a year">
          {years.map((y) => (
            <Link key={y} href={`/u/${member.username}/stats?year=${y}`} aria-current={year === y ? "page" : undefined}>{y}</Link>
          ))}
          <Link href={`/u/${member.username}/stats?year=all`} aria-current={year === null ? "page" : undefined}>All time</Link>
        </nav>
      ) : null}

      {!t.logs ? (
        <Empty title="No listening logged yet">
          {isMe ? <p style={{ margin: 0 }}>Log a few albums, or <Link href="/import" className="muted-link" style={{ color: "var(--text)" }}>import your history</Link>, and your stats appear here.</p> : null}
        </Empty>
      ) : (
        <>
          <StatTiles
            items={[
              { label: "Logs", value: t.logs.toLocaleString() },
              { label: "Albums", value: t.albums.toLocaleString() },
              { label: "Artists", value: t.artists.toLocaleString() },
              { label: year ? "New to you" : "Reviews", value: (year ? t.firstNew : t.reviews).toLocaleString() },
              { label: "Average rating", value: t.avg ? `${t.avg.toFixed(1)}★` : "–" },
              { label: "Liked", value: t.liked.toLocaleString() },
            ]}
          />

          {year ? (
            <Link href={`/u/${member.username}/year/${year}`} className="year-cta">
              <span>
                <span className="eyebrow">Year in Liner</span>
                <span className="serif year-cta-title">{isMe ? `Your ${year} in music` : `${first}’s ${year} in music`}</span>
              </span>
              <span className="btn btn-primary">See the recap</span>
            </Link>
          ) : null}

          <div className="two-col">
            <div className="stack">
              <Section title={year ? `Logs per month, ${year}` : "Logs per year"}>
                <ColumnChart data={perPeriod} label={year ? `Logs per month in ${year}` : "Logs per year"} unit="log" />
              </Section>
              <Section title={`Favourites ${period}`}>
                <AlbumGrid>
                  {favourites.map((a) => (
                    <AlbumTile key={a.id} album={a} rating={a.rating} />
                  ))}
                </AlbumGrid>
              </Section>
              {most.length ? (
                <Section title={`Most played ${period}`}>
                  <AlbumGrid>
                    {most.map((a) => (
                      <AlbumTile key={a.id} album={a} note={`${a.n} logs`} />
                    ))}
                  </AlbumGrid>
                </Section>
              ) : null}
            </div>

            <aside className="stack" style={{ gap: 40 }}>
              <Section title="Ratings">
                <Histogram data={spread} />
                {gen ? (
                  <p className="soft small" style={{ margin: "12px 0 0" }}>
                    {Math.abs(gen.diff) < 0.1
                      ? `${isMe ? "You rate" : `${first} rates`} in line with everyone else.`
                      : `${isMe ? "You rate" : `${first} rates`} ${Math.abs(gen.diff).toFixed(1)} stars ${gen.diff > 0 ? "more generously" : "more harshly"} than everyone else, across ${gen.albums} albums.`}
                  </p>
                ) : null}
              </Section>
              <Section title="Top artists">
                <BarList
                  label={`Top artists ${period}, by logs`}
                  rows={artists.map((a) => ({ key: a.id, name: a.name, n: a.n, href: `/artist/${a.id}` }))}
                />
              </Section>
              <Section title="Genres">
                {genres.rows.length ? (
                  <BarList label={`Genres ${period}, by albums`} rows={genres.rows.map((g) => ({ key: g.genre, name: g.genre, n: g.n }))} />
                ) : null}
                {pending ? (
                  <p className="faint small" style={{ margin: genres.rows.length ? "10px 0 0" : 0 }}>
                    Fetching genres for {pending} {pending === 1 ? "album" : "albums"} from MusicBrainz. Refresh in a minute.
                  </p>
                ) : null}
              </Section>
              <Section title="Decades">
                <BarList label={`Albums ${period} by release decade`} rows={byDecade.map((d) => ({ key: String(d.decade), name: `${d.decade}s`, n: d.n }))} />
              </Section>
            </aside>
          </div>
        </>
      )}
    </div>
  );
}
