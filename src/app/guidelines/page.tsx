import type { Metadata } from "next";
import { RESPONSE_HOURS } from "@/lib/safety";

export const metadata: Metadata = { title: "Community guidelines" };

const RULES = [
  ["Talk about the music, not the person.", "Criticise records as hard as you like. Don’t harass, threaten or pile on members or artists."],
  ["No hate.", "No slurs, hate symbols or attacks on people for who they are."],
  ["Be real.", "Don’t impersonate people, run fake accounts, or coordinate ratings to push an album up or down."],
  ["No spam.", "No ads, scams, or the same review pasted across many albums."],
  ["Keep it safe for work.", "No sexual content, gore, or glorified violence."],
] as const;

export default function GuidelinesPage() {
  return (
    <div className="shell page" style={{ maxWidth: 720 }}>
      <div className="eyebrow">Community guidelines</div>
      <h1 className="page-title" style={{ margin: "10px 0 16px" }}>Strong opinions, good faith.</h1>
      <p className="soft" style={{ fontSize: 17, margin: "0 0 32px" }}>
        Liner works because people trust each other’s ratings and reviews. These five rules keep it that way.
      </p>
      <ol className="divided" style={{ listStyle: "none", padding: 0, margin: 0 }}>
        {RULES.map(([title, body], i) => (
          <li key={title} style={{ display: "grid", gridTemplateColumns: "48px minmax(0, 1fr)", gap: 12, padding: "20px 0" }}>
            <span className="serif" style={{ fontSize: 32, lineHeight: 1, color: "var(--accent-text)" }}>{i + 1}</span>
            <div>
              <div style={{ fontWeight: 600, fontSize: 17 }}>{title}</div>
              <p className="soft" style={{ margin: "4px 0 0" }}>{body}</p>
            </div>
          </li>
        ))}
      </ol>
      <h2 className="section-title" style={{ marginTop: 40 }}>What happens when you report</h2>
      <p className="soft">
        Every report is read by a person within {RESPONSE_HOURS} hours. Reports are private. If something breaks these rules, a
        moderator hides it, and repeated or serious breaks lead to suspension. Hidden reviews keep their rating and diary entry, so
        nobody loses their history over one post.
      </p>
    </div>
  );
}
