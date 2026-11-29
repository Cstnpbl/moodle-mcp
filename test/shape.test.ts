import assert from "node:assert/strict";
import { test } from "node:test";
import {
  isoDate,
  shapeAssignments,
  shapeContents,
  shapeCourses,
  shapeGrades,
} from "../src/shape.ts";

test("shapeCourses keeps the four public fields", () => {
  const out = shapeCourses([
    { id: 1, shortname: "prog1", fullname: "Programación I", visible: 1 },
    { id: 2, shortname: "bd", fullname: "Base de Datos", visible: 0 },
  ]);
  assert.deepEqual(out, [
    { id: 1, shortname: "prog1", fullname: "Programación I", visible: true },
    { id: 2, shortname: "bd", fullname: "Base de Datos", visible: false },
  ]);
});

test("shapeContents handles resource, folder, url and hidden modules", () => {
  const raw = {
    sections: [
      {
        name: "General",
        modules: [
          {
            id: 10,
            name: "Programa",
            modname: "resource",
            contents: [
              {
                filename: "programa.pdf",
                fileurl: "https://campus.test/webservice/pluginfile.php/1/programa.pdf",
                filesize: 1234,
                mimetype: "application/pdf",
              },
            ],
          },
          { id: 11, name: "Oculto", modname: "page", visible: 0 },
        ],
      },
      {
        name: "Unidad 1",
        modules: [
          {
            id: 12,
            name: "Materiales",
            modname: "folder",
            contents: [
              { filename: "a.pdf", fileurl: "https://campus.test/a.pdf" },
              { filename: "b.pdf", fileurl: "https://campus.test/b.pdf" },
            ],
          },
          { id: 13, name: "Enlace", modname: "url" },
        ],
      },
    ],
  };

  const { modules } = shapeContents(raw);
  assert.equal(modules.length, 3);
  assert.deepEqual(modules[0], {
    id: 10,
    section: "General",
    type: "resource",
    name: "Programa",
    files: [{ name: "programa.pdf", size: 1234, mime: "application/pdf" }],
  });
  assert.equal(modules[1].files.length, 2);
  assert.deepEqual(modules[2].files, []);
  assert.equal("url" in modules[1], false);
});

test("shapeContents caps long lists", () => {
  const modules = Array.from({ length: 250 }, (_, i) => ({ id: i + 1, name: `m${i}`, modname: "page" }));
  const out = shapeContents({ sections: [{ name: "S", modules }] });
  assert.equal(out.modules.length, 200);
  assert.match(out.note ?? "", /cortada/);
});

test("shapeAssignments merges submission status and grades", () => {
  const raw = {
    courses: [
      {
        assignments: [
          { id: 100, name: "TP1", duedate: 1764550800 },
          { id: 101, name: "TP2", duedate: 0 },
        ],
      },
    ],
  };
  const statuses = new Map([
    [100, { lastattempt: { submission: { status: "submitted" } }, feedback: { grade: { gradeformatted: "8,00" } } }],
  ]);
  const { assignments } = shapeAssignments(raw, statuses);
  assert.equal(assignments[0].status, "submitted");
  assert.equal(assignments[0].grade, "8,00");
  assert.match(assignments[0].due ?? "", /^2025-12-01T/);
  assert.equal(assignments[1].due, null);
  assert.equal(assignments[1].status, null);
});

test("shapeGrades drops hidden items", () => {
  const raw = {
    usergrades: [
      {
        gradeitems: [
          { itemname: "Curso", gradeformatted: "9,00", percentageformatted: "90 %", itemtype: "course" },
          { itemname: "TP1", gradeformatted: "8,00", hidden: true },
        ],
      },
    ],
  };
  assert.deepEqual(shapeGrades(raw), [{ item: "Curso", grade: "9,00", percentage: "90 %" }]);
});

test("isoDate converts seconds and rejects empty values", () => {
  assert.equal(isoDate(0), null);
  assert.equal(isoDate(undefined), null);
  assert.equal(isoDate(1764550800), new Date(1764550800 * 1000).toISOString());
});
