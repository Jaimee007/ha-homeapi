import test from "node:test";
import assert from "node:assert/strict";
import { dishIdeas, dishLook,
  aisleOf,
  byAisle,
  dayName,
  lastPlanned,
  mergeSpecs,
  sameName,
  shoppingNeeds,
  suggestWeek,
  dayParts,
  filterIngredients,
  ingredientUsage,
  plannedMeals,
  dropPlan,
  esc,
  isDrag,
  filterMeals,
  ingredientLines,
  parseIngredientLines,
  parseStepLines,
  weekName,
  weekRange,
  weekStats,
  weekSummaryText,
  weeksOf,
} from "../../custom_components/homeapi/frontend/homeapi-layout.js";

const meals = [
  { id: 1, nombre: "Albóndigas", categorias: [5], ingredientes: [{ id: 1, nombre: "Cebollas", spec: "1" }], pasos: [] },
  { id: 2, nombre: "Arroz con pollo", categorias: [], ingredientes: [], pasos: [] },
];

test("filterMeals ignores accents and case, matches every word, and also looks at ingredients", () => {
  assert.deepEqual(filterMeals(meals, "albondigas").map((m) => m.id), [1]);
  assert.deepEqual(filterMeals(meals, "ARROZ pollo").map((m) => m.id), [2]);
  assert.deepEqual(filterMeals(meals, "cebolla").map((m) => m.id), [1]);
  assert.deepEqual(filterMeals(meals, "").map((m) => m.id), [1, 2]);
});

test("filterMeals narrows by category", () => {
  assert.deepEqual(filterMeals(meals, "", 5).map((m) => m.id), [1]);
  assert.deepEqual(filterMeals(meals, "arroz", 5), []);
});

test("dayParts does not shift with the time zone", () => {
  assert.deepEqual(dayParts("2026-12-14"), { weekday: "Lun", day: 14, month: "dic" });
  assert.deepEqual(dayParts("2026-12-20"), { weekday: "Dom", day: 20, month: "dic" });
  assert.deepEqual(dayParts("2027-01-01"), { weekday: "Vie", day: 1, month: "ene" });
});

test("weeksOf splits fourteen days into two weeks", () => {
  const days = Array.from({ length: 14 }, (_, i) => i);
  assert.deepEqual(weeksOf(days).map((w) => w.length), [7, 7]);
});

test("weekSummaryText", () => {
  assert.equal(weekSummaryText({ asignadas: 14, total: 14, dias_vacios: [] }), "14 de 14 comidas · semana completa");
  assert.equal(weekSummaryText({ asignadas: 3, total: 14, dias_vacios: ["a", "b"] }), "3 de 14 comidas · 2 días sin planificar");
  assert.equal(weekSummaryText({ asignadas: 6, total: 14, dias_vacios: ["a"] }), "6 de 14 comidas · 1 día sin planificar");
});

test("ingredient and step lines round-trip", () => {
  const parsed = parseIngredientLines("Arroz blanco: 200 gr\n\n  Cebollas \nHuevos:2");
  assert.deepEqual(parsed, [
    { nombre: "Arroz blanco", spec: "200 gr" },
    { nombre: "Cebollas", spec: "" },
    { nombre: "Huevos", spec: "2" },
  ]);
  assert.equal(ingredientLines(parsed), "Arroz blanco: 200 gr\nCebollas\nHuevos: 2");
  assert.deepEqual(parseStepLines("Batir\n\n Hacer tortilla "), ["Batir", "Hacer tortilla"]);
});

const mk = (fecha, comida = null, cena = null) => ({ fecha, comida, cena });
const plato = { id: 1, nombre: "x" };
const DEC = ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
const CROSS = ["2026-12-28", "2026-12-29", "2026-12-30", "2026-12-31", "2027-01-01", "2027-01-02", "2027-01-03"];

test("weekRange names one month once, and both when the week crosses months", () => {
  assert.equal(weekRange(DEC.map((f) => mk(f))), "14 – 20 dic");
  assert.equal(weekRange(CROSS.map((f) => mk(f))), "28 dic – 3 ene");
  assert.equal(weekRange([]), "");
});

test("weekName", () => {
  assert.equal(weekName(0), "Esta semana");
  assert.equal(weekName(1), "Próxima semana");
  assert.equal(weekName(3), "Dentro de 3 semanas");
});

test("weekStats counts the meals and only lists empty days from today on", () => {
  const week = DEC.map((f, i) => mk(f, i === 0 ? plato : null, i === 1 ? plato : null));
  const s = weekStats(week, "2026-12-16"); // Mon and Tue are already past
  assert.equal(s.asignadas, 2);
  assert.equal(s.total, 14);
  assert.deepEqual(s.dias_vacios, ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"]);
  assert.equal(weekStats(DEC.map((f) => mk(f)), "2026-12-01").dias_vacios.length, 7); // a week still to come
});

test("dropPlan moves onto an empty slot, swaps onto a filled one, and ignores the rest", () => {
  const dias = [
    { fecha: "2026-12-14", comida: { id: 1, nombre: "A" }, cena: null },
    { fecha: "2026-12-15", comida: { id: 2, nombre: "B" }, cena: null },
  ];
  const at = (fecha, momento) => ({ fecha, momento });
  assert.equal(dropPlan(dias, at("2026-12-14", "comida"), at("2026-12-14", "cena")).kind, "move");
  assert.equal(dropPlan(dias, at("2026-12-14", "comida"), at("2026-12-15", "comida")).kind, "swap");
  assert.equal(dropPlan(dias, at("2026-12-14", "comida"), at("2026-12-15", "comida")).target.id, 2);
  assert.equal(dropPlan(dias, at("2026-12-14", "comida"), at("2026-12-14", "comida")), null); // same slot
  assert.equal(dropPlan(dias, at("2026-12-14", "cena"), at("2026-12-15", "cena")), null); // nothing to carry
  assert.equal(dropPlan(dias, null, at("2026-12-15", "cena")), null);
  assert.equal(dropPlan(dias, at("2026-12-14", "comida"), at("2027-01-01", "cena")).kind, "move"); // day off the grid
});

test("isDrag tells a tap from a drag", () => {
  assert.equal(isDrag(2, 3), false);
  assert.equal(isDrag(6, 6), true);
  assert.equal(isDrag(0, 8), true);
});

test("esc neutralises markup", () => {
  assert.equal(esc('<img onerror="x">'), "&lt;img onerror=&quot;x&quot;&gt;");
});

test("edgeScrollSpeed is 0 in the middle, grows towards the edges and caps at max", async () => {
  const { edgeScrollSpeed } = await import("../../custom_components/homeapi/frontend/homeapi-layout.js");
  assert.equal(edgeScrollSpeed(400, 0, 800), 0);
  assert.equal(edgeScrollSpeed(72, 0, 800), 0); // the zone starts below this
  assert.ok(edgeScrollSpeed(36, 0, 800) < 0 && edgeScrollSpeed(36, 0, 800) > -16);
  assert.ok(edgeScrollSpeed(10, 0, 800) < edgeScrollSpeed(40, 0, 800)); // closer to the top = faster upwards
  assert.equal(edgeScrollSpeed(-30, 0, 800), -16);
  assert.ok(edgeScrollSpeed(780, 0, 800) > edgeScrollSpeed(740, 0, 800));
  assert.equal(edgeScrollSpeed(900, 0, 800), 16);
  assert.equal(edgeScrollSpeed(100, 56, 700), -Math.round(16 * (56 + 72 - 100) / 72)); // a scroller that starts below the page top
});

test("plannedMeals lists each dish once, from today on, with all its slots", () => {
  const dias = [
    { fecha: "2026-12-13", comida: { id: 9, nombre: "Pasado" }, cena: null },
    { fecha: "2026-12-14", comida: { id: 1, nombre: "Pasta" }, cena: { id: 2, nombre: "Sopa" } },
    { fecha: "2026-12-15", comida: { id: 1, nombre: "Pasta" }, cena: null },
  ];
  const planned = plannedMeals(dias, "2026-12-14");
  assert.deepEqual(planned.map((m) => m.id), [1, 2]);
  assert.deepEqual(planned[0].cuando, [{ fecha: "2026-12-14", momento: "comida" }, { fecha: "2026-12-15", momento: "comida" }]);
});

test("ingredientUsage counts the dishes that use each ingredient", () => {
  const usage = ingredientUsage([
    { ingredientes: [{ id: 1 }, { id: 2 }] },
    { ingredientes: [{ id: 1 }] },
    { ingredientes: [] },
  ]);
  assert.equal(usage.get(1), 2);
  assert.equal(usage.get(2), 1);
  assert.equal(usage.get(3), undefined);
});

test("filterIngredients ignores accents and case and needs every word", () => {
  const list = [{ nombre: "Pimentón dulce" }, { nombre: "Pimiento rojo" }, { nombre: "Harina" }];
  assert.deepEqual(filterIngredients(list, "PIMENTON").map((i) => i.nombre), ["Pimentón dulce"]);
  assert.deepEqual(filterIngredients(list, "pim").length, 2);
  assert.deepEqual(filterIngredients(list, "pim rojo").map((i) => i.nombre), ["Pimiento rojo"]);
  assert.equal(filterIngredients(list, "").length, 3);
});

test("dayName and sameName", () => {
  assert.equal(dayName("2026-12-28"), "lunes");
  assert.equal(dayName("2027-01-03"), "domingo");
  assert.ok(sameName(" Champiñones", "champinones"));
  assert.ok(!sameName("Leche", "Leche sin lactosa"));
});

test("aisleOf uses the picture first and the name when there is none", () => {
  assert.equal(aisleOf("Tomates", "tomaten.png"), "fruta");
  assert.equal(aisleOf("Pilas", "batterien.png"), "hogar");
  assert.equal(aisleOf("Alioli", "dip.png"), "despensa");
  assert.equal(aisleOf("Picos"), "pan");
  assert.equal(aisleOf("Pimienta negra"), "despensa");
  assert.equal(aisleOf("Pimientos del piquillo"), "fruta");
  assert.equal(aisleOf("Almohada"), "otros");
});

test("byAisle keeps the walking order and drops empty aisles", () => {
  const files = { Pilas: "batterien.png", Tomates: "tomaten.png" };
  const got = byAisle([{ summary: "Pilas" }, { summary: "Tomates" }, { summary: "Percha" }], (n) => files[n] ?? "");
  assert.deepEqual(got.map(([k, l]) => [k, l.map((i) => i.summary)]), [["fruta", ["Tomates"]], ["hogar", ["Pilas"]], ["otros", ["Percha"]]]);
});

test("mergeSpecs adds what shares a unit and lists the rest", () => {
  assert.equal(mergeSpecs(["2", "3"]), "5");
  assert.equal(mergeSpecs(["500 g", "250 g"]), "750 g");
  assert.equal(mergeSpecs(["1,5 kg", "1 kg"]), "2.5 kg");
  assert.equal(mergeSpecs(["1 bote", "200 g", "", null, "al gusto"]), "1 bote, 200 g, al gusto");
  assert.equal(mergeSpecs([]), "");
});

const dishes = [
  { id: 1, nombre: "Lentejas", categorias: [], ingredientes: [{ id: 5, nombre: "Cebollas", spec: "1" }, { id: 9, nombre: "Lentejas", spec: "" }], pasos: [] },
  { id: 2, nombre: "Sopa", categorias: [], ingredientes: [{ id: 5, nombre: "Cebollas", spec: "2" }, { id: 7, nombre: "Huevos", spec: "" }], pasos: [] },
  { id: 3, nombre: "Pizza", categorias: [], ingredientes: [], pasos: [] },
];
const slot = (id) => ({ id, nombre: dishes[id - 1].nombre });

test("shoppingNeeds joins the dishes still to come and says what is already on a list", () => {
  const dias = [
    { fecha: "2026-12-27", comida: slot(3), cena: slot(2) }, // gone
    { fecha: "2026-12-28", comida: slot(1), cena: slot(2) },
    { fecha: "2026-12-29", comida: slot(1), cena: null },
  ];
  const items = [{ summary: "huevos", status: "needs_action" }, { summary: "Lentejas", status: "completed" }];
  assert.deepEqual(shoppingNeeds(dias, "2026-12-28", dishes, items), [
    { nombre: "Cebollas", spec: "4", platos: ["Lentejas", "Sopa"], estado: "falta" },
    { nombre: "Lentejas", spec: "", platos: ["Lentejas"], estado: "reciente" },
    { nombre: "Huevos", spec: "", platos: ["Sopa"], estado: "lista" },
  ]);
});

test("lastPlanned keeps the latest day before today", () => {
  const ev = (d, s) => ({ start: { dateTime: `${d}T14:00:00+01:00` }, summary: s });
  const events = [ev("2026-12-14", "Cena: Pizza"), ev("2026-12-20", "Comida: Pizza"), ev("2026-12-28", "Comida: Pizza"), ev("2026-12-15", "Comida: Sopa")];
  assert.deepEqual(lastPlanned(events, "2026-12-28"), { Pizza: "2026-12-20", Sopa: "2026-12-15" });
});

test("suggestWeek fills only empty slots from today, without repeating, the longest unseen first", () => {
  const week = [
    { fecha: "2026-12-27", comida: null, cena: null },
    { fecha: "2026-12-28", comida: slot(1), cena: null },
    { fecha: "2026-12-29", comida: null, cena: null },
  ];
  const got = suggestWeek(week, week, dishes, { Pizza: "2026-12-20" }, "2026-12-28", () => 0);
  assert.deepEqual(got.map((s) => [s.fecha, s.momento, s.plato.nombre]), [["2026-12-28", "cena", "Sopa"], ["2026-12-29", "comida", "Pizza"]]);
});

test("dishLook goes by what the dish is, not by what it has in it", () => {
  const kind = (n) => dishLook(n).familia;
  const cases = {
    "Tosta de brie con tortilla": "pan", "Tortilla de patatas": "huevo", "Pasta con salsa de pimientos": "pasta", "Pimientos rellenos": "verdura",
    "Hamburguesa de atún": "pescado", Hamburguesa: "carne", "Arroz con pollo y curry": "arroz", Ñoquis: "pasta", "Garbanzos fritos": "cuchara",
    "Berenjenas con ensalada de patata crujiente": "verdura", "Bocadillo de calamares": "pan", "Filetes con patatas": "carne", Tiramisú: "otros",
  };
  for (const [name, want] of Object.entries(cases)) assert.equal(kind(name), want, name);
  assert.deepEqual(dishLook("Tiramisú"), { familia: "otros", imagen: "" });
});

test("dishIdeas offers one of each kind, not planned, the longest unseen first, always in the same order", () => {
  const dias = [{ fecha: "2026-12-28", comida: slot(1), cena: null }];
  const more = [...dishes, { id: 4, nombre: "Cocido", categorias: [], ingredientes: [], pasos: [] }];
  const got = () => dishIdeas(dias, more, { Pizza: "2026-12-20", Sopa: "2026-12-10" }, "2026-12-28").map((p) => p.nombre);
  assert.deepEqual(got(), ["Cocido", "Pizza"]); // never planned first; Sopa is the same kind as Cocido
  assert.deepEqual(got(), got());
});
