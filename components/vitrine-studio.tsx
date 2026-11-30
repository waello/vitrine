"use client";

import { useState } from "react";
import { accentPalette, defaultAccent, demoDesign, layouts, readDesign, typography, venueClass, venueColors, type Design } from "../lib/vitrine-design";
import type { Venue } from "../lib/vitrine";
import { Icon } from "./vitrine-ui";
import { VenueHero, VenueLogo } from "./vitrine-venue";
import { preparePhoto } from "./vitrine-forms";

export function DesignStudio({ venue, pending, demo, onSave }: {
  venue: Venue; pending: boolean; demo: boolean; onSave: (design: Design) => void;
}) {
  const [design, setDesign] = useState(() => demo ? demoDesign("courtyard").design : readDesign(venue.design));
  const [device, setDevice] = useState<"wide" | "mobile">("wide");
  const [photoBusy, setPhotoBusy] = useState(false);
  const [error, setError] = useState("");
  const template = layouts.find(layout => layout.id === design.layout)!;
  const preview = { ...venue, photo: demo || !venue.photo ? template.photo : venue.photo };
  const patch = (changes: Partial<Design>) => setDesign(value => ({ ...value, ...changes }));

  return <section className="studio" aria-label="Design studio">
    <div className="panel studio-controls">
      <div className="studio-title"><span><Icon name="spark"/></span><div><h2>Design studio</h2><p>Choose a look, then make it your own.</p></div></div>
      <fieldset className="template-picker" disabled={pending}>
        <legend>Website template</legend>
        {layouts.map(layout => <label className={`template-choice template-${layout.id}`} key={layout.id}>
          <input type="radio" name="layout" value={layout.id} checked={design.layout === layout.id} onChange={() => {
            if (demo) setDesign(previous => ({ ...previous, ...demoDesign(layout.id).design, showMenu: previous.showMenu, showVisit: previous.showVisit }));
            else patch({ layout: layout.id });
          }}/>
          <span className="template-thumbnail" aria-hidden="true"><img src={layout.photo} alt=""/></span>
          <span><b>{layout.name}</b><small>{layout.description}</small></span>
          {design.layout === layout.id && <Icon name="check"/>}
        </label>)}
      </fieldset>
      <div className="studio-fields">
        <div className="form-row">
          <label>Heading type<select value={design.font} onChange={event => patch({ font: event.target.value as Design["font"] })}>{typography.map(font => <option key={font.id} value={font.id}>{font.name}</option>)}</select></label>
          <label>Accent color<input type="color" value={design.accent || defaultAccent(design.layout, venue.theme)} onChange={event => patch({ accent: event.target.value })}/></label>
        </div>
        <div className="studio-colors" aria-label="Suggested colors">{accentPalette.map(({ color, name }) => <button key={color} title={name} aria-label={name} aria-pressed={design.accent === color} type="button" style={{ background: color }} onClick={() => patch({ accent: color })}/>)}<button className="text-button" type="button" onClick={() => patch({ accent: "" })}>Use template color</button></div>
        <label>Hero headline<input value={design.headline} maxLength={110} placeholder={venue.name} onChange={event => patch({ headline: event.target.value })}/></label>
        <label>Booking button text<input value={design.cta} maxLength={28} placeholder="Book a table" onChange={event => patch({ cta: event.target.value })}/></label>
        <div className="studio-logo-field">
          <label>Business logo<input type="file" accept="image/jpeg,image/png,image/webp" disabled={photoBusy} onChange={async event => {
            const file = event.target.files?.[0];
            if (!file) return;
            setError("");
            setPhotoBusy(true);
            try { patch({ logo: await preparePhoto(file, "logo") }); }
            catch (problem) { setError((problem as Error).message); }
            finally { setPhotoBusy(false); }
          }}/></label>
          {!!design.logo && <button type="button" className="text-button" onClick={() => patch({ logo: "" })}>Remove logo</button>}
        </div>
        <div className="studio-toggles">
          <label className="check-inline"><input type="checkbox" checked={design.showMenu} onChange={event => patch({ showMenu: event.target.checked })}/> Show menu on website</label>
          <label className="check-inline"><input type="checkbox" checked={design.showVisit} onChange={event => patch({ showVisit: event.target.checked })}/> Show location and hours</label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {demo ? <a className="button button-primary" href={`/s/${venue.slug}?look=${design.layout}`}>Open this example</a> : <button className="button button-primary" type="button" disabled={pending || photoBusy} onClick={() => onSave(design)}>{pending ? "Saving…" : photoBusy ? "Preparing logo…" : "Save design"}</button>}
      </div>
    </div>
    <div className="panel studio-preview">
      <div className="studio-preview-bar"><b>Live preview</b><div aria-label="Preview screen"><button type="button" aria-pressed={device === "wide"} onClick={() => setDevice("wide")}>Desktop</button><button type="button" aria-pressed={device === "mobile"} onClick={() => setDevice("mobile")}>Mobile</button></div></div>
      <div className={`studio-stage studio-stage-${device}`}>
        <div className={venueClass(venue, design)} style={venueColors(design)}>
          <div className="hosted-header hosted-wrap"><VenueLogo venue={venue} design={design}/><nav aria-label="Preview navigation">{design.showMenu && <span>Menu</span>}{design.showVisit && <span>Visit</span>}</nav></div>
          <VenueHero venue={preview} design={design} hasMenu={design.showMenu} canBook={!!venue.booking} canWait={!!venue.waitlist} preview/>
          {(design.showMenu || design.showVisit) && <div className="studio-preview-sections hosted-wrap">{design.showMenu && <span>The menu</span>}{design.showVisit && <span>Plan your visit</span>}</div>}
        </div>
      </div>
      {!venue.photo && <p className="studio-preview-note">Sample cover shown. Add your photo in Business settings.</p>}
    </div>
  </section>;
}
