import type { Metadata } from "next";
import { memberMeta } from "@/lib/meta";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getMember, memberLogs, type Activity } from "@/lib/queries";
import { Empty, PageSkeleton } from "@/components/Blocks";
import { CoverArt } from "@/components/CoverArt";
import { Heart, Stars } from "@/components/Stars";
import { GatedProfile, ProfileHeader, profileAccess } from "@/components/ProfileHeader";
import { monthName } from "@/lib/format";

export async function generateMetadata({ params }: { params: Promise<{ username: string }> }): Promise<Metadata> {
  const { username } = await params;
  return memberMeta(username, "diary");
}

export default function DiaryPage({ params }: { params: Promise<{ username: string }> }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Diary params={params} />
    </Suspense>
  );
}

async function Diary({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  const me = await currentUser();
  const member = await getMember(username);
  if (!member) notFound();
  const access = await profileAccess(member, me);
  if (access !== "ok") return <GatedProfile member={member} access={access} />;
  const logs = await memberLogs(member.id, me?.id ?? 0);

  const months = new Map<string, Activity[]>();
  for (const l of logs) {
    const key = l.listened_on.slice(0, 7);
    months.set(key, [...(months.get(key) ?? []), l]);
  }

  return (
    <div className="shell page stack">
      <ProfileHeader member={member} me={me} tab="diary" />
      {logs.length ? (
        <div>
          {[...months.entries()].map(([key, entries]) => {
            const [y, m] = key.split("-").map(Number);
            return (
              <section key={key} className="diary-month">
                <div>
                  <h2>{monthName(m)}</h2>
                  <div className="faint small" style={{ marginTop: 6 }}>{y} · {entries.length}</div>
                </div>
                <div>
                  {entries.map((l) => (
                    <div key={l.log_id} className="diary-row">
                      <span className="diary-day">{Number(l.listened_on.slice(8, 10))}</span>
                      <Link href={`/album/${l.album_id}`}><CoverArt id={l.album_id} title={l.title} /></Link>
                      <div style={{ minWidth: 0 }}>
                        <Link href={`/review/${l.log_id}`} className="tile-title muted-link" style={{ display: "block" }}>{l.title}</Link>
                        <div className="tile-sub">{l.artist_credit}</div>
                      </div>
                      <div className="row" style={{ gap: 8 }}>
                        <Stars rating={l.rating} size={13} />
                        {l.liked ? <Heart size={12} /> : null}
                        {l.relisten ? <span className="chip" title="Relisten">↻</span> : null}
                        {l.imported ? <span className="chip" title="Brought in from a history import">Imported</span> : null}
                        {l.review ? <Link href={`/review/${l.log_id}`} className="chip" title="Has a review">Review</Link> : null}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
      ) : (
        <Empty title="The diary is empty">
          {me?.id === member.id ? <p style={{ margin: 0 }}>Every album you log lands here, by date. You can also <Link href="/import" className="muted-link" style={{ color: "var(--text)" }}>import your history</Link> from Spotify, Last.fm or a CSV file.</p> : null}
        </Empty>
      )}
    </div>
  );
}
