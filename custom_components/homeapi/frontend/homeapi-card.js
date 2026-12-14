// homeapi-card: Lovelace card for the weekly meal menu.
//
// Three screens, one visible at a time: the two-week grid (tap a lunch or dinner to pick a dish), the dishes
// (search, create, edit, delete) and the categories. It reads the attributes of `sensor.homeapi_datos` and
// changes things only through the homeapi.* services; the integration refreshes the sensor after each one.
//
// Install: nothing to copy. The integration serves this folder itself. Add it to a dashboard with
//   type: custom:homeapi-card

// Sibling modules are imported with this module's own query string (the integration serves
// `homeapi-card.js?v=<version>`), so a release never mixes a new card with a cached helper.
const V = new URL(import.meta.url).search;
const { dayParts, esc, filterMeals, ingredientLines, parseIngredientLines, parseStepLines, weekName, weekRange, weekStats, weekSummaryText, weeksOf } =
  await import(`./homeapi-layout.js${V}`);

const ENTITY = "sensor.homeapi_datos";
const SLOT_LABEL = { comida: "Comida", cena: "Cena" };

const STYLE = `
  :host { display: block;
    /* Same look as the dashboard's own chips and cards (Frosted Glass Dark): translucent surfaces, blur, 18px cards. */
    --hg-glass: var(--secondary-background-color, rgba(2, 6, 11, .5));
    --hg-line: var(--divider-color, rgba(90, 111, 128, .28));
    --hg-ok: #50A14F; --hg-warn: #ffc640; --hg-bad: #e45649; }
  ha-card { padding: 16px; overflow: hidden; }
  .head { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; flex-wrap: wrap; }
  .head h2 { margin: 0; font-size: 1.25rem; font-weight: 500; flex: 1; min-width: 8rem; }
  .tabs { display: flex; gap: 4px; background: var(--hg-glass); padding: 4px; border-radius: 999px;
    border: 1px solid var(--hg-line); backdrop-filter: blur(6px); }
  .tabs button { border: 0; background: transparent; color: var(--primary-text-color); padding: 6px 14px;
    border-radius: 999px; cursor: pointer; font: inherit; }
  .tabs button[aria-selected="true"] { background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .summary { display: inline-block; font-size: 12px; font-weight: 700; color: #fff; padding: 6px 12px;
    border-radius: 16px; margin-bottom: 12px; background: rgba(0, 0, 0, .35); backdrop-filter: blur(6px);
    border: 1.5px solid var(--hg-line); }
  .summary.ok { border-color: var(--hg-ok); }
  .summary.warn { border-color: var(--hg-warn); }
  /* The layout follows the width of the card (a container query), not of the screen: in a dashboard view with
     several columns the card is narrow even on a wide monitor. */
  .wrap { container-type: inline-size; }
  .week-block + .week-block { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--hg-line); }
  .week-head { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
  .week-name { font-size: 1rem; font-weight: 600; }
  .week-range { color: var(--secondary-text-color); font-size: .85rem; }
  .week-head .summary { margin: 0 0 0 auto; }
  .week { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; }
  .day.past { opacity: .5; }
  .day { border: 1px solid var(--hg-line); border-radius: 14px; padding: 8px; display: flex;
    flex-direction: column; gap: 6px; min-width: 0; background: rgba(0, 0, 0, .18); backdrop-filter: blur(6px); }
  .day.today { border-color: var(--primary-color); box-shadow: 0 0 0 1px var(--primary-color) inset; }
  .day .when { font-size: .8rem; color: var(--secondary-text-color); display: flex; justify-content: space-between; }
  .day.today .when { color: var(--primary-color); font-weight: 600; }
  .slot { border: 1px dashed var(--divider-color); background: transparent; color: var(--secondary-text-color);
    border-radius: 8px; padding: 8px 6px; min-height: 3rem; text-align: left; cursor: pointer; font: inherit;
    font-size: .85rem; overflow-wrap: anywhere; }
  .slot small { display: block; font-size: .7rem; opacity: .8; }
  .slot.filled { border-style: solid; border-color: var(--hg-line); background: var(--hg-glass);
    color: var(--primary-text-color); font-weight: 600; }
  .slot:hover, .slot:focus-visible { border-color: var(--primary-color); outline: none; }
  .row { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin-bottom: 12px; }
  input[type=text], textarea, select { font: inherit; padding: 8px 10px; border-radius: 8px; border: 1px solid var(--divider-color);
    background: var(--card-background-color); color: var(--primary-text-color); box-sizing: border-box; }
  input[type=text], textarea { width: 100%; }
  .row input[type=text] { flex: 1; min-width: 10rem; width: auto; }
  textarea { min-height: 5rem; resize: vertical; }
  label { display: block; font-size: .85rem; color: var(--secondary-text-color); margin: 10px 0 4px; }
  .btn { border: 0; border-radius: 8px; padding: 8px 14px; cursor: pointer; font: inherit;
    background: var(--primary-color); color: var(--text-primary-color, #fff); }
  .btn.ghost { background: transparent; color: var(--primary-color); border: 1px solid var(--primary-color); }
  .btn.danger { background: var(--error-color, #db4437); }
  .btn[disabled] { opacity: .5; cursor: default; }
  .list { display: flex; flex-direction: column; gap: 6px; }
  .item { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 14px;
    background: var(--hg-glass); border: 1px solid var(--hg-line); backdrop-filter: blur(6px); }
  .item .name { flex: 1; min-width: 0; overflow-wrap: anywhere; }
  .item .meta { color: var(--secondary-text-color); font-size: .8rem; }
  .chips { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0; }
  .chip { border: 1.5px solid var(--hg-line); background: rgba(0, 0, 0, .35); color: #fff; backdrop-filter: blur(6px);
    border-radius: 16px; padding: 5px 12px; cursor: pointer; font: inherit; font-size: 12px; font-weight: 700; }
  .chip[aria-pressed="true"] { background: var(--primary-color); color: var(--text-primary-color, #fff);
    border-color: var(--primary-color); }
  .banner { padding: 10px 12px; border-radius: 8px; margin-bottom: 12px; background: var(--secondary-background-color); }
  .banner.error { background: var(--error-color, #db4437); color: #fff; }
  .empty { color: var(--secondary-text-color); padding: 16px 0; text-align: center; }
  .panel-title { font-weight: 500; margin: 0 0 8px; }
  @container (max-width: 700px) {
    .week { grid-template-columns: 1fr; }
    .day { flex-direction: row; align-items: stretch; gap: 8px; }
    .day .when { flex-direction: column; min-width: 3.2rem; justify-content: center; }
    .slot { flex: 1; }
  }
`;

class HomeApiCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._screen = "menu"; // "menu" | "platos" | "categorias"
    this._picker = null; // { fecha, momento } while choosing a dish for a slot
    this._editing = null; // null | "new" | meal id
    this._form = { q: "", cat: null, nombre: "", categorias: [], ingredientes: "", pasos: "", categoria: "" };
    this._busy = false;
    this._error = "";
    this._stamp = "";
    const root = this.shadowRoot;
    root.addEventListener("click", (e) => this._onClick(e));
    root.addEventListener("input", (e) => this._onInput(e));
  }

  setConfig(config) {
    this._config = { title: "Menú semanal", entity: ENTITY, ...config };
    this._stamp = "";
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const state = hass.states[this._config?.entity ?? ENTITY];
    // Re-render only when the data changed: a render on every state tick would steal focus from the inputs.
    const stamp = state ? `${state.last_updated}` : "missing";
    if (stamp !== this._stamp) {
      this._stamp = stamp;
      this._render();
    }
  }

  getCardSize() {
    return 8;
  }

  static getStubConfig() {
    return { type: "custom:homeapi-card" };
  }

  get _data() {
    return this._hass?.states[this._config?.entity ?? ENTITY]?.attributes ?? null;
  }

  // Services -------------------------------------------------------------------------------------------------

  async _call(service, data) {
    this._busy = true;
    this._error = "";
    this._render();
    try {
      const res = await this._hass.callService("homeapi", service, data, undefined, true);
      return res?.response ?? {};
    } catch (err) {
      this._error = err?.message || "No he podido hacer el cambio. Revisa antes de repetirlo.";
      return null;
    } finally {
      this._busy = false;
      this._render();
    }
  }

  // Events ---------------------------------------------------------------------------------------------------

  _onInput(e) {
    const f = e.target.dataset?.f;
    if (!f) return;
    this._form[f] = e.target.value;
    // Only the search narrows a list while typing; the other fields must not re-render under the cursor.
    if (f === "q") this._render({ keepFocus: "q" });
  }

  async _onClick(e) {
    const el = e.target.closest("[data-a]");
    if (!el || this._busy) return;
    const { a, fecha, momento, id, cat } = el.dataset;
    switch (a) {
      case "tab":
        this._screen = el.dataset.screen;
        this._picker = null;
        this._editing = null;
        this._error = "";
        return this._render();
      case "slot":
        this._picker = { fecha, momento };
        this._form.q = "";
        this._form.cat = null;
        return this._render();
      case "close":
        this._picker = null;
        this._editing = null;
        return this._render();
      case "pick": {
        const ok = await this._call("asignar_plato", { fecha: this._picker.fecha, momento: this._picker.momento, plato_id: Number(id) });
        if (ok) this._picker = null;
        return this._render();
      }
      case "clear": {
        const ok = await this._call("quitar_plato", { fecha: this._picker.fecha, momento: this._picker.momento });
        if (ok) this._picker = null;
        return this._render();
      }
      case "cat-filter":
        this._form.cat = this._form.cat === Number(cat) ? null : Number(cat);
        return this._render();
      case "new-meal":
        this._editing = "new";
        this._form = { ...this._form, nombre: "", categorias: [], ingredientes: "", pasos: "" };
        return this._render();
      case "edit-meal": {
        const m = this._data.platos.find((p) => p.id === Number(id));
        this._editing = m.id;
        this._form = { ...this._form, nombre: m.nombre, categorias: [...m.categorias], ingredientes: ingredientLines(m.ingredientes), pasos: m.pasos.join("\n") };
        return this._render();
      }
      case "toggle-cat": {
        const c = Number(cat);
        const set = new Set(this._form.categorias);
        set.has(c) ? set.delete(c) : set.add(c);
        this._form.categorias = [...set];
        return this._render();
      }
      case "save-meal":
        return this._saveMeal();
      case "delete-meal": {
        const m = this._data.platos.find((p) => p.id === Number(id));
        if (!confirm(`¿Borrar «${m.nombre}»? También desaparecerá de los días en que esté asignado.`)) return;
        if (await this._call("borrar_plato", { plato_id: m.id })) this._editing = null;
        return this._render();
      }
      case "add-cat": {
        const nombre = this._form.categoria.trim();
        if (!nombre) return;
        if (await this._call("crear_categoria", { nombre })) this._form.categoria = "";
        return this._render();
      }
      case "delete-cat": {
        const c = this._data.categorias.find((x) => x.id === Number(id));
        if (confirm(`¿Borrar la categoría «${c.nombre}»?`)) await this._call("borrar_categoria", { categoria_id: c.id });
        return;
      }
    }
  }

  async _saveMeal() {
    const nombre = this._form.nombre.trim();
    if (!nombre) {
      this._error = "El plato necesita un nombre.";
      return this._render();
    }
    const names = new Map(this._data.ingredientes.map((i) => [i.nombre.toLowerCase(), i.id]));
    const wanted = parseIngredientLines(this._form.ingredientes);
    const entries = [];
    for (const { nombre: n, spec } of wanted) {
      let id = names.get(n.toLowerCase());
      if (id == null) {
        // An ingredient the API does not know yet: create it first, then use its id.
        const made = await this._call("crear_ingrediente", { nombre: n });
        if (!made) return;
        id = made.ingrediente_id;
        names.set(n.toLowerCase(), id);
      }
      entries.push({ ingredient_id: id, spec });
    }
    const body = { nombre, categorias: this._form.categorias, ingredientes: entries, pasos: parseStepLines(this._form.pasos) };
    const ok =
      this._editing === "new"
        ? await this._call("crear_plato", body)
        : await this._call("editar_plato", { plato_id: this._editing, ...body });
    if (ok) this._editing = null;
    this._render();
  }

  // Rendering ------------------------------------------------------------------------------------------------

  _render({ keepFocus } = {}) {
    if (!this._config) return;
    const data = this._data;
    const body = !data
      ? `<div class="banner error">No encuentro <code>${esc(this._config.entity)}</code>. Revisa que la integración HomeAPI esté añadida.</div>`
      : this._screen === "menu"
        ? this._renderMenu(data)
        : this._screen === "platos"
          ? this._renderMeals(data)
          : this._renderCategories(data);
    const tab = (s, label) =>
      `<button data-a="tab" data-screen="${s}" role="tab" aria-selected="${this._screen === s}">${label}</button>`;
    this.shadowRoot.innerHTML = `<style>${STYLE}</style><ha-card>
      <div class="head"><h2>${esc(this._config.title)}</h2>
        <div class="tabs" role="tablist">${tab("menu", "Menú")}${tab("platos", "Platos")}${tab("categorias", "Categorías")}</div></div>
      ${this._error ? `<div class="banner error" role="alert">${esc(this._error)}</div>` : ""}
      <div class="wrap">${body}</div></ha-card>`;
    if (keepFocus) {
      const input = this.shadowRoot.querySelector(`[data-f="${keepFocus}"]`);
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    }
  }

  _slotButton(day, key, label) {
    const meal = day[key];
    return `<button class="slot ${meal ? "filled" : ""}" data-a="slot" data-fecha="${day.fecha}" data-momento="${key}"
      ${this._busy ? "disabled" : ""}><small>${label}</small>${meal ? esc(meal.nombre) : "+ Añadir"}</button>`;
  }

  _renderMenu(data) {
    if (this._picker) return this._renderPicker(data);
    // One block per week, each with its own name, date range and summary, so it is clear where a week ends.
    return weeksOf(data.dias)
      .map((week, i) => {
        const stats = weekStats(week, data.hoy);
        const tone = stats.asignadas === stats.total ? "ok" : stats.dias_vacios.length ? "warn" : "";
        const days = week
          .map((d) => {
            const p = dayParts(d.fecha);
            const cls = [d.fecha === data.hoy ? "today" : "", d.fecha < data.hoy ? "past" : ""].join(" ");
            return `<div class="day ${cls}">
              <div class="when"><span>${p.weekday}</span><span>${p.day} ${p.month}</span></div>
              ${this._slotButton(d, "comida", "Comida")}${this._slotButton(d, "cena", "Cena")}</div>`;
          })
          .join("");
        return `<section class="week-block">
          <div class="week-head"><span class="week-name">${esc(weekName(i))}</span>
            <span class="week-range">${esc(weekRange(week))}</span>
            <span class="summary ${tone}">${esc(weekSummaryText(stats))}</span></div>
          <div class="week">${days}</div></section>`;
      })
      .join("");
  }

  _renderPicker(data) {
    const { fecha, momento } = this._picker;
    const p = dayParts(fecha);
    const day = data.dias.find((d) => d.fecha === fecha);
    const meals = filterMeals(data.platos, this._form.q, this._form.cat);
    const chips = data.categorias
      .map((c) => `<button class="chip" data-a="cat-filter" data-cat="${c.id}" aria-pressed="${this._form.cat === c.id}">${esc(c.nombre)}</button>`)
      .join("");
    const rows = meals
      .map(
        (m) => `<div class="item"><span class="name">${esc(m.nombre)}</span>
          <button class="btn" data-a="pick" data-id="${m.id}" ${this._busy ? "disabled" : ""}>Asignar</button></div>`,
      )
      .join("");
    return `<p class="panel-title">${SLOT_LABEL[momento]} · ${p.weekday} ${p.day} ${p.month}</p>
      <div class="row"><input type="text" data-f="q" placeholder="Buscar plato o ingrediente" value="${esc(this._form.q)}" autofocus />
        ${day?.[momento] ? `<button class="btn ghost" data-a="clear">Quitar «${esc(day[momento].nombre)}»</button>` : ""}
        <button class="btn ghost" data-a="close">Cancelar</button></div>
      <div class="chips">${chips}</div>
      <div class="list">${rows || `<div class="empty">Ningún plato coincide.</div>`}</div>`;
  }

  _renderMeals(data) {
    if (this._editing != null) return this._renderMealForm(data);
    const meals = filterMeals(data.platos, this._form.q, this._form.cat);
    const catName = new Map(data.categorias.map((c) => [c.id, c.nombre]));
    const chips = data.categorias
      .map((c) => `<button class="chip" data-a="cat-filter" data-cat="${c.id}" aria-pressed="${this._form.cat === c.id}">${esc(c.nombre)}</button>`)
      .join("");
    const rows = meals
      .map(
        (m) => `<div class="item"><span class="name">${esc(m.nombre)}
            <div class="meta">${esc(m.categorias.map((c) => catName.get(c)).filter(Boolean).join(" · ") || "Sin categoría")}</div></span>
          <button class="btn ghost" data-a="edit-meal" data-id="${m.id}">Editar</button></div>`,
      )
      .join("");
    return `<div class="row"><input type="text" data-f="q" placeholder="Buscar plato o ingrediente" value="${esc(this._form.q)}" />
        <button class="btn" data-a="new-meal">+ Nuevo plato</button></div>
      <div class="chips">${chips}</div>
      <div class="list">${rows || `<div class="empty">No hay platos.</div>`}</div>`;
  }

  _renderMealForm(data) {
    const isNew = this._editing === "new";
    const chips = data.categorias
      .map((c) => `<button class="chip" data-a="toggle-cat" data-cat="${c.id}" aria-pressed="${this._form.categorias.includes(c.id)}">${esc(c.nombre)}</button>`)
      .join("");
    return `<p class="panel-title">${isNew ? "Nuevo plato" : "Editar plato"}</p>
      <label for="nombre">Nombre</label>
      <input id="nombre" type="text" data-f="nombre" value="${esc(this._form.nombre)}" />
      <label>Categorías</label><div class="chips">${chips || '<span class="meta">Crea categorías en su pestaña.</span>'}</div>
      <label for="ing">Ingredientes (uno por línea, «Nombre: cantidad»)</label>
      <textarea id="ing" data-f="ingredientes">${esc(this._form.ingredientes)}</textarea>
      <label for="pasos">Pasos (uno por línea)</label>
      <textarea id="pasos" data-f="pasos">${esc(this._form.pasos)}</textarea>
      <div class="row" style="margin-top:12px">
        <button class="btn" data-a="save-meal" ${this._busy ? "disabled" : ""}>Guardar</button>
        <button class="btn ghost" data-a="close">Cancelar</button>
        ${isNew ? "" : `<button class="btn danger" data-a="delete-meal" data-id="${this._editing}">Borrar</button>`}</div>`;
  }

  _renderCategories(data) {
    const rows = data.categorias
      .map(
        (c) => `<div class="item"><span class="name">${esc(c.nombre)}</span>
          <button class="btn danger" data-a="delete-cat" data-id="${c.id}" ${this._busy ? "disabled" : ""}>Borrar</button></div>`,
      )
      .join("");
    return `<div class="row"><input type="text" data-f="categoria" placeholder="Nueva categoría" value="${esc(this._form.categoria)}" />
        <button class="btn" data-a="add-cat" ${this._busy ? "disabled" : ""}>Añadir</button></div>
      <div class="list">${rows || `<div class="empty">No hay categorías.</div>`}</div>`;
  }
}

customElements.define("homeapi-card", HomeApiCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "homeapi-card", name: "HomeAPI", description: "Menú semanal: asigna comidas y cenas, y gestiona platos y categorías." });
