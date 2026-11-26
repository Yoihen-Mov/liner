import { Suspense } from "react";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { currentUser } from "@/lib/auth";
import { AuthForm } from "@/components/Forms";

export const metadata: Metadata = { title: "Join" };

export default function SignUpPage() {
  return (
    <div className="shell auth">
      <div className="eyebrow">Join Liner</div>
      <h1 className="page-title" style={{ marginTop: 10 }}>Start your music diary</h1>
      <p className="soft" style={{ margin: "10px 0 0" }}>Free, and it takes about ten seconds.</p>
      <Suspense fallback={null}>
        <SignUpForm />
      </Suspense>
    </div>
  );
}

async function SignUpForm() {
  if (await currentUser()) redirect("/");
  return <AuthForm mode="signup" />;
}
