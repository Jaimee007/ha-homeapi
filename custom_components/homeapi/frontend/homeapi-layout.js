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

export const FULL_DAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"];

/** "2026-12-28" -> "lunes". */
export function dayName(iso) {
  return FULL_DAYS[WEEKDAYS.indexOf(dayParts(iso).weekday)];
}

/** Two product names that differ only in case, accents or outer spaces are the same product. */
export const sameName = (a, b) => fold(String(a)).trim() === fold(String(b)).trim();

/** The aisles of the shopping list, in the order they are walked. */
export const AISLES = {
  fruta: "Frutería",
  carne: "Carnicería",
  pescado: "Pescadería",
  frio: "Lácteos y frío",
  pan: "Panadería",
  despensa: "Despensa",
  bebidas: "Bebidas",
  hogar: "Casa y limpieza",
  higiene: "Higiene",
  otros: "Otros",
};

// Bring!'s pictures have a fixed (German) file name per product, so the picture says the aisle. A picture that is in none
// of these sets is pantry; an item without a picture is "otros" unless its name is one of the words below.
const AISLE_FILES = {
  fruta: `ananas aepfel aprikosen artischocken aubergine avocado bananen basilikum beeren birnen blumenkohl brokkoli brombeeren
    cherrytomaten erdbeeren feigen fenchel fruechte fruehlingszwiebeln gemuese grapefruit gurke heidelbeeren himbeeren ingwer karotten
    kartoffeln kirschen kiwi knoblauch kohl koriander kraeuter kuerbis lattich lauch limette mandarinen mango melone moosberen nektarine
    orange passionsfrucht peperoni peperoncini petersilie pfefferminze pfirsich pflaumen pilze radieschen rhabarber rosmarin rote_bete
    rucola salat salbei schnittlauch sellerie spargel spinat thymian tofu tomaten trauben wassermelone zitrone zucchetti zwiebeln`,
  carne: `aufschnitt bratwurst chicken_wings fleisch hackfleisch hot_dog kalbfleisch lamm poulet rindfleisch rindsgeschnetzeltes
    rohschinken salami schweinefleisch speck steak truthahn wuerste wurst`,
  pescado: "austern fisch garnelen hummer lachs muscheln",
  frio: `blaetterteig blauschimmelkaese butter cheddar creme_fraiche dessert eier feta fischstaebli frischkaese gemuese_gefroren gorgonzola
    huettenkaese joghurt kaese kroketten lasagne margarine mascarpone milch mozzarella parmesan pizza pizzateig pommes_frites rahm
    reibkaese sauerrahm soya_milch vanille_sauce`,
  pan: "bagels baguette broetchen brot brot_geschnitten donuts gipfeli kuchen lebkuchen muffins pastete semmel toast tortillas",
  bebidas: `ale apfelsaft bier cava champagner cidre cola cola_light eistee energy_drink fruchtsaft getraenke gin ginger_ale
    light_limonade limonade mineralwasser orangensaft rotwein rum schnaps smoothie sportgetraenk tonic_water vodka wasser weisswein whisky`,
  hogar: `abfallsaecke abwaschmittel alufolie backpapier badreiniger batterien blumen blumenerde duenger fischfutter frischhaltefolie
    gartenwerkzeug geschenk geschenkpapier geschirrsalz geschirrtabs giesskanne glasreiniger gluehbirne grill haushaltspapier holzkohle
    hundefutter hundesnack insektenschutzmittel katzenfutter katzensnack katzenstreu kerzen naegel pflanzen pinsel propangas putzmittel
    rasenmaeher schrauben schwamm servietten sonnenschirm toepfe vogelfutter waschmittel wc_papier wc_reiniger weichspueler`,
  higiene: `binden bodylotion conditioner deo duschmittel feuchttuecher gesichtscreme haargel haarspray handcreme kondome kosmetiktuecher
    linsenmittel lippenpomade makeup_entferner mundspuelung nagellack nagellackentferner pflaster rasierer rasierklingen rasierschaum
    schmerzmittel seife shampoo sonnencreme tampons taschentuecher vitamine wattestaebchen watterondellen windeln zahnbuersten zahnpasta
    zahnseide zigaretten`,
};
const AISLE_OF_FILE = new Map(Object.entries(AISLE_FILES).flatMap(([aisle, files]) => files.split(/\s+/).map((f) => [f, aisle])));
const AISLE_WORDS = [
  [/^(picos|piquitos|pan|bimbo|colines|regana)/, "pan"],
  [/^(pechuga|muslo|contramuslo|costilla|solomillo|lomo|jamon|chorizo|lacon|pavo|cordero)/, "carne"],
  [/^(sepia|calamar|gamba|merluza|dorada|perca|atun fresco)/, "pescado"],
  [/^(nata|queso|yogur|masa)/, "frio"],
  [/^(pimienta|latas?|espirales|macarrones|especias|curry|tinta|tortilla)/, "despensa"],
  [/^(pimientos?|lechuga)/, "fruta"],
  [/^(limpiador|bolsas|papel|bayeta|estropajo)/, "hogar"],
];

/** The aisle (a key of AISLES) of a product, from its picture's file name, or from its name when it has no picture. */
export function aisleOf(name, file = "") {
  if (file) return AISLE_OF_FILE.get(file.replace(/\.png$/i, "")) ?? "despensa";
  const n = fold(name).trim();
  return AISLE_WORDS.find(([re]) => re.test(n))?.[1] ?? "otros";
}

/** The items grouped by aisle, in walking order: [[aisle key, items]], without empty aisles. */
export function byAisle(items, fileOf) {
  const groups = new Map(Object.keys(AISLES).map((k) => [k, []]));
  for (const it of items) groups.get(aisleOf(it.summary, fileOf(it.summary))).push(it);
  return [...groups].filter(([, list]) => list.length);
}

/** Add quantities that share a unit ("2" + "3" = "5", "500 g" + "250 g" = "750 g"); otherwise list them ("1 bote, 200 g"). */
export function mergeSpecs(specs) {
  const parts = [];
  for (const raw of specs) {
    const text = (raw || "").trim();
    if (!text) continue;
    const m = text.match(/^(\d+(?:[.,]\d+)?)\s*([^\d\s].*)?$/);
    const unit = m ? (m[2] || "").trim().toLowerCase() : null;
    const same = m && parts.find((p) => p.unit === unit);
    if (same) same.n += Number(m[1].replace(",", "."));
    else parts.push(m ? { n: Number(m[1].replace(",", ".")), unit } : { text, unit: null });
  }
  return parts.map((p) => (p.unit === null ? p.text : `${Math.round(p.n * 100) / 100} ${p.unit}`.trim())).join(", ");
}

/**
 * The ingredients of the dishes planned from `hoy` on, each once: [{ nombre, spec, platos, estado }].
 * `estado` is "lista" (already on one of the lists), "reciente" (ticked off lately) or "falta".
 * `items` are the entries of every list: { summary, status }.
 */
export function shoppingNeeds(dias, hoy, platos, items) {
  const byId = new Map(platos.map((p) => [p.id, p]));
  const needs = new Map();
  for (const meal of plannedMeals(dias, hoy)) {
    for (const ing of byId.get(meal.id)?.ingredientes ?? []) {
      const need = needs.get(ing.id) ?? { nombre: ing.nombre, specs: [], platos: [] };
      for (let i = 0; i < meal.cuando.length; i++) need.specs.push(ing.spec); // a dish planned twice needs it twice
      need.platos.push(meal.nombre);
      needs.set(ing.id, need);
    }
  }
  const has = (nombre, status) => items.some((i) => i.status === status && sameName(i.summary, nombre));
  return [...needs.values()].map(({ nombre, specs, platos: from }) => ({
    nombre,
    spec: mergeSpecs(specs),
    platos: from,
    estado: has(nombre, "needs_action") ? "lista" : has(nombre, "completed") ? "reciente" : "falta",
  }));
}

/** Dish name -> last day it was planned before `hoy`, from the events of the menu calendar ("Comida: Pizza"). */
export function lastPlanned(events, hoy) {
  const last = {};
  for (const e of events) {
    const day = String(e.start?.dateTime ?? e.start?.date ?? e.start ?? "").slice(0, 10);
    const name = String(e.summary ?? "").replace(/^(comida|cena):\s*/i, "");
    if (day && name && day < hoy && !(last[name] > day)) last[name] = day;
  }
  return last;
}

/**
 * A dish for each empty slot from `hoy` on in `week`: [{ fecha, momento, plato }]. Dishes already in the grid are never
 * repeated; those planned longest ago (or never) go first, and `rnd` breaks the ties so that asking again varies.
 */
export function suggestWeek(week, dias, platos, last, hoy, rnd = Math.random) {
  const used = new Set(dias.flatMap((d) => [d.comida?.id, d.cena?.id]));
  const pool = platos
    .filter((p) => !used.has(p.id))
    .map((p) => ({ p, when: last[p.nombre] ?? "", tie: rnd() }))
    .sort((a, b) => (a.when < b.when ? -1 : a.when > b.when ? 1 : a.tie - b.tie));
  const out = [];
  for (const d of week) {
    if (d.fecha < hoy) continue;
    for (const momento of ["comida", "cena"]) if (!d[momento] && pool.length) out.push({ fecha: d.fecha, momento, plato: pool.shift().p });
  }
  return out;
}

// What kind of dish it is, from the words of its name, and the Bring! picture to show when its name matches none.
// The first rule that matches wins, so what a dish *is* ("tosta de…") goes before what it has in it ("…con pollo").
const DISH_RULES = [
  [/\b(atun|sushi|sashimi)\b/, "pescado", "thunfisch"],
  [/^(tostas?|tostadas?)\b/, "pan", "toast"],
  [/^(bocadillo|bocata|sandwich|pan)\b/, "pan", "baguette"],
  [/^(empanad|croqueta|saladito|hojaldre)/, "pan", "blaetterteig"],
  [/^(nachos|arepas?|quesadilla)/, "pan", "tortillas"],
  [/^rollitos/, "pan", "chinese_to_go"],
  [/^pizza/, "pan", "pizza"],
  [/^tortilla|huevo/, "huevo", "eier"],
  [/pasta|fideo|canelon|macarron|espagueti|espiral|lasan|noqui|tallarin|ravioli|carbonara/, "pasta", "nudeln"],
  [/arroz|risotto|paella|\bpoke\b/, "arroz", "reis"],
  [/lenteja|garbanzo|cocido|\bsopa|\bcrema\b|potaje|caldo|alubia|judiones|fabada|pure\b/, "cuchara", "suppe"],
  [/bacalao|merluza|salmon|perca|dorada|lubina|sepia|gamba|calamar|pulpo|pescad|mejillon/, "pescado", "fisch"],
  [/pollo|nuggets|alitas|pavo/, "carne", "poulet"],
  [/hamburguesa|albondiga|filete|carne|libritos|ternera|cerdo|cordero|solomillo|costilla|lomo|fajita/, "carne", "rindfleisch"],
  [/perrito|chorizo|txistorra|salchicha|morcilla/, "carne", "wurst"],
  [/berenjena|parmigiana/, "verdura", "aubergine"],
  [/patata/, "verdura", "kartoffeln"],
  [/pimiento/, "verdura", "peperoni"],
  [/ensalada|verdura|champinon|cebolla|calabac|brocoli|espinaca|setas|puerro/, "verdura", "salat"],
];

/** { familia, imagen } of a dish; `familia` is "otros" and `imagen` is "" when its name says nothing. */
export function dishLook(nombre) {
  const n = fold(nombre).trim();
  const rule = DISH_RULES.find(([re]) => re.test(n));
  return rule ? { familia: rule[1], imagen: `${rule[2]}.png` } : { familia: "otros", imagen: "" };
}

/**
 * Dishes to offer for the week: not in the grid yet, the longest unseen first, and one of each kind. The order of those
 * never planned changes from day to day but not each time the card is redrawn.
 */
export function dishIdeas(dias, platos, last, hoy) {
  const used = new Set(dias.flatMap((d) => [d.comida?.id, d.cena?.id]));
  const turn = Number(hoy.replaceAll("-", ""));
  const kinds = new Set();
  return platos
    .filter((p) => !used.has(p.id))
    .map((p) => ({ p, when: last[p.nombre] ?? "", tie: (p.id * 7919 + turn * 31) % 101 }))
    .sort((a, b) => (a.when < b.when ? -1 : a.when > b.when ? 1 : a.tie - b.tie))
    .map(({ p }) => p)
    .filter((p) => {
      const { familia } = dishLook(p.nombre);
      return !kinds.has(familia) && kinds.add(familia);
    });
}
