import type { Metadata } from "next";
import { memberMeta } from "@/lib/meta";
import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { getMember, memberLists } from "@/lib/queries";
import { Empty, ListCard, PageSkeleton } from "@/components/Blocks";
import { GatedProfile, ProfileHeader, profileAccess } from "@/components/ProfileHeader";

export async function generateMetadata({ params }: { params: Promise<{ username: string }> }): Promise<Metadata> {
  const { username } = await params;
  return memberMeta(username, "lists");
}

export default function MemberListsPage({ params }: { params: Promise<{ username: string }> }) {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <MemberLists params={params} />
    </Suspense>
  );
}

async function MemberLists({ params }: { params: Promise<{ username: string }> }) {
  const { username } = await params;
  const me = await currentUser();
  const member = await getMember(username);
  if (!member) notFound();
  const access = await profileAccess(member, me);
  if (access !== "ok") return <GatedProfile member={member} access={access} />;
  const lists = await memberLists(member.id, me?.id ?? 0);
  const isMe = me?.id === member.id;
  return (
    <div className="shell page stack">
      <ProfileHeader member={member} me={me} tab="lists" />
      {isMe ? (
        <div>
          <Link href="/lists/new" className="btn btn-primary">New list</Link>
        </div>
      ) : null}
      {lists.length ? (
        <div className="divided" style={{ maxWidth: 760 }}>
          {lists.map((l) => (
            <ListCard key={l.id} list={l} showAuthor={false} />
          ))}
        </div>
      ) : (
        <Empty title="No lists yet">{isMe ? <p style={{ margin: 0 }}>Make one for a mood, a year, or a road trip.</p> : null}</Empty>
      )}
    </div>
  );
}
