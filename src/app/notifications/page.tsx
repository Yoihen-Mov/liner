import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { notificationsFor, type Notification } from "@/lib/queries";
import { Avatar } from "@/components/Avatar";
import { Empty, PageSkeleton } from "@/components/Blocks";
import { MarkNotificationsRead } from "@/components/Controls";
import { timeAgo } from "@/lib/format";

export const metadata: Metadata = { title: "Notifications" };

export default function NotificationsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Notifications />
    </Suspense>
  );
}

function describe(n: Notification) {
  const album = n.album_title ? <b>{n.album_title}</b> : "an album";
  if (n.type === "follow") return <>started following you</>;
  if (n.type === "like") return <>liked your review of {album}</>;
  return (
    <>
      commented on your review of {album}
      {n.comment ? <span className="soft">: “{n.comment.length > 120 ? `${n.comment.slice(0, 118)}…` : n.comment}”</span> : null}
    </>
  );
}

async function Notifications() {
  const me = await currentUser();
  if (!me) redirect("/signin?next=/notifications");
  const items = await notificationsFor(me.id);
  const hasUnread = items.some((n) => !n.read_at);

  return (
    <div className="shell page" style={{ maxWidth: 760 }}>
      <MarkNotificationsRead hasUnread={hasUnread} />
      <div className="eyebrow">Notifications</div>
      <h1 className="page-title" style={{ margin: "10px 0 20px" }}>What’s new</h1>
      {items.length ? (
        <div className="divided">
          {items.map((n) => (
            <Link
              key={n.id}
              href={n.type === "follow" || !n.log_id ? `/u/${n.username}` : `/review/${n.log_id}`}
              className={`notice ${n.is_new ? "notice-new" : ""}`}
            >
              <Avatar username={n.username} name={n.display_name} size={40} link={false} />
              <span className="notice-text">
                <b>{n.display_name}</b> {describe(n)}
                <span className="faint"> · {timeAgo(n.created_at)}</span>
              </span>
              {n.is_new ? <span className="notice-dot" aria-label="New" /> : null}
            </Link>
          ))}
        </div>
      ) : (
        <Empty title="Nothing yet">
          <p style={{ margin: 0 }}>When people follow you, like your reviews or comment on them, you’ll see it here.</p>
        </Empty>
      )}
    </div>
  );
}
