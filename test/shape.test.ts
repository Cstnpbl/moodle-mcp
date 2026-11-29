import assert from "node:assert/strict";
import test from "node:test";
import { shapeAssignments, shapeContents, shapeCourses, shapeGrades } from "../src/shape.ts";

test("shapeCourses normaliza id y nombres", () => {
  const courses = shapeCourses({
    courses: [{ id: "11", shortname: "ING", fullname: "Ingeniería de Ejemplo" }],
  });
  assert.deepEqual(courses, [{ id: 11, shortname: "ING", fullname: "Ingeniería de Ejemplo" }]);
});

test("shapeContents respeta secciones visibles y el orden de cmlist", () => {
  const state = {
    section: [
      { title: "General", cmlist: ["1", "2"], visible: true },
      { title: "Oculta", cmlist: ["3"], visible: false },
      { title: "", cmlist: ["4"], visible: true },
    ],
    cm: [
      { id: "1", name: "Avisos", module: "forum", url: "https://campus/mod/forum/view.php?id=1", visible: true, uservisible: true },
      { id: "2", name: "Oculto", module: "resource", url: "https://campus/mod/resource/view.php?id=2", visible: false, uservisible: true },
      { id: "3", name: "No debe verse", module: "label", url: "", visible: true, uservisible: true },
      { id: "4", name: "Apunte", module: "resource", url: "https://campus/mod/resource/view.php?id=4", visible: true, uservisible: true },
    ],
  };
  const shaped = shapeContents(state);
  assert.deepEqual(shaped.sections.map((section) => section.title), ["General", "General"]);
  assert.deepEqual(shaped.sections[0].items.map((item) => item.name), ["Avisos"]);
  assert.equal(shaped.sections[1].items[0].id, 4);
});

test("shapeContents corta a 200 ítems", () => {
  const cmlist = Array.from({ length: 5 }, (_, i) => String(i + 1));
  const cm = cmlist.map((id) => ({ id, name: `Item ${id}`, module: "resource", url: "", visible: true }));
  const shaped = shapeContents({ section: [{ title: "S", cmlist }], cm }, 3);
  assert.equal(shaped.sections[0].items.length, 3);
  assert.match(shaped.note ?? "", /3 módulos/);
});

test("shapeAssignments lee tema, fecha, entrega y nota", () => {
  const html = `
    <table>
      <tr><th>Tema</th><th>Tareas</th><th>Fecha de entrega</th><th>Entrega</th><th>Calificación</th></tr>
      <tr><td>Unidad 1</td><td>TP 1</td><td>miércoles, 14 de octubre</td><td>Sin entrega</td><td>-</td></tr>
    </table>`;
  assert.deepEqual(shapeAssignments(html), [
    { topic: "Unidad 1", name: "TP 1", due: "miércoles, 14 de octubre", status: "Sin entrega", grade: null },
  ]);
});

test("shapeAssignments ubica las columnas por encabezado, no por posición", () => {
  const html = `
    <table>
      <tr><th>Tareas</th><th>Fecha de entrega</th><th>Tema</th></tr>
      <tr><td>TP 2</td><td>20/10</td><td>Unidad 2</td></tr>
    </table>`;
  assert.deepEqual(shapeAssignments(html), [
    { topic: "Unidad 2", name: "TP 2", due: "20/10", status: null, grade: null },
  ]);
});

test("shapeGrades trata el guion largo como vacío", () => {
  const html = `
    <table>
      <tr><th>Ítem de calificación</th><th>Calificación</th><th>Rango</th></tr>
      <tr><td>TP 3</td><td>–</td><td>0&ndash;10</td></tr>
    </table>`;
  assert.equal(shapeGrades(html)[0].grade, null);
});

test("shapeGrades omite filas de categoría y normaliza guiones", () => {
  const html = `
    <table>
      <tr><th>Ítem de calificación</th><th>Ponderación calculada</th><th>Calificación</th><th>Rango</th><th>Porcentaje</th><th>Retroalimentación</th></tr>
      <tr><td>Ingeniería de Ejemplo</td></tr>
      <tr><td>TP 1</td><td>-</td><td>8,00</td><td>0&ndash;10</td><td>80&nbsp;%</td><td>Bien</td></tr>
    </table>`;
  assert.deepEqual(shapeGrades(html), [
    { item: "TP 1", weight: null, grade: "8,00", range: "0–10", percentage: "80 %", feedback: "Bien" },
  ]);
});
