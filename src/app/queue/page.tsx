import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { currentUser } from "@/lib/auth";
import { queueFor } from "@/lib/queries";
import { AlbumTile } from "@/components/AlbumTile";
import { Empty, OpenIn, PageSkeleton } from "@/components/Blocks";
import { LogButton, QueueButton } from "@/components/Controls";
import { year } from "@/lib/format";

export const metadata: Metadata = { title: "Listen later" };

export default function QueuePage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Queue />
    </Suspense>
  );
}

async function Queue() {
  const me = await currentUser();
  if (!me) {
    return (
      <div className="shell page" style={{ maxWidth: 640 }}>
        <Empty title="Your listen-later queue">
          <p style={{ margin: "0 0 16px" }}>Save albums you want to hear, then open them in your streaming app with one tap.</p>
          <Link href="/signin?next=/queue" className="btn btn-primary">Sign in</Link>
        </Empty>
      </div>
    );
  }
  const items = await queueFor(me.id);
  return (
    <div className="shell page stack">
      <header>
        <div className="eyebrow">Listen later</div>
        <h1 className="page-title" style={{ marginTop: 10 }}>Your queue</h1>
        <p className="soft" style={{ margin: "8px 0 0" }}>Albums leave the queue when you log them.</p>
      </header>
      {items.length ? (
        <div className="divided">
          {items.map((a) => (
            <div key={a.id} style={{ display: "grid", gridTemplateColumns: "140px minmax(0, 1fr)", gap: 24, padding: "20px 0", alignItems: "center" }}>
              <AlbumTile album={a} />
              <div className="stack" style={{ gap: 14 }}>
                <div className="row" style={{ flexWrap: "wrap" }}>
                  <LogButton signedIn target={{ id: a.id, title: a.title, artist: a.artist_credit, year: year(a.first_release_date) }} />
                  <QueueButton albumId={a.id} queued compact />
                </div>
                <OpenIn title={a.title} artist={a.artist_credit} />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <Empty title="Nothing queued">
          <p style={{ margin: 0 }}>Tap “Listen later” on any album or review to save it here.</p>
        </Empty>
      )}
    </div>
  );
}
