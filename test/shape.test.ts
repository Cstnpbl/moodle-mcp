import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { normName, parseSpanishDue, shapeAssignments, shapeContents, shapeCourses, shapeDeadlines, shapeEvents, shapeGrades, shapePost } from "../src/shape.ts";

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

test("shapeEvents ordena por fecha y arma ISO", () => {
  const raw = [
    { timesort: 1762400000, course: { id: 2, fullname: "B" }, name: "B", eventtype: "assign" },
    { timesort: 1762300000, course: { id: 1, fullname: "A" }, name: "A", modulename: "quiz" },
  ];
  const out = shapeEvents(raw, "https://campus.test", 20);
  assert.deepEqual(out.events.map((e) => e.name), ["A", "B"]);
  assert.equal(out.events[0].type, "quiz");
  assert.match(out.events[0].when, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}[+-]\d{2}:\d{2}$/);
  const t = 1762300000 * 1000;
  assert.equal(Date.parse(out.events[0].when), t);
  const m = /([+-])(\d{2}):(\d{2})$/.exec(out.events[0].when)!;
  assert.equal((m[1] === "+" ? 1 : -1) * (Number(m[2]) * 60 + Number(m[3])), -new Date(t).getTimezoneOffset());
  assert.equal(out.note, undefined);
});

test("shapeEvents recorta con note cuando hay más", () => {
  const raw = Array.from({ length: 3 }, (_, i) => ({ timesort: 1762300000 + i, course: { id: 1, fullname: "A" }, name: `E${i}` }));
  const out = shapeEvents(raw, "https://campus.test", 2);
  assert.equal(out.events.length, 2);
  assert.equal(out.note, "Mostré 2 eventos; hay más.");
});

test("shapeEvents descarta URLs de otro host", () => {
  const raw = [
    { timesort: 1762300000, course: { id: 1, fullname: "A" }, name: "ok", url: "/mod/assign/view.php?id=1" },
    { timesort: 1762300001, course: { id: 1, fullname: "A" }, name: "malo", url: "https://otro.test/x" },
  ];
  const out = shapeEvents(raw, "https://campus.test", 20);
  assert.deepEqual(out.events.map((e) => e.name), ["ok"]);
  assert.equal(out.events[0].url, "https://campus.test/mod/assign/view.php?id=1");
});

test("shapeEvents lanza parse_failed con forma inesperada", () => {
  assert.throws(() => shapeEvents({ nope: true } as never, "https://campus.test", 20), /No pude leer el calendario del campus/);
  assert.throws(
    () => shapeEvents([{ timesort: "no-es-numero" }], "https://campus.test", 20),
    /No pude leer el calendario del campus/,
  );
});

test("shapePost lee asunto, texto y recorta", () => {
  const html = readFileSync("test/fixtures/forum-discuss.html", "utf8");
  const post = shapePost(html);
  assert.equal(post.subject, "Aviso de ejemplo");
  assert.notEqual(post.subject, "Avisos de los docentes de la materia");
  assert.equal(post.author, "Profesor Ejemplo");
  assert.equal(post.when, "2026-03-18T18:13:56-03:00");
  assert.ok(post.text.length > 0);
  assert.ok(post.text.length <= 4000);
  assert.equal(post.truncated, post.text.length === 4000);
});

test("shapePost marca truncated con max chico", () => {
  const post = shapePost('<h1>Asunto</h1><div class="post-content-container">' + "x".repeat(50) + "</div>", 10);
  assert.equal(post.text.length, 10);
  assert.equal(post.truncated, true);
});

test("shapePost sin h1 ni autor devuelve subject vacío y null", () => {
  const post = shapePost('<div role="main">solo texto</div>');
  assert.equal(post.subject, "");
  assert.equal(post.author, null);
  assert.equal(post.when, null);
});

test("shapePost sin contenedor de post no usa la página de error como texto", () => {
  const html =
    '<h1>Foro</h1><div role="main"><p>No tienes permiso para ver este foro.</p></div>';
  const post = shapePost(html);
  assert.equal(post.text, "");
});

test("shapePost tolera clases extra en el contenedor del post", () => {
  const html =
    '<h1>Foro</h1><div class="post-content-container border">TEXTO_PROPIO</div><div role="main">CABECERA_AJENA</div>';
  const post = shapePost(html);
  assert.match(post.text, /TEXTO_PROPIO/);
  assert.doesNotMatch(post.text, /CABECERA_AJENA/);
});

test("parseSpanishDue acepta el formato real del campus", () => {
  assert.equal(parseSpanishDue("miércoles, 14 de octubre de 2026, 23:00"), "2026-10-14T23:00:00-03:00");
  assert.equal(parseSpanishDue("Sábado, 24 De Octubre De 2026, 23:00"), "2026-10-24T23:00:00-03:00");
  assert.equal(parseSpanishDue("1 de marzo de 2026, 8:05"), "2026-03-01T08:05:00-03:00");
});

test("parseSpanishDue rechaza fechas imposibles o texto libre", () => {
  assert.equal(parseSpanishDue("31 de febrero de 2026, 10:00"), null);
  assert.equal(parseSpanishDue("Sin entrega"), null);
  assert.equal(parseSpanishDue(null), null);
  assert.equal(parseSpanishDue("14 de octubre de 2026"), null);
});

test("normName quita prefijos, acentos y puntuación", () => {
  assert.equal(normName("Vencimiento de Entrega de TP N° 3"), "tp n 3");
  assert.equal(normName("Entrega de TP N° 3"), "tp n 3");
});

const NOW = Date.parse("2026-11-29T12:00:00-03:00");
const course = { id: 21, name: "Diseño" };

test("shapeDeadlines combina, ordena y marca vencidas", () => {
  const out = shapeDeadlines({
    now: NOW, daysBack: 7, daysAhead: 30, limit: 50, baseUrl: "https://campus.test",
    assignments: [{ course, items: [
      { topic: "", name: "TP 3", due: "viernes, 28 de noviembre de 2026, 23:00", status: "No entregado", grade: null },
      { topic: "", name: "TP 4", due: "miércoles, 10 de diciembre de 2026, 23:00", status: "Entregado", grade: null },
      { topic: "", name: "Sin fecha", due: null, status: null, grade: null },
    ] }],
    events: [{ id: 1, name: "Parcial", timesort: Date.parse("2026-12-01T10:00:00-03:00") / 1000, course: { id: 21, fullname: "Diseño" }, url: "https://campus.test/mod/quiz/view.php?id=9" }],
  });
  assert.deepEqual(out.deadlines.map(d => [d.name, d.source, d.overdue]), [
    ["TP 3", "assignment", true],
    ["Parcial", "event", false],
    ["TP 4", "assignment", false],
  ]);
  assert.equal(out.skipped, 1);
  assert.equal(out.note, "Omití 1 filas sin fecha o con fecha ilegible.");
});

test("shapeDeadlines deduplica solo mismo curso, <=1h y nombre contenido", () => {
  const events = [{ id: 1, name: "Vencimiento de Entrega de TP 3", timesort: Date.parse("2026-12-01T22:30:00-03:00") / 1000, course: { id: 21, fullname: "Diseño" }, url: null }];
  const args = { now: NOW, daysBack: 7, daysAhead: 30, limit: 50, baseUrl: "https://campus.test", events,
    assignments: [{ course, items: [{ topic: "", name: "Entrega de TP 3", due: "martes, 1 de diciembre de 2026, 23:00", status: "No entregado", grade: null }] }] };
  assert.equal(shapeDeadlines(args).deadlines.length, 1);
  assert.equal(shapeDeadlines({ ...args, events: [{ ...events[0], timesort: Date.parse("2026-12-01T21:59:00-03:00") / 1000 }] }).deadlines.length, 2);
  assert.equal(shapeDeadlines({ ...args, events: [{ ...events[0], course: { id: 22, fullname: "Otra" } }] }).deadlines.length, 2);
});

test("shapeDeadlines no deduplica dos eventos del mismo curso", () => {
  const events = [
    { id: 1, name: "Clase 5", timesort: Date.parse("2026-12-01T10:00:00-03:00") / 1000, course: { id: 21, fullname: "Diseño" }, url: null },
    { id: 2, name: "Clase 5 practica", timesort: Date.parse("2026-12-01T10:30:00-03:00") / 1000, course: { id: 21, fullname: "Diseño" }, url: null },
  ];
  const out = shapeDeadlines({
    now: NOW, daysBack: 7, daysAhead: 30, limit: 50, baseUrl: "https://campus.test",
    events, assignments: [{ course, items: [] }],
  });
  assert.deepEqual(out.deadlines.map(d => d.name), ["Clase 5", "Clase 5 practica"]);
});

test("shapeDeadlines no deja que una tarea sin nombre tape un evento", () => {
  const events = [{ id: 1, name: "Clase 5", timesort: Date.parse("2026-12-01T23:00:00-03:00") / 1000, course: { id: 21, fullname: "Diseño" }, url: null }];
  const out = shapeDeadlines({
    now: NOW, daysBack: 7, daysAhead: 30, limit: 50, baseUrl: "https://campus.test", events,
    assignments: [{ course, items: [{ topic: "", name: "***", due: "martes, 1 de diciembre de 2026, 22:30", status: null, grade: null }] }],
  });
  assert.deepEqual(out.deadlines.map(d => d.source), ["assignment", "event"]);
});

test("shapeDeadlines no deja que un evento sin nombre tape una tarea", () => {
  const events = [{ id: 1, name: "***", timesort: Date.parse("2026-12-01T23:00:00-03:00") / 1000, course: { id: 21, fullname: "Diseño" }, url: null }];
  const out = shapeDeadlines({
    now: NOW, daysBack: 7, daysAhead: 30, limit: 50, baseUrl: "https://campus.test", events,
    assignments: [{ course, items: [{ topic: "", name: "TP 3", due: "martes, 1 de diciembre de 2026, 23:00", status: null, grade: null }] }],
  });
  assert.deepEqual(out.deadlines.map(d => d.source), ["assignment", "event"]);
});

test("shapeDeadlines respeta la ventana y el límite", () => {
  const item = (name: string, due: string) => ({ topic: "", name, due, status: null, grade: null });
  const out = shapeDeadlines({
    now: NOW, daysBack: 7, daysAhead: 30, limit: 1, baseUrl: "https://campus.test", events: [],
    assignments: [{ course, items: [item("Vieja", "martes, 17 de noviembre de 2026, 10:00"), item("Futura", "martes, 1 de diciembre de 2026, 10:00"), item("Lejana", "jueves, 1 de enero de 2027, 10:00")] }],
  });
  assert.deepEqual(out.deadlines.map(d => d.name), ["Futura"]);
  assert.equal(out.note, undefined);
});

test("shapeDeadlines cuenta la nota sobre la ventana antes del límite", () => {
  const item = (name: string, due: string) => ({ topic: "", name, due, status: null, grade: null });
  const out = shapeDeadlines({
    now: NOW, daysBack: 7, daysAhead: 30, limit: 1, baseUrl: "https://campus.test", events: [],
    assignments: [{ course, items: [item("Primera", "martes, 1 de diciembre de 2026, 10:00"), item("Segunda", "sábado, 5 de diciembre de 2026, 10:00")] }],
  });
  assert.deepEqual(out.deadlines.map(d => d.name), ["Primera"]);
  assert.equal(out.note, "Mostré 1 de 2 vencimientos.");
});
