// Pure helpers for homeapi-card (no DOM, no Home Assistant): tested with node, see tests/frontend.

export const WEEKDAYS = ["Lun", "Mar", "Mié", "Jue", "Vie", "Sáb", "Dom"];
export const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

const fold = (s) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();

/** Meals whose name (or ingredient) contains every word of `query`, optionally only those in `categoryId`. */
export function filterMeals(meals, query = "", categoryId = null) {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return meals.filter((m) => {
    if (categoryId != null && !m.categorias.includes(categoryId)) return false;
    const haystack = fold([m.nombre, ...m.ingredientes.map((i) => i.nombre)].join(" "));
    return words.every((w) => haystack.includes(w));
  });
}

/** "2026-12-14" -> { weekday: "Lun", day: 14, month: "dic" }. Parsed by hand: `new Date(iso)` would shift by time zone. */
export function dayParts(iso) {
  const [y, m, d] = iso.split("-").map(Number);
  const weekday = (new Date(Date.UTC(y, m - 1, d)).getUTCDay() + 6) % 7; // Monday = 0
  return { weekday: WEEKDAYS[weekday], day: d, month: MONTHS[m - 1] };
}

/** Split the days of the grid into weeks of seven. */
export function weeksOf(days) {
  const weeks = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  return weeks;
}

/** "Esta semana", "Próxima semana", ... for the n-th week of the grid (0 = the week of today). */
export function weekName(index) {
  return ["Esta semana", "Próxima semana"][index] ?? `Dentro de ${index} semanas`;
}

/** "14 – 20 dic", or "28 dic – 3 ene" when the week crosses two months. */
export function weekRange(week) {
  if (!week.length) return "";
  const a = dayParts(week[0].fecha);
  const b = dayParts(week[week.length - 1].fecha);
  return a.month === b.month ? `${a.day} – ${b.day} ${b.month}` : `${a.day} ${a.month} – ${b.day} ${b.month}`;
}

/** Same shape as the sensor's `resumen`, for one week of the grid. Days already gone are not "sin planificar". */
export function weekStats(week, hoy) {
  const asignadas = week.reduce((n, d) => n + (d.comida ? 1 : 0) + (d.cena ? 1 : 0), 0);
  return {
    asignadas,
    total: week.length * 2,
    dias_vacios: week.filter((d) => !d.comida && !d.cena && d.fecha >= hoy).map((d) => d.fecha),
  };
}

/**
 * What dropping slot `src` on slot `dst` does, or null when nothing should happen.
 * `src` and `dst` are { fecha, momento }. Dropping on an empty slot moves; on a filled one it swaps.
 */
export function dropPlan(dias, src, dst) {
  if (!src || !dst || (src.fecha === dst.fecha && src.momento === dst.momento)) return null;
  const at = (s) => dias.find((d) => d.fecha === s.fecha)?.[s.momento] ?? null;
  const moving = at(src);
  if (!moving) return null; // nothing to carry
  const target = at(dst);
  return { moving, target, kind: target ? "swap" : "move" };
}

/** True once a pointer has travelled far enough from where it went down to count as a drag, not a tap. */
export function isDrag(dx, dy, threshold = 8) {
  return Math.hypot(dx, dy) >= threshold;
}

/**
 * Pixels to scroll per frame while a drag is near the top or bottom edge of the scrolling area (0 in the middle).
 * The closer to the edge (or past it), the faster, up to `max`.
 */
export function edgeScrollSpeed(y, top, bottom, zone = 72, max = 16) {
  if (y < top + zone) return -Math.round(max * Math.min(1, (top + zone - y) / zone));
  if (y > bottom - zone) return Math.round(max * Math.min(1, (y - (bottom - zone)) / zone));
  return 0;
}

/** "Hay 5 días sin planificar" / "Semana completa". */
export function weekSummaryText(resumen) {
  const empty = resumen.dias_vacios.length;
  const head = `${resumen.asignadas} de ${resumen.total} comidas`;
  if (resumen.asignadas === resumen.total) return `${head} · semana completa`;
  return empty ? `${head} · ${empty} ${empty === 1 ? "día" : "días"} sin planificar` : head;
}

/** One ingredient per line, "Nombre: cantidad" or just "Nombre", to [{nombre, spec}] (blank lines dropped). */
export function parseIngredientLines(text) {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      const i = l.indexOf(":");
      return i < 0 ? { nombre: l, spec: "" } : { nombre: l.slice(0, i).trim(), spec: l.slice(i + 1).trim() };
    })
    .filter((x) => x.nombre);
}

export function ingredientLines(ingredientes) {
  return ingredientes.map((i) => (i.spec ? `${i.nombre}: ${i.spec}` : i.nombre)).join("\n");
}

/** Steps typed one per line. */
export function parseStepLines(text) {
  return text.split("\n").map((l) => l.trim()).filter(Boolean);
}

/** The dishes planned from `hoy` on, each once, with the slots they are planned in: what "send to Bring!" offers. */
export function plannedMeals(dias, hoy) {
  const byId = new Map();
  for (const d of dias) {
    if (d.fecha < hoy) continue;
    for (const momento of ["comida", "cena"]) {
      const meal = d[momento];
      if (!meal) continue;
      if (!byId.has(meal.id)) byId.set(meal.id, { id: meal.id, nombre: meal.nombre, cuando: [] });
      byId.get(meal.id).cuando.push({ fecha: d.fecha, momento });
    }
  }
  return [...byId.values()];
}

/** How many dishes use each ingredient: Map(ingredient id -> number of dishes). */
export function ingredientUsage(platos) {
  const usage = new Map();
  for (const m of platos) for (const i of m.ingredientes) usage.set(i.id, (usage.get(i.id) || 0) + 1);
  return usage;
}

/** Ingredients whose name contains every word of `query`, accents and case ignored. */
export function filterIngredients(ingredientes, query = "") {
  const words = fold(query).split(/\s+/).filter(Boolean);
  return ingredientes.filter((i) => words.every((w) => fold(i.nombre).includes(w)));
}

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
