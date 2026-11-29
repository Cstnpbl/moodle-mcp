import assert from "node:assert/strict";
import test from "node:test";
import { block, clean, column, findTable, mainText, parseTables } from "../src/html.ts";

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

test("clean descarta scripts y estilos", () => {
  assert.equal(clean('<style>.x{}</style><p>Hola</p><script>alert(1)</script>'), "Hola");
});

test("block devuelve el div completo aunque tenga anidados", () => {
  const html = '<div class="a"><div class="b">uno</div>dos</div>tres';
  assert.equal(block(html, 'class="a"'), '<div class="a"><div class="b">uno</div>dos</div>');
  assert.equal(block(html, 'class="z"'), "");
});

test("block no se queda con el li anterior", () => {
  const html = '<ul><li id="module-1">uno</li><li id="module-2"><p>dos</p><ul><li>x</li></ul></li></ul>';
  assert.equal(block(html, 'id="module-2"'), '<li id="module-2"><p>dos</p><ul><li>x</li></ul></li>');
});

test("block no devuelve HTML sin cierre", () => {
  assert.equal(block('<div class="a">sin cierre', 'class="a"'), "");
});

test("mainText toma el contenido principal", () => {
  const html = '<nav>menú</nav><div role="main"><p>Contenido</p><div>más</div></div>';
  assert.equal(mainText(html), "Contenido más");
});

test("clean no revienta con entidades inválidas", () => {
  assert.equal(clean("a&#x110000;b"), "a&#x110000;b");
});

test("clean decodifica entidades españolas", () => {
  assert.equal(clean("&iexcl;Hola&iquest; 1&ordf; vez&ordm;"), "¡Hola¿ 1ª vezº");
});
