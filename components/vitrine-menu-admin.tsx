"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { dietaryTags, matchesMenuItem, money, type MenuItem } from "../lib/vitrine";
import { preparePhoto } from "./vitrine-forms";
import { Icon } from "./vitrine-ui";

export function MenuManager({ items, currency, demo, pending, onEdit, onAvailability }: {
  items: MenuItem[]; currency: string; demo: boolean; pending: boolean;
  onEdit: (item: MenuItem) => void; onAvailability: (item: MenuItem) => void;
}) {
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("");
  const [stock, setStock] = useState("all");
  const categories = [...new Set(items.map(item => item.category))];
  const visible = items.filter(item => (!category || item.category === category) &&
    (stock === "all" || (stock === "in-stock" ? item.available : !item.available)) && matchesMenuItem(item, query));
  if (!items.length) return <div className="panel menu-admin-empty"><Icon name="book"/><h2>Start with your first dish</h2><p>Add its name, price, and a section. Photos are optional.</p></div>;
  return <div className="menu-admin">
    <div className="menu-admin-filters">
      <label className="admin-menu-search"><Icon name="search"/><span className="sr-only">Search menu items</span><input type="search" value={query} placeholder="Search dishes" onChange={event => setQuery(event.target.value)}/></label>
      <label><span className="sr-only">Section</span><select value={category} onChange={event => setCategory(event.target.value)}><option value="">All sections</option>{categories.map(name => <option key={name}>{name}</option>)}</select></label>
      <label><span className="sr-only">Availability</span><select value={stock} onChange={event => setStock(event.target.value)}><option value="all">All availability</option><option value="in-stock">Available</option><option value="sold-out">Sold out</option></select></label>
    </div>
    {!visible.length && <div className="panel menu-admin-empty"><p>No dishes match these filters.</p><button className="text-button" type="button" onClick={() => { setQuery(""); setCategory(""); setStock("all"); }}>Clear filters</button></div>}
    {categories.map(name => {
      const group = visible.filter(item => item.category === name);
      if (!group.length) return null;
      return <section className="panel admin-menu-group" key={name}>
        <header><h2>{name}</h2><span>{group.length} {group.length === 1 ? "dish" : "dishes"}</span></header>
        {group.map(item => <article className="admin-dish" key={item.id}>
          {item.photo && <img className="admin-dish-thumb" src={item.photo} alt="" width="52" height="52" loading="lazy"/>}
          <div className="admin-dish-name"><h3>{demo ? item.name : <button type="button" onClick={() => onEdit(item)} disabled={pending}>{item.name}</button>}</h3>
            <p>{item.details}</p>{!!item.featured && <small>Featured</small>}
          </div>
          <div className="admin-dish-side"><strong>{money(item.price, currency)}</strong>
            <span className={item.available ? "dish-stock" : "dish-stock sold"}>{item.available ? "Available" : "Sold out"}</span>
          </div>
          {!demo && <div className="admin-dish-actions"><button className="button button-neutral" type="button" disabled={pending} onClick={() => onAvailability(item)}>{item.available ? "Mark sold out" : "Make available"}</button><button className="button button-neutral dish-edit-icon" type="button" aria-label={`Edit ${item.name}`} disabled={pending} onClick={() => onEdit(item)}><Icon name="edit"/></button></div>}
        </article>)}
      </section>;
    })}
  </div>;
}

export function MenuEditor({ item, categories, currency, pending, error, onSave, onRemove, onClose }: {
  item: MenuItem | null; categories: string[]; currency: string; pending: boolean; error: string;
  onSave: (value: Record<string, unknown>) => void; onRemove: (id: string) => void; onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [photo, setPhoto] = useState<string>();
  const [photoBusy, setPhotoBusy] = useState(false);
  const [photoError, setPhotoError] = useState("");
  const [remove, setRemove] = useState(false);
  const currentPhoto = photo ?? item?.photo ?? "";
  useEffect(() => { if (dialog.current && !dialog.current.open) dialog.current.showModal(); }, []);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    onSave({
      action: "menu", ...(item && { id: item.id }),
      name: fields.get("name"), category: fields.get("category"), details: fields.get("details"),
      price: Math.round(Number(fields.get("price")) * 1000), tags: fields.getAll("tags"),
      available: fields.has("available"), featured: fields.has("featured"), ...(photo === undefined ? {} : { photo }),
    });
  }
  return <dialog ref={dialog} className="dish-editor" aria-labelledby="dish-editor-title" onClose={onClose} onCancel={event => { if (pending) event.preventDefault(); }}>
    <form onSubmit={submit}>
      <header><div><p>Menu</p><h2 id="dish-editor-title">{item ? "Edit dish" : "Add a dish"}</h2></div><button className="button button-neutral" aria-label="Close dish editor" type="button" disabled={pending} onClick={() => dialog.current?.close()}><Icon name="close"/></button></header>
      <div className="dish-editor-fields">
        <label>Dish name<input name="name" defaultValue={item?.name} maxLength={100} required autoFocus/></label>
        <div className="form-row">
          <label>Menu section<input name="category" defaultValue={item?.category} list="menu-section-options" maxLength={60} required placeholder="e.g. Small plates"/></label>
          <datalist id="menu-section-options">{categories.map(category => <option key={category} value={category}/>)}</datalist>
          <label>Price ({currency})<input name="price" type="number" defaultValue={item ? item.price / 1000 : undefined} min="0" max="999999.99" step={currency === "TND" ? ".001" : ".01"} required/></label>
        </div>
        <label>Short description<textarea name="details" defaultValue={item?.details} rows={3} maxLength={220} placeholder="Ingredients or a detail guests should know"/></label>
        <div className="dish-photo-editor">
          <div>{currentPhoto ? <img src={currentPhoto} alt="Dish preview"/> : <Icon name="upload"/>}</div>
          <div><label className="dish-photo-picker">Dish photo<input className="sr-only" type="file" accept="image/jpeg,image/png,image/webp" disabled={photoBusy || pending} onChange={async event => {
            const input = event.currentTarget;
            const file = input.files?.[0];
            if (!file) return;
            setPhotoBusy(true);
            setPhotoError("");
            try { setPhoto(await preparePhoto(file, "menu")); }
            catch (error) { setPhotoError((error as Error).message); }
            finally { input.value = ""; setPhotoBusy(false); }
          }}/><span className="button button-neutral" aria-hidden="true">{currentPhoto ? "Change photo" : "Choose photo"}</span></label>{currentPhoto && <button className="text-button" type="button" onClick={() => setPhoto("")}>Remove photo</button>}</div>
        </div>
        {photoError && <p className="form-error" role="alert">{photoError}</p>}
        <fieldset className="menu-tag-options"><legend>Dietary labels</legend><div className="day-pills">{dietaryTags.map(tag => <label key={tag.id}><input type="checkbox" name="tags" value={tag.id} defaultChecked={item?.tags.split(",").includes(tag.id)}/>{tag.label}</label>)}</div></fieldset>
        <div className="dish-editor-toggles">
          <label><input type="checkbox" name="available" defaultChecked={!item || !!item.available}/> Available to guests</label>
          <label><input type="checkbox" name="featured" defaultChecked={!!item?.featured}/> Feature this dish</label>
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        {remove && item && <div className="form-error dish-remove"><p>Remove {item.name} from your menu?</p><button className="text-button" type="button" disabled={pending} onClick={() => onRemove(item.id)}>Remove dish</button><button className="text-button" type="button" onClick={() => setRemove(false)}>Keep dish</button></div>}
      </div>
      <footer>{item && <button className="text-button dish-delete" type="button" disabled={pending} onClick={() => setRemove(true)}>Remove dish</button>}
        <button className="button button-primary" disabled={pending || photoBusy}>{pending ? "Saving…" : photoBusy ? "Preparing photo…" : "Save dish"}</button></footer>
    </form>
  </dialog>;
}
