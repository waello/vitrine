import { notFound, redirect } from "next/navigation";
import { WorkspaceAccountLinks } from "../../../components/vitrine-account";
import { VitrineBatchAdmin } from "../../../components/vitrine-batch-admin";
import { Brand } from "../../../components/vitrine-ui";
import { listImportJobs } from "../../../lib/vitrine-db";
import { getVitrineUser, loginPath } from "../../vitrine-auth";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Tunisia batch import — Vitrine admin",
  robots: { index: false, follow: false },
};

export default async function AdminBatchPage() {
  const user = await getVitrineUser();
  if (!user) redirect(loginPath("/admin"));
  if (user.role !== "admin") notFound();

  const initialJobs = await listImportJobs(30).catch(() => []);

  return (
    <div className="admin-page">
      <header className="site-header wrap">
        <Brand />
        <div className="account-links">
          <a className="login-link" href="/admin">
            Admin overview
          </a>
          <a className="login-link" href="/admin/menu-scraper">
            Menu scraper (AI)
          </a>
          <a className="login-link" href="/dashboard">
            My workspace
          </a>
          <WorkspaceAccountLinks admin={false} />
        </div>
      </header>
      <main className="wrap admin-main">
        <h1>Tunisia batch import</h1>
        <p className="form-help" style={{ marginBottom: "20px" }}>
          Import Google Maps URLs, Place IDs (ChIJ…), Instagram, TikTok,
          Link-in-Bio, or restaurant websites in bulk with OpenAI Vision menu
          extraction.
        </p>
        <VitrineBatchAdmin initialJobs={initialJobs} />
      </main>
    </div>
  );
}
