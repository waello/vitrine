import { optionsCurrency } from "../../lib/vitrine";
import { loginPath, getVitrineUser } from "../vitrine-auth";
import { Brand } from "../../components/vitrine-ui";
import { layouts } from "../../lib/vitrine-design";
import { BusinessImport } from "../../components/vitrine-import";

export const dynamic = "force-dynamic";
export const metadata = { title: "Preview your website", robots: { index: false, follow: false } };

export default async function Setup({ searchParams }: { searchParams: Promise<{ source?: string; name?: string; address?: string; phone?: string; description?: string; website?: string; currency?: string; kind?: string; view?: string; restore?: string; look?: string; layout?: string }> }) {
  const [query, user] = await Promise.all([searchParams, getVitrineUser()]);
  const source = typeof query.source === "string" ? query.source.slice(0, 2048) : "";
  const name = typeof query.name === "string" ? query.name.slice(0, 75) : "";
  const address = typeof query.address === "string" ? query.address.slice(0, 200) : undefined;
  const phone = typeof query.phone === "string" ? query.phone.slice(0, 36) : undefined;
  const description = typeof query.description === "string" ? query.description.slice(0, 600) : undefined;
  const website = typeof query.website === "string" ? query.website.slice(0, 2048) : undefined;
  const currency = typeof query.currency === "string" && optionsCurrency.includes(query.currency) ? query.currency : undefined;
  const restore = typeof query.restore === "string" && /^[0-9a-f-]{36}$/i.test(query.restore) ? query.restore : "";
  const kind = query.kind === "cafe" ? "cafe" : "restaurant";
  const layout = layouts.find(item => item.id === (query.look ?? query.layout))?.id;
  return <div className="setup-page import-page">
    <header className="site-header wrap platform-header"><Brand/><a className="button button-neutral" href="/dashboard">Dashboard</a></header>
    <main className="wrap import-main">
      <div className="import-heading"><h1>Build your website draft.</h1><p>Start with a Google Maps, Instagram, TikTok, or business website link.</p></div>
      <BusinessImport initialSource={source} initialName={name} initialAddress={address} initialPhone={phone} initialDescription={description} initialWebsite={website} initialCurrency={currency} initialKind={kind} initialView={query.view === "website"} initialLayout={layout} restore={restore} signedIn={!!user} signInPath={loginPath("/setup")}/>
    </main>
  </div>;
}
