import type { Metadata } from "next";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getMember } from "@/lib/queries";
import { backfillGenres } from "@/lib/musicbrainz";
import { busiestMonth, closestFollow, currentYear, generosity, loggedAlbumIds, topArtists, topGenres, topRated, totals } from "@/lib/stats";
import { CoverArt } from "@/components/CoverArt";
import { Stars } from "@/components/Stars";
import { Empty, PageSkeleton } from "@/components/Blocks";
import { StatTiles } from "@/components/Charts";
import { GatedProfile, profileAccess } from "@/components/ProfileHeader";
import { ShareButton } from "@/components/Share";
import { monthName, year as yearOf } from "@/lib/format";

type Params = Promise<{ username: string; year: string }>;

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { username, year } = await params;
  const m = await getMember(username);
  if (!m || m.suspended_at || !/^\d{4}$/.test(year)) return { title: "Year in Liner" };
  const title = `${m.display_name}’s ${year} in Liner`;
  return { title, description: `${m.display_name}’s year in music: favourite albums, artists and genres.`, openGraph: { title, images: [`/u/${username}/year/${year}/card`] } };
}

export default function YearPage({ params }: { params: Params }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Year params={params} />
    </Suspense>
  );
}

async function Year({ params }: { params: Params }) {
  const { username, year: y } = await params;
  const year = Number(y);
  if (!/^\d{4}$/.test(y) || year < 1950 || year > 2100) notFound();
  const me = await currentUser();
  const member = await getMember(username);
  if (!member) notFound();
  const access = await profileAccess(member, me);
  if (access !== "ok") return <GatedProfile member={member} access={access} />;

  const s = { userId: member.id, year };
  const t = await totals(s);
  const isMe = me?.id === member.id;
  const name = member.display_name.split(" ")[0];
  const you = isMe ? "you" : name;
  const your = isMe ? "your" : `${name}’s`;

  if (!t.logs) {
    return (
      <div className="shell page" style={{ maxWidth: 640 }}>
        <Empty title={`No logs in ${year}`}>
          <p style={{ margin: 0 }}><Link href={`/u/${member.username}/stats`} className="muted-link" style={{ color: "var(--text)" }}>See all stats</Link></p>
        </Empty>
      </div>
    );
  }

  void loggedAlbumIds(s).then(backfillGenres, () => undefined);
  const [thisYear, released, top, artists, genres, month, gen, friend] = await Promise.all([
    currentYear(),
    topRated(s, 1, true),
    topRated(s, 5),
    topArtists(s, 1),
    topGenres(s, 1),
    busiestMonth(member.id, year),
    generosity(s),
    closestFollow(member.id),
  ]);
  const ongoing = year === thisYear;
  const releasedFav = released[0];
  const aoty = releasedFav ?? top[0];
  const artist = artists[0];
  const genre = genres.rows[0];

  return (
    <div className="shell page stack recap">
      <header className="recap-hero">
        <div className="eyebrow">Year in Liner</div>
        <h1 className="recap-year">{year}</h1>
        <p className="soft" style={{ fontSize: 20, margin: 0 }}>
          {member.display_name}’s year in music{ongoing ? ", so far" : ""}.
        </p>
        <div className="row" style={{ marginTop: 20 }}>
          <ShareButton card={`/u/${member.username}/year/${year}/card`} link={`/u/${member.username}/year/${year}`} title={`${year} in Liner`} primary />
          <Link href={`/u/${member.username}/stats?year=${year}`} className="btn">All the stats</Link>
        </div>
      </header>

      <StatTiles
        items={[
          { label: "Albums logged", value: t.albums.toLocaleString() },
          { label: "New to " + you, value: t.firstNew.toLocaleString() },
          { label: "Artists", value: t.artists.toLocaleString() },
          { label: "Reviews written", value: t.reviews.toLocaleString() },
        ]}
      />

      {aoty ? (
        <section className="recap-aoty">
          <Link href={`/album/${aoty.id}`} className="recap-aoty-cover">
            <CoverArt id={aoty.id} title={aoty.title} size={500} />
          </Link>
          <div>
            <div className="eyebrow">{releasedFav ? `${isMe ? "Your" : `${name}’s`} album of ${year}` : `${isMe ? "Your" : `${name}’s`} favourite listen`}</div>
            <h2 className="album-title" style={{ fontSize: "clamp(36px, 5vw, 64px)" }}>{aoty.title}</h2>
            <div className="album-artist">{aoty.artist_credit} · {yearOf(aoty.first_release_date)}</div>
            <div className="row" style={{ marginTop: 14 }}>
              <Stars rating={aoty.rating} size={20} />
            </div>
          </div>
        </section>
      ) : null}

      {top.length > 1 ? (
        <section>
          <h2 className="section-title"><span>{isMe ? "Your" : `${name}’s`} top five</span></h2>
          <div className="recap-top">
            {top.map((a, i) => (
              <Link key={a.id} href={`/album/${a.id}`} className="tile">
                <CoverArt id={a.id} title={a.title} rank={i + 1} />
                <div>
                  <div className="tile-title">{a.title}</div>
                  <div className="tile-sub">{a.artist_credit}</div>
                </div>
              </Link>
            ))}
          </div>
        </section>
      ) : null}

      <div className="recap-facts">
        {artist ? (
          <div className="recap-fact">
            <div className="label">Top artist</div>
            <Link href={`/artist/${artist.id}`} className="recap-fact-big muted-link">{artist.name}</Link>
            <div className="soft small">{artist.n} {artist.n === 1 ? "log" : "logs"} across {artist.albums} {artist.albums === 1 ? "album" : "albums"}</div>
          </div>
        ) : null}
        <div className="recap-fact">
          <div className="label">Top genre</div>
          <div className="recap-fact-big">{genre ? genre.genre : "–"}</div>
          <div className="soft small">{genre ? `${genre.n} ${genre.n === 1 ? "album" : "albums"}` : "Genres are still loading from MusicBrainz"}</div>
        </div>
        {month ? (
          <div className="recap-fact">
            <div className="label">Busiest month</div>
            <div className="recap-fact-big">{monthName(Number(month.key.slice(5, 7)))}</div>
            <div className="soft small">{month.n} {month.n === 1 ? "log" : "logs"}</div>
          </div>
        ) : null}
      </div>

      {gen || friend ? (
        <section className="recap-notes">
          {gen ? (
            <p>
              {Math.abs(gen.diff) < 0.1 ? (
                <>{isMe ? "You rated" : `${name} rated`} right in line with everyone else.</>
              ) : (
                <>{isMe ? "You rated" : `${name} rated`} <b>{Math.abs(gen.diff).toFixed(1)} stars {gen.diff > 0 ? "more generously" : "more harshly"}</b> than everyone else on the same albums.</>
              )}
            </p>
          ) : null}
          {friend ? (
            <p>
              {isMe ? "The person you follow" : `The person ${name} follows`} with the closest taste: <Link href={`/u/${friend.username}`} className="muted-link"><b>{friend.display_name}</b></Link>, a {friend.score}% match.
            </p>
          ) : null}
        </section>
      ) : null}

      <p className="faint small" style={{ margin: 0 }}>
        Made from {your} {t.logs.toLocaleString()} {t.logs === 1 ? "log" : "logs"} in {year}, including imported history.
      </p>
    </div>
  );
}
