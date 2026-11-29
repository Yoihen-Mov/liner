import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { accountEmail, currentUser } from "@/lib/auth";
import { setBlindRatings, syncListeningNow } from "@/lib/actions";
import { isSyncing, listeningLink, SERVICE_NAMES } from "@/lib/listening";
import { lastfmEnabled } from "@/lib/imports";
import { agoText, plural } from "@/lib/format";
import { blockedMembers, mutedMembers, type Member } from "@/lib/queries";
import { Avatar } from "@/components/Avatar";
import { PageSkeleton, Section } from "@/components/Blocks";
import { EmailForm, PasswordForm } from "@/components/Forms";
import { UndoRelationship } from "@/components/Safety";
import { ListeningForm, UnlinkListeningButton } from "@/components/Listening";

export const metadata: Metadata = { title: "Settings" };

export default function SettingsPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <Settings />
    </Suspense>
  );
}

async function Settings() {
  const me = await currentUser();
  if (!me) redirect("/signin?next=/settings");
  const [blocked, muted, email, link] = await Promise.all([blockedMembers(me.id), mutedMembers(me.id), accountEmail(me.id), listeningLink(me.id)]);
  const reading = !link?.synced_at || isSyncing(me.id);

  const people = (list: Member[], kind: "block" | "mute", empty: string) =>
    list.length ? (
      <div className="divided">
        {list.map((m) => (
          <div key={m.id} className="row" style={{ padding: "12px 0", gap: 12 }}>
            <Avatar username={m.username} name={m.display_name} size={36} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <Link href={`/u/${m.username}`} className="tile-title muted-link" style={{ display: "block" }}>{m.display_name}</Link>
              <div className="tile-sub">@{m.username}</div>
            </div>
            <UndoRelationship userId={m.id} kind={kind} />
          </div>
        ))}
      </div>
    ) : (
      <p className="faint small">{empty}</p>
    );

  return (
    <div className="shell page stack" style={{ maxWidth: 720 }}>
      <header>
        <div className="eyebrow">Settings</div>
        <h1 className="page-title" style={{ marginTop: 10 }}>Account and privacy</h1>
        <p className="soft" style={{ margin: "8px 0 0" }}>
          Your listen-later queue is always private. You can <Link href="/import" className="muted-link" style={{ color: "var(--text)" }}>import your listening history</Link> any time. Read the <Link href="/guidelines" className="muted-link" style={{ color: "var(--text)" }}>community guidelines</Link>.
        </p>
      </header>
      <Section title="Rate before you peek">
        <p className="soft small" style={{ margin: "0 0 14px" }}>
          Hides an album’s scores, friends’ ratings and reviews until you’ve logged it, so other people’s opinions can’t nudge yours.
          You can still choose to see them on any album.
        </p>
        <form action={setBlindRatings.bind(null, !me.blind_ratings)} className="row" style={{ gap: 14 }}>
          <span className={`chip${me.blind_ratings ? " pill-accent" : ""}`}>{me.blind_ratings ? "On" : "Off"}</span>
          <button className="btn">{me.blind_ratings ? "Turn off" : "Turn on"}</button>
        </form>
      </Section>
      <Section title="Listening sync">
        <p className="soft small" style={{ margin: "0 0 14px" }}>
          Link your listening account and your home page suggests the albums you’ve been playing, ready to log in one tap. Liner
          reads only your public plays, and nobody else on Liner sees them. Listen on Spotify?{" "}
          <a href="https://listenbrainz.org/settings/music-services/details/" className="muted-link" style={{ color: "var(--text)" }} target="_blank" rel="noreferrer">
            ListenBrainz can record your Spotify plays
          </a>{" "}
          for you.
        </p>
        {link ? (
          <div className="stack" style={{ gap: 14 }}>
            <p style={{ margin: 0 }}>
              Linked to {SERVICE_NAMES[link.service]} as <strong>{link.username}</strong>.{" "}
              <span className="soft small">
                {reading
                  ? "Reading your plays…"
                  : `Last read ${agoText(link.synced_at!)} · ${plural(link.albums, "album")} found`}
              </span>
            </p>
            {link.error ? <p className="form-error">{link.error}</p> : null}
            <div className="row" style={{ gap: 10 }}>
              <form action={syncListeningNow}>
                <button className="btn" disabled={isSyncing(me.id)}>Sync now</button>
              </form>
              <UnlinkListeningButton />
            </div>
          </div>
        ) : (
          <ListeningForm lastfm={lastfmEnabled()} />
        )}
      </Section>
      <Section title="Email">
        <p className="soft small" style={{ margin: "0 0 14px" }}>
          {email
            ? "Where password reset links go. It’s never shown to anyone."
            : "Add an email so you can reset your password if you forget it. It’s never shown to anyone."}
        </p>
        <EmailForm email={email} />
      </Section>
      <Section title="Password">
        <PasswordForm username={me.username} />
      </Section>
      <Section title={`Blocked · ${blocked.length}`}>
        <p className="soft small" style={{ margin: "0 0 8px" }}>
          Blocked members can’t see your profile or reviews, follow you, like or comment, and you won’t see theirs. They aren’t told.
        </p>
        {people(blocked, "block", "You haven’t blocked anyone.")}
      </Section>
      <Section title={`Muted · ${muted.length}`}>
        <p className="soft small" style={{ margin: "0 0 8px" }}>
          Muted members’ logs and reviews are hidden from you. They can still see and interact with yours.
        </p>
        {people(muted, "mute", "You haven’t muted anyone.")}
      </Section>
    </div>
  );
}
