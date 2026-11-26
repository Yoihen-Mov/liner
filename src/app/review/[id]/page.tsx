import type { Metadata } from "next";
import { reviewMeta } from "@/lib/meta";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getComments, getMember, getReview, relationship } from "@/lib/queries";
import { Avatar } from "@/components/Avatar";
import { CoverArt } from "@/components/CoverArt";
import { Heart, Stars } from "@/components/Stars";
import { Empty, PageSkeleton, Section } from "@/components/Blocks";
import { DeleteLogButton, ReviewLikeButton } from "@/components/Controls";
import { CommentForm } from "@/components/Forms";
import { SafetyMenu } from "@/components/Safety";
import { ShareButton } from "@/components/Share";
import { shortDate, timeAgo, year } from "@/lib/format";

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  return reviewMeta(Number(id));
}

export default function ReviewPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <ReviewContent params={params} />
    </Suspense>
  );
}

async function ReviewContent({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const me = await currentUser();
  const logId = Number(id);
  const r = Number.isInteger(logId) ? await getReview(logId, me?.id ?? 0) : undefined;
  if (!r) notFound();
  const isMine = me?.id === r.user_id;
  const [author, rel, comments] = await Promise.all([
    getMember(r.username).then((m) => m!),
    me && !isMine ? relationship(me.id, r.user_id) : null,
    getComments(logId, me?.id ?? 0),
  ]);

  if (author.suspended_at || rel?.blockedBy || rel?.blocked) {
    return (
      <div className="shell page" style={{ maxWidth: 640 }}>
        <Empty title="This review isn’t available">
          <p style={{ margin: 0 }}>
            {rel?.blocked ? (
              <>You’ve blocked this member. Unblock them from <Link href="/settings" className="muted-link" style={{ color: "var(--text)" }}>Settings</Link> to see it.</>
            ) : (
              "It may have been removed, or its author’s account isn’t active."
            )}
          </p>
        </Empty>
      </div>
    );
  }


  return (
    <div className="shell page" style={{ maxWidth: 820 }}>
      <div className="row" style={{ gap: 12, marginBottom: 28 }}>
        <Avatar username={r.username} name={r.display_name} size={40} />
        <div>
          <Link href={`/u/${r.username}`} className="muted-link" style={{ fontWeight: 600 }}>{r.display_name}</Link>
          <div className="faint small">
            {r.review ? "Review" : "Diary entry"} · listened {shortDate(r.listened_on)}
            {r.relisten ? " · relisten" : ""}
          </div>
        </div>
        <div className="row" style={{ marginLeft: "auto", gap: 8 }}>
          <ShareButton card={`/review/${logId}/card`} link={`/review/${logId}`} title={r.title} primary={isMine} />
          {isMine ? <DeleteLogButton logId={logId} /> : null}
          {rel ? (
            <SafetyMenu
              target={{ type: "review", id: logId }}
              author={{ id: r.user_id, username: r.username, name: r.display_name }}
              muted={rel.muted}
            />
          ) : null}
        </div>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "140px minmax(0, 1fr)", gap: 28, alignItems: "end" }}>
        <Link href={`/album/${r.album_id}`}>
          <CoverArt id={r.album_id} title={r.title} />
        </Link>
        <div>
          <Link href={`/album/${r.album_id}`} className="muted-link">
            <h1 className="page-title">{r.title}</h1>
          </Link>
          <div className="soft" style={{ marginTop: 6 }}>
            {r.artist_credit} · {year(r.first_release_date)}
          </div>
          <div className="row" style={{ marginTop: 14 }}>
            <Stars rating={r.rating} size={20} />
            {r.liked ? <Heart size={18} /> : null}
            {!r.rating && !r.liked ? <span className="faint small">No rating</span> : null}
          </div>
        </div>
      </div>

      {r.review ? (
        <p className="review-text" style={{ fontSize: 19, lineHeight: 1.65, margin: "36px 0 0" }}>{r.review}</p>
      ) : null}
      {r.review_hidden ? (
        <p className="chip pill-accent" style={{ marginTop: 28, height: "auto", padding: "10px 14px", borderRadius: 12 }}>
          {isMine
            ? "A moderator hid this review’s text for breaking the community guidelines. Your rating and diary entry are unchanged."
            : "This review’s text was hidden by a moderator."}
        </p>
      ) : null}

      <div className="review-foot" style={{ margin: "24px 0 48px", fontSize: 14 }}>
        <ReviewLikeButton logId={logId} liked={!!r.liked_by_me} count={r.like_count} signedIn={!!me} />
        <span>{timeAgo(r.created_at)}</span>
      </div>

      <Section title={comments.length ? `Comments · ${comments.length}` : "Comments"}>
        <div className="divided" style={{ marginBottom: 24 }}>
          {comments.map((c) => (
            <div key={c.id} className="row" style={{ alignItems: "flex-start", padding: "16px 0", gap: 12 }}>
              <Avatar username={c.username} name={c.display_name} size={32} />
              <div style={{ minWidth: 0, flex: 1 }}>
                <div className="small">
                  <Link href={`/u/${c.username}`} className="muted-link" style={{ fontWeight: 600 }}>{c.display_name}</Link>
                  <span className="faint"> · {timeAgo(c.created_at)}</span>
                </div>
                <p style={{ margin: "4px 0 0", whiteSpace: "pre-wrap", overflowWrap: "anywhere" }}>{c.body}</p>
              </div>
              {me && me.id !== c.user_id ? (
                <SafetyMenu target={{ type: "comment", id: c.id }} author={{ id: c.user_id, username: c.username, name: c.display_name }} />
              ) : null}
            </div>
          ))}
        </div>
        {me ? (
          <CommentForm logId={logId} />
        ) : (
          <p className="soft">
            <Link href={`/signin?next=/review/${logId}`} className="muted-link" style={{ color: "var(--text)" }}>Sign in</Link> to join the conversation.
          </p>
        )}
      </Section>
    </div>
  );
}
