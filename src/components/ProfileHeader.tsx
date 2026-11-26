import Link from "next/link";
import { Avatar } from "./Avatar";
import { FollowButton } from "./Controls";
import { SafetyMenu, UndoRelationship } from "./Safety";
import { Empty } from "./Blocks";
import { isFollowing, memberStats, relationship, type Member } from "@/lib/queries";
import type { User } from "@/lib/auth";

export type ProfileAccess = "ok" | "suspended" | "blocked-by";

/** Whether the viewer may see this member's profile pages at all. */
export async function profileAccess(member: Member, me: User | null): Promise<ProfileAccess> {
  if (member.suspended_at) return "suspended";
  if (me && me.id !== member.id && (await relationship(me.id, member.id)).blockedBy) return "blocked-by";
  return "ok";
}

export function GatedProfile({ member, access }: { member: Member; access: ProfileAccess }) {
  return (
    <div className="shell page" style={{ maxWidth: 640 }}>
      <Empty title={access === "suspended" ? "This account is suspended" : "This profile isn’t available"}>
        <p style={{ margin: 0 }}>
          {access === "suspended"
            ? `@${member.username} broke the community guidelines.`
            : `You can’t view @${member.username}’s profile.`}
        </p>
      </Empty>
    </div>
  );
}

/** Header and tabs shared by a member's profile, diary and lists pages. */
export async function ProfileHeader({ member, me, tab }: { member: Member; me: User | null; tab: "profile" | "diary" | "lists" | "stats" }) {
  const isMe = me?.id === member.id;
  const [stats, rel, following] = await Promise.all([
    memberStats(member.id),
    me && !isMe ? relationship(me.id, member.id) : null,
    me && !isMe ? isFollowing(me.id, member.id) : false,
  ]);
  const tabLink = (key: typeof tab, href: string, label: string) => (
    <Link href={href} aria-current={tab === key ? "page" : undefined}>{label}</Link>
  );
  return (
    <header className="stack" style={{ gap: 28 }}>
      <div className="profile-head">
        <Avatar username={member.username} name={member.display_name} size={88} link={false} />
        <div style={{ minWidth: 0 }}>
          <h1 className="page-title">{member.display_name}</h1>
          <div className="faint" style={{ marginTop: 4 }}>
            @{member.username}
            {member.role === "moderator" ? <span className="chip" style={{ marginLeft: 8 }}>Moderator</span> : null}
          </div>
          {member.bio ? <p className="soft" style={{ margin: "10px 0 0", maxWidth: 520 }}>{member.bio}</p> : null}
        </div>
        <div className="profile-stats">
          <div><b>{stats.logs}</b><span>Logs</span></div>
          <div><b>{stats.thisYear}</b><span>This year</span></div>
          <div><b>{stats.followers}</b><span>Followers</span></div>
          <div><b>{stats.following}</b><span>Following</span></div>
        </div>
        {!isMe ? (
          <div className="row" style={{ width: "100%" }}>
            {rel?.blocked ? (
              <>
                <span className="soft small">You’ve blocked @{member.username}. Neither of you sees the other’s activity.</span>
                <UndoRelationship userId={member.id} kind="block" />
              </>
            ) : (
              <FollowButton userId={member.id} following={following} signedIn={!!me} />
            )}
            {rel?.muted && !rel.blocked ? <span className="chip">Muted</span> : null}
            {rel ? (
              <SafetyMenu
                target={{ type: "member", id: member.id }}
                author={{ id: member.id, username: member.username, name: member.display_name }}
                muted={rel.muted}
                blocked={rel.blocked}
              />
            ) : null}
          </div>
        ) : null}
      </div>
      <nav className="tabs" aria-label="Profile sections">
        {tabLink("profile", `/u/${member.username}`, "Profile")}
        {tabLink("diary", `/u/${member.username}/diary`, `Diary · ${stats.logs}`)}
        {tabLink("lists", `/u/${member.username}/lists`, "Lists")}
        {tabLink("stats", `/u/${member.username}/stats`, "Stats")}
      </nav>
    </header>
  );
}
