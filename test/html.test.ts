import assert from "node:assert/strict";
import test from "node:test";
import { clean, column, findTable, parseTables } from "../src/html.ts";

test("clean quita etiquetas y decodifica entidades", () => {
  assert.equal(clean("<b>Hola</b>&nbsp;mundo &ndash; 0"), "Hola mundo – 0");
  assert.equal(clean("a<br>b"), "a b");
  assert.equal(clean("&#39;x&#x27;"), "'x'");
});

test("parseTables detecta encabezado y filas", () => {
  const html = `
    <table><tr><th>Tema</th><th>Tarea</th></tr>
    <tr><td>Unidad 1</td><td>TP 1</td></tr></table>`;
  const [table] = parseTables(html);
  assert.deepEqual(table.headers, ["Tema", "Tarea"]);
  assert.deepEqual(table.rows, [["Unidad 1", "TP 1"]]);
});

test("findTable y column ubican la tabla y la columna por texto", () => {
  const html = `
    <table><tr><th>Tema</th><th>Tareas</th><th>Fecha de entrega</th></tr>
    <tr><td>A</td><td>B</td><td>C</td></tr></table>`;
  const table = findTable(html, /fecha de entrega/i);
  assert.ok(table);
  assert.equal(column(table.headers, /fecha de entrega/i), 2);
  assert.equal(findTable(html, /notas/i), null);
});
