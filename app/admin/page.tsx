import { notFound, redirect } from "next/navigation";
import { WorkspaceAccountLinks } from "../../components/vitrine-account";
import { AdminAction } from "../../components/vitrine-admin";
import { Brand } from "../../components/vitrine-ui";
import { database } from "../../lib/vitrine-db";
import { getVitrineUser, loginPath } from "../vitrine-auth";

export const dynamic = "force-dynamic";
export const metadata = { title: "Vitrine admin", robots: { index: false, follow: false } };

const pageSize = 25;
type Query = { q?: string; users?: string; sites?: string };
type Account = { id: string; email: string; role: string; disabled: number; site_count: number };
type Site = { slug: string; name: string; kind: string; published: number; email: string | null };
const metricLabels = [
  ["accounts", "Accounts"],
  ["websites", "Websites"],
  ["published", "Published websites"],
  ["reservations", "Reservations"],
  ["tables", "Tables"],
  ["menu_items", "Menu items"],
] as const;

function pageNumber(value: unknown) {
  return typeof value === "string" && /^[0-9]{1,6}$/.test(value) ? Math.max(1, Number(value)) : 1;
}

function DirectoryPages({ section, page, count, query }: { section: "users" | "sites"; page: number; count: number; query: Query }) {
  const total = Math.max(1, Math.ceil(count / pageSize));
  function href(next: number) {
    const search = new URLSearchParams();
    if (query.q) search.set("q", query.q);
    search.set("users", String(section === "users" ? next : pageNumber(query.users)));
    search.set("sites", String(section === "sites" ? next : pageNumber(query.sites)));
    return "/admin?" + search + "#" + section;
  }
  if (total === 1 && page === 1) return null;
  return <nav className="admin-pages" aria-label={section === "users" ? "Account pages" : "Website pages"}>
    {page > 1 && <a href={href(page > total ? total : page - 1)}>Previous</a>}
    <span>Page {page} of {total}</span>
    {page < total && <a href={href(page + 1)}>Next</a>}
  </nav>;
}

export default async function AdminPage({ searchParams }: { searchParams: Promise<Query> }) {
  const [query, user] = await Promise.all([searchParams, getVitrineUser()]);
  if (!user) redirect(loginPath("/admin"));
  if (user.role !== "admin") notFound();

  const term = typeof query.q === "string" ? query.q.trim().slice(0, 100).toLowerCase() : "";
  const usersPage = pageNumber(query.users);
  const sitesPage = pageNumber(query.sites);
  const db = database();
  const accountFilter = "WHERE (?='' OR instr(lower(a.email),?)>0)";
  const siteFilter = "WHERE (?='' OR instr(lower(v.name),?)>0 OR instr(v.slug,?)>0 OR instr(COALESCE(a.email,''),?)>0)";
  const siteSource = "FROM venues v LEFT JOIN accounts a ON a.id=v.owner";
  const [metrics, accounts, accountTotal, sites, siteTotal] = await db.batch([
    db.prepare(`SELECT
      (SELECT COUNT(*) FROM accounts) AS accounts,
      (SELECT COUNT(*) FROM venues) AS websites,
      (SELECT COUNT(*) FROM venues WHERE published=1) AS published,
      (SELECT COUNT(*) FROM reservations) AS reservations,
      (SELECT COUNT(*) FROM venue_tables) AS tables,
      (SELECT COUNT(*) FROM menu) AS menu_items`),
    db.prepare(`SELECT a.id,a.email,a.role,a.disabled,
      (SELECT COUNT(*) FROM venues v WHERE v.owner=a.id) AS site_count
      FROM accounts a ${accountFilter}
      ORDER BY a.created_at DESC,a.id LIMIT ? OFFSET ?`).bind(term, term, pageSize, (usersPage - 1) * pageSize),
    db.prepare(`SELECT COUNT(*) AS count FROM accounts a ${accountFilter}`).bind(term, term),
    db.prepare(`SELECT v.slug,v.name,v.kind,v.published,a.email ${siteSource} ${siteFilter}
      ORDER BY v.rowid DESC LIMIT ? OFFSET ?`).bind(term, term, term, term, pageSize, (sitesPage - 1) * pageSize),
    db.prepare(`SELECT COUNT(*) AS count ${siteSource} ${siteFilter}`).bind(term, term, term, term),
  ]);
  const totals = metrics.results[0] as Partial<Record<(typeof metricLabels)[number][0], number>>;
  const accountCount = (accountTotal.results[0] as { count: number }).count;
  const siteCount = (siteTotal.results[0] as { count: number }).count;
  return <div className="admin-page">
    <header className="site-header wrap">
      <Brand/><div className="account-links"><a className="login-link" href="/admin/menu-scraper">Menu scraper (AI)</a><a className="login-link" href="/admin/batch">Batch import</a><a className="login-link" href="/dashboard">My workspace</a><WorkspaceAccountLinks admin={false}/></div>
    </header>
    <main className="wrap admin-main">
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: "12px" }}>
        <h1>Vitrine admin</h1>
        <div style={{ display: "flex", gap: "10px", flexWrap: "wrap" }}>
          <a className="button button-primary" href="/admin/menu-scraper">AI Menu Scraper</a>
          <a className="button button-neutral" href="/admin/batch">Tunisia batch import</a>
        </div>
      </div>
      <dl className="admin-metrics">
        {metricLabels.map(([field, label]) => <div className="panel" key={field}><dt>{label}</dt><dd>{Number(totals[field] ?? 0).toLocaleString("en")}</dd></div>)}
      </dl>
      <form className="admin-search" action="/admin">
        <label>Find an account or website<input type="search" name="q" defaultValue={typeof query.q === "string" ? query.q : ""} maxLength={100} placeholder="Email or business name"/></label>
        <button className="button button-neutral">Search</button>
        {term && <a href="/admin">Clear</a>}
      </form>
      <section id="users" className="panel admin-directory">
        <h2>Accounts</h2>
        {accounts.results.length ? <div className="admin-table-scroll"><table><thead><tr><th scope="col">Email</th><th scope="col">Role</th><th scope="col">Websites</th><th scope="col">Access</th><th scope="col">Action</th></tr></thead>
          <tbody>{(accounts.results as Account[]).map(account => <tr key={account.id}>
            <th scope="row">{account.email}</th><td>{account.role === "admin" ? "Admin" : "User"}</td><td>{account.site_count}</td><td>{account.disabled ? "Disabled" : "Active"}</td>
            <td>{account.role === "user" && <AdminAction command={{ action: "access", accountId: account.id, enabled: !!account.disabled }} label={account.disabled ? "Enable" : "Disable"} confirmation={account.disabled ? undefined : `Disable sign-in for ${account.email} and end their sessions?`}/>}</td>
          </tr>)}</tbody></table></div> : <p>No matching accounts on this page.</p>}
        <DirectoryPages section="users" page={usersPage} count={accountCount} query={query}/>
      </section>
      <section id="sites" className="panel admin-directory">
        <h2>Business websites</h2>
        {sites.results.length ? <div className="admin-table-scroll"><table><thead><tr><th scope="col">Website</th><th scope="col">Owner</th><th scope="col">Status</th><th scope="col">Action</th></tr></thead>
          <tbody>{(sites.results as Site[]).map(site => <tr key={site.slug}>
            <th scope="row">{site.published ? <a href={`/s/${encodeURIComponent(site.slug)}`} target="_blank" rel="noreferrer">{site.name}</a> : site.name}<small>{site.kind}</small></th>
            <td>{site.email ?? "Legacy account"}</td><td>{site.published ? "Published" : "Draft"}</td>
            <td>{!!site.published && <AdminAction command={{ action: "unpublish", slug: site.slug }} label="Unpublish" confirmation={`Hide ${site.name} from public visitors?`}/>}</td>
          </tr>)}</tbody></table></div> : <p>No matching websites on this page.</p>}
        <DirectoryPages section="sites" page={sitesPage} count={siteCount} query={query}/>
      </section>
    </main>
  </div>;
}
