import type { Metadata } from "next";
import { memberMeta } from "@/lib/meta";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { favorites, getMember, memberLists, memberLogs, memberReviews, ratingSpread, tasteMatch } from "@/lib/queries";
import { AlbumGrid, AlbumTile } from "@/components/AlbumTile";
import { ActivityCard, Empty, Histogram, ListCard, PageSkeleton, Section } from "@/components/Blocks";
import { CoverArt } from "@/components/CoverArt";
import { GatedProfile, ProfileHeader, profileAccess } from "@/components/ProfileHeader";

export async function generateMetadata({ params }: { params: Promise<{ username: string }> }): Promise<Metadata> {
  const { username } = await params;
  return memberMeta(username);
}

export default function ProfilePage({ params }: { params: Promise<{ username: string }> }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Profile params={params} />
    </Suspense>
  );
}

async function Profile({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  const me = await currentUser();
  const member = await getMember(username);
  if (!member) notFound();
  const access = await profileAccess(member, me);
  if (access !== "ok") return <GatedProfile member={member} access={access} />;
  const isMe = me?.id === member.id;

  const [top, recent, reviews, spread, allLists, match] = await Promise.all([
    favorites(member.id),
    memberLogs(member.id, me?.id ?? 0, 8),
    memberReviews(member.id, me?.id ?? 0, 4),
    ratingSpread(member.id),
    memberLists(member.id, me?.id ?? 0),
    me && !isMe ? tasteMatch(me.id, member.id) : null,
  ]);
  const lists = allLists.slice(0, 3);
  const slots = [1, 2, 3, 4, 5].map((p) => top.find((t) => t.position === p));

  return (
    <div className="shell page stack">
      <ProfileHeader member={member} me={me} tab="profile" />
      <div className="two-col">
        <div className="stack">
          <Section title="Top 5">
            <div className="top5">
              {slots.map((a, i) =>
                a ? (
                  <Link key={a.id} href={`/album/${a.id}`} title={`${a.title} — ${a.artist_credit}`}>
                    <CoverArt id={a.id} title={a.title} size={500} />
                  </Link>
                ) : (
                  <div key={i} className="top5-empty">{isMe ? "Pin an album from its page" : ""}</div>
                ),
              )}
            </div>
          </Section>

          <Section title="Recently logged" link={recent.length ? { href: `/u/${member.username}/diary`, label: "Full diary" } : undefined}>
            {recent.length ? (
              <AlbumGrid>
                {recent.map((l) => (
                  <AlbumTile
                    key={l.log_id}
                    album={{ id: l.album_id, title: l.title, artist_credit: l.artist_credit, artist_id: null, first_release_date: l.first_release_date, primary_type: "" }}
                    rating={l.rating}
                  />
                ))}
              </AlbumGrid>
            ) : (
              <Empty title="Nothing logged yet">{isMe ? <p style={{ margin: 0 }}>Press Log in the top bar to add your first album.</p> : null}</Empty>
            )}
          </Section>

          {reviews.length ? (
            <Section title="Recent reviews">
              <div className="divided">
                {reviews.map((r) => (
                  <ActivityCard key={r.log_id} a={r} signedIn={!!me} meId={me?.id} showUser={false} />
                ))}
              </div>
            </Section>
          ) : null}
        </div>

        <aside className="stack" style={{ gap: 40 }}>
          {match ? (
            <Section title={`You and ${member.display_name.split(" ")[0]}`}>
              {match.score !== null ? (
                <>
                  <div className="row" style={{ gap: 14, alignItems: "baseline" }}>
                    <span className="score-num score-num-hot">{match.score}%</span>
                    <span className="soft">taste match</span>
                  </div>
                  <p className="faint small" style={{ margin: "6px 0 0" }}>
                    Based on {match.overlap} albums you’ve both rated.
                  </p>
                </>
              ) : (
                <p className="soft small" style={{ margin: 0 }}>
                  Rate {3 - match.overlap} more {3 - match.overlap === 1 ? "album" : "albums"} you’ve both heard to see your taste match.
                </p>
              )}
              {match.bothLoved.length ? (
                <>
                  <div className="label" style={{ margin: "18px 0 10px" }}>You both loved</div>
                  <div className="grid" style={{ gridTemplateColumns: "repeat(4, 1fr)", gap: 10 }}>
                    {match.bothLoved.map((a) => (
                      <Link key={a.id} href={`/album/${a.id}`} title={`${a.title} — ${a.artist_credit}`}>
                        <CoverArt id={a.id} title={a.title} />
                      </Link>
                    ))}
                  </div>
                </>
              ) : null}
            </Section>
          ) : null}
          <Section title="Ratings">
            {spread.some(Boolean) ? <Histogram data={spread} /> : <p className="faint small">No ratings yet.</p>}
          </Section>
          <Section title="Lists" link={{ href: `/u/${member.username}/lists`, label: "All" }}>
            {lists.length ? (
              <div className="divided">
                {lists.map((l) => (
                  <ListCard key={l.id} list={l} showAuthor={false} />
                ))}
              </div>
            ) : (
              <p className="faint small">No lists yet.</p>
            )}
          </Section>
        </aside>
      </div>
    </div>
  );
}
