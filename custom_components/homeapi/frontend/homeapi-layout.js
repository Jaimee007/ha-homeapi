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

export const esc = (s) =>
  String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
