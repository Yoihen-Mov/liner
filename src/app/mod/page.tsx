import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { RESPONSE_HOURS, reportQueue, reportTarget, resolvedReports } from "@/lib/moderation";
import { Empty, PageSkeleton, Section } from "@/components/Blocks";
import { ModActions, RestoreButton } from "@/components/Safety";
import { plural, timeAgo } from "@/lib/format";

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
  const [queue, resolved] = await Promise.all([reportQueue(), resolvedReports(15)]);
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
    </div>
  );
}
