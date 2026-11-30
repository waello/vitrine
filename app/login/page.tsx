import { redirect } from "next/navigation";
import { AccountForm } from "../../components/vitrine-account";
import { Brand } from "../../components/vitrine-ui";
import { accountReturnPath } from "../../lib/vitrine-auth-input";
import { getVitrineUser } from "../vitrine-auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Vitrine account", robots: { index: false, follow: false } };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ mode?: string; return_to?: string }> }) {
  const [query, user] = await Promise.all([searchParams, getVitrineUser()]);
  const returnTo = accountReturnPath(query.return_to, "") || undefined;
  const adminEntry = Boolean(returnTo && /^\/admin(?:[?#]|$)/.test(returnTo));
  if (user) redirect(adminEntry && user.role !== "admin" ? "/dashboard" : returnTo ?? (user.role === "admin" ? "/admin" : "/dashboard"));
  const registering = query.mode === "register" && !adminEntry;
  return <div className="account-page">
    <header className="site-header wrap"><Brand/><a className="login-link" href="/demo">Explore the demo</a></header>
    <main className="panel account-card">
      <h1>{registering ? "Create your account" : adminEntry ? "Admin sign-in" : "Sign in to Vitrine"}</h1>
      <p>{registering ? "Create and manage your business website, menu, tables, and bookings." : "Open your dashboard using your email and password."}</p>
      <AccountForm mode={registering ? "register" : "login"} returnTo={returnTo} adminEntry={adminEntry}/>
    </main>
  </div>;
}
