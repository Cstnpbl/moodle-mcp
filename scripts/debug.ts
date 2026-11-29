import { callAjax, cookieHeader, loadSession, MoodleAjaxError } from "../src/session.ts";

const session = await loadSession();
console.log(
  "base:",
  session.base,
  "| cookies:",
  session.cookies.map((cookie) => cookie.name).join(","),
  "| sesskey:",
  session.sesskey.length,
  "chars | guardada:",
  session.savedAt,
);

function show(error: unknown) {
  console.log("ERROR", error instanceof MoodleAjaxError ? `${error.code}: ${error.message}` : (error as Error).message);
}

async function step(name: string, run: () => Promise<void>) {
  console.log(`\n== ${name}`);
  try {
    await run();
  } catch (error) {
    show(error);
  }
}

type Course = { id: number; fullname: string; shortname: string };
let courses: Course[] = [];

await step("cursos", async () => {
  const data = await callAjax(session, "core_course_get_enrolled_courses_by_timeline_classification", {
    offset: 0,
    limit: 0,
    classification: "all",
  });
  courses = data.courses as Course[];
  for (const course of courses) console.log(course.id, course.fullname);
});

const course = courses.find((item) => /ISI/i.test(item.fullname)) ?? courses[0];
if (!course) throw new Error("Sin cursos; nada más que probar.");

let cms: Array<Record<string, any>> = [];

await step(`estructura de ${course.id}`, async () => {
  let state: any = await callAjax(session, "core_courseformat_get_state", { courseid: course.id });
  while (typeof state === "string") state = JSON.parse(state);
  console.log("tipo:", Array.isArray(state) ? "array" : typeof state, "| claves:", Object.keys(state).slice(0, 10).join(","));
  console.log("secciones:", state.section?.length, "| cm:", state.cm?.length);
  console.log("elemento 0:", JSON.stringify(state.cm?.[0] ?? state.section?.[0] ?? state).slice(0, 400));
  const flat = (Array.isArray(state) ? state : (state.cm ?? [])).flatMap((item: Record<string, any>) =>
    Array.isArray(item.cm) ? item.cm : [item],
  );
  cms = flat as Array<Record<string, any>>;
  console.log("cms:", cms.length, "| claves cm:", Object.keys(cms[0] ?? {}).join(","));
  const modules = [...new Set(cms.map((cm) => cm.module))];
  console.log("módulos:", modules.join(","));
  const sample = cms.find((cm) => cm.module === "resource") ?? cms.find((cm) => cm.module === "folder") ?? cms[0];
  if (sample) {
    console.log("cm ejemplo:", JSON.stringify(sample).slice(0, 400));
    console.log("url:", sample.url);
  }
});

await step("course_module", async () => {
  const target = cms.find((cm) => cm.module === "resource") ?? cms.find((cm) => cm.module === "folder");
  if (!target) return console.log("sin resource/folder");
  const data = await callAjax(session, "core_course_get_course_module", { cmid: target.id });
  const cm = data.cm as Record<string, any>;
  console.log("claves cm:", Object.keys(cm).join(","));
  console.log("contents:", JSON.stringify(cm.contents ?? null).slice(0, 500));
});

await step("calendario", async () => {
  const data = await callAjax(session, "core_calendar_get_action_events_by_course", {
    courseid: course.id,
    limitnum: 20,
  });
  const events = (data.events ?? []) as Array<Record<string, any>>;
  console.log("eventos:", events.length);
  for (const event of events.slice(0, 3)) {
    console.log(" ", event.name, "|", new Date(event.timesort * 1000).toISOString(), "|", event.url);
  }
});

await step("notas", async () => {
  const data = await callAjax(session, "core_grades_get_gradeitems", { courseid: course.id });
  const items = (data.gradeItems ?? data.items ?? []) as Array<Record<string, any>>;
  console.log("items:", items.length);
  console.log(JSON.stringify(items[0] ?? null, null, 1).slice(0, 700));
});

await step("descarga resource", async () => {
  const cm = cms.find((item) => item.module === "resource");
  if (!cm) return console.log("sin resource");
  const res = await fetch(cm.url, { headers: { Cookie: cookieHeader(session) } });
  const buffer = Buffer.from(await res.arrayBuffer());
  console.log(
    "status:",
    res.status,
    "| final:",
    res.url.replace(/token=[^&]+/, "token=***"),
    "| type:",
    res.headers.get("content-type"),
    "| bytes:",
    buffer.length,
    "| magic:",
    buffer.subarray(0, 5).toString("latin1"),
  );
});

await step("folder", async () => {
  const cm = cms.find((item) => item.module === "folder");
  if (!cm) return console.log("sin folder");
  const res = await fetch(cm.url, { headers: { Cookie: cookieHeader(session) } });
  const html = await res.text();
  const links = [...html.matchAll(/href="([^"]*pluginfile\.php[^"]*)"/gi)].map((match) =>
    match[1].replace(/token=[^&]+/, "token=***"),
  );
  console.log("status:", res.status, "| enlaces:", links.length);
  for (const link of links.slice(0, 3)) console.log(" ", link.slice(0, 200));
});

function rows(html: string, max = 8): string[] {
  return [...html.matchAll(/<tr\b[\s\S]*?<\/tr>/gi)]
    .slice(0, max)
    .map((match) => match[0].replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 160));
}

await step("html tareas", async () => {
  const url = `${session.base}/mod/assign/index.php?id=${course.id}`;
  const res = await fetch(url, { headers: { Cookie: cookieHeader(session) } });
  const html = await res.text();
  console.log("status:", res.status, "len:", html.length, "filas:", (html.match(/<tr\b/gi) ?? []).length);
  for (const row of rows(html)) console.log(" ", row);
});

await step("html notas", async () => {
  const url = `${session.base}/grade/report/user/index.php?id=${course.id}`;
  const res = await fetch(url, { headers: { Cookie: cookieHeader(session) } });
  const html = await res.text();
  console.log("status:", res.status, "len:", html.length, "filas:", (html.match(/<tr\b/gi) ?? []).length);
  for (const row of rows(html)) console.log(" ", row);
});

await step("html curso", async () => {
  const url = `${session.base}/course/view.php?id=${course.id}`;
  const res = await fetch(url, { headers: { Cookie: cookieHeader(session) } });
  const html = await res.text();
  console.log("status:", res.status, "len:", html.length);
  const links = [...html.matchAll(/href="([^"]*\/mod\/(?:resource|folder)\/view\.php\?id=\d+)"/gi)];
  for (const link of links.slice(0, 5)) console.log(" ", link[1]);
});
