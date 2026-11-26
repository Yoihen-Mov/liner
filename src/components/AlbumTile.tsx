import Link from "next/link";
import { CoverArt } from "./CoverArt";
import { Stars } from "./Stars";
import { year } from "@/lib/format";
import type { AlbumCard } from "@/lib/queries";

export function AlbumTile({
  album,
  rank,
  avg,
  rating,
  note,
  showArtist = true,
}: {
  album: AlbumCard;
  rank?: number;
  avg?: number | null;
  rating?: number | null;
  note?: string;
  showArtist?: boolean;
}) {
  return (
    <Link href={`/album/${album.id}`} className="tile">
      <div className="sleeve">
        <span className="sleeve-disc" aria-hidden />
        <CoverArt id={album.id} title={album.title} rank={rank} />
      </div>
      <div>
        <div className="tile-title">{album.title}</div>
        {showArtist ? <div className="tile-sub">{album.artist_credit}</div> : null}
        <div className="tile-meta">
          {rating ? <Stars rating={rating} size={11} gap={1} /> : null}
          {avg ? <span>★ {avg.toFixed(1)}</span> : null}
          {note ? <span>{note}</span> : null}
          {!rating && !avg && !note ? <span>{year(album.first_release_date)}</span> : null}
        </div>
      </div>
    </Link>
  );
}

export function AlbumGrid({ children, large = false }: { children: React.ReactNode; large?: boolean }) {
  return <div className={large ? "grid grid-lg" : "grid"}>{children}</div>;
}
