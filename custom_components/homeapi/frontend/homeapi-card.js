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
const IMAGES_URL = "/local/homeapi/items";
const { dayParts, dropPlan, edgeScrollSpeed, esc, filterIngredients, filterMeals, ingredientUsage, plannedMeals, isDrag, ingredientLines, parseIngredientLines, parseStepLines, weekName, weekRange, weekStats, weekSummaryText, weeksOf } =
  await import(`./homeapi-layout.js${V}`);

const ENTITY = "sensor.homeapi_datos";
const SLOT_LABEL = { comida: "Comida", cena: "Cena" };

const STYLE = `
  :host { display: block;
    /* Same look as the dashboard's own chips and cards (Frosted Glass Dark): translucent surfaces, blur, 18px cards. */
    --hg-glass: var(--secondary-background-color, rgba(2, 6, 11, .5));
    --hg-line: var(--divider-color, rgba(90, 111, 128, .28));
    --hg-tint: color-mix(in srgb, var(--primary-text-color, #fff) 10%, transparent);
    --hg-ok: #50A14F; --hg-warn: #ffc640; --hg-bad: #e45649; }
  ha-card { padding: 16px; overflow: hidden; box-sizing: border-box; max-width: 100%; }
  .head { display: flex; align-items: center; gap: 12px; margin-bottom: 12px; flex-wrap: wrap; }
  .head h2 { margin: 0; font-size: 1.25rem; font-weight: 500; flex: 1 1 8rem; min-width: 0; }
  .tabs { display: flex; flex-wrap: wrap; gap: 2px; max-width: 100%; flex: 1 1 100%; background: var(--hg-glass); padding: 4px; border-radius: 22px;
    border: 1px solid var(--hg-line); backdrop-filter: blur(6px); }
  .tabs button { border: 0; background: transparent; color: var(--primary-text-color); padding: 7px 8px; white-space: nowrap; font-size: .85rem; flex: 1 1 auto;
    border-radius: 999px; cursor: pointer; font: inherit; }
  .tabs button[aria-selected="true"] { background: #4f8fc0; color: #fff; font-weight: 700; }
  .summary { display: inline-block; font-size: 12px; font-weight: 700; color: var(--primary-text-color); padding: 6px 12px;
    border-radius: 16px; margin-bottom: 12px; background: var(--hg-tint); backdrop-filter: blur(6px);
    border: 1.5px solid var(--hg-line); }
  .summary.ok { border-color: var(--hg-ok); }
  .summary.warn { border-color: var(--hg-warn); }
  /* The layout follows the width of the card (a container query), not of the screen: in a dashboard view with
     several columns the card is narrow even on a wide monitor. */
  .wrap { container-type: inline-size; min-width: 0; }
  .week-block + .week-block { margin-top: 18px; padding-top: 14px; border-top: 1px solid var(--hg-line); }
  .week-head { display: flex; align-items: center; gap: 10px; margin-bottom: 10px; flex-wrap: wrap; }
  .week-name { font-size: 1rem; font-weight: 600; }
  .week-range { color: var(--secondary-text-color); font-size: .85rem; }
  .week-head .summary { margin: 0 0 0 auto; }
  .week { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 8px; }
  .day.past { opacity: .5; }
  /* Dragging with the mouse, and "move mode" on a touch screen (the slot waiting for a destination is outlined). */
  .slot.filled { cursor: grab; user-select: none; -webkit-user-select: none; }
  .slot.moving { border-style: solid; border-color: var(--primary-color); box-shadow: 0 0 0 2px var(--primary-color) inset; }
  .banner.moving { display: flex; gap: 12px; align-items: center; justify-content: space-between; flex-wrap: wrap; }
  .slot { position: relative; }
  .slot.dragging { opacity: .35; }
  /* The drag handle: only on touch screens (a mouse drags the whole slot). touch-action: none is what stops the
     browser from scrolling while a finger holds it. */
  .grip { display: none; position: absolute; right: 3px; top: 50%; width: 36px; height: 40px; margin-top: -20px;
    align-items: center; justify-content: center; border-radius: 10px; background: rgba(255, 255, 255, .08);
    touch-action: none; user-select: none; -webkit-user-select: none; -webkit-touch-callout: none; cursor: grab; }
  .grip::before { content: ""; width: 12px; height: 18px; opacity: .75; color: var(--primary-text-color);
    background-image: radial-gradient(circle, currentColor 1.4px, transparent 1.9px); background-size: 6px 6px; }
  @media (hover: none), (pointer: coarse) { .grip { display: flex; } .slot.filled { padding-right: 42px; } }
  .slot.drop-move { border-color: var(--hg-ok); border-style: solid; background: rgba(80, 161, 79, .18); }
  .slot.drop-swap { border-color: var(--hg-warn); border-style: solid; background: rgba(255, 198, 64, .16); }
  .drag-ghost { position: fixed; z-index: 9999; pointer-events: none; padding: 8px 12px; border-radius: 12px; max-width: 14rem;
    font-size: .85rem; font-weight: 600; color: #fff; background: rgba(0, 0, 0, .75); backdrop-filter: blur(8px);
    border: 1.5px solid var(--primary-color); box-shadow: 0 8px 24px rgba(0, 0, 0, .45); transform: translate(-50%, -120%); }
  .hint { color: var(--secondary-text-color); font-size: .8rem; margin: -4px 0 10px; }
  .day { border: 1px solid var(--hg-line); border-radius: 14px; padding: 8px; display: flex;
    flex-direction: column; gap: 6px; min-width: 0; background: color-mix(in srgb, var(--primary-text-color, #fff) 5%, transparent); backdrop-filter: blur(6px); }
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
    background: var(--hg-tint); color: var(--primary-text-color); box-sizing: border-box; }
  input[type=text], textarea { width: 100%; }
  .row input[type=text] { flex: 1 1 14rem; min-width: 0; width: auto; }
  .row .btn { flex: 0 0 auto; }
  textarea { min-height: 5rem; resize: vertical; }
  label { display: block; font-size: .85rem; color: var(--secondary-text-color); margin: 10px 0 4px; }
  .btn { -webkit-text-fill-color: currentColor; border: 1.5px solid transparent; border-radius: 10px; padding: 9px 16px; cursor: pointer; font: inherit;
    font-weight: 700; font-size: .9rem; line-height: 1.2; white-space: nowrap; min-height: 40px;
    background: #4f8fc0; color: #fff; text-shadow: 0 1px 2px rgba(0, 0, 0, .35); }
  .btn:hover:not([disabled]) { filter: brightness(1.12); }
  .btn:focus-visible { outline: 2px solid #fff; outline-offset: 2px; }
  button.btn.ghost, button.btn { font-family: inherit; }
  .btn.ghost { background: var(--hg-tint); color: var(--primary-text-color) !important; border-color: var(--primary-text-color); text-shadow: none; }
  .btn.danger { background: #c8485b; color: #fff; }
  .btn[disabled] { opacity: .5; cursor: default; }
  .list { display: flex; flex-direction: column; gap: 6px; }
  .item { display: flex; align-items: center; gap: 8px; padding: 8px 10px; border-radius: 14px;
    background: var(--hg-glass); border: 1px solid var(--hg-line); backdrop-filter: blur(6px); }
  .item .name { flex: 1 1 0; min-width: 0; overflow-wrap: anywhere; }
  .item .btn { flex: 0 0 auto; }
  .item .meta { color: var(--secondary-text-color); font-size: .8rem; }
  .item.ing { flex-wrap: wrap; }
  .item.ing .name { flex: 1 1 8rem; }
  .item.ing .acts { display: flex; gap: 6px; margin-left: auto; }
  .tiles { display: grid; grid-template-columns: repeat(auto-fill, minmax(92px, 1fr)); gap: 8px; }
  .tile { position: relative; display: flex; flex-direction: column; align-items: center; gap: 4px; padding: 10px 4px 8px;
    border-radius: 16px; background: var(--hg-glass); border: 1px solid var(--hg-line); backdrop-filter: blur(6px); cursor: pointer; text-align: center; }
  .tile .ico { position: relative; width: 52px; height: 52px; }
  .tile .ico img, .tile .ico .ph { position: absolute; inset: 0; width: 100%; height: 100%; }
  .tile .ico img { object-fit: contain; }
  .tile .ph { display: grid; place-items: center; border-radius: 50%; background: var(--hg-tint); font-weight: 600; font-size: 1.3rem; }
  .tile .ph[hidden] { display: none; }
  .tile .nm { font-size: .82rem; line-height: 1.15; overflow-wrap: anywhere; }
  .tile .qty { font-size: .72rem; color: var(--secondary-text-color); }
  .tile .ok { position: absolute; top: 3px; right: 3px; width: 26px; height: 26px; padding: 0; border-radius: 50%; font: inherit; line-height: 1;
    border: 1.5px solid var(--hg-line); background: var(--hg-tint); color: var(--primary-text-color); cursor: pointer; }
  .tile-edit { grid-column: 1 / -1; }
  .thumb { width: 36px; height: 36px; flex: 0 0 36px; object-fit: contain; border-radius: 8px; background: var(--hg-tint); }
  .thumb.none { display: inline-block; }
  .thumb[hidden] { display: none; }
  .imgs { max-height: 46vh; overflow-y: auto; overscroll-behavior: contain; padding: 2px; display: grid; grid-template-columns: repeat(auto-fill, minmax(76px, 1fr)); gap: 6px; margin: 8px 0; }
  .imgs button { display: flex; flex-direction: column; align-items: center; gap: 2px; padding: 6px 2px; font: inherit; font-size: .72rem;
    border: 1.5px solid var(--hg-line); border-radius: 12px; background: var(--hg-glass); color: var(--primary-text-color); cursor: pointer; }
  .imgs button[aria-pressed="true"] { border-color: #4f8fc0; }
  .imgs img { width: 44px; height: 44px; object-fit: contain; }
  .chips { display: flex; gap: 6px; flex-wrap: wrap; margin: 8px 0; }
  .chip { border: 1.5px solid var(--hg-line); background: var(--hg-tint); color: var(--primary-text-color); backdrop-filter: blur(6px);
    border-radius: 16px; padding: 5px 12px; cursor: pointer; font: inherit; font-size: 12px; font-weight: 700; }
  .chip[aria-pressed="true"] { background: #4f8fc0; color: #fff; border-color: #4f8fc0; }
  .banner { padding: 10px 12px; border-radius: 8px; margin-bottom: 12px; background: var(--secondary-background-color); }
  .banner.error { background: var(--error-color, #db4437); color: #fff; }
  .banner.ok { border: 1.5px solid var(--hg-ok); }
  .empty { color: var(--secondary-text-color); padding: 16px 0; text-align: center; }
  .panel-title { font-weight: 600; font-size: 1.05rem; margin: 0 0 10px; }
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
    // `error` does not bubble: a picture that is not on disk (not downloaded yet) just disappears.
    this.shadowRoot.addEventListener("error", (e) => { if (e.target?.tagName === "IMG") { e.target.hidden = true; const ph = e.target.nextElementSibling; if (ph?.classList.contains("ph")) ph.hidden = false; } }, true);
    this._screen = "menu"; // "menu" | "platos" | "ingredientes" | "categorias" | "bring"
    this._picker = null; // { fecha, momento } while choosing a dish for a slot
    this._editing = null; // null | "new" | meal id
    this._form = { q: "", cat: null, nombre: "", categorias: [], ingredientes: "", pasos: "", categoria: "", qi: "", qing: "", ingrediente: "", renombrar: "", bnombre: "", bspec: "", enombre: "", espec: "" };
    this._renaming = null; // ingredient id being renamed
    this._imgFor = null; // ingredient id whose picture is being chosen
    this._imgItem = null; // name of the Bring! item whose picture is being chosen (same picker)
    this._imgAll = []; // every picture available: [{ imagen, nombre }]; the search text filters it here, no round trip
    this._ings = []; // ingredients of the dish being edited: [{ id | null (new), nombre, spec }]
    this._bringSel = new Set(); // dish ids ticked to be sent to Bring!
    this._todo = { items: [], loaded: false, error: "" }; // the Bring! list, read from a todo entity
    this._editTodo = null; // uid of the Bring! item being edited
    this._todoImgs = new Map(); // Bring! item name -> picture file ("" when it has none), asked once per name
    this._notice = "";
    this._busy = false;
    this._error = "";
    this._stamp = "";
    const root = this.shadowRoot;
    root.addEventListener("click", (e) => this._onClick(e));
    root.addEventListener("input", (e) => this._onInput(e));
    root.addEventListener("pointerdown", (e) => this._dragStart(e));
    this._drag = null; // drag in progress: { src, el, pointerId, x0, y0, x, y, active, ghost, scroller, top, bottom }
    this._suppressClick = false;
    this._dirty = false; // a data update arrived during a drag: render once it ends
    this._scrollRaf = 0;
    // The dashboard's swipe-between-views plugin (swipe_nav) listens to touchstart/touchmove on an element above
    // the cards, in the capture phase, and ignores a gesture whose touchstart it never saw. A capture listener on
    // window runs before that one, so a touch that starts on a drag handle can be hidden from it, and only that
    // touch: swiping anywhere else on the card still changes view. Pointer events are separate events, so the drag
    // itself is not affected.
    this._shieldGrip = (e) => {
      if (e.composedPath().some((n) => n.classList?.contains?.("grip") && n.getRootNode() === this.shadowRoot)) e.stopPropagation();
    };
    this._moving = null; // "move mode" (touch): { fecha, momento } of the slot waiting for a destination
  }

  connectedCallback() {
    window.addEventListener("touchstart", this._shieldGrip, { capture: true, passive: true });
  }

  disconnectedCallback() {
    window.removeEventListener("touchstart", this._shieldGrip, { capture: true });
    cancelAnimationFrame(this._scrollRaf);
  }

  // Drag and drop ---------------------------------------------------------------------------------------------
  // A mouse drags a filled slot from anywhere on it (after 8 px of movement, so a click still opens the picker).
  // A finger drags from the handle on the right of the slot (.grip): the handle has touch-action: none, so the
  // browser does not scroll while it is held, and swipe_nav is kept from seeing the touch (see _shieldGrip). The
  // rest of the slot still scrolls the page and still opens the picker. Near the top or bottom edge the page
  // scrolls by itself, to reach the other week. "Mover o intercambiar" in the picker is the fallback for both.

  _slotAt(x, y) {
    const el = this.shadowRoot.elementFromPoint(x, y)?.closest?.('[data-a="slot"]');
    return el ? { fecha: el.dataset.fecha, momento: el.dataset.momento, el } : null;
  }

  _clearDropMarks() {
    this.shadowRoot.querySelectorAll(".drop-move, .drop-swap").forEach((n) => n.classList.remove("drop-move", "drop-swap"));
  }

  _markDropTarget(x, y) {
    const d = this._drag;
    this._clearDropMarks();
    const over = this._slotAt(x, y);
    const plan = over && dropPlan(this._data.dias, d.src, over);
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
    if (this._busy || this._picker || this._moving) return;
    const mouse = e.pointerType === "mouse";
    const onGrip = !!e.target.closest?.(".grip");
    if (!onGrip && !(mouse && e.button === 0)) return;
    const el = e.target.closest?.('[data-a="slot"].filled');
    if (!el) return;
    const scroller = this._findScroller();
    const box = scroller === document.scrollingElement ? { top: 0, bottom: innerHeight } : scroller.getBoundingClientRect();
    const d = { src: { fecha: el.dataset.fecha, momento: el.dataset.momento }, el, pointerId: e.pointerId, x0: e.clientX, y0: e.clientY,
      x: e.clientX, y: e.clientY, active: false, ghost: null, scroller, top: Math.max(0, box.top), bottom: Math.min(innerHeight, box.bottom) };
    this._drag = d;
    const move = (ev) => this._dragMove(ev);
    const up = (ev) => {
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
      d.ghost.className = "drag-ghost";
      d.ghost.textContent = this._data.dias.find((x) => x.fecha === d.src.fecha)?.[d.src.momento]?.nombre ?? "";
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

  async _dragEnd(ev) {
    const d = this._drag;
    this._drag = null;
    if (!d || !d.active) return; // a plain click or tap: the click handler opens the picker
    cancelAnimationFrame(this._scrollRaf);
    this._suppressClick = true; // the click that follows a drag must not open the picker
    setTimeout(() => (this._suppressClick = false), 0);
    d.ghost?.remove();
    d.el.classList.remove("dragging");
    this._clearDropMarks();
    if (this._dirty) { this._dirty = false; this._render(); } // an update that arrived during the drag
    const dst = ev.type === "pointercancel" ? null : this._slotAt(ev.clientX, ev.clientY);
    if (dst && dropPlan(this._data.dias, d.src, dst)) await this._moveSlots(d.src, dst);
  }

  _moveSlots(src, dst) {
    return this._call("mover_plato", { fecha: src.fecha, momento: src.momento, fecha_destino: dst.fecha, momento_destino: dst.momento });
  }

  async _finishMove(dst) {
    const src = this._moving;
    this._moving = null;
    if (dropPlan(this._data.dias, src, dst)) await this._moveSlots(src, dst);
    else this._render();
  }

  setConfig(config) {
    this._config = { title: "Menú semanal", entity: ENTITY, bring_entity: "", ...config };
    this._stamp = "";
    this._render();
  }

  set hass(hass) {
    this._hass = hass;
    const state = hass.states[this._config?.entity ?? ENTITY];
    // Re-render only when the data changed: a render on every state tick would steal focus from the inputs.
    const todo = this._config?.bring_entity ? hass.states[this._config.bring_entity] : null;
    const stamp = `${state ? state.last_updated : "missing"}|${todo ? todo.last_updated : ""}`;
    // Data arrived while somebody is typing: wait (the stamp is kept, so the next tick after they leave the box renders).
    const typing = this.shadowRoot.activeElement?.matches?.("[data-f], [data-spec]");
    if (stamp !== this._stamp && !typing) {
      this._stamp = stamp;
      this._render();
      if (this._screen === "bring" && todo) this._loadTodo();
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

  /** The Bring! list from the todo entity (the official Bring! integration). Not rendered: callers decide when. */
  async _fetchTodo() {
    const entity = this._config?.bring_entity;
    if (!entity || !this._hass) return;
    try {
      const r = await this._hass.callWS({ type: "todo/item/list", entity_id: entity });
      this._todo = { items: (r.items || []).filter((i) => i.status === "needs_action"), loaded: true, error: "" };
      await this._loadTodoImages();
    } catch (err) {
      this._todo = { items: [], loaded: true, error: err?.message || "No he podido leer la lista de Bring!." };
    }
  }

  /** Ask the integration for the pictures of the item names not seen yet (a failure just leaves them without picture). */
  async _loadTodoImages() {
    const names = [...new Set(this._todo.items.map((i) => i.summary))].filter((n) => !this._todoImgs.has(n));
    if (!names.length) return;
    try {
      const res = await this._hass.callService("homeapi", "imagenes_para", { nombres: names }, undefined, true, true);
      const found = res?.response?.imagenes ?? {};
      for (const n of names) this._todoImgs.set(n, found[n] || "");
    } catch (_err) {
      /* no pictures this time: the tiles show the initial letter */
    }
  }

  async _loadTodo() {
    await this._fetchTodo();
    // Do not rebuild the card under a field somebody is typing in: the list is already stored for the next render.
    if (!this.shadowRoot.activeElement?.matches?.("[data-f]")) this._render();
  }

  async _todoCall(service, data) {
    this._busy = true;
    this._error = "";
    this._render();
    try {
      await this._hass.callService("todo", service, data, { entity_id: this._config.bring_entity });
      await this._fetchTodo();
      return true;
    } catch (err) {
      this._error = err?.message || "No he podido cambiar la lista de Bring!.";
      return false;
    } finally {
      this._busy = false;
      this._render();
    }
  }

  // hass.callService(domain, service, data, target, notifyOnError, returnResponse): the response is the 6th argument.
  /** Every picture available, asked once when the picker opens; typing then filters them locally. */
  async _loadImages() {
    try {
      const res = await this._hass.callService("homeapi", "buscar_imagenes", { texto: "" }, undefined, true, true);
      this._imgAll = res?.response?.resultados ?? [];
    } catch (err) {
      this._imgAll = [];
      this._error = err?.message || "No he podido cargar las imágenes.";
    }
    this._render();
  }

  /** A small picture of an ingredient, or nothing when it has none (or the file is missing: see the error listener). */
  _thumb(file) {
    return file ? `<img class="thumb" src="${IMAGES_URL}/${esc(file)}" alt="" loading="lazy" />` : "";
  }

  async _call(service, data) {
    this._busy = true;
    this._error = "";
    this._notice = "";
    this._render();
    try {
      const res = await this._hass.callService("homeapi", service, data, undefined, true, true);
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
    if (e.target.dataset?.spec !== undefined) {
      // The quantity of a selected ingredient: stored as typed, no re-render (it would take the focus away).
      const row = this._ings[Number(e.target.dataset.spec)];
      if (row) row.spec = e.target.value;
      return;
    }
    const f = e.target.dataset?.f;
    if (!f) return;
    this._form[f] = e.target.value;
    // Only the search narrows a list while typing; the other fields must not re-render under the cursor.
    if (f === "q" || f === "qi" || f === "qing") return this._liveUpdate(f);
    if (f === "qimg") return this._updateImageGrid(); // not a full render: rebuilding the text box closes the phone keyboard
  }

  async _onClick(e) {
    if (this._suppressClick) return;
    const el = e.target.closest("[data-a]");
    if (!el || this._busy) return;
    const { a, fecha, momento, id, cat } = el.dataset;
    switch (a) {
      case "tab":
        this._screen = el.dataset.screen;
        this._moving = null;
        this._picker = null;
        this._editing = null;
        this._renaming = null;
        this._imgFor = null;
        this._imgItem = null;
        this._editTodo = null;
        this._error = "";
        this._notice = "";
        this._render();
        if (this._screen === "bring") this._loadTodo();
        return;
      case "slot":
        if (this._moving) return this._finishMove({ fecha, momento });
        this._picker = { fecha, momento };
        this._form.q = "";
        this._form.cat = null;
        return this._render();
      case "start-move":
        this._moving = { fecha: this._picker.fecha, momento: this._picker.momento };
        this._picker = null;
        return this._render();
      case "cancel-move":
        this._moving = null;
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
        this._form = { ...this._form, nombre: "", categorias: [], ingredientes: "", pasos: "", qing: "" };
        this._ings = [];
        return this._render();
      case "edit-meal": {
        const m = this._data.platos.find((p) => p.id === Number(id));
        this._editing = m.id;
        this._form = { ...this._form, nombre: m.nombre, categorias: [...m.categorias], ingredientes: "", pasos: m.pasos.join("\n"), qing: "" };
        this._ings = m.ingredientes.map((i) => ({ id: i.id, nombre: i.nombre, spec: i.spec || "" }));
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
      case "ing-pick": {
        const ing = this._data.ingredientes.find((i) => i.id === Number(id));
        if (ing && !this._ings.some((x) => x.id === ing.id)) this._ings.push({ id: ing.id, nombre: ing.nombre, spec: "" });
        this._form.qing = "";
        return this._render({ keepFocus: "qing" });
      }
      case "ing-new": {
        const nombre = this._form.qing.trim();
        if (!nombre) return;
        const known = this._data.ingredientes.find((i) => i.nombre.toLowerCase() === nombre.toLowerCase());
        const row = known ? { id: known.id, nombre: known.nombre, spec: "" } : { id: null, nombre, spec: "" };
        if (!this._ings.some((x) => x.nombre.toLowerCase() === row.nombre.toLowerCase())) this._ings.push(row);
        this._form.qing = "";
        return this._render({ keepFocus: "qing" });
      }
      case "ing-del":
        this._ings.splice(Number(el.dataset.idx), 1);
        return this._render();
      case "add-ing": {
        const nombre = this._form.qi.trim();
        if (!nombre) return;
        if (this._data.ingredientes.some((i) => i.nombre.toLowerCase() === nombre.toLowerCase())) {
          this._error = `«${nombre}» ya existe.`;
          return this._render();
        }
        if (await this._call("crear_ingrediente", { nombre })) this._form.qi = "";
        return this._render();
      }
      case "download-imgs": {
        const res = await this._call("descargar_imagenes", {});
        if (res) this._notice = `Imágenes descargadas: ${res.descargadas}. Asignadas solas a ${res.asignadas} ingredientes.`;
        return this._render();
      }
      case "img-open": {
        this._imgFor = Number(id);
        this._form.qimg = "";
        this._render();
        return this._loadImages();
      }
      case "img-close":
        this._imgFor = null;
        this._imgItem = null;
        return this._render();
      case "img-item-open": {
        this._imgItem = this._todo.items.find((i) => i.uid === this._editTodo)?.summary ?? null;
        this._form.qimg = "";
        this._render();
        this.shadowRoot.querySelector("[data-grid]")?.scrollIntoView({ block: "center" }); // the picker sits above the tiles
        return this._loadImages();
      }
      case "img-set": {
        if (this._imgItem != null) {
          const name = this._imgItem;
          const ok = await this._call("asignar_imagen_articulo", { nombre: name, imagen: el.dataset.file || "" });
          if (ok) {
            this._imgItem = null;
            this._todoImgs.delete(name); // ask again: a removed choice falls back to the automatic picture
            await this._loadTodoImages();
          }
          return this._render();
        }
        const ok = await this._call("asignar_imagen", { ingrediente_id: this._imgFor, imagen: el.dataset.file || "" });
        if (ok) this._imgFor = null;
        return this._render();
      }
      case "rename-ing": {
        const ing = this._data.ingredientes.find((i) => i.id === Number(id));
        this._renaming = ing.id;
        this._form.renombrar = ing.nombre;
        return this._render();
      }
      case "save-ing": {
        const nombre = this._form.renombrar.trim();
        if (!nombre) return;
        if (await this._call("editar_ingrediente", { ingrediente_id: this._renaming, nombre })) this._renaming = null;
        return this._render();
      }
      case "cancel-ing":
        this._renaming = null;
        return this._render();
      case "delete-ing": {
        const ing = this._data.ingredientes.find((i) => i.id === Number(id));
        const uses = ingredientUsage(this._data.platos).get(ing.id) || 0;
        const warning = uses ? ` Se quitará de ${uses} ${uses === 1 ? "plato" : "platos"}.` : "";
        if (!confirm(`¿Borrar el ingrediente «${ing.nombre}»?${warning}`)) return;
        if (await this._call("borrar_ingrediente", { ingrediente_id: ing.id })) this._renaming = null;
        return this._render();
      }
      case "bring-toggle": {
        const meal = Number(id);
        this._bringSel.has(meal) ? this._bringSel.delete(meal) : this._bringSel.add(meal);
        return this._render();
      }
      case "bring-all": {
        const all = plannedMeals(this._data.dias, this._data.hoy).map((m) => m.id);
        this._bringSel = this._bringSel.size === all.length ? new Set() : new Set(all);
        return this._render();
      }
      case "bring-send": {
        if (!this._bringSel.size) return;
        const res = await this._call("enviar_a_bring", { plato_ids: [...this._bringSel], entity_id: this._config.bring_entity });
        if (!res) return;
        const n = res.anadidos.length;
        this._bringSel = new Set();
        this._notice = `${n} ${n === 1 ? "ingrediente enviado" : "ingredientes enviados"} a Bring!.`;
        await this._loadTodo();
        return this._render();
      }
      case "todo-add": {
        const item = this._form.bnombre.trim();
        if (!item) return;
        const data = { item };
        if (this._form.bspec.trim()) data.description = this._form.bspec.trim();
        if (await this._todoCall("add_item", data)) this._form.bnombre = this._form.bspec = "";
        return;
      }
      case "todo-done":
        return void (await this._todoCall("update_item", { item: id, status: "completed" }));
      case "todo-edit": {
        const it = this._todo.items.find((i) => i.uid === id);
        this._editTodo = id;
        this._form.enombre = it?.summary || "";
        this._form.espec = it?.description || "";
        return this._render();
      }
      case "todo-save": {
        const nombre = this._form.enombre.trim();
        if (!nombre) return;
        if (await this._todoCall("update_item", { item: this._editTodo, rename: nombre, description: this._form.espec.trim() })) this._editTodo = null;
        return;
      }
      case "todo-remove":
        if (await this._todoCall("remove_item", { item: [this._editTodo] })) this._editTodo = null;
        return;
      case "todo-cancel":
        this._editTodo = null;
        return this._render();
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
    const entries = [];
    for (const row of this._ings) {
      let id = row.id ?? names.get(row.nombre.toLowerCase());
      if (id == null) {
        // An ingredient chosen as «new»: create it first, then use its id (kept on the row, so a retry does not repeat it).
        const made = await this._call("crear_ingrediente", { nombre: row.nombre });
        if (!made) return;
        id = made.ingrediente_id;
        names.set(row.nombre.toLowerCase(), id);
      }
      row.id = id;
      entries.push({ ingredient_id: id, spec: row.spec.trim() });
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
    if (this._drag?.active) { this._dirty = true; return; } // rebuilding now would drop the slot being dragged
    this.shadowRoot.innerHTML = this._compose();
    if (keepFocus) {
      const input = this.shadowRoot.querySelector(`[data-f="${keepFocus}"]`);
      input?.focus();
      input?.setSelectionRange(input.value.length, input.value.length);
    }
  }

  /**
   * Typing in a search box: swap only the regions marked `data-live` (the result lists and the buttons that depend on the
   * text), never the text box. Rebuilding the box loses its focus, which closes the keyboard on a phone.
   */
  _liveUpdate(field) {
    if (!this._config || this._drag?.active) return;
    const fresh = document.createElement("template");
    fresh.innerHTML = this._compose(); // a template is inert: nothing loads or runs
    for (const old of this.shadowRoot.querySelectorAll("[data-live]")) {
      const next = fresh.content.querySelector(`[data-live="${old.dataset.live}"]`);
      if (!next) return this._render({ keepFocus: field }); // the screen changed shape: fall back to a full render
      old.innerHTML = next.innerHTML;
    }
  }

  _compose() {
    const data = this._data;
    const body = !data
      ? `<div class="banner error">No encuentro <code>${esc(this._config.entity)}</code>. Revisa que la integración HomeAPI esté añadida.</div>`
      : this._screen === "menu"
        ? this._renderMenu(data)
        : this._screen === "platos"
          ? this._renderMeals(data)
          : this._screen === "ingredientes"
            ? this._renderIngredients(data)
            : this._screen === "bring"
              ? this._renderBring(data)
              : this._renderCategories(data);
    const tab = (s, label) =>
      `<button data-a="tab" data-screen="${s}" role="tab" aria-selected="${this._screen === s}">${label}</button>`;
    return `<style>${STYLE}</style><ha-card>
      <div class="head"><h2>${esc(this._config.title)}</h2>
        <div class="tabs" role="tablist">${tab("menu", "Menú")}${tab("platos", "Platos")}${tab("ingredientes", "Ingredientes")}${tab("categorias", "Categorías")}${tab("bring", "Bring!")}</div></div>
      ${this._error ? `<div class="banner error" role="alert">${esc(this._error)}</div>` : ""}
      ${this._notice ? `<div class="banner ok" role="status">${esc(this._notice)}</div>` : ""}
      <div class="wrap">${body}</div></ha-card>`;
  }

  _slotButton(day, key, label) {
    const meal = day[key];
    const isSource = this._moving && this._moving.fecha === day.fecha && this._moving.momento === key;
    const empty = this._moving ? "Mover aquí" : "+ Añadir";
    return `<button class="slot ${meal ? "filled" : ""} ${isSource ? "moving" : ""}" data-a="slot" data-fecha="${day.fecha}" data-momento="${key}"
      ${this._busy ? "disabled" : ""}><small>${label}</small>${meal ? esc(meal.nombre) : empty}${meal ? '<span class="grip" aria-hidden="true"></span>' : ""}</button>`;
  }

  _renderMenu(data) {
    if (this._picker) return this._renderPicker(data);
    // One block per week, each with its own name, date range and summary, so it is clear where a week ends.
    const moving = this._moving && data.dias.find((d) => d.fecha === this._moving.fecha)?.[this._moving.momento];
    if (this._moving && !moving) this._moving = null; // the meal is gone (changed elsewhere): leave move mode
    const hint = moving
      ? `<div class="banner moving" role="status"><span>Moviendo «${esc(moving.nombre)}»: toca el hueco de destino. Si tiene plato, se intercambian.</span><button class="btn ghost" data-a="cancel-move">Cancelar</button></div>`
      : `<p class="hint">Toca un hueco para elegir plato. Arrastra un plato a otro hueco para moverlo o intercambiarlo (con el ratón, desde cualquier punto; en el móvil, desde el asa de la derecha).</p>`;
    return hint + weeksOf(data.dias)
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
        ${day?.[momento] ? `<button class="btn ghost" data-a="start-move">Mover o intercambiar</button><button class="btn ghost" data-a="clear">Quitar «${esc(day[momento].nombre)}»</button>` : ""}
        <button class="btn ghost" data-a="close">Cancelar</button></div>
      <div class="chips">${chips}</div>
      <div class="list" data-live="results">${rows || `<div class="empty">Ningún plato coincide.</div>`}</div>`;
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
      <div class="list" data-live="results">${rows || `<div class="empty">No hay platos.</div>`}</div>`;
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
      <label>Ingredientes</label>${this._renderIngredientPicker(data)}
      <label for="pasos">Pasos (uno por línea)</label>
      <textarea id="pasos" data-f="pasos">${esc(this._form.pasos)}</textarea>
      <div class="row" style="margin-top:12px">
        <button class="btn" data-a="save-meal" ${this._busy ? "disabled" : ""}>Guardar</button>
        <button class="btn ghost" data-a="close">Cancelar</button>
        ${isNew ? "" : `<button class="btn danger" data-a="delete-meal" data-id="${this._editing}">Borrar</button>`}</div>`;
  }

  /** Search the downloaded pictures by name (accents and case ignored) and assign one to the ingredient. */
  /** Who the open picker is for: an ingredient or a Bring! item (`imagen` is its current picture). */
  _imgTarget() {
    if (this._imgItem != null) return { nombre: this._imgItem, imagen: this._todoImgs.get(this._imgItem) || "", quitar: "Automática" };
    const ing = this._data?.ingredientes.find((i) => i.id === this._imgFor);
    return ing ? { nombre: ing.nombre, imagen: ing.imagen, quitar: "Quitar" } : null;
  }

  _renderImagePicker() {
    const ing = this._imgTarget();
    if (!ing) return "";
    return `<div class="item" style="flex-direction:column;align-items:stretch;margin-bottom:12px">
        <div class="row" style="margin:0"><strong class="name">Imagen de ${esc(ing.nombre)}</strong>
          ${ing.imagen || this._imgItem != null ? `<button class="btn ghost" data-a="img-set" data-file="">${ing.quitar}</button>` : ""}
          <button class="btn ghost" data-a="img-close">Cerrar</button></div>
        <input type="text" data-f="qimg" placeholder="Escribe para filtrar o desplázate por todas" value="${esc(this._form.qimg || "")}" />
        <div class="meta" data-count>${this._imageCount()}</div>
        <div class="imgs" data-grid>${this._imageCells(ing)}</div></div>`;
  }

  _imageCount() {
    const found = filterIngredients(this._imgAll, this._form.qimg || "").length;
    return found === this._imgAll.length ? `${found} imágenes` : `${found} de ${this._imgAll.length}`;
  }

  /** The grid of pictures that match the search text, for the ingredient `ing`. */
  _imageCells(ing) {
    const found = filterIngredients(this._imgAll, this._form.qimg || "");
    const cells = found
      .map((r) => `<button data-a="img-set" data-file="${esc(r.imagen)}" aria-pressed="${r.imagen === ing.imagen}" title="${esc(r.nombre)}">
          <img src="${IMAGES_URL}/${esc(r.imagen)}" alt="" loading="lazy" /><span>${esc(r.nombre)}</span></button>`)
      .join("");
    const none = this._imgAll.length
      ? "Ninguna imagen coincide."
      : "Aún no hay imágenes: pulsa «Descargar imágenes de Bring!» (también puedes dejar tus PNG en www/homeapi/items/).";
    return cells || `<span class="meta">${none}</span>`;
  }

  /** Typing in the picture search: replace only the grid and the counter, so the text box keeps focus and the keyboard. */
  _updateImageGrid() {
    const ing = this._imgTarget();
    const grid = this.shadowRoot.querySelector("[data-grid]");
    if (!ing || !grid) return this._render({ keepFocus: "qimg" });
    grid.innerHTML = this._imageCells(ing);
    grid.scrollTop = 0;
    this.shadowRoot.querySelector("[data-count]").textContent = this._imageCount();
  }

  _renderIngredients(data) {
    const usage = ingredientUsage(data.platos);
    const list = filterIngredients(data.ingredientes, this._form.qi);
    const typed = this._form.qi.trim();
    const exists = data.ingredientes.some((i) => i.nombre.toLowerCase() === typed.toLowerCase());
    const rows = list
      .map((i) => {
        if (this._renaming === i.id) {
          return `<div class="item"><input type="text" data-f="renombrar" value="${esc(this._form.renombrar)}" aria-label="Nuevo nombre" />
            <button class="btn" data-a="save-ing" ${this._busy ? "disabled" : ""}>Guardar</button>
            <button class="btn ghost" data-a="cancel-ing">Cancelar</button></div>`;
        }
        const n = usage.get(i.id) || 0;
        return `<div class="item ing">${this._thumb(i.imagen)}<span class="name">${esc(i.nombre)}
            <div class="meta">${n ? `En ${n} ${n === 1 ? "plato" : "platos"}` : "Sin usar"}</div></span>
          <span class="acts"><button class="btn ghost" data-a="img-open" data-id="${i.id}" aria-label="Imagen de ${esc(i.nombre)}" ${this._busy ? "disabled" : ""}>🖼</button>
          <button class="btn ghost" data-a="rename-ing" data-id="${i.id}" ${this._busy ? "disabled" : ""}>Renombrar</button>
          <button class="btn danger" data-a="delete-ing" data-id="${i.id}" ${this._busy ? "disabled" : ""}>Borrar</button></span></div>`;
      })
      .join("");
    const without = data.ingredientes.filter((i) => !i.imagen).length;
    return `${this._imgFor != null ? this._renderImagePicker() : ""}<div class="row"><input type="text" data-f="qi" placeholder="Buscar o crear ingrediente" value="${esc(this._form.qi)}" />
        <span data-live="create" style="display:contents"><button class="btn" data-a="add-ing" ${this._busy || !typed || exists ? "disabled" : ""}>${typed && !exists ? `+ Crear «${esc(typed)}»` : "+ Crear"}</button></span></div>
      <p class="hint">Los ingredientes se reutilizan entre platos. Al crear un plato también se crean solos si escribes uno nuevo.</p>
      <div class="row"><button class="btn ghost" data-a="download-imgs" ${this._busy ? "disabled" : ""}>Descargar imágenes de Bring!</button>
        <span class="meta">${without ? `${without} sin imagen: pulsa 🖼 para elegir una.` : "Todos tienen imagen."}</span></div>
      <div class="list" data-live="results">${rows || `<div class="empty">${typed ? "Ningún ingrediente coincide." : "No hay ingredientes."}</div>`}</div>`;
  }

  _renderBring(data) {
    const planned = plannedMeals(data.dias, data.hoy);
    const picked = planned.filter((m) => this._bringSel.has(m.id)).length;
    const when = (m) =>
      m.cuando
        .map((c) => {
          const p = dayParts(c.fecha);
          return `${p.weekday} ${p.day} ${p.month} (${SLOT_LABEL[c.momento].toLowerCase()})`;
        })
        .join(" · ");
    const rows = planned
      .map(
        (m) => `<div class="item"><span class="name">${esc(m.nombre)}<div class="meta">${esc(when(m))}</div></span>
          <button class="chip" data-a="bring-toggle" data-id="${m.id}" aria-pressed="${this._bringSel.has(m.id)}">${this._bringSel.has(m.id) ? "✓ Incluido" : "Incluir"}</button></div>`,
      )
      .join("");
    if (!this._config.bring_entity) return this._renderTodo();
    const send = `<p class="panel-title">Enviar a Bring!</p>
      <p class="hint">Elige los platos planificados desde hoy. Se añaden sus ingredientes a la lista; si ya están, se suman las cantidades (enviar dos veces el mismo plato las duplica).</p>
      <div class="list">${rows || `<div class="empty">No hay platos planificados desde hoy.</div>`}</div>
      <div class="row" style="margin-top:12px">
        <button class="btn" data-a="bring-send" ${this._busy || !picked ? "disabled" : ""}>Enviar ${picked || ""} ${picked === 1 ? "plato" : "platos"} a Bring!</button>
        ${planned.length ? `<button class="btn ghost" data-a="bring-all">${picked === planned.length ? "Quitar todos" : "Seleccionar todos"}</button>` : ""}</div>`;
    return send + this._renderTodo();
  }

  _renderTodo() {
    const entity = this._config.bring_entity;
    const head = `<p class="panel-title" style="margin-top:22px">Lista de Bring!</p>`;
    if (!entity) {
      return `<p class="panel-title">Bring!</p><p class="hint">Para enviar la compra y editar la lista desde aquí: añade en Home Assistant la integración oficial «Bring!» y pon su lista en la tarjeta (<code>bring_entity: todo.…</code>).</p>`;
    }
    if (!this._hass?.states[entity]) return `${head}<div class="banner error">No encuentro <code>${esc(entity)}</code>.</div>`;
    if (!this._todo.loaded) return `${head}<div class="empty">Cargando…</div>`;
    if (this._todo.error) return `${head}<div class="banner error" role="alert">${esc(this._todo.error)}</div>`;
    const rows = this._todo.items
      .map((it) => {
        if (this._editTodo === it.uid) {
          return `<div class="item tile-edit" style="flex-wrap:wrap"><input type="text" data-f="enombre" value="${esc(this._form.enombre)}" aria-label="Nombre" style="flex:1 1 10rem" />
            <input type="text" data-f="espec" value="${esc(this._form.espec)}" placeholder="Cantidad" aria-label="Cantidad" style="flex:1 1 6rem" />
            <button class="btn ghost" data-a="img-item-open" aria-label="Elegir imagen">🖼</button>
            <button class="btn" data-a="todo-save" ${this._busy ? "disabled" : ""}>Guardar</button>
            <button class="btn danger" data-a="todo-remove" ${this._busy ? "disabled" : ""}>Quitar</button>
            <button class="btn ghost" data-a="todo-cancel">Cancelar</button></div>`;
        }
        // Like the Bring! app: a tile with the picture, the name and the quantity. Tap it to edit; the ✓ marks it as bought.
        const file = this._todoImgs.get(it.summary);
        const initial = esc([...it.summary][0]?.toUpperCase() ?? "");
        const icon = file
          ? `<img src="${IMAGES_URL}/${esc(file)}" alt="" loading="lazy" /><span class="ph" hidden>${initial}</span>`
          : `<span class="ph">${initial}</span>`;
        return `<div class="tile" role="button" tabindex="0" data-a="todo-edit" data-id="${esc(it.uid)}" aria-label="Editar ${esc(it.summary)}">
          <span class="ico">${icon}</span><span class="nm">${esc(it.summary)}</span>${it.description ? `<span class="qty">${esc(it.description)}</span>` : ""}
          <button class="ok" data-a="todo-done" data-id="${esc(it.uid)}" aria-label="Marcar ${esc(it.summary)} como comprado" ${this._busy ? "disabled" : ""}>✓</button></div>`;
      })
      .join("");
    return `${head}${this._imgItem != null ? this._renderImagePicker() : ""}<div class="row"><input type="text" data-f="bnombre" placeholder="Añadir a la lista" value="${esc(this._form.bnombre)}" />
        <input type="text" data-f="bspec" placeholder="Cantidad (opcional)" value="${esc(this._form.bspec)}" style="flex:0 1 9rem" />
        <button class="btn" data-a="todo-add" ${this._busy ? "disabled" : ""}>Añadir</button></div>
      ${rows ? `<div class="tiles">${rows}</div>` : `<div class="empty">La lista está vacía.</div>`}`;
  }

  /** The ingredients of the dish: the chosen ones with their quantity, and a search to pick another or create one. */
  _renderIngredientPicker(data) {
    const chosen = this._ings
      .map(
        (r, i) => `<div class="item">${this._thumb(data.ingredientes.find((x) => x.id === r.id)?.imagen)}<span class="name">${esc(r.nombre)}${r.id == null ? ' <span class="meta">(nuevo)</span>' : ""}</span>
          <input type="text" data-spec="${i}" value="${esc(r.spec)}" placeholder="Cantidad" aria-label="Cantidad de ${esc(r.nombre)}" style="flex:0 1 8rem" />
          <button class="btn danger" data-a="ing-del" data-idx="${i}" aria-label="Quitar ${esc(r.nombre)}">✕</button></div>`,
      )
      .join("");
    const taken = new Set(this._ings.map((r) => r.nombre.toLowerCase()));
    const q = this._form.qing.trim();
    const matches = filterIngredients(data.ingredientes, q).filter((i) => !taken.has(i.nombre.toLowerCase()));
    const shown = matches.slice(0, 12);
    const exact = data.ingredientes.some((i) => i.nombre.toLowerCase() === q.toLowerCase()) || taken.has(q.toLowerCase());
    const chips = shown
      .map((i) => `<button class="chip" data-a="ing-pick" data-id="${i.id}">${i.imagen ? `<img src="${IMAGES_URL}/${esc(i.imagen)}" alt="" style="width:18px;height:18px;vertical-align:-4px;margin-right:4px" />` : ""}${esc(i.nombre)}</button>`)
      .join("");
    return `<div class="list">${chosen || '<div class="meta">Aún sin ingredientes.</div>'}</div>
      <div class="row" style="margin-top:8px"><input type="text" data-f="qing" placeholder="Buscar un ingrediente o escribir uno nuevo" value="${esc(this._form.qing)}" />
        <span data-live="create" style="display:contents">${q && !exact ? `<button class="btn ghost" data-a="ing-new">+ Crear «${esc(q)}»</button>` : ""}</span></div>
      <div data-live="results"><div class="chips">${chips || (q ? '<span class="meta">Ninguno coincide.</span>' : "")}</div>
      ${matches.length > shown.length ? `<div class="meta">Hay ${matches.length - shown.length} más: escribe para filtrar.</div>` : ""}</div>`;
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
window.customCards.push({ type: "homeapi-card", name: "HomeAPI", description: "Menú semanal: asigna comidas y cenas, gestiona platos, ingredientes y categorías, y envía la compra a Bring!." });
