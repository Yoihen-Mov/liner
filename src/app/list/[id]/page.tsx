import type { Metadata } from "next";
import { listMeta } from "@/lib/meta";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getList, listItems, relationship } from "@/lib/queries";
import { AlbumGrid, AlbumTile } from "@/components/AlbumTile";
import { Avatar } from "@/components/Avatar";
import { Empty, PageSkeleton } from "@/components/Blocks";
import { RemoveFromList } from "@/components/Controls";
import { SafetyMenu } from "@/components/Safety";
import { plural, shortDate } from "@/lib/format";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return listMeta(Number(id));
}

export default function ListPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ListContent params={params} />
    </Suspense>
  );
}

async function ListContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await currentUser();
  const listId = Number(id);
  const list = Number.isInteger(listId) ? await getList(listId) : undefined;
  if (!list) notFound();
  const isMine = me?.id === list.user_id;
  const [rel, items] = await Promise.all([me && !isMine ? relationship(me.id, list.user_id) : null, listItems(listId)]);
  if ((list.hidden_at && !isMine) || list.suspended_at || rel?.blocked || rel?.blockedBy) {
    return (
      <div className="shell page" style={{ maxWidth: 640 }}>
        <Empty title="This list isn’t available">
          <p style={{ margin: 0 }}>It may have been removed, or its owner’s account isn’t active.</p>
        </Empty>
      </div>
    );
  }

  return (
    <div className="shell page stack">
      <header style={{ maxWidth: 760 }}>
        <div className="spread">
          <div className="eyebrow">{list.ranked ? "Ranked list" : "List"}</div>
          {rel ? (
            <SafetyMenu
              target={{ type: "list", id: listId }}
              author={{ id: list.user_id, username: list.username, name: list.display_name }}
              muted={rel.muted}
            />
          ) : null}
        </div>
        <h1 className="album-title" style={{ fontSize: "clamp(36px, 5vw, 60px)" }}>{list.title}</h1>
        <div className="row soft small" style={{ gap: 10 }}>
          <Avatar username={list.username} name={list.display_name} size={24} />
          <Link href={`/u/${list.username}`} className="muted-link">{list.display_name}</Link>
          <span className="faint">· {plural(items.length, "album")} · updated {shortDate(list.updated_at.slice(0, 10))}</span>
        </div>
        {list.description ? <p className="soft" style={{ fontSize: 17, margin: "16px 0 0" }}>{list.description}</p> : null}
        {list.hidden_at ? (
          <p className="chip pill-accent" style={{ marginTop: 18, height: "auto", padding: "10px 14px", borderRadius: 12 }}>
            A moderator hid this list for breaking the community guidelines. Only you can see it.
          </p>
        ) : null}
      </header>
      {items.length ? (
        <AlbumGrid large>
          {items.map((a) => (
            <div key={a.id}>
              <AlbumTile album={a} rank={list.ranked ? a.position : undefined} />
              {isMine ? <RemoveFromList listId={listId} albumId={a.id} /> : null}
            </div>
          ))}
        </AlbumGrid>
      ) : (
        <Empty title="This list is empty">
          {isMine ? <p style={{ margin: 0 }}>Open any album and choose “Add to list”.</p> : null}
        </Empty>
      )}
    </div>
  );
}
