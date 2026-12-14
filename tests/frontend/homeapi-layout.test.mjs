import test from "node:test";
import assert from "node:assert/strict";
import {
  dayParts,
  esc,
  filterMeals,
  ingredientLines,
  parseIngredientLines,
  parseStepLines,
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

test("esc neutralises markup", () => {
  assert.equal(esc('<img onerror="x">'), "&lt;img onerror=&quot;x&quot;&gt;");
});
