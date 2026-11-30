import { notFound } from "next/navigation";
import { getVitrineUser } from "../../../../vitrine-auth";
import { Icon } from "../../../../../components/vitrine-ui";
import { GuestMenu, GuestTableService } from "../../../../../components/vitrine-guest";
import { VenueLogo } from "../../../../../components/vitrine-venue";
import { getMenu, getVenue } from "../../../../../lib/vitrine-db";
import { readDesign, venueClass, venueColors } from "../../../../../lib/vitrine-design";
import { getTable, tableOpenForService } from "../../../../../lib/vitrine-service";

export const dynamic = "force-dynamic";
export const metadata = { title: "Table menu", robots: { index: false, follow: false } };

export default async function TableMenu({ params }: { params: Promise<{ slug: string; code: string }> }) {
  const [{ slug, code }, user] = await Promise.all([params, getVitrineUser()]);
  const venue = await getVenue(slug, user?.userId);
  if (!venue) notFound();
  const table = await getTable(venue, code);
  if (!table) notFound();
  const design = readDesign(venue.design);
  const [items, active] = await Promise.all([getMenu(venue), tableOpenForService(venue, table)]);
  const demo = venue.id === "demo";

  return <div className={`${venueClass(venue, design)} table-guest-page${venue.qr_service ? " has-table-service" : ""}`} style={venueColors(design)}>
    <header className="table-menu-header">
      <div className="hosted-wrap"><a href={`/s/${venue.slug}`}><VenueLogo venue={venue} design={design}/></a><span className="table-pill"><Icon name="table"/> {table.name}</span></div>
    </header>
    <main className="hosted-wrap table-menu-main">
      <section className="table-menu-intro"><h1>The menu</h1>{table.area && <p>{table.area}</p>}</section>
      <div className={`table-content-layout${venue.qr_service ? " with-service" : ""}`}>
        <section className="table-full-menu" aria-label="Menu items">
          {items.length ? <GuestMenu items={items} currency={venue.currency}/> : <p>The menu will be available here soon.</p>}
        </section>
        {!!venue.qr_service && <aside className="table-service-aside"><GuestTableService slug={venue.slug} code={code} initialActive={active} demo={demo}/></aside>}
      </div>
    </main>
    <footer className="venue-footer hosted-wrap"><a href={`/s/${venue.slug}`}>{venue.name} website</a>
      {(demo || !venue.published) && <a href={demo ? "/demo?tab=tables" : `/dashboard?site=${venue.slug}&tab=tables`}>{demo ? "Example menu · Dashboard" : "Private draft · Dashboard"}</a>}
    </footer>
  </div>;
}
