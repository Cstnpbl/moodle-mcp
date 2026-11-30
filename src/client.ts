import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { callAjax, cookieHeader, MoodleAjaxError, relogin, type Relogin, type Session } from "./session.ts";
import { block, clean, mainText } from "./html.ts";
import { shapeAssignments, shapeContents, shapeCourses, shapeDeadlines, shapeEvents, shapeGrades, shapePost, type Announcement, type Assignment } from "./shape.ts";

const DAY_MS = 86_400_000;
const MAX_CALENDAR_PAGES = 20;
const TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
const MAX_FILE_BYTES = 25 * 1024 * 1024;
const MAX_FILES = 20;
const MAX_TEXT = 8_000;

const FRIENDLY: Record<string, string> = {
  nopermissions: "Tu cuenta no tiene permiso para eso en ese curso.",
  invalidparameter: "El campus rechazó un parámetro (¿curso inexistente?).",
};

export class MoodleError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "MoodleError";
    this.code = code;
  }
}

export function createClient(
  session: Session,
  fetchImpl: typeof fetch = fetch,
  reloginImpl: Relogin | false = relogin,
) {
  const base = session.base.replace(/\/+$/, "");
  const baseHost = new URL(base).host;

  async function ajax(methodname: string, args: Record<string, unknown> = {}): Promise<unknown> {
    try {
      return decode(await callAjax(session, methodname, args, fetchImpl, reloginImpl));
    } catch (err) {
      if (err instanceof MoodleAjaxError && FRIENDLY[err.code]) throw new MoodleError(err.code, FRIENDLY[err.code]);
      throw err;
    }
  }

  async function state(courseid: number): Promise<Record<string, any>> {
    return (await ajax("core_courseformat_get_state", { courseid })) as Record<string, any>;
  }

  async function request(url: string, timeoutMs = TIMEOUT_MS, retry = true): Promise<Response> {
    let res: Response;
    try {
      res = await fetchImpl(url, {
        headers: { Cookie: cookieHeader(session) },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new MoodleError("network", `No se pudo contactar el campus (${errorName(err)}).`);
    }
    if (!res.ok) throw new MoodleError(`http_${res.status}`, `El campus respondió HTTP ${res.status}.`);
    if (res.url && new URL(res.url).pathname.startsWith("/login/")) {
      if (reloginImpl && retry) {
        const fresh = await reloginImpl(session);
        Object.assign(session, fresh);
        return request(url, timeoutMs, false);
      }
      throw new MoodleError("sessionexpired", "La sesión caducó. Ejecuta `npm run login`.");
    }
    // Los fakes de test no traen url; undici en producción siempre la define.
    if (res.url && new URL(res.url).host !== baseHost) {
      throw new MoodleError("unsafe_url", "El campus redirigió a otro sitio; operación cancelada.");
    }
    return res;
  }

  async function listCourses() {
    return shapeCourses((await ajax("core_course_get_enrolled_courses_by_timeline_classification", {
      offset: 0,
      limit: 0,
      classification: "all",
    })) as { courses?: Record<string, any>[] });
  }

  async function contents(courseid: number) {
    return shapeContents(await state(courseid));
  }

  async function upcoming(courseid?: number, limit = 20) {
    const max = Math.min(50, Math.max(1, Math.trunc(Number.isFinite(limit) ? limit : 20)));
    const method = courseid === undefined
      ? "core_calendar_get_action_events_by_timesort"
      : "core_calendar_get_action_events_by_course";
    const data = (await ajax(method, {
      ...(courseid === undefined ? {} : { courseid }),
      timesortfrom: Math.floor(Date.now() / 1000),
      limitnum: Math.min(max + 1, 50),
    })) as { events: unknown[] };

    return shapeEvents(data.events, base, max);
  }

  async function announcements(courseid: number, limit = 5) {
    const max = Math.min(20, Math.max(1, Math.trunc(Number.isFinite(limit) ? limit : 5)));
    const raw = await state(courseid);
    const data = typeof raw.state === "string" ? (decode(raw.state) as Record<string, any>) : raw;
    const forums = (data.cm ?? []).filter(
      (cm: Record<string, any>) => cm.module === "forum" && cm.visible !== false && cm.uservisible !== false,
    );
    const forum = forums.find((cm: Record<string, any>) => /avis|novedad|noticia|news/i.test(String(cm.name ?? ""))) ?? forums[0];
    if (!forum) return { forum: null, posts: [], note: "La materia no tiene foros." };

    const view = await fetchText(`${base}/mod/forum/view.php?id=${forum.id}`);
    const ids = [...new Set([...view.matchAll(/discuss\.php\?d=(\d+)/g)].map((match) => match[1]))].slice(0, max);
    // Un hilo caído no debe matar los demás avisos: se salta y se cuenta.
    const posts: Announcement[] = [];
    let failed = 0;
    for (const id of ids) {
      try {
        posts.push(shapePost(await fetchText(`${base}/mod/forum/discuss.php?d=${id}`)));
      } catch {
        failed++;
      }
    }
    const note = failed > 0 ? `No pude leer ${failed} de ${ids.length} avisos.` : undefined;

    return { forum: { id: Number(forum.id), name: String(forum.name ?? "") }, posts, ...(note ? { note } : {}) };
  }

  async function deadlines(courseid?: number, daysBack = 7, daysAhead = 30, limit = 50) {
    const back = clampInt(daysBack, 7, 0, 60);
    const ahead = clampInt(daysAhead, 30, 0, 180);
    const max = clampInt(limit, 50, 1, 100);
    const now = Date.now();

    const courses = (await listCourses()).filter((course) => courseid === undefined || course.id === courseid);
    const errors: { course_id: number | null; message: string }[] = [];
    const sources: { course: { id: number; name: string }; items: Assignment[] }[] = [];
    let firstError: unknown = null;

    await pool(courses, 3, async (course) => {
      try {
        const items = await assignments(course.id);
        sources.push({ course: { id: course.id, name: course.fullname || course.shortname }, items });
      } catch (err) {
        firstError ??= err;
        errors.push({ course_id: course.id, message: messageOf(err) });
      }
    });

    let events: unknown[] = [];
    let calendarError: unknown = null;
    let calendarTruncated = false;
    try {
      const method = courseid === undefined ? "core_calendar_get_action_events_by_timesort" : "core_calendar_get_action_events_by_course";
      const from = Math.floor((now - back * DAY_MS) / 1000);
      const to = Math.floor((now + ahead * DAY_MS) / 1000);
      const found = new Map<string, Record<string, unknown>>();
      let cursor = from;
      let page = 0;
      // El campus rechaza limitnum > 50: se pagina por fecha hasta agotar la ventana o el tope de páginas.
      for (; page < MAX_CALENDAR_PAGES; page++) {
        const data = (await ajax(method, {
          ...(courseid === undefined ? {} : { courseid }),
          timesortfrom: cursor,
          timesortto: to,
          limitnum: 50,
        })) as { events?: unknown };
        const raw = data?.events;
        if (!Array.isArray(raw) || raw.some((event) => !Number.isFinite(Number(event?.timesort)))) {
          throw new MoodleError("parse_failed", "No pude leer el calendario del campus (¿cambió el formato?).");
        }
        let fresh = 0;
        for (const event of raw as Record<string, unknown>[]) {
          const key = `${event.id}|${event.timesort}|${event.name}`;
          if (found.has(key)) continue;
          found.set(key, event);
          fresh++;
        }
        if (raw.length < 50 || fresh === 0) break;
        // Sin +1: un +1 descartaría eventos empatados con el último de la página; el dedupe absorbe los repetidos.
        cursor = Math.max(...raw.map((event) => Number(event.timesort)));
        if (cursor > to) break;
      }
      calendarTruncated = page === MAX_CALENDAR_PAGES;
      events = [...found.values()];
    } catch (err) {
      calendarError = err;
    }

    // Sin tareas legibles y sin calendario no hay nada que mostrar: que se vea la causa.
    if (sources.length === 0 && calendarError) throw firstError ?? calendarError;
    if (calendarError) errors.push({ course_id: null, message: messageOf(calendarError) });
    errors.sort((a, b) => (a.course_id ?? Number.MAX_SAFE_INTEGER) - (b.course_id ?? Number.MAX_SAFE_INTEGER));

    const shaped = shapeDeadlines({ now, daysBack: back, daysAhead: ahead, limit: max, assignments: sources, events, baseUrl: base });
    const note = [shaped.note, calendarTruncated ? "El calendario tiene más eventos de los que puedo leer." : null]
      .filter(Boolean)
      .join(" ");
    return {
      deadlines: shaped.deadlines,
      ...(note ? { note } : {}),
      ...(errors.length > 0 ? { errors } : {}),
    };
  }

  async function assignments(courseid: number) {
    const html = await fetchText(`${base}/mod/assign/index.php?id=${courseid}`);
    const items = shapeAssignments(html);
    if (items.length === 0 && /mod\/assign\/view\.php/.test(html)) {
      throw new MoodleError("parse_failed", "No pude leer la tabla de tareas del campus (¿cambió el formato?).");
    }
    return items;
  }

  async function grades(courseid: number) {
    const html = await fetchText(`${base}/grade/report/user/index.php?id=${courseid}`);
    const items = shapeGrades(html);
    if (items.length === 0 && /class="[^"]*user-grade/.test(html)) {
      throw new MoodleError("parse_failed", "No pude leer la tabla de notas del campus (¿cambió el formato?).");
    }
    return items;
  }

  async function content(courseid: number, moduleid: number) {
    const data = await state(courseid);
    const cm = (data.cm ?? []).find((item: Record<string, any>) => Number(item.id) === moduleid);
    if (!cm) throw new MoodleError("not_found", `No encontré el módulo ${moduleid} en el curso ${courseid}.`);
    if (cm.uservisible === false) throw new MoodleError("not_visible", "Ese ítem no está disponible para tu usuario.");

    const module = String(cm.module ?? "");
    const type = String(cm.modname ?? module);
    const name = String(cm.name ?? "");
    const section = (data.section ?? []).find((item: Record<string, any>) => String(item.id) === String(cm.sectionid));
    const sectionUrl = section?.sectionurl ? assertCampusUrl(String(section.sectionurl)) : null;

    if (module === "resource" || module === "folder") {
      return { type, name, text: null, hint: "Es un archivo o carpeta: usá download_course_file." };
    }

    if (module === "url") {
      return {
        type, name,
        section: { title: String(section?.title ?? ""), summary: "" },
        text: null,
        hint: `Es un enlace externo: ${String(cm.url ?? "")}`,
      };
    }

    let summary = "";
    let sectionHtml = "";
    if (section?.hassummary && sectionUrl) {
      sectionHtml = await fetchText(sectionUrl);
      // Moodle manda la sección como `&section=N`; el ancla `#section-N` es la alternativa.
      const url = new URL(sectionUrl);
      const num = url.searchParams.get("section");
      const anchor = url.hash.replace(/^#/, "") || (num !== null ? `section-${num}` : "");
      const scope = anchor ? block(sectionHtml, `id="${anchor}"`) : "";
      summary = clean(block(scope || sectionHtml, 'class="summarytext"')).slice(0, 2_000);
    }

    let body: string;
    if (module === "label") {
      if (!sectionUrl) throw new MoodleError("no_content", "Ese ítem no tiene contenido legible.");
      sectionHtml ||= await fetchText(sectionUrl);
      body = clean(block(sectionHtml, `id="module-${moduleid}"`)).replace(/^Seleccionar actividad\s*/i, "");
    } else {
      body = mainText(await fetchText(assertCampusUrl(String(cm.url))));
    }

    const result = {
      type,
      name,
      section: { title: String(section?.title ?? ""), summary },
      text: body.length > MAX_TEXT ? `${body.slice(0, MAX_TEXT)}…` : body,
    };
    return body.trim() === "" ? { ...result, hint: "No pude extraer texto de esta página." } : result;
  }

  async function fetchText(url: string): Promise<string> {
    try {
      return await (await request(url)).text();
    } catch (err) {
      if (err instanceof MoodleError || err instanceof MoodleAjaxError) throw err;
      throw new MoodleError("network", "No pude leer la respuesta del campus. Probá de nuevo.");
    }
  }

  async function download(courseid: number, moduleid: number) {
    const data = await state(courseid);
    const cm = (data.cm ?? []).find((item: Record<string, any>) => Number(item.id) === moduleid);
    if (!cm) throw new MoodleError("not_found", `No encontré el módulo ${moduleid} en el curso ${courseid}.`);
    if (cm.uservisible === false) throw new MoodleError("not_visible", "Ese ítem no está disponible para tu usuario.");

    const urls: string[] = [];
    if (cm.module === "resource") {
      urls.push(assertCampusUrl(String(cm.url)));
    } else if (cm.module === "folder") {
      const html = await fetchText(assertCampusUrl(String(cm.url)));
      for (const match of html.matchAll(/href="([^"]*pluginfile\.php[^"]*)"/gi)) {
        urls.push(assertCampusUrl(new URL(match[1].replaceAll("&amp;", "&"), cm.url).href));
      }
    } else {
      throw new MoodleError("no_files", `El módulo es de tipo "${cm.module}"; solo descargo recursos y carpetas.`);
    }
    if (urls.length === 0) throw new MoodleError("no_files", "Ese módulo no tiene archivos descargables.");

    const dir = join(dataDir(), "files", String(courseid), String(moduleid));
    await mkdir(dir, { recursive: true });

    const files: Array<{ name: string; path: string; bytes: number }> = [];
    const used = new Set<string>();
    for (const url of urls.slice(0, MAX_FILES)) {
      const res = await request(url, DOWNLOAD_TIMEOUT_MS);
      const finalUrl = res.url ? new URL(res.url) : new URL(url);
      if (finalUrl.host !== baseHost) throw new MoodleError("unsafe_url", "El archivo apunta fuera del campus; descarga cancelada.");
      if ((res.headers.get("content-type") ?? "").startsWith("text/html")) {
        throw new MoodleError("not_downloadable", "El campus devolvió una página web en lugar del archivo (¿recurso oculto o restringido?).");
      }

      const declared = Number(res.headers.get("content-length") ?? "0");
      if (declared > MAX_FILE_BYTES) throw new MoodleError("too_large", "El archivo supera 25 MB.");

      let body: Buffer;
      try {
        body = Buffer.from(await res.arrayBuffer());
      } catch {
        throw new MoodleError("network", "No pude leer la respuesta del campus. Probá de nuevo.");
      }
      if (body.length > MAX_FILE_BYTES) throw new MoodleError("too_large", "El archivo supera 25 MB.");

      const name = uniqueName(safeName(fileName(finalUrl) || String(cm.name ?? "archivo")), used);
      used.add(name.toLowerCase());
      const path = join(dir, name);
      await writeFile(path, body);
      files.push({ name, path, bytes: body.length });
    }
    return {
      dir,
      files,
      ...(urls.length > MAX_FILES ? { note: `Bajé ${MAX_FILES} de ${urls.length} archivos.` } : {}),
    };
  }

  function assertCampusUrl(raw: string): string {
    const url = new URL(raw, base);
    if (url.protocol !== "https:" || url.host !== baseHost) {
      throw new MoodleError("unsafe_url", "El enlace apunta fuera del campus; operación cancelada.");
    }
    return url.href;
  }

  return { listCourses, contents, assignments, grades, download, content, upcoming, announcements, deadlines };
}

export type MoodleClient = ReturnType<typeof createClient>;

export function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/^\.+/, "").trim();
  return (cleaned || "archivo").slice(0, 120);
}

function uniqueName(name: string, used: Set<string>): string {
  if (!used.has(name.toLowerCase())) return name;
  const dot = name.lastIndexOf(".");
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const ext = dot > 0 ? name.slice(dot) : "";
  let n = 2;
  while (used.has(`${stem}-${n}${ext}`.toLowerCase())) n++;
  return `${stem}-${n}${ext}`;
}

function fileName(url: URL): string {
  const raw = url.pathname.split("/").pop() ?? "";
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

function dataDir(): string {
  const local = process.env.LOCALAPPDATA;
  if (!local) throw new Error("moodle-mcp requiere Windows.");
  return join(local, "moodle-mcp");
}

// El AJAX de Moodle 4.5 devuelve a veces el estado del curso como string JSON anidado.
function decode(value: unknown): unknown {
  let current = value;
  for (let i = 0; i < 3 && typeof current === "string"; i++) {
    try {
      current = JSON.parse(current);
    } catch {
      return current;
    }
  }
  return current;
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : "error de red";
}

function messageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function clampInt(value: number, fallback: number, min: number, max: number): number {
  const n = Math.trunc(Number(value));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : fallback;
}

async function pool<T>(items: T[], size: number, task: (item: T) => Promise<void>): Promise<void> {
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) await task(items[next++]);
  }));
}
