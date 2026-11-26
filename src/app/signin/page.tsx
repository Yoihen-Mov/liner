import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { AuthForm } from "@/components/Forms";

export const metadata: Metadata = { title: "Sign in" };

export default function SignInPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  return (
    <div className="shell auth">
      <div className="eyebrow">Welcome back</div>
      <h1 className="page-title" style={{ marginTop: 10 }}>Sign in to Liner</h1>
      <Suspense fallback={null}>
        <SignInForm searchParams={searchParams} />
      </Suspense>
    </div>
  );
}

async function SignInForm({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  if (await currentUser()) redirect(next && next.startsWith("/") ? next : "/");
  return <AuthForm mode="signin" next={next} />;
}
