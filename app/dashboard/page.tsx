import { notFound } from "next/navigation";
import { requireVitrineUser } from "../vitrine-auth";
import { WorkspaceAccountLinks } from "../../components/vitrine-account";
import { Brand, Icon } from "../../components/vitrine-ui";
import { WorkspacePanel } from "../../components/vitrine-dashboard";
import { getWorkspace, listVenues, ownVenue } from "../../lib/vitrine-db";
import { localNow } from "../../lib/vitrine";

export const dynamic = "force-dynamic";
export const metadata = { title: "Owner dashboard", robots: { index: false, follow: false } };

export default async function Dashboard({ searchParams }: { searchParams: Promise<{ site?: string; tab?: string }> }) {
  const query = await searchParams;
  const user = await requireVitrineUser("/dashboard");
  const businesses = await listVenues(user.userId);
  const slug = typeof query.site === "string" ? query.site : businesses[0]?.slug;
  if (slug) {
    const venue = await ownVenue(user.userId, slug);
    if (!venue) notFound();
    const date = localNow(venue.timezone).date;
    const workspace = await getWorkspace(venue, date);
    return <WorkspacePanel initial={workspace} date={date} businesses={businesses} tab={query.tab} account={{ admin: user.role === "admin" }}/>;
  }
  return <div className="dashboard-empty"><header className="site-header wrap"><Brand/><WorkspaceAccountLinks admin={user.role === "admin"}/></header><main className="wrap">
    <p className="eyebrow"><span/> OWNER DASHBOARD</p><h1>Your businesses.</h1>
    <div className="panel empty-card"><Icon name="window"/><h2>Create your first website</h2><p>Start a draft and manage each business here as you add it.</p><div><a className="button button-primary" href="/setup">Create a website</a><a className="button button-neutral" href="/demo">Explore the example dashboard</a></div></div>
  </main></div>;
}
