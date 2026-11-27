import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { RESPONSE_HOURS, reportQueue, reportTarget, resolvedReports } from "@/lib/moderation";
import { Empty, PageSkeleton, Section } from "@/components/Blocks";
import { ModActions, RestoreButton } from "@/components/Safety";
import { plural, timeAgo } from "@/lib/format";
import { openRatingFlags, resolvedRatingFlags, type RatingFlag } from "@/lib/trust";
import { resolveRatingFlag, undoRatingFlag } from "@/lib/actions";

export const metadata: Metadata = { title: "Moderation" };

const TYPE_LABEL = { review: "Review", comment: "Comment", list: "List", member: "Profile" } as const;

export default function ModerationPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Moderation />
    </Suspense>
  );
}

async function Moderation() {
  const me = await currentUser();
  if (!me || me.role !== "moderator") notFound();
  const [queue, resolved, flags, pastFlags] = await Promise.all([reportQueue(), resolvedReports(15), openRatingFlags(), resolvedRatingFlags(8)]);
  const resolvedTargets = await Promise.all(resolved.map((r) => reportTarget(r.target_type, r.target_id)));
  const overdue = queue.filter((q) => q.hours_open >= RESPONSE_HOURS).length;

  return (
    <div className="shell page stack" style={{ maxWidth: 900 }}>
      <header>
        <div className="eyebrow">Moderation</div>
        <h1 className="page-title" style={{ marginTop: 10 }}>Report queue</h1>
        <p className="soft" style={{ margin: "8px 0 0" }}>
          {plural(queue.length, "item")} open, oldest first. Target: every report answered within {RESPONSE_HOURS} hours.
          {overdue ? <span className="chip pill-accent" style={{ marginLeft: 10 }}>{overdue} overdue</span> : null}
        </p>
      </header>

      {flags.length ? (
        <Section title={`Rating patterns · ${flags.length}`}>
          <p className="soft small" style={{ margin: "0 0 12px" }}>
            Albums that suddenly got most of a day’s ratings from accounts under a month old. Stopping those accounts from counting
            takes all their ratings out of public averages; their profiles and diaries are untouched. You can undo it.
          </p>
          <div className="stack" style={{ gap: 16 }}>
            {flags.map((f) => (
              <FlagCard key={f.id} flag={f} />
            ))}
          </div>
        </Section>
      ) : null}

      {queue.length ? (
        <div className="stack" style={{ gap: 16 }}>
          {queue.map((item) => {
            const t = item.target;
            const late = item.hours_open >= RESPONSE_HOURS;
            return (
              <article key={`${item.target_type}-${item.target_id}`} className="card" style={{ display: "flex", flexDirection: "column", gap: 14 }}>
                <div className="spread" style={{ alignItems: "flex-start" }}>
                  <div style={{ minWidth: 0 }}>
                    <div className="row" style={{ gap: 8, flexWrap: "wrap" }}>
                      <span className="chip">{TYPE_LABEL[item.target_type]}</span>
                      {t ? <Link href={t.href} className="activity-title muted-link">{t.label}</Link> : <span className="activity-title">Deleted content</span>}
                    </div>
                    {t?.author ? (
                      <div className="soft small" style={{ marginTop: 6 }}>
                        by <Link href={`/u/${t.author.username}`} className="muted-link">{t.author.display_name} (@{t.author.username})</Link>
                        {t.author.suspended ? <span className="chip" style={{ marginLeft: 8 }}>Suspended</span> : null}
                        {t.hidden && item.target_type !== "member" ? <span className="chip" style={{ marginLeft: 8 }}>Hidden</span> : null}
                      </div>
                    ) : null}
                  </div>
                  <span className={`chip ${late ? "pill-accent" : ""}`} style={{ flex: "none" }}>
                    {late ? "Overdue · " : ""}open {timeAgo(item.first_at)}
                  </span>
                </div>

                {t?.body ? (
                  <p className="review-text" style={{ margin: 0, background: "var(--bg-sunken)", padding: "12px 14px", borderRadius: 10 }}>{t.body}</p>
                ) : null}

                <div>
                  <div className="label" style={{ marginBottom: 6 }}>{plural(item.count, "report")}</div>
                  <ul style={{ margin: 0, paddingLeft: 18, display: "flex", flexDirection: "column", gap: 4 }}>
                    {item.reports.map((r) => (
                      <li key={r.id} className="small">
                        <b>{r.reason}</b>
                        {r.details ? <span className="soft"> — {r.details}</span> : null}
                        <span className="faint"> · @{r.reporter}, {timeAgo(r.created_at)}</span>
                      </li>
                    ))}
                  </ul>
                </div>

                <ModActions
                  targetType={item.target_type}
                  targetId={item.target_id}
                  canHide={!!t && item.target_type !== "member" && !t.hidden}
                  canSuspend={!!t?.author && !t.author.suspended}
                />
              </article>
            );
          })}
        </div>
      ) : (
        <Empty title="All clear">
          <p style={{ margin: 0 }}>No open reports. New ones appear here oldest first.</p>
        </Empty>
      )}

      {resolved.length ? (
        <Section title="Recently resolved">
          <div className="divided">
            {resolved.map((r, i) => {
              const t = resolvedTargets[i];
              return (
                <div key={`${r.target_type}-${r.target_id}-${r.resolved_at}`} className="row" style={{ padding: "12px 0", gap: 12, flexWrap: "wrap" }}>
                  <span className="chip">{TYPE_LABEL[r.target_type]}</span>
                  <span style={{ flex: 1, minWidth: 200 }}>
                    {t ? <Link href={t.href} className="muted-link">{t.label}</Link> : "Deleted content"}
                    <span className="faint small"> · {r.resolution} by @{r.moderator ?? "unknown"}, {timeAgo(r.resolved_at)}</span>
                  </span>
                  {r.status === "actioned" && t && (t.hidden || t.author?.suspended) ? (
                    <RestoreButton targetType={r.target_type} targetId={r.target_id} />
                  ) : null}
                </div>
              );
            })}
          </div>
        </Section>
      ) : null}

      {pastFlags.length ? (
        <Section title="Rating patterns, resolved">
          <div className="divided">
            {pastFlags.map((f) => (
              <div key={f.id} className="row" style={{ padding: "12px 0", gap: 12, flexWrap: "wrap" }}>
                <span className="chip">{f.status === "excluded" ? "Not counted" : "Left as is"}</span>
                <span style={{ flex: 1, minWidth: 200 }}>
                  <Link href={`/album/${f.album_id}`} className="muted-link">{f.title}</Link>
                  <span className="faint small"> · {plural(f.members.length, "account")} · by @{f.moderator ?? "unknown"}, {f.resolved_at ? timeAgo(f.resolved_at) : ""}</span>
                </span>
                {f.status === "excluded" ? (
                  <form action={undoRatingFlag.bind(null, f.id)}>
                    <button className="btn btn-sm">Count them again</button>
                  </form>
                ) : null}
              </div>
            ))}
          </div>
        </Section>
      ) : null}
    </div>
  );
}

/** One flagged album: what was seen, which accounts, and the two answers. */
function FlagCard({ flag }: { flag: RatingFlag }) {
  return (
    <article className="card" style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <span className="chip pill-accent">Rating burst</span>
        <Link href={`/album/${flag.album_id}`} className="muted-link" style={{ fontWeight: 700 }}>{flag.title}</Link>
        <span className="faint small">{flag.artist_credit} · flagged {timeAgo(flag.created_at)}</span>
      </div>
      <p style={{ margin: 0 }}>{flag.summary}</p>
      {flag.members.length ? (
        <p className="soft small" style={{ margin: 0 }}>
          Accounts:{" "}
          {flag.members.map((m, i) => (
            <span key={m.username}>
              {i ? ", " : ""}
              <Link href={`/u/${m.username}`} className="muted-link">@{m.username}</Link>
            </span>
          ))}
        </p>
      ) : null}
      <div className="row" style={{ gap: 10, flexWrap: "wrap" }}>
        <form action={resolveRatingFlag.bind(null, flag.id, "exclude")}>
          <button className="btn btn-primary btn-sm">Stop counting these accounts</button>
        </form>
        <form action={resolveRatingFlag.bind(null, flag.id, "dismiss")}>
          <button className="btn btn-sm">Looks genuine</button>
        </form>
      </div>
    </article>
  );
}
