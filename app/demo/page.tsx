import { WorkspacePanel } from "../../components/vitrine-dashboard";
import { DEMO_MENU, DEMO_TABLES, DEMO_VENUE, localNow } from "../../lib/vitrine";

export const dynamic = "force-dynamic";
export const metadata = { title: "Example dashboard", robots: { index: false, follow: false } };

export default async function DemoDashboard({ searchParams }: { searchParams: Promise<{ tab?: string }> }) {
  const { tab } = await searchParams;
  const date = localNow(DEMO_VENUE.timezone).date;
  return <WorkspacePanel tab={tab} date={date} demo initial={{ venue: DEMO_VENUE, items: DEMO_MENU, tables: DEMO_TABLES, reservations: [
    { id: "sample-1", table_id: "t2", table_name: "Table 02", date, start: 1140, end: 1230, name: "Amel L.", contact: "", party: 4, status: "confirmed", channel: "website" },
    { id: "sample-2", table_id: "t1", table_name: "Table 01", date, start: 1170, end: 1260, name: "Sami R.", contact: "", party: 2, status: "seated", channel: "phone" },
    { id: "sample-3", table_id: "t4", table_name: "Table 04", date, start: 1200, end: 1290, name: "Myriam B.", contact: "", party: 4, status: "confirmed", channel: "website" },
  ] }}/>;
}
