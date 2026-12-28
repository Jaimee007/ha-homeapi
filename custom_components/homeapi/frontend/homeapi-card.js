// homeapi-card: Lovelace card for the weekly meal menu and the Bring! shopping lists.
//
// Three sheets of paper on a tablecloth, one visible at a time: the menu of the week, the shopping list as a till receipt,
// and the dishes (with their ingredients, categories and pictures). It reads the attributes of `sensor.homeapi_datos` and
// changes things only through the homeapi.* services and Home Assistant's own todo.* services.
//
// Every change shows at once and is sent in the background, one after another: `_over` (menu slots) and `_patch` (shopping
// items) hold what has been done here and not yet confirmed. When a change fails it is dropped and the error is shown.
//
// Install: nothing to copy. The integration serves this folder itself. Add it to a dashboard with
//   type: custom:homeapi-card

// Sibling modules are imported with this module's own query string (the integration serves
// `homeapi-card.js?v=<version>`), so a release never mixes a new card with a cached helper.
const V = new URL(import.meta.url).search;
const IMAGES_URL = "/local/homeapi/items";
const {
  AISLES, aisleOf, byAisle, dayName, dayParts, dropPlan, edgeScrollSpeed, esc, filterIngredients, filterMeals, ingredientUsage, isDrag, lastPlanned,
  parseStepLines, sameName, shoppingNeeds, suggestWeek, weekName, weekRange, weekStats, weeksOf,
} = await import(`./homeapi-layout.js${V}`);
const { FONTS, STYLE } = await import(`./homeapi-style.js${V}`);

const ENTITY = "sensor.homeapi_datos";
const CALENDAR = "calendar.homeapi_menu";
const SLOTS = ["comida", "cena"];
const LONG_PRESS_MS = 500;
const AISLE_COLORS = {
  fruta: "#2f7a46", carne: "#a92f3d", pescado: "#17639c", frio: "#2b74a8", pan: "#7a4a94", despensa: "#a8570f", bebidas: "#8c4a2a", hogar: "#5d5f8a", higiene: "#5d5f8a",
};

/** Picture file -> true when it is a white line drawing (all of Bring!'s are). Looked at once per file. */
const isLineArt = new Map();
function looksLikeLineArt(img) {
  const c = document.createElement("canvas");
  c.width = c.height = 24;
  const g = c.getContext("2d", { willReadFrequently: true });
  g.drawImage(img, 0, 0, 24, 24);
  const px = g.getImageData(0, 0, 24, 24).data;
  let seen = 0;
  let white = 0;
  for (let i = 0; i < px.length; i += 4) {
    if (px[i + 3] < 60) continue;
    seen++;
    if (Math.min(px[i], px[i + 1], px[i + 2]) > 170) white++;
  }
  // Some drawings carry a grey shadow, hence "most of it". A full white square is not a drawing.
  return white > seen * 0.6 && seen < 24 * 24 * 0.9;
}

const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const slotKey = (s) => `${s.fecha}|${s.momento}`;

class HomeApiCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: "open" });
    this._screen = "menu"; // "menu" | "compra" | "platos"
    this._sub = "platos"; // inside "platos": "platos" | "ingredientes" | "categorias"
    this._week = 0;
    this._showPast = false;
    this._sheet = null; // what the bottom sheet shows: { k: "slot" | "dish" | "form" | "needs" | "item" | "image", ... }
    this._form = {}; // text typed in any field, by its data-f
    this._cat = null; // category filter
    this._ings = []; // ingredients of the dish being edited: [{ id | null (new), nombre, spec }]
    this._error = "";
    this._stamp = "";
    this._queue = Promise.resolve(); // changes are sent one at a time, in order
    this._over = new Map(); // "fecha|momento" -> { meal, done }: a slot changed here, until the sensor says the same
    this._lists = new Map(); // todo entity -> { items, loaded, error, unsub }
    this._list = null; // the shopping list on screen
    this._patch = new Map(); // "entity|uid" -> { ...changed fields, removed?, added?, done }
    this._cart = new Map(); // "entity|uid" -> the item as it was when ticked off here (stays on the receipt, struck through)
    this._imgs = new Map(); // product or dish name -> picture file ("" when it has none), asked once per name
    this._imgAll = []; // every picture available, for the picker
    this._last = {}; // dish name -> last day it was planned
    this._moving = null; // "move mode": the slot waiting for a destination
    this._drag = null;
    this._noClick = false;
    this._dirty = false; // a render was skipped during a drag

    this.shadowRoot.innerHTML = `<style>${STYLE}</style><div class="cloth"><div class="in"></div></div>
      <dialog aria-label="Panel"><div class="sheet"></div></dialog><div class="toast" popover="manual" role="status"></div>`;
    const root = this.shadowRoot;
    this._app = root.querySelector(".in");
    this._dialog = root.querySelector("dialog");
    this._sheetEl = root.querySelector(".sheet");
    this._toastEl = root.querySelector(".toast");
    root.addEventListener("click", (e) => this._onClick(e));
    root.addEventListener("input", (e) => this._onInput(e));
    root.addEventListener("submit", (e) => { e.preventDefault(); this._act(e.target.dataset.submit, e.target.dataset); });
    root.addEventListener("pointerdown", (e) => { this._dragStart(e); this._pressStart(e); });
    root.addEventListener("contextmenu", (e) => { if (e.target.closest(".line, .grip")) e.preventDefault(); });
    this._dialog.addEventListener("close", () => { this._sheet = null; this._cat = null; });
    // `load` and `error` do not bubble: listen in the capture phase.
    root.addEventListener("load", (e) => this._onPicture(e.target, true), true);
    root.addEventListener("error", (e) => this._onPicture(e.target, false), true);
    // The dashboard's swipe-between-views plugin (swipe_nav) listens to touchstart/touchmove on an element above
    // the cards, in the capture phase, and ignores a gesture whose touchstart it never saw. A capture listener on
    // window runs before that one, so a touch that starts on a drag handle, or on the bottom sheet, can be hidden from it,
    // and only that touch: swiping anywhere else on the card still changes view. Pointer events are separate events, so the
    // drag itself is not affected.
    this._shield = (e) => {
      if (e.composedPath().some((n) => n === this._dialog || (n.classList?.contains?.("grip") && n.getRootNode() === root))) e.stopPropagation();
    };
  }

  connectedCallback() {
    window.addEventListener("touchstart", this._shield, { capture: true, passive: true });
    if (!document.getElementById("homeapi-fonts")) {
      const style = document.createElement("style");
      style.id = "homeapi-fonts";
      style.textContent = FONTS(new URL("./fonts", import.meta.url).href);
      document.head.appendChild(style);
    }
    if (this._hass) this._subscribe();
  }

  disconnectedCallback() {
    window.removeEventListener("touchstart", this._shield, { capture: true });
    cancelAnimationFrame(this._scrollRaf);
    for (const l of this._lists.values()) l.unsub?.then((off) => off?.()).catch(() => {});
    this._lists.clear();
  }

  setConfig(config) {
    this._config = { title: "Menú de la semana", entity: ENTITY, calendar: CALENDAR, bring_entity: "", ...config };
    this._render();
  }

  getCardSize() {
    return 12;
  }

  static getStubConfig() {
    return { type: "custom:homeapi-card" };
  }

  set hass(hass) {
    const first = !this._hass;
    this._hass = hass;
    this.classList.toggle("claro", hass.themes?.darkMode === false);
    if (first) this._loadLast();
    if (this.isConnected) this._subscribe();
    // Render only when the data changed, not on every state tick of the house.
    const stamp = hass.states[this._config?.entity ?? ENTITY]?.last_updated ?? "missing";
    if (stamp === this._stamp) return;
    this._stamp = stamp;
    for (const [k, o] of this._over) if (o.done) this._over.delete(k);
    this._loadImages(this._data?.platos.map((p) => p.nombre) ?? []);
    this._render();
  }

  // Data -----------------------------------------------------------------------------------------------------

  get _data() {
    return this._hass?.states[this._config?.entity ?? ENTITY]?.attributes ?? null;
  }

  /** The grid with the changes made here that the sensor does not show yet. */
  get _dias() {
    return this._data.dias.map((d) => {
      const out = { ...d };
      for (const m of SLOTS) if (this._over.has(`${d.fecha}|${m}`)) out[m] = this._over.get(`${d.fecha}|${m}`).meal;
      return out;
    });
  }

  _meal(slot) {
    return this._dias.find((d) => d.fecha === slot.fecha)?.[slot.momento] ?? null;
  }

  _dish(id) {
    return this._data.platos.find((p) => p.id === Number(id));
  }

  /** The Bring! lists: the configured one first, then the other lists of the same integration. */
  get _entities() {
    const main = this._config?.bring_entity;
    if (!main) return [];
    const all = Object.values(this._hass.entities ?? {});
    const platform = all.find((e) => e.entity_id === main)?.platform;
    const others = platform ? all.filter((e) => e.platform === platform && e.entity_id.startsWith("todo.") && e.entity_id !== main && !e.hidden) : [];
    return [main, ...others.map((e) => e.entity_id)].filter((e) => this._hass.states[e]);
  }

  /** "Divertilista de la compra" -> "Divertilista", unless two lists would end up with the same name. */
  _listName(entity) {
    const full = (e) => this._hass.states[e]?.attributes.friendly_name ?? e;
    const short = (e) => full(e).split(" ")[0];
    return this._entities.filter((e) => short(e) === short(entity)).length > 1 ? full(entity) : short(entity);
  }

  /** Follow every list: Home Assistant sends the items now and again each time one changes, here or in the Bring! app. */
  _subscribe() {
    const entities = this._entities;
    if (!entities.includes(this._list)) this._list = entities[0] ?? null;
    for (const entity of entities) {
      if (this._lists.has(entity)) continue;
      const list = { items: [], loaded: false, error: "", unsub: null };
      this._lists.set(entity, list);
      list.unsub = this._hass.connection.subscribeMessage((msg) => this._onItems(entity, msg.items ?? []), { type: "todo/item/subscribe", entity_id: entity });
      list.unsub.catch((err) => {
        list.error = err?.message || "No he podido leer la lista.";
        this._render();
      });
    }
  }

  _onItems(entity, items) {
    const list = this._lists.get(entity);
    if (!list) return;
    Object.assign(list, { items, loaded: true, error: "" });
    for (const [k, p] of this._patch) {
      if (!k.startsWith(`${entity}|`)) continue;
      // The list can arrive before the answer to "add": the new item is already in it, do not show it twice.
      const arrived = p.added && items.some((i) => i.status === "needs_action" && sameName(i.summary, p.summary));
      if (p.done || arrived) this._patch.delete(k);
    }
    // Something ticked off here that is on the list again (put back from another phone) is no longer in the trolley.
    for (const it of items) if (it.status === "needs_action" && !this._patch.has(`${entity}|${it.uid}`)) this._cart.delete(`${entity}|${it.uid}`);
    this._loadImages(items.map((i) => i.summary));
    this._render();
  }

  /** The items of a list as they are after the changes made here. */
  _items(entity) {
    const out = [];
    for (const it of this._lists.get(entity)?.items ?? []) {
      const p = this._patch.get(`${entity}|${it.uid}`);
      if (!p?.removed) out.push(p ? { ...it, ...p } : it);
    }
    for (const [k, p] of this._patch) if (p.added && k.startsWith(`${entity}|`)) out.push(p);
    return out;
  }

  /** What the receipt shows: what is left to buy, plus what has been ticked off here since the last "Terminar compra". */
  _ticket(entity) {
    return this._items(entity)
      .filter((i) => i.status === "needs_action" || this._cart.has(`${entity}|${i.uid}`))
      .sort((a, b) => a.summary.localeCompare(b.summary, "es"));
  }

  _needs() {
    return shoppingNeeds(this._dias, this._data.hoy, this._data.platos, this._entities.flatMap((e) => this._items(e)));
  }

  /** Ask the integration for the pictures of the names not seen yet (a failure just leaves them without picture). */
  async _loadImages(names) {
    const ask = [...new Set(names)].filter((n) => !this._imgs.has(n));
    if (!ask.length) return;
    for (const n of ask) this._imgs.set(n, "");
    try {
      const res = await this._hass.callService("homeapi", "imagenes_para", { nombres: ask }, undefined, false, true);
      const found = res?.response?.imagenes ?? {};
      for (const n of ask) this._imgs.set(n, found[n] || "");
      this._render();
    } catch (_err) {
      for (const n of ask) this._imgs.delete(n); // ask again with the next change
    }
  }

  /** When each dish was last planned, from the menu calendar. Only used to sort the suggestions: a failure is ignored. */
  async _loadLast() {
    const day = 86400000;
    const iso = (t) => encodeURIComponent(new Date(t).toISOString());
    try {
      const events = await this._hass.callApi("GET", `calendars/${this._config.calendar}?start=${iso(Date.now() - 90 * day)}&end=${iso(Date.now())}`);
      this._last = lastPlanned(events, this._data?.hoy ?? new Date().toISOString().slice(0, 10));
    } catch (_err) {
      this._last = {};
    }
  }

  // Changes --------------------------------------------------------------------------------------------------

  /** Send a change after the ones already on their way. Returns its response, or null (and says why) when it fails. */
  _send(domain, service, data, target) {
    const run = this._queue.then(async () => {
      try {
        const answers = domain === "homeapi"; // hass.callService(domain, service, data, target, notifyOnError, returnResponse)
        const res = await this._hass.callService(domain, service, data, target, false, answers);
        return res?.response ?? {};
      } catch (err) {
        this._toast(err?.message || "No he podido hacer el cambio. Revisa antes de repetirlo.", null, true);
        return null;
      }
    });
    this._queue = run;
    return run;
  }

  /** Show `meal` in `slot` until `sent` finishes and the sensor says the same. */
  _overlay(slot, meal, sent) {
    const mark = { meal, done: false };
    this._over.set(slotKey(slot), mark);
    this._settle(this._over, slotKey(slot), mark, sent);
  }

  /** The same for a change to a shopping item. */
  _patchItem(entity, uid, change, sent) {
    const key = `${entity}|${uid}`;
    const mark = { ...this._patch.get(key), ...change, done: false };
    this._patch.set(key, mark);
    this._settle(this._patch, key, mark, sent);
  }

  async _settle(map, key, mark, sent) {
    const ok = await sent;
    if (map.get(key) !== mark) return; // changed again since: the later change is in charge
    if (ok) {
      mark.done = true; // dropped when the new data arrives; the timer covers a change that leaves the data as it was
      setTimeout(() => { if (map.get(key) === mark) { map.delete(key); this._render(); } }, 3000);
    } else {
      map.delete(key);
      if (map === this._patch) this._cart.delete(key);
      this._render();
    }
  }

  /** Put dishes in slots ([{ fecha, momento, meal | null }]) and offer to undo it. */
  _assign(changes, text) {
    const before = changes.map((c) => ({ fecha: c.fecha, momento: c.momento, meal: this._meal(c) }));
    for (const { fecha, momento, meal } of changes) {
      const sent = meal ? this._send("homeapi", "asignar_plato", { fecha, momento, plato_id: meal.id }) : this._send("homeapi", "quitar_plato", { fecha, momento });
      this._overlay({ fecha, momento }, meal && { id: meal.id, nombre: meal.nombre }, sent);
    }
    this._render();
    if (text) this._toast(text, () => this._assign(before));
  }

  _move(src, dst, undo = true) {
    const plan = dropPlan(this._dias, src, dst);
    if (!plan) return this._render();
    const sent = this._send("homeapi", "mover_plato", { fecha: src.fecha, momento: src.momento, fecha_destino: dst.fecha, momento_destino: dst.momento });
    this._overlay(dst, plan.moving, sent);
    this._overlay(src, plan.target, sent);
    this._render();
    if (undo) this._toast(plan.kind === "swap" ? "Platos intercambiados" : "Plato movido", () => this._move(dst, src, false));
  }

  _addItems(entity, items, text) {
    for (const { summary, description } of items) {
      const uid = `nuevo-${summary}-${Math.random()}`;
      const data = description ? { item: summary, description } : { item: summary };
      this._patchItem(entity, uid, { added: true, uid, summary, description, status: "needs_action" }, this._send("todo", "add_item", data, { entity_id: entity }));
    }
    this._loadImages(items.map((i) => i.summary));
    this._render();
    this._toast(text);
  }

  _tick(uid) {
    const entity = this._list;
    const item = this._items(entity).find((i) => i.uid === uid);
    if (!item || item.added) return; // still being added: it has no id in Bring! yet
    const key = `${entity}|${uid}`;
    const status = item.status === "needs_action" ? "completed" : "needs_action";
    if (status === "completed") this._cart.set(key, item);
    else this._cart.delete(key);
    this._patchItem(entity, uid, { status }, this._send("todo", "update_item", { item: uid, status }, { entity_id: entity }));
    this._render();
  }

  /** A call whose result is needed before going on (creating things, saving a form). */
  async _call(service, data) {
    this._busy = true;
    this._renderSheet();
    const res = await this._send("homeapi", service, data);
    this._busy = false;
    return res;
  }

  _toast(text, undo = null, bad = false) {
    clearTimeout(this._toastTimer);
    const el = this._toastEl;
    this._undo = undo;
    el.innerHTML = `<span>${esc(text)}</span>${undo ? '<button data-a="undo">Deshacer</button>' : ""}`;
    el.classList.toggle("bad", bad);
    if (!el.isConnected) return;
    if (el.matches(":popover-open")) el.hidePopover(); // shown again so that it stays above a sheet opened later
    el.showPopover();
    this._toastTimer = setTimeout(() => this._hideToast(), bad ? 8000 : 5000);
  }

  _hideToast() {
    if (this._toastEl.isConnected && this._toastEl.matches(":popover-open")) this._toastEl.hidePopover();
  }

  // Dragging a dish ------------------------------------------------------------------------------------------
  // A mouse drags a filled slot from anywhere on it (after 8 px of movement, so a click still opens the sheet).
  // A finger drags from the handle on the right of the slot (.grip): the handle has touch-action: none, so the
  // browser does not scroll while it is held, and swipe_nav is kept from seeing the touch (see _shield). The
  // rest of the slot still scrolls the page and still opens the sheet. Near the top or bottom edge the page
  // scrolls by itself. "Mover" in the sheet is the fallback for both, and the way to reach the other week.

  _slotAt(x, y) {
    const el = this.shadowRoot.elementFromPoint(x, y)?.closest?.(".slot");
    return el ? { fecha: el.dataset.fecha, momento: el.dataset.momento, el } : null;
  }

  _markDropTarget(x, y) {
    this._app.querySelectorAll(".drop-move, .drop-swap").forEach((n) => n.classList.remove("drop-move", "drop-swap"));
    const over = x == null ? null : this._slotAt(x, y);
    const plan = over && dropPlan(this._dias, this._drag.src, over);
    if (plan) over.el.classList.add(plan.kind === "swap" ? "drop-swap" : "drop-move");
  }

  /** The element that scrolls the dashboard: the first scrollable ancestor, crossing shadow roots. */
  _findScroller() {
    let n = this;
    while (n) {
      if (n instanceof Element) {
        const oy = getComputedStyle(n).overflowY;
        if ((oy === "auto" || oy === "scroll") && n.scrollHeight > n.clientHeight + 1) return n;
      }
      n = n.parentElement || n.getRootNode?.().host || null;
    }
    return document.scrollingElement;
  }

  _dragStart(e) {
    if (this._moving || this._drag) return;
    if (!e.target.closest?.(".grip") && !(e.pointerType === "mouse" && e.button === 0)) return;
    const el = e.target.closest?.(".slot.filled");
    if (!el) return;
    const scroller = this._findScroller();
    const box = scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect();
    this._drag = { src: { fecha: el.dataset.fecha, momento: el.dataset.momento }, el, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY,
      x: e.clientX, y: e.clientY, active: false, ghost: null, scroller, top: Math.max(0, box.top), bottom: Math.min(innerHeight, box.bottom) };
    const move = (ev) => this._dragMove(ev);
    const up = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
      this._dragEnd(ev);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
  }

  _dragMove(ev) {
    const d = this._drag;
    if (!d || ev.pointerId !== d.pointerId) return;
    d.x = ev.clientX;
    d.y = ev.clientY;
    if (!d.active) {
      if (!isDrag(d.x - d.x0, d.y - d.y0)) return;
      d.active = true;
      d.el.classList.add("dragging");
      d.ghost = document.createElement("div");
      d.ghost.className = "ghost";
      d.ghost.textContent = this._meal(d.src)?.nombre ?? "";
      this.shadowRoot.appendChild(d.ghost);
      this._scrollRaf = requestAnimationFrame(() => this._autoScroll());
    }
    d.ghost.style.left = `${d.x}px`;
    d.ghost.style.top = `${d.y}px`;
    this._markDropTarget(d.x, d.y);
  }

  _autoScroll() {
    const d = this._drag;
    if (!d?.active) return;
    const dy = edgeScrollSpeed(d.y, d.top, d.bottom);
    if (dy) {
      d.scroller.scrollTop += dy;
      this._markDropTarget(d.x, d.y); // the slot under the finger changed although the finger did not move
    }
    this._scrollRaf = requestAnimationFrame(() => this._autoScroll());
  }

  _dragEnd(ev) {
    const d = this._drag;
    if (!d.active) {
      this._drag = null; // a plain click or tap: the click handler opens the sheet
      return;
    }
    cancelAnimationFrame(this._scrollRaf);
    this._swallowClick();
    d.ghost.remove();
    d.el.classList.remove("dragging");
    this._markDropTarget(null);
    const dst = ev.type === "pointercancel" ? null : this._slotAt(ev.clientX, ev.clientY);
    this._drag = null;
    if (dst && dropPlan(this._dias, d.src, dst)) this._move(d.src, dst);
    else if (this._dirty) this._render(); // an update that arrived during the drag
  }

  /** The click that follows a drag or a long press must not count as a tap. */
  _swallowClick() {
    this._noClick = true;
    setTimeout(() => (this._noClick = false), 60);
  }

  /** Holding a line of the receipt opens it for editing. */
  _pressStart(e) {
    const el = e.target.closest?.(".line");
    if (!el || e.button) return;
    let fired = false;
    const timer = setTimeout(() => {
      fired = true;
      this._openItem(el.dataset.uid);
    }, LONG_PRESS_MS);
    const move = (ev) => { if (isDrag(ev.clientX - e.clientX, ev.clientY - e.clientY, 10)) end(); };
    const end = () => {
      clearTimeout(timer);
      if (fired) this._swallowClick();
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  }

  // Events ---------------------------------------------------------------------------------------------------

  _onPicture(img, ok) {
    if (img?.tagName !== "IMG") return;
    if (!ok) { // not on disk: show the initial instead
      const span = document.createElement("span");
      span.textContent = img.dataset.i;
      return img.replaceWith(span);
    }
    const file = img.dataset.file;
    if (!isLineArt.has(file)) isLineArt.set(file, looksLikeLineArt(img));
    img.classList.add("seen");
    img.classList.toggle("ink", isLineArt.get(file));
  }

  _onInput(e) {
    const { f, spec } = e.target.dataset;
    if (spec !== undefined) {
      const row = this._ings[Number(spec)];
      if (row) row.spec = e.target.value;
      return;
    }
    if (!f) return;
    this._form[f] = e.target.value;
    // A search narrows a list: swap only the regions marked data-live, never the text box (rebuilding it loses its focus,
    // which closes the keyboard on a phone).
    if (e.target.dataset.search === undefined) return;
    const host = this._sheet ? this._sheetEl : this._app;
    const fresh = document.createElement("template");
    fresh.innerHTML = this._sheet ? this._composeSheet() : this._compose();
    for (const old of host.querySelectorAll("[data-live]")) {
      const next = fresh.content.querySelector(`[data-live="${old.dataset.live}"]`);
      if (next) old.innerHTML = next.innerHTML;
    }
  }

  _onClick(e) {
    if (this._noClick) return;
    if (e.target === this._dialog) return this._dialog.close(); // the backdrop
    const el = e.target.closest("[data-a]");
    if (el && !el.disabled) this._act(el.dataset.a, el.dataset);
  }

  _open(sheet) {
    this._sheet = sheet;
    this._renderSheet();
    if (!this._dialog.open) this._dialog.showModal();
    this._dialog.scrollTop = 0;
  }

  _openItem(uid) {
    const item = this._ticket(this._list).find((i) => i.uid === uid);
    if (!item || item.added) return;
    this._form.enombre = item.summary;
    this._form.espec = item.description || "";
    this._open({ k: "item", uid });
  }

  async _act(a, d) {
    if (this._busy) return;
    const close = () => this._dialog.close();
    const text = (f) => (this._form[f] || "").trim();
    switch (a) {
      case "undo": {
        const undo = this._undo;
        this._hideToast();
        return undo?.();
      }
      case "tab":
        this._screen = d.v;
        this._sub = "platos";
        this._cat = null;
        this._form.q = this._form.qi = "";
        this._moving = null;
        return this._render();
      case "sub":
        this._sub = d.v;
        this._form.q = this._form.qi = "";
        this._cat = null;
        return this._render();
      case "week":
        this._week = 1 - this._week;
        return this._render();
      case "past":
        this._showPast = !this._showPast;
        return this._render();
      case "close":
        return close();
      case "back":
        return this._open(this._sheet.back);

      // The menu
      case "slot":
        if (this._moving) {
          const src = this._moving;
          this._moving = null;
          return this._move(src, d);
        }
        this._form.q = "";
        this._cat = null;
        return this._open({ k: "slot", fecha: d.fecha, momento: d.momento });
      case "cancel-move":
        this._moving = null;
        return this._render();
      case "start-move":
        this._moving = { fecha: this._sheet.fecha, momento: this._sheet.momento };
        close();
        return this._render();
      case "pick": {
        const { fecha, momento } = this._sheet;
        const meal = this._dish(d.id);
        close();
        return this._assign([{ fecha, momento, meal }], `${meal.nombre}, en la carta`);
      }
      case "clear": {
        const { fecha, momento } = this._sheet;
        close();
        return this._assign([{ fecha, momento, meal: null }], "Plato quitado");
      }
      case "suggest": {
        const ideas = suggestWeek(weeksOf(this._dias)[this._week], this._dias, this._data.platos, this._last, this._data.hoy);
        if (!ideas.length) return this._toast("No quedan platos sin usar.");
        return this._assign(ideas.map((i) => ({ fecha: i.fecha, momento: i.momento, meal: i.plato })), plural(ideas.length, "hueco relleno", "huecos rellenos"));
      }
      case "cat":
        this._cat = this._cat === Number(d.id) ? null : Number(d.id);
        return this._sheet ? this._renderSheet() : this._render();

      // From the menu to the shopping
      case "needs": {
        const needs = this._needs();
        return this._open({ k: "needs", needs, on: new Set(needs.filter((n) => n.estado === "falta").map((n) => n.nombre)) });
      }
      case "need":
        this._sheet.on.has(d.n) ? this._sheet.on.delete(d.n) : this._sheet.on.add(d.n);
        return this._renderSheet();
      case "needs-send": {
        const { needs, on } = this._sheet;
        const items = needs.filter((n) => n.estado !== "lista" && on.has(n.nombre)).map((n) => ({ summary: n.nombre, description: n.spec }));
        close();
        if (items.length) this._addItems(this._entities[0], items, `${plural(items.length, "ingrediente", "ingredientes")} a ${this._listName(this._entities[0])}`);
        return;
      }

      // The receipt
      case "list":
        this._list = d.id;
        return this._render();
      case "tick":
        return this._tick(d.uid);
      case "todo-add": {
        const summary = text("nuevo");
        if (!summary) return;
        this._form.nuevo = "";
        const known = this._ticket(this._list).find((i) => i.status === "needs_action" && sameName(i.summary, summary));
        if (known) this._toast(`${known.summary} ya está en la lista.`);
        else this._addItems(this._list, [{ summary, description: "" }], `${summary}, en la lista`);
        this._render();
        return this._app.querySelector('[data-f="nuevo"]')?.focus({ preventScroll: true });
      }
      case "todo-end": {
        const n = this._ticket(this._list).filter((i) => i.status !== "needs_action").length;
        for (const k of [...this._cart.keys()]) if (k.startsWith(`${this._list}|`)) this._cart.delete(k);
        this._render();
        return this._toast(`Compra terminada, ${plural(n, "artículo", "artículos")} en el carro`);
      }
      case "todo-save": {
        const summary = text("enombre");
        const description = text("espec");
        const entity = this._list;
        const { uid } = this._sheet;
        const item = this._items(entity).find((i) => i.uid === uid);
        if (!summary) return;
        close();
        if (!item) return;
        const data = { item: uid, description };
        if (summary !== item.summary) data.rename = summary;
        this._loadImages([summary]);
        this._patchItem(entity, uid, { summary, description }, this._send("todo", "update_item", data, { entity_id: entity }));
        return this._render();
      }
      case "todo-remove": {
        const entity = this._list;
        const { uid } = this._sheet;
        const item = this._items(entity).find((i) => i.uid === uid);
        close();
        if (!item) return;
        this._patchItem(entity, uid, { removed: true }, this._send("todo", "remove_item", { item: [uid] }, { entity_id: entity }));
        this._cart.delete(`${entity}|${uid}`);
        this._render();
        return this._toast(`${item.summary}, fuera de la lista`, () => this._addItems(entity, [item], `${item.summary}, en la lista`));
      }

      // Dishes
      case "dish":
        return this._open({ k: "dish", id: Number(d.id), back: this._sheet });
      case "new-meal":
        Object.assign(this._form, { nombre: "", pasos: "", qing: "", cats: new Set() });
        this._ings = [];
        return this._open({ k: "form", id: null });
      case "edit-meal": {
        const m = this._dish(d.id);
        Object.assign(this._form, { nombre: m.nombre, pasos: m.pasos.join("\n"), qing: "", cats: new Set(m.categorias) });
        this._ings = m.ingredientes.map((i) => ({ id: i.id, nombre: i.nombre, spec: i.spec || "" }));
        return this._open({ k: "form", id: m.id });
      }
      case "toggle-cat": {
        const c = Number(d.id);
        this._form.cats.has(c) ? this._form.cats.delete(c) : this._form.cats.add(c);
        return this._renderSheet();
      }
      case "ing-pick":
      case "ing-new": {
        const nombre = a === "ing-new" ? text("qing") : "";
        const known = this._data.ingredientes.find((i) => (a === "ing-pick" ? i.id === Number(d.id) : sameName(i.nombre, nombre)));
        const row = known ? { id: known.id, nombre: known.nombre, spec: "" } : { id: null, nombre, spec: "" };
        if (row.nombre && !this._ings.some((x) => sameName(x.nombre, row.nombre))) this._ings.push(row);
        this._form.qing = "";
        this._renderSheet();
        return this._sheetEl.querySelector('[data-f="qing"]')?.focus();
      }
      case "ing-del":
        this._ings.splice(Number(d.i), 1);
        return this._renderSheet();
      case "save-meal":
        return this._saveMeal();
      case "delete-meal": {
        const m = this._dish(d.id);
        if (!confirm(`¿Borrar «${m.nombre}»? También desaparecerá de los días en que esté asignado.`)) return;
        if (await this._call("borrar_plato", { plato_id: m.id })) close();
        else this._renderSheet();
        return;
      }

      // Categories and ingredients
      case "add-cat": {
        const nombre = text("categoria");
        if (nombre && (await this._call("crear_categoria", { nombre }))) this._form.categoria = "";
        return this._render();
      }
      case "delete-cat": {
        const c = this._data.categorias.find((x) => x.id === Number(d.id));
        if (confirm(`¿Borrar la categoría «${c.nombre}»?`)) await this._call("borrar_categoria", { categoria_id: c.id });
        return this._render();
      }
      case "add-ing": {
        const nombre = text("qi");
        if (!nombre || this._data.ingredientes.some((i) => sameName(i.nombre, nombre))) return;
        if (await this._call("crear_ingrediente", { nombre })) this._form.qi = "";
        return this._render();
      }
      case "ing": {
        const ing = this._data.ingredientes.find((i) => i.id === Number(d.id));
        this._form.renombrar = ing.nombre;
        return this._open({ k: "ing", id: ing.id });
      }
      case "save-ing": {
        const nombre = text("renombrar");
        if (nombre && (await this._call("editar_ingrediente", { ingrediente_id: this._sheet.id, nombre }))) close();
        else this._renderSheet();
        return;
      }
      case "delete-ing": {
        const ing = this._data.ingredientes.find((i) => i.id === this._sheet.id);
        const uses = ingredientUsage(this._data.platos).get(ing.id) || 0;
        const warning = uses ? ` Se quitará de ${plural(uses, "plato", "platos")}.` : "";
        if (!confirm(`¿Borrar el ingrediente «${ing.nombre}»?${warning}`)) return;
        if (await this._call("borrar_ingrediente", { ingrediente_id: ing.id })) close();
        else this._renderSheet();
        return;
      }
      case "download-imgs": {
        this._toast("Descargando imágenes…");
        const res = await this._call("descargar_imagenes", {});
        if (!res) return;
        this._imgs.clear();
        this._loadImages([...this._data.platos.map((p) => p.nombre), ...this._entities.flatMap((e) => this._items(e).map((i) => i.summary))]);
        return this._toast(`Imágenes descargadas: ${res.descargadas}. Asignadas solas a ${plural(res.asignadas, "ingrediente", "ingredientes")}.`);
      }

      // Pictures, of an ingredient (id) or of a shopping item (nombre)
      case "image":
        this._form.qimg = "";
        this._open({ k: "image", id: d.id ? Number(d.id) : null, nombre: d.nombre ?? null, back: this._sheet });
        if (!this._imgAll.length) {
          const res = await this._send("homeapi", "buscar_imagenes", { texto: "" });
          this._imgAll = res?.resultados ?? [];
          if (this._sheet?.k === "image") this._renderSheet();
        }
        return;
      case "image-set": {
        const { id, nombre, back } = this._sheet;
        const ok = nombre != null
          ? await this._call("asignar_imagen_articulo", { nombre, imagen: d.file || "" })
          : await this._call("asignar_imagen", { ingrediente_id: id, imagen: d.file || "" });
        if (ok && nombre != null) {
          this._imgs.delete(nombre); // ask again: a removed choice falls back to the automatic picture
          await this._loadImages([nombre]);
        }
        return ok ? this._open(back) : this._renderSheet();
      }
    }
  }

  async _saveMeal() {
    const nombre = (this._form.nombre || "").trim();
    if (!nombre) return this._toast("El plato necesita un nombre.", null, true);
    const entries = [];
    for (const row of this._ings) {
      if (row.id == null) {
        // An ingredient written as new: create it first, then use its id (kept on the row, so a retry does not repeat it).
        const made = await this._call("crear_ingrediente", { nombre: row.nombre });
        if (!made) return this._renderSheet();
        row.id = made.ingrediente_id;
      }
      entries.push({ ingredient_id: row.id, spec: row.spec.trim() });
    }
    const body = { nombre, categorias: [...this._form.cats], ingredientes: entries, pasos: parseStepLines(this._form.pasos || "") };
    const { id } = this._sheet;
    const ok = id == null ? await this._call("crear_plato", body) : await this._call("editar_plato", { plato_id: id, ...body });
    if (!ok) return this._renderSheet();
    this._dialog.close();
    this._toast(`${nombre}, guardado`);
  }

  // Rendering ------------------------------------------------------------------------------------------------

  /** Redraw the card, keeping the focus and the text of the field being used. */
  _render() {
    if (!this._config || !this._hass) return;
    if (this._drag?.active) { this._dirty = true; return; } // rebuilding now would drop the dish being dragged
    this._dirty = false;
    this._swap(this._app, this._compose());
    // The open sheet shows live data too, except while something is being typed in it.
    if (this._sheet && this._sheet.k !== "form" && !this._sheetEl.contains(this.shadowRoot.activeElement?.closest?.("input, textarea"))) this._renderSheet();
  }

  _renderSheet() {
    if (this._sheet) this._swap(this._sheetEl, this._composeSheet());
  }

  _swap(host, html) {
    const active = host.contains(this.shadowRoot.activeElement) ? this.shadowRoot.activeElement : null;
    const f = active?.dataset.f;
    const range = f ? [active.selectionStart, active.selectionEnd] : null;
    const key = active && !f ? ["a", "uid", "id", "fecha", "momento", "v", "n"].filter((k) => active.dataset[k] !== undefined) : [];
    const selector = f ? `[data-f="${f}"]` : key.map((k) => `[data-${k}="${CSS.escape(active.dataset[k])}"]`).join("");
    host.innerHTML = html;
    if (!selector) return;
    const next = host.querySelector(selector);
    next?.focus({ preventScroll: true });
    if (range) next?.setSelectionRange(...range);
  }

  /** A picture, or the initial of the name. `cls` is "disc" for the coloured circle. */
  _pic(name, file, cls = "", style = "") {
    const initial = esc([...String(name)][0]?.toUpperCase() ?? "?");
    const known = isLineArt.has(file) ? `seen${isLineArt.get(file) ? " ink" : ""}` : "";
    const inner = file ? `<img class="${known}" src="${IMAGES_URL}/${esc(file)}" data-file="${esc(file)}" data-i="${initial}" alt="" loading="lazy">` : initial;
    return `<span class="ic ${cls}" ${style ? `style="${style}"` : ""} aria-hidden="true">${inner}</span>`;
  }

  _ingFile(id) {
    return this._data.ingredientes.find((i) => i.id === id)?.imagen || "";
  }

  /** The picture of a shopping item: the one the integration answers, or that of the ingredient with the same name. */
  _itemFile(name) {
    return this._imgs.get(name) || this._data?.ingredientes.find((i) => sameName(i.nombre, name))?.imagen || "";
  }

  /** The disc of a dish: the picture its own name suggests, or its first ingredient's; the colour is that of its aisle. */
  _dishDisc(m) {
    const file = this._imgs.get(m.nombre) || m.ingredientes.map((i) => this._ingFile(i.id)).find(Boolean) || "";
    const color = file ? AISLE_COLORS[aisleOf(m.nombre, file)] : "";
    return this._pic(m.nombre, file, "disc", color ? `--c:${color}` : "");
  }

  _compose() {
    const data = this._data;
    if (!data) {
      return `<div class="tabs"></div><div class="paper"><h1>${esc(this._config.title)}</h1>
        <p class="msg" role="alert">No encuentro <code>${esc(this._config.entity)}</code>. Revisa que la integración HomeAPI esté añadida.</p></div>`;
    }
    const main = this._entities[0];
    const open = main && this._lists.get(main)?.loaded ? this._items(main).filter((i) => i.status === "needs_action").length : 0;
    const tab = (v, label, n = 0) =>
      `<button data-a="tab" data-v="${v}" role="tab" aria-selected="${this._screen === v}">${label}${n ? `<span class="num">${n}</span>` : ""}</button>`;
    const body = this._screen === "menu" ? this._menu(data) : this._screen === "compra" ? this._shopping() : this._kitchen(data);
    return `<div class="tabs" role="tablist">${tab("menu", "Menú")}${tab("compra", "Ticket", open)}${tab("platos", "Platos")}</div>${body}`;
  }

  _menu(data) {
    const week = weeksOf(this._dias)[this._week] ?? [];
    const past = week.filter((d) => d.fecha < data.hoy);
    const shown = this._showPast ? week : week.filter((d) => d.fecha >= data.hoy);
    const moving = this._moving && this._meal(this._moving);
    if (this._moving && !moving) this._moving = null; // the dish is gone (changed elsewhere): leave move mode
    const slot = (d, momento) => {
      const meal = d[momento];
      const source = moving && this._moving.fecha === d.fecha && this._moving.momento === momento;
      return `<button class="slot ${meal ? "filled" : ""} ${source ? "moving" : ""}" data-a="slot" data-fecha="${d.fecha}" data-momento="${momento}">
        <span class="name">${meal ? esc(meal.nombre) : moving ? "Mover aquí" : "Elegir plato"}</span><small>${momento}</small>${meal ? '<span class="grip" aria-hidden="true"></span>' : ""}</button>`;
    };
    const days = shown
      .map((d, i) => {
        const p = dayParts(d.fecha);
        const today = d.fecha === data.hoy;
        return `<div class="day ${i ? "" : "first"} ${today ? "today" : ""} ${d.fecha < data.hoy ? "past" : ""}">
          <div class="date"><small>${today ? "Hoy" : p.weekday}</small>${p.day}</div><div>${SLOTS.map((m) => slot(d, m)).join("")}</div></div>`;
      })
      .join("");
    const stats = weekStats(week, data.hoy);
    const empty = week.some((d) => d.fecha >= data.hoy && (!d.comida || !d.cena));
    const missing = this._entities.length ? this._needs().filter((n) => n.estado === "falta").length : 0;
    return `<div class="paper"><h1>${esc(this._config.title)}</h1>
      <p class="sub">${esc(weekName(this._week))}, ${esc(weekRange(week))}. ${stats.asignadas} de ${stats.total} comidas.</p>
      <p class="sub" style="margin:0"><button class="link" data-a="week">${this._week ? "Ver esta semana" : "Ver la próxima"}</button>${past.length ? `<button class="link" data-a="past">${this._showPast ? "Ocultar días pasados" : `Días pasados (${past.length})`}</button>` : ""}</p>
      ${moving ? `<div class="moving-bar" role="status"><span>Toca dónde quieres «${esc(moving.nombre)}»</span><button class="link" data-a="cancel-move">Cancelar</button></div>` : ""}
      ${days}
      <div class="btns">${empty ? '<button class="btn" data-a="suggest">Sugerencia del chef</button>' : ""}
        ${missing ? `<button class="btn sec" data-a="needs">Pedir ${plural(missing, "ingrediente", "ingredientes")}</button>` : ""}</div></div>`;
  }

  _shopping() {
    const wrap = (inner) => `<div class="paper ticket"><h2>LISTA DE LA COMPRA</h2>${inner}</div>`;
    const main = this._config.bring_entity;
    if (!main) return wrap(`<hr><p>Añade en Home Assistant la integración oficial «Bring!» y pon su lista en la tarjeta: <code>bring_entity: todo.…</code></p>`);
    if (!this._hass.states[main]) return wrap(`<p class="msg" role="alert">No encuentro <code>${esc(main)}</code>.</p>`);
    const entity = this._list;
    const list = this._lists.get(entity);
    const count = (e) => (this._lists.get(e)?.loaded ? this._items(e).filter((i) => i.status === "needs_action").length : "");
    const tabs = this._entities.length > 1
      ? `<div class="lists" role="tablist">${this._entities.map((e) => `<button data-a="list" data-id="${esc(e)}" role="tab" aria-selected="${e === entity}">${esc(this._listName(e))} ${count(e)}</button>`).join("")}</div>`
      : "";
    if (list?.error) return wrap(`${tabs}<p class="msg" role="alert">${esc(list.error)}</p>`);
    if (!list?.loaded) return wrap(`${tabs}<hr><p class="empty">Imprimiendo…</p>`);
    const items = this._ticket(entity);
    const off = items.filter((i) => i.status !== "needs_action").length;
    const lines = byAisle(items, (n) => this._itemFile(n))
      .map(([aisle, group]) => `<p class="aisle">${AISLES[aisle]}</p>${group
        .map((i) => {
          const done = i.status !== "needs_action";
          return `<button class="line ${done ? "off" : ""}" data-a="tick" data-uid="${esc(i.uid)}" aria-pressed="${done}">
            ${this._pic(i.summary, this._itemFile(i.summary))}<span class="t">${esc(i.summary)}</span><em>${esc(i.description || "")}</em></button>`;
        })
        .join("")}`)
      .join("");
    const recent = [...new Set(list.items.filter((i) => i.status === "completed").map((i) => i.summary).concat(this._data.ingredientes.map((i) => i.nombre)))];
    const bars = 46;
    const missing = this._needs().filter((n) => n.estado === "falta").length;
    return wrap(`${tabs}<hr>${lines || '<p class="empty">Nada pendiente.</p>'}<hr>
      <p class="total"><span>En el carro</span><span>${off} de ${items.length}</span></p>
      ${off ? '<button class="plain" data-a="todo-end">Terminar compra</button>' : ""}
      <form class="add" data-submit="todo-add"><input class="field" type="text" data-f="nuevo" list="hg-recent" placeholder="Añadir artículo" aria-label="Añadir a la lista" value="${esc(this._form.nuevo || "")}" autocomplete="off" enterkeyhint="done">
        <button class="btn">Añadir</button></form>
      <datalist id="hg-recent">${recent.map((n) => `<option value="${esc(n)}"></option>`).join("")}</datalist>
      ${items.length ? '<p class="hint">Mantén pulsado un artículo para editarlo.</p>' : ""}
      ${missing && entity === this._entities[0] ? `<button class="plain" data-a="needs">${missing === 1 ? "Falta 1 ingrediente" : `Faltan ${missing} ingredientes`} del menú</button>` : ""}
      <div class="code" role="img" aria-label="${off} de ${items.length} en el carro">${Array.from({ length: bars }, (_, i) => `<i class="${items.length && i / bars < off / items.length ? "on" : ""}" style="flex:${1 + ((i * 7) % 4)}"></i>`).join("")}</div>`);
  }

  _catChips(data) {
    if (!data.categorias.length) return "";
    return `<div class="chips">${data.categorias.map((c) => `<button class="chip" data-a="cat" data-id="${c.id}" aria-pressed="${this._cat === c.id}">${esc(c.nombre)}</button>`).join("")}</div>`;
  }

  /** Search box, categories and the dishes that match; `action` is what tapping a dish does. */
  _dishSearch(data, action) {
    const rows = filterMeals(data.platos, this._form.q || "", this._cat)
      .map((m) => {
        const when = this._last[m.nombre];
        const p = when && dayParts(when);
        const note = p ? `Última vez el ${p.day} ${p.month}` : m.ingredientes.length ? plural(m.ingredientes.length, "ingrediente", "ingredientes") : "Sin ingredientes";
        return `<button class="rowi" data-a="${action}" data-id="${m.id}">${this._dishDisc(m)}<span class="t"><b>${esc(m.nombre)}</b><small>${note}</small></span></button>`;
      })
      .join("");
    return `<input class="field" type="text" data-f="q" data-search placeholder="Buscar plato o ingrediente" aria-label="Buscar plato o ingrediente" value="${esc(this._form.q || "")}" autocomplete="off">
      ${this._catChips(data)}<div data-live="dishes">${rows || '<p class="empty">Ningún plato coincide.</p>'}</div>`;
  }

  _kitchen(data) {
    if (this._sub === "ingredientes") return this._ingredients(data);
    if (this._sub === "categorias") return this._categories(data);
    return `<div class="paper"><h1>Nuestros platos</h1>
      <div class="btns" style="margin:16px 0"><button class="btn" data-a="new-meal">Nuevo plato</button>
        <button class="btn sec" data-a="sub" data-v="ingredientes">Ingredientes</button><button class="btn sec" data-a="sub" data-v="categorias">Categorías</button></div>
      ${this._dishSearch(data, "dish")}</div>`;
  }

  _ingredients(data) {
    const typed = (this._form.qi || "").trim();
    const exists = data.ingredientes.some((i) => sameName(i.nombre, typed));
    const usage = ingredientUsage(data.platos);
    const rows = filterIngredients(data.ingredientes, typed)
      .map((i) => `<button class="rowi" data-a="ing" data-id="${i.id}">${this._pic(i.nombre, i.imagen)}<span class="t"><b>${esc(i.nombre)}</b>
        <small>${usage.get(i.id) ? `En ${plural(usage.get(i.id), "plato", "platos")}` : "Sin usar"}</small></span></button>`)
      .join("");
    return `<div class="paper"><h1>Ingredientes</h1><p class="sub"><button class="link" data-a="sub" data-v="platos">Volver a los platos</button></p>
      <input class="field" type="text" data-f="qi" data-search placeholder="Buscar o crear ingrediente" aria-label="Buscar o crear ingrediente" value="${esc(this._form.qi || "")}" autocomplete="off">
      <div data-live="ings">${typed && !exists ? `<div class="btns"><button class="btn" data-a="add-ing">Crear «${esc(typed)}»</button></div>` : ""}
      ${rows || '<p class="empty">Ningún ingrediente coincide.</p>'}</div>
      <div class="btns"><button class="btn sec" data-a="download-imgs">Descargar imágenes de Bring!</button></div></div>`;
  }

  _categories(data) {
    const rows = data.categorias
      .map((c) => `<div class="rowi"><span class="t"><b>${esc(c.nombre)}</b><small>${plural(data.platos.filter((p) => p.categorias.includes(c.id)).length, "plato", "platos")}</small></span>
        <button class="link" data-a="delete-cat" data-id="${c.id}">Borrar</button></div>`)
      .join("");
    return `<div class="paper"><h1>Categorías</h1><p class="sub"><button class="link" data-a="sub" data-v="platos">Volver a los platos</button></p>
      <form class="add" data-submit="add-cat"><input class="field" type="text" data-f="categoria" placeholder="Nueva categoría" aria-label="Nueva categoría" value="${esc(this._form.categoria || "")}" autocomplete="off"><button class="btn">Añadir</button></form>
      ${rows || '<p class="empty">No hay categorías.</p>'}</div>`;
  }

  // The bottom sheet -----------------------------------------------------------------------------------------

  _head(title, sub = "") {
    const back = this._sheet.back ? '<button class="link" data-a="back">Volver</button>' : '<button class="link" data-a="close">Cerrar</button>';
    return `<div class="top"><div><h2>${esc(title)}</h2>${sub ? `<p class="hint">${sub}</p>` : ""}</div>${back}</div>`;
  }

  _composeSheet() {
    const data = this._data;
    const off = this._busy ? "disabled" : "";
    const s = this._sheet;
    switch (s.k) {
      case "slot": {
        const meal = this._meal(s);
        const when = `${s.momento === "cena" ? "Cena" : "Comida"} del ${dayName(s.fecha)} ${dayParts(s.fecha).day}`;
        return `${this._head(meal ? meal.nombre : s.momento === "cena" ? "¿Qué cenamos?" : "¿Qué comemos?", when)}
          ${meal ? `<div class="btns" style="margin:0 0 14px"><button class="btn sec" data-a="dish" data-id="${meal.id}">Ver receta</button><button class="btn sec" data-a="start-move">Mover</button><button class="btn sec" data-a="clear">Quitar</button></div>` : ""}
          ${this._dishSearch(data, "pick")}`;
      }
      case "dish": {
        const m = this._dish(s.id);
        if (!m) return this._head("Este plato ya no existe");
        const cats = data.categorias.filter((c) => m.categorias.includes(c.id)).map((c) => c.nombre).join(", ");
        const ings = m.ingredientes
          .map((i) => `<div class="rowi" style="min-height:48px">${this._pic(i.nombre, this._ingFile(i.id))}<span class="t">${esc(i.nombre)}</span><span>${esc(i.spec || "")}</span></div>`)
          .join("");
        return `${this._head(m.nombre, esc(cats))}
          <h3>Ingredientes</h3>${ings || '<p class="hint">Aún no tiene ingredientes. Añádelos para poder pasarlos a la compra.</p>'}
          ${m.pasos.length ? `<h3>Pasos</h3><ol>${m.pasos.map((p) => `<li>${esc(p)}</li>`).join("")}</ol>` : ""}
          <div class="btns"><button class="btn" data-a="edit-meal" data-id="${m.id}">Editar plato</button></div>`;
      }
      case "form":
        return this._mealForm(data, off);
      case "needs": {
        const order = { falta: 0, reciente: 1, lista: 2 };
        const rows = [...s.needs]
          .sort((a, b) => order[a.estado] - order[b.estado])
          .map((n) => {
            const file = data.ingredientes.find((i) => i.nombre === n.nombre)?.imagen;
            const note = n.estado === "lista" ? "Ya está en la lista" : n.estado === "reciente" ? "Comprado hace poco, márcalo si falta" : esc(n.platos.join(", "));
            return `<button class="rowi" data-a="need" data-n="${esc(n.nombre)}" ${n.estado === "lista" ? 'disabled style="opacity:.5"' : `aria-pressed="${s.on.has(n.nombre)}"`}>
              ${this._pic(n.nombre, file)}<span class="t"><b>${esc(n.nombre)}</b>${n.spec ? `, ${esc(n.spec)}` : ""}<small>${note}</small></span>${n.estado === "lista" ? "" : '<i class="tick"></i>'}</button>`;
          })
          .join("");
        const without = [...new Map(this._dias.filter((d) => d.fecha >= data.hoy).flatMap((d) => [d.comida, d.cena]).filter((m) => m && !this._dish(m.id)?.ingredientes.length).map((m) => [m.id, m.nombre])).values()];
        return `${this._head("Del menú a la compra", "Quita lo que ya tengas en casa.")}${rows}
          ${without.length ? `<p class="hint">Sin ingredientes guardados: ${esc(without.join(", "))}.</p>` : ""}
          <div class="foot"><div class="btns" style="margin:0"><button class="btn" data-a="needs-send" ${s.on.size ? "" : "disabled"}>Añadir ${s.on.size} a ${esc(this._listName(this._entities[0]))}</button></div></div>`;
      }
      case "item": {
        const name = this._items(this._list).find((i) => i.uid === s.uid)?.summary ?? this._form.enombre;
        return `${this._head(name)}<form data-submit="todo-save"><label for="enombre">Nombre</label>
          <input class="field" id="enombre" type="text" data-f="enombre" value="${esc(this._form.enombre)}" autocomplete="off">
          <label for="espec">Cantidad o nota</label><input class="field" id="espec" type="text" data-f="espec" value="${esc(this._form.espec)}" autocomplete="off">
          <div class="btns"><button class="btn">Guardar</button><button type="button" class="btn sec" data-a="image" data-nombre="${esc(name)}">Cambiar imagen</button>
            <button type="button" class="btn bad" data-a="todo-remove">Quitar de la lista</button></div></form>`;
      }
      case "ing": {
        const ing = data.ingredientes.find((i) => i.id === s.id);
        if (!ing) return this._head("Este ingrediente ya no existe");
        const used = data.platos.filter((p) => p.ingredientes.some((i) => i.id === ing.id)).map((p) => p.nombre);
        return `${this._head(ing.nombre, used.length ? `En ${esc(used.join(", "))}` : "Sin usar en ningún plato")}
          <form data-submit="save-ing"><label for="renombrar">Nombre</label><input class="field" id="renombrar" type="text" data-f="renombrar" value="${esc(this._form.renombrar)}" autocomplete="off">
          <div class="btns"><button class="btn" ${off}>Guardar</button><button type="button" class="btn sec" data-a="image" data-id="${ing.id}">Cambiar imagen</button>
            <button type="button" class="btn bad" data-a="delete-ing" ${off}>Borrar</button></div></form>`;
      }
      case "image": {
        const ing = s.id != null && data.ingredientes.find((i) => i.id === s.id);
        const name = s.nombre ?? ing?.nombre ?? "";
        const current = s.nombre != null ? this._imgs.get(s.nombre) : ing?.imagen;
        const cells = filterIngredients(this._imgAll, this._form.qimg || "")
          .map((r) => `<button data-a="image-set" data-file="${esc(r.imagen)}" aria-pressed="${r.imagen === current}">${this._pic(r.nombre, r.imagen)}<span>${esc(r.nombre)}</span></button>`)
          .join("");
        return `${this._head(`Imagen de ${name}`)}
          <input class="field" type="text" data-f="qimg" data-search placeholder="Buscar imagen" aria-label="Buscar imagen" value="${esc(this._form.qimg || "")}" autocomplete="off">
          <div class="btns"><button class="btn sec" data-a="image-set" data-file="">${s.nombre != null ? "Elegir automáticamente" : "Sin imagen"}</button></div>
          <div class="imgs" data-live="imgs">${cells || `<p class="hint" style="grid-column:1/-1">${this._imgAll.length ? "Ninguna imagen coincide." : "Aún no hay imágenes. Descárgalas desde Platos, Ingredientes."}</p>`}</div>`;
      }
    }
    return "";
  }

  _mealForm(data, off) {
    const f = this._form;
    const q = (f.qing || "").trim();
    const cats = data.categorias.map((c) => `<button type="button" class="chip" data-a="toggle-cat" data-id="${c.id}" aria-pressed="${f.cats.has(c.id)}">${esc(c.nombre)}</button>`).join("");
    const chosen = this._ings
      .map((r, i) => `<div class="rowi">${this._pic(r.nombre, this._ingFile(r.id))}<span class="t">${esc(r.nombre)}${r.id == null ? "<small>Nuevo</small>" : ""}</span>
        <input class="field q" type="text" data-spec="${i}" value="${esc(r.spec)}" placeholder="Cantidad" aria-label="Cantidad de ${esc(r.nombre)}" autocomplete="off">
        <button type="button" class="link" data-a="ing-del" data-i="${i}" aria-label="Quitar ${esc(r.nombre)}">Quitar</button></div>`)
      .join("");
    const free = filterIngredients(data.ingredientes, q).filter((i) => !this._ings.some((r) => sameName(r.nombre, i.nombre)));
    const exact = data.ingredientes.concat(this._ings).some((i) => sameName(i.nombre, q));
    const chips = free.slice(0, 12).map((i) => `<button type="button" class="chip" data-a="ing-pick" data-id="${i.id}">${esc(i.nombre)}</button>`).join("");
    return `${this._head(this._sheet.id == null ? "Nuevo plato" : "Editar plato")}
      <label for="nombre" style="margin-top:0">Nombre</label><input class="field" id="nombre" type="text" data-f="nombre" value="${esc(f.nombre)}" autocomplete="off">
      ${cats ? `<label>Categorías</label><div class="chips" style="margin-top:0">${cats}</div>` : ""}
      <label for="qing">Ingredientes</label>${chosen}
      <form data-submit="ing-new"><input class="field" id="qing" type="text" data-f="qing" data-search placeholder="Buscar o escribir uno nuevo" value="${esc(f.qing || "")}" autocomplete="off"></form>
      <div class="chips" data-live="ings">${q && !exact ? `<button type="button" class="chip" aria-pressed="true" data-a="ing-new">Crear «${esc(q)}»</button>` : ""}${chips}</div>
      <label for="pasos">Pasos, uno por línea</label><textarea class="field" id="pasos" data-f="pasos">${esc(f.pasos)}</textarea>
      <div class="foot"><div class="btns" style="margin:0"><button class="btn" data-a="save-meal" ${off}>Guardar</button>
        ${this._sheet.id == null ? "" : `<button class="btn bad" data-a="delete-meal" data-id="${this._sheet.id}" ${off}>Borrar plato</button>`}</div></div>`;
  }
}

customElements.define("homeapi-card", HomeApiCard);
window.customCards = window.customCards || [];
window.customCards.push({ type: "homeapi-card", name: "HomeAPI", description: "Menú semanal: asigna comidas y cenas, gestiona platos, ingredientes y categorías, y lleva la compra de Bring!." });
