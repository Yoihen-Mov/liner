import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { connection } from "next/server";
import { resetTarget } from "@/lib/resets";
import { ResetForm } from "@/components/Forms";

// The token is in the address: keep it out of Referer headers and search engines
export const metadata: Metadata = { title: "Choose a new password", referrer: "no-referrer", robots: { index: false, follow: false } };

type Params = Promise<{ token?: string | string[] }>;

export default function ResetPage({ searchParams }: { searchParams: Params }) {
  return (
    <div className="shell auth">
      <div className="eyebrow">Reset password</div>
      <Suspense fallback={null}>
        <ResetBody searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function ResetBody({ searchParams }: { searchParams: Params }) {
  await connection(); // the expiry check reads the clock, so render per request
  const { token } = await searchParams;
  const value = typeof token === "string" ? token : "";
  const target = await resetTarget(value);
  if (!target) {
    return (
      <>
        <h1 className="page-title" style={{ marginTop: 10 }}>This link has run out</h1>
        <p className="soft" style={{ margin: "10px 0 0" }}>
          Reset links work once, for an hour.{" "}
          <Link className="muted-link" href="/forgot" style={{ color: "var(--text)" }}>Ask for a new one</Link>.
        </p>
      </>
    );
  }
  return (
    <>
      <h1 className="page-title" style={{ marginTop: 10 }}>A new password for @{target.username}</h1>
      <p className="soft" style={{ margin: "10px 0 0" }}>Saving it signs you in here and out everywhere else.</p>
      <ResetForm token={value} username={target.username} />
    </>
  );
}
