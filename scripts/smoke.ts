import { createClient } from "../src/client.ts";
import { shapeAssignments, shapeContents, shapeCourses, shapeGrades } from "../src/shape.ts";
import { loadToken } from "../src/token.ts";

const baseUrl = process.env.MOODLE_URL?.trim();
if (!baseUrl) {
  console.error("Falta MOODLE_URL. Ejemplo: $env:MOODLE_URL='https://campusvirtual.frm.utn.edu.ar'");
  process.exit(1);
}

const client = createClient({ baseUrl, token: await loadToken() });

const courses = shapeCourses(await client.listCourses());
console.log(`cursos: ${courses.length}`);
for (const c of courses.slice(0, 10)) console.log(`- ${c.id}  ${c.shortname}  ${c.fullname}`);

const first = courses[0];
if (!first) {
  console.log("La cuenta no tiene cursos visibles.");
  process.exit(0);
}

const contents = shapeContents(await client.contents(first.id));
const files = contents.modules.reduce((n, m) => n + m.files.length, 0);
console.log(`contenidos de ${first.id}: ${contents.modules.length} módulos, ${files} archivos`);

const rawAssignments = await client.assignments(first.id);
const capped = (rawAssignments.courses ?? []).flatMap((c) => c.assignments ?? []).slice(0, 50);
const statuses = new Map(await Promise.all(capped.map(async (a) => [a.id, await client.submissionStatus(a.id)] as const)));
console.log(`tareas de ${first.id}: ${shapeAssignments(rawAssignments, statuses).assignments.length}`);
console.log(`notas de ${first.id}: ${shapeGrades(await client.grades(first.id)).length}`);
