import { redirect } from "next/navigation";
import { AccountForm } from "../../components/vitrine-account";
import { Brand } from "../../components/vitrine-ui";
import { database } from "../../lib/vitrine-db";
import { adminEmail, adminSetupEnabled, getVitrineUser } from "../vitrine-auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Set up Vitrine admin", robots: { index: false, follow: false } };

export default async function ActivatePage() {
  const user = await getVitrineUser();
  if (user) redirect(user.role === "admin" ? "/admin" : "/dashboard");
  const existing = adminEmail() && await database().prepare("SELECT 1 FROM accounts WHERE email=?").bind(adminEmail()).first();
  const available = !existing && adminSetupEnabled();
  return <div className="account-page">
    <header className="site-header wrap"><Brand/><a className="login-link" href="/login">Sign in</a></header>
    <main className="panel account-card">
      <h1>Set up admin access</h1>
      {available ? <>
        <p>Enter your admin email and one-time setup code, then choose your password.</p>
        <AccountForm mode="activate"/>
      </> : <>
        <p>{existing ? "Admin access is already set up for this site." : "No admin setup code is currently active."}</p>
        <a href="/login?return_to=%2Fadmin" className="button button-primary">Sign in</a>
      </>}
    </main>
  </div>;
}
