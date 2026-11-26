import type { Metadata } from "next";
import { artistMeta } from "@/lib/meta";
import { Suspense } from "react";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { ensureArtist } from "@/lib/musicbrainz";
import { artistAlbums, getArtist } from "@/lib/queries";
import { AlbumGrid, AlbumTile } from "@/components/AlbumTile";
import { Empty, PageSkeleton, Section } from "@/components/Blocks";
import { year } from "@/lib/format";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return artistMeta(id);
}

export default function ArtistPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ArtistContent params={params} />
    </Suspense>
  );
}

async function ArtistContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  await currentUser();
  let found = false;
  try {
    found = await ensureArtist(id);
  } catch {
    found = !!(await getArtist(id));
  }
  const artist = found ? await getArtist(id) : undefined;
  if (!artist) notFound();

  const releases = await artistAlbums(id);
  const albums = releases.filter((r) => r.primary_type === "Album" && !r.secondary_types);
  const eps = releases.filter((r) => r.primary_type === "EP" && !r.secondary_types);
  const other = releases.filter((r) => r.secondary_types);
  const rated = [...releases].filter((r) => r.count > 0).sort((a, b) => (b.avg ?? 0) - (a.avg ?? 0)).slice(0, 6);
  const meta = [artist.type, artist.country, artist.disambiguation].filter(Boolean).join(" · ");

  const grid = (items: typeof releases) => (
    <AlbumGrid>
      {items.map((a) => (
        <AlbumTile key={a.id} album={a} showArtist={false} avg={a.avg} note={a.avg ? undefined : year(a.first_release_date)} />
      ))}
    </AlbumGrid>
  );

  return (
    <div className="shell page stack">
      <header>
        <div className="eyebrow">Artist</div>
        <h1 className="album-title">{artist.name}</h1>
        {meta ? <p className="soft" style={{ margin: 0 }}>{meta}</p> : null}
      </header>
      {rated.length ? <Section title="Highest rated by members">{grid(rated)}</Section> : null}
      {albums.length ? <Section title={`Albums · ${albums.length}`}>{grid(albums)}</Section> : null}
      {eps.length ? <Section title={`EPs · ${eps.length}`}>{grid(eps)}</Section> : null}
      {other.length ? <Section title="Live, compilations and more">{grid(other)}</Section> : null}
      {!releases.length ? <Empty title="No releases found">MusicBrainz doesn’t list any albums or EPs for this artist yet.</Empty> : null}
    </div>
  );
}
