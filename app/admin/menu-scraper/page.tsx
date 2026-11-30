import { env } from "cloudflare:workers";
import { notFound, redirect } from "next/navigation";
import { WorkspaceAccountLinks } from "../../../components/vitrine-account";
import { VitrineMenuScraperAdmin } from "../../../components/vitrine-menu-scraper-admin";
import { Brand } from "../../../components/vitrine-ui";
import {
  OPENAI_VISION_MODELS,
  getVisionRuntimeStatus,
} from "../../../lib/extractors/vision-menu";
import { parseSidecarUrls } from "../../../lib/vitrine-swarm";
import { getVitrineUser, loginPath } from "../../vitrine-auth";

export const dynamic = "force-dynamic";
export const metadata = {
  title: "Google Maps Menu Scraper (OpenAI Vision) — Vitrine admin",
  robots: { index: false, follow: false },
};

function readRuntimeEnv(key: string): string | undefined {
  const fromWorker = (env as unknown as Record<string, unknown>)[key];
  if (typeof fromWorker === "string" && fromWorker.trim()) {
    return fromWorker.trim();
  }
  if (typeof process !== "undefined" && process.env) {
    const fromNode = process.env[key];
    if (typeof fromNode === "string" && fromNode.trim()) {
      return fromNode.trim();
    }
  }
  return undefined;
}

export default async function AdminMenuScraperPage() {
  const user = await getVitrineUser();
  if (!user) redirect(loginPath("/admin/menu-scraper"));
  if (user.role !== "admin") notFound();

  const sidecarUrls = parseSidecarUrls(
    readRuntimeEnv("VITRINE_SIDECAR_URL"),
    readRuntimeEnv("VITRINE_SIDECAR_URLS"),
  );

  const sidecarConfigured = Boolean(
    env.CUSTOMER_HTTP_MAPS_IMPORT || sidecarUrls.length > 0,
  );
  const initialStatus = {
    vision: getVisionRuntimeStatus(readRuntimeEnv),
    availableModels: [...OPENAI_VISION_MODELS],
    googlePlacesConfigured: Boolean(readRuntimeEnv("GOOGLE_PLACES_API_KEY")),
    sidecarConfigured,
    internalOcrAvailable:
      sidecarConfigured ||
      (typeof process !== "undefined" && Boolean(process.versions?.node)),
  };

  return (
    <div className="admin-page">
      <header className="site-header wrap">
        <Brand />
        <div className="account-links">
          <a className="login-link" href="/admin">
            Admin overview
          </a>
          <a className="login-link" href="/admin/batch">
            Batch import
          </a>
          <a className="login-link" href="/dashboard">
            My workspace
          </a>
          <WorkspaceAccountLinks admin={false} />
        </div>
      </header>
      <main className="wrap admin-main">
        <h1>Google Maps Menu Scraper</h1>
        <p className="form-help" style={{ marginBottom: "20px" }}>
          Extract structured restaurant and café menus (item names,
          descriptions, prices, categories, languages, and confidence scores)
          from Google Maps places or menu photos using OpenAI Vision LLM.
        </p>
        <VitrineMenuScraperAdmin initialStatus={initialStatus} />
      </main>
    </div>
  );
}
