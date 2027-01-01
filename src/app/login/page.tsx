import { redirect } from "next/navigation";
import { hasHouseholdSession } from "@/lib/auth";
import { LoginForm } from "@/components/login-form";
import { Landscape } from "@/components/landscape";

export default async function LoginPage() {
  if (await hasHouseholdSession()) redirect("/today");
  return (
    <main className="login">
      <section className="login-card">
        <div className="brand">
          <span className="brand-mark" />
          Coach
        </div>
        <div className="login-art">
          <Landscape />
        </div>
        <div className="login-copy">
          <h1>Welcome back.</h1>
          <p>Your training, everyday goals and the little wins along the way.</p>
          <LoginForm />
        </div>
      </section>
    </main>
  );
}
