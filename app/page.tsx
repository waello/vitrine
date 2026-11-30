import { Brand, Icon } from "../components/vitrine-ui";
import { layouts } from "../lib/vitrine-design";

const demo = "/s/dar-olive";
const imported = "/setup?source=https%3A%2F%2Fmaps.app.goo.gl%2Fv3wukDKoNuVbumUD7&view=website";

export default function Home() {
  return <div className="marketing editorial-platform">
    <header className="site-header wrap platform-header">
      <Brand/>
      <nav aria-label="Main navigation"><a href="#product">Product</a><a href="#designs">Designs</a><a href={demo}>Example site</a></nav>
      <div className="header-actions"><a className="login-link" href="/dashboard">Dashboard</a><a className="button button-primary header-cta" href="/setup">Create a website</a></div>
    </header>
    <main>
      <section className="platform-hero wrap">
        <div className="platform-hero-copy">
          <p className="platform-kicker">Websites for restaurants and cafés</p>
          <h1>Your restaurant,<br/><em>online.</em></h1>
          <p className="platform-intro">Give guests a place to see what’s on the menu and book a table. Run your website, reservations, and QR menus from one dashboard.</p>
          <form className="platform-start" action="/setup" method="get">
            <label className="sr-only" htmlFor="hero-source">Your business profile link</label>
            <Icon name="link"/><input id="hero-source" type="text" inputMode="url" autoComplete="url" autoCapitalize="none" maxLength={2048} name="source" placeholder="Paste your business link"/>
            <button type="submit" className="button button-primary">Import business</button>
          </form>
          <p className="platform-form-note">Import a public business website, or start with a Google Maps, Instagram, or TikTok link.</p>
        </div>
        <figure className="platform-cover">
          <img src="/courtyard.webp" width="1450" height="967" alt="Candlelit tables under an archway at the Dar Olive example restaurant" fetchPriority="high"/>
          <figcaption><a href={demo}><span><b>Dar Olive</b><small>Explore an example website</small></span><Icon name="eye"/></a></figcaption>
        </figure>
      </section>

      <section id="product" className="platform-product">
        <div className="wrap">
          <div className="platform-section-heading"><h2>Give guests a better menu.</h2><p>Show dishes, photos, and prices on your site and at every table. Update a dish in the dashboard and the change is reflected on both.</p></div>
          <div className="platform-tools">
            <article className="platform-menu-example">
              <img src="/dish-sea-bass.webp" width="480" height="480" loading="lazy" alt="Grilled sea bass with charred greens and lemon"/>
              <div><p className="platform-kicker">Dar Olive menu</p><h3>Grilled sea bass</h3><p>Charred greens, herbed potatoes and lemon butter.</p><a className="platform-text-link" href={`${demo}/table/t1`}>Try the table menu</a></div>
            </article>
            <div className="platform-tool-list">
              <article><Icon name="calendar"/><div><h3>Take direct reservations</h3><p>Show available times and manage website and phone bookings in one place.</p><a className="platform-text-link" href={`${demo}#reservations`}>See guest booking</a></div></article>
              <article><Icon name="qr"/><div><h3>Print a QR for every table</h3><p>Give each table its own menu link, with a way for seated guests to call a server or ask for the bill.</p><a className="platform-text-link" href="/demo?tab=tables">See table controls</a></div></article>
              <article><Icon name="bell"/><div><h3>Run the floor</h3><p>Handle table requests and manage your walk-in waitlist as seats open up.</p><a className="platform-text-link" href="/demo?tab=service">See the service desk</a></div></article>
            </div>
          </div>
        </div>
      </section>

      <section id="designs" className="platform-designs wrap">
        <div className="platform-section-heading"><h2>Make it yours.</h2><p>Choose a layout, then add your photography, colors, and logo. Preview it on a phone before you publish.</p></div>
        <div className="platform-look-grid">{layouts.map(layout => <a className={`platform-look look-${layout.id}`} href={`${demo}?look=${layout.id}`} key={layout.id}>
          <div className="look-picture"><img src={layout.photo} loading="lazy" alt=""/><span>Dar Olive<i>.</i></span></div>
          <h3>{layout.name}</h3><p>{layout.description}</p>
        </a>)}</div>
        <div className="platform-example-links"><a href={imported} className="platform-text-link">See a Maps-to-website example</a><a href="/demo?tab=website" className="platform-text-link">Try the design studio</a></div>
      </section>

      <section className="platform-close"><div className="wrap">
        <div><h2>Ready for your restaurant.</h2><p>Start with a private draft. Add your details and menu, then publish when you’re ready.</p></div><a href="/setup" className="button button-primary">Create a website</a>
      </div></section>
    </main>
    <footer className="site-footer wrap"><Brand small/><a href="/dashboard">Owner dashboard</a></footer>
  </div>;
}
