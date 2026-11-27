import type { Metadata } from "next";
import { ForgotForm } from "@/components/Forms";

export const metadata: Metadata = { title: "Forgot password" };

export default function ForgotPage() {
  return (
    <div className="shell auth">
      <div className="eyebrow">Forgot your password?</div>
      <h1 className="page-title" style={{ marginTop: 10 }}>Reset it by email</h1>
      <p className="soft" style={{ margin: "10px 0 0" }}>
        Enter your username or the email on your account, and we’ll send you a link to choose a new password.
      </p>
      <ForgotForm />
    </div>
  );
}
