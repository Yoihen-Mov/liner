import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getAlbum } from "@/lib/queries";
import { NewListForm } from "@/components/Forms";
import { PageSkeleton } from "@/components/Blocks";

export const metadata: Metadata = { title: "New list" };

export default function NewListPage({ searchParams }: { searchParams: Promise<{ album?: string }> }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <NewList searchParams={searchParams} />
    </Suspense>
  );
}

async function NewList({ searchParams }: { searchParams: Promise<{ album?: string }> }) {
  const { album } = await searchParams;
  const me = await currentUser();
  if (!me) redirect(`/signin?next=${encodeURIComponent(`/lists/new${album ? `?album=${album}` : ""}`)}`);
  const first = album ? await getAlbum(album) : undefined;
  return (
    <div className="shell page" style={{ maxWidth: 640 }}>
      <div className="eyebrow">New list</div>
      <h1 className="page-title" style={{ marginTop: 10 }}>Start a list</h1>
      {first ? <p className="soft" style={{ margin: "10px 0 0" }}>It will start with {first.title} by {first.artist_credit}.</p> : null}
      <NewListForm albumId={first?.id} />
    </div>
  );
}
