import { block, clean, column, findTable } from "./html.ts";

export interface Course {
  id: number;
  shortname: string;
  fullname: string;
}

export interface ContentItem {
  id: number;
  name: string;
  type: string;
  url: string;
}

export interface Section {
  title: string;
  items: ContentItem[];
}

export interface Assignment {
  topic: string;
  name: string;
  due: string | null;
  status: string | null;
  grade: string | null;
}

export interface Deadline {
  course: { id: number; name: string };
  name: string;
  due: string;
  source: "assignment" | "event";
  overdue: boolean;
  status?: string | null;
  url: string | null;
}

export interface Grade {
  item: string;
  weight: string | null;
  grade: string | null;
  range: string | null;
  percentage: string | null;
  feedback: string | null;
}

export interface UpcomingEvent {
  when: string;
  course: { id: number; name: string };
  name: string;
  type: string | null;
  url: string | null;
}

export interface Announcement {
  subject: string;
  author: string | null;
  when: string | null;
  text: string;
  truncated: boolean;
}

const MAX_ITEMS = 200;
const DAY_MS = 86_400_000;

type Raw = Record<string, any>;

export function shapeCourses(data: { courses?: Raw[] } | undefined): Course[] {
  return (data?.courses ?? []).map((course) => ({
    id: Number(course.id),
    shortname: String(course.shortname ?? ""),
    fullname: String(course.fullname ?? ""),
  }));
}

export function shapeContents(state: Raw, max = MAX_ITEMS): { sections: Section[]; note?: string } {
  const modules = new Map<string, Raw>();
  for (const cm of state.cm ?? []) modules.set(String(cm.id), cm);

  const sections: Section[] = [];
  let count = 0;
  let truncated = false;

  for (const raw of state.section ?? []) {
    if (raw.visible === false) continue;
    const items: ContentItem[] = [];
    for (const id of raw.cmlist ?? []) {
      const cm = modules.get(String(id));
      if (!cm || cm.visible === false || cm.uservisible === false) continue;
      if (count >= max) {
        truncated = true;
        break;
      }
      items.push({
        id: Number(cm.id),
        name: String(cm.name ?? ""),
        type: String(cm.module ?? ""),
        url: String(cm.url ?? ""),
      });
      count++;
    }
    if (items.length > 0) sections.push({ title: String(raw.title ?? "").trim() || "General", items });
    if (truncated) break;
  }

  return truncated ? { sections, note: `Lista cortada a ${max} módulos.` } : { sections };
}

export function shapeAssignments(html: string): Assignment[] {
  const table = findTable(html, /fecha de entrega|due date/i);
  if (!table) return [];

  const topic = column(table.headers, /^tema$/i, /^topic$/i);
  const title = column(table.headers, /^tareas?$/i, /^assignments?$/i);
  const due = column(table.headers, /fecha de entrega/i, /due date/i);
  const status = column(table.headers, /^entrega$/i, /^submission$/i);
  const grade = column(table.headers, /^calificación$/i, /^grade$/i);

  return table.rows
    .map((cells) => ({
      topic: cells[topic] ?? cells[0] ?? "",
      name: cells[title] ?? cells[1] ?? "",
      due: pick(cells, due),
      status: pick(cells, status),
      grade: pick(cells, grade),
    }))
    .filter((assignment) => assignment.name.length > 0);
}

export function shapeGrades(html: string): Grade[] {
  const table = findTable(html, /ítem de calificación|grade item/i);
  if (!table) return [];

  const item = column(table.headers, /ítem de calificación/i, /grade item/i);
  const weight = column(table.headers, /ponderación/i, /weight/i);
  const grade = column(table.headers, /^calificación$/i, /^grade$/i);
  const range = column(table.headers, /^rango$/i, /^range$/i);
  const percentage = column(table.headers, /^porcentaje$/i, /^percentage$/i);
  const feedback = column(table.headers, /retroalimentación/i, /feedback/i);

  return table.rows
    .filter((cells) => cells.length >= 3)
    .map((cells) => ({
      item: cells[item] ?? "",
      weight: pick(cells, weight),
      grade: pick(cells, grade),
      range: pick(cells, range),
      percentage: pick(cells, percentage),
      feedback: pick(cells, feedback),
    }))
    .filter((row) => row.item.length > 0);
}

export function shapeEvents(events: unknown[], baseUrl: string, limit: number): { events: UpcomingEvent[]; note?: string } {
  if (!Array.isArray(events)) throw new Error("No pude leer el calendario del campus (¿cambió el formato?).");

  const host = new URL(baseUrl).host;
  const shaped: UpcomingEvent[] = [];

  for (const raw of events as Raw[]) {
    let url: string | null = null;
    if (raw.url) {
      try {
        const resolved = new URL(String(raw.url), baseUrl);
        if (resolved.host !== host) continue;
        url = resolved.href;
      } catch {
        continue;
      }
    }
    const date = new Date(Number(raw.timesort) * 1000);
    if (Number.isNaN(date.getTime())) throw new Error("No pude leer el calendario del campus (¿cambió el formato?).");
    shaped.push({
      when: isoLocal(date),
      course: { id: Number(raw.course?.id), name: String(raw.course?.fullname ?? "") },
      name: String(raw.name ?? ""),
      type: String(raw.eventtype || raw.modulename || "") || null,
      url,
    });
  }

  shaped.sort((a, b) => Date.parse(a.when) - Date.parse(b.when));
  const shown = shaped.slice(0, limit);
  return shaped.length > limit ? { events: shown, note: `Mostré ${limit} eventos; hay más.` } : { events: shown };
}

export function shapePost(html: string, max = 4000): Announcement {
  const subjectHtml = block(html, 'data-region-content="forum-post-core-subject"');
  const subject = clean(subjectHtml || /<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(html)?.[1] || "");

  const time = /<time\b[^>]*\bdatetime="([^"]*)"/i.exec(html);
  let author: string | null = null;
  if (time) {
    // El autor es el último enlace de usuario antes de la fecha de la publicación.
    const anchors = [...html.slice(0, time.index).matchAll(/<a\b[^>]*href="[^"]*\/user\/view\.php[^"]*"[^>]*>([\s\S]*?)<\/a>/gi)];
    author = clean(anchors.at(-1)?.[1] ?? "") || null;
  }
  author ??= clean(/<address\b[^>]*>([\s\S]*?)<\/address>/i.exec(html)?.[1] ?? "") || null;

  const body = block(html, "post-content-container");
  // Sin contenedor, mainText puede devolver una página de "sin permiso" como si fuera el post.
  let text = body ? clean(body) : "";
  if (subject && text.startsWith(`${subject} `)) text = text.slice(subject.length + 1);

  return { subject, author, when: time?.[1] || null, text: text.slice(0, max), truncated: text.length > max };
}

const MONTHS: Record<string, number> = {
  enero: 0,
  febrero: 1,
  marzo: 2,
  abril: 3,
  mayo: 4,
  junio: 5,
  julio: 6,
  agosto: 7,
  septiembre: 8,
  octubre: 9,
  noviembre: 10,
  diciembre: 11,
};

export function parseSpanishDue(text: string | null): string | null {
  if (!text) return null;
  const m = /^(?:[a-záéíóúñ]+,\s*)?(\d{1,2}) de ([a-záéíóú]+) de (\d{4}), (\d{1,2}):(\d{2})$/i.exec(text.trim());
  if (!m) return null;

  const month = MONTHS[m[2].normalize("NFD").replace(/\p{Diacritic}/gu, "").toLowerCase()];
  if (month === undefined) return null;
  const day = Number(m[1]);
  const year = Number(m[3]);
  const hour = Number(m[4]);
  const minute = Number(m[5]);

  // Validar componentes en UTC rechaza 31/02 y horas fuera de rango.
  const check = new Date(Date.UTC(year, month, day, hour, minute));
  if (
    check.getUTCFullYear() !== year ||
    check.getUTCMonth() !== month ||
    check.getUTCDate() !== day ||
    check.getUTCHours() !== hour ||
    check.getUTCMinutes() !== minute
  ) {
    return null;
  }

  const pad = (value: number) => String(value).padStart(2, "0");
  return `${year}-${pad(month + 1)}-${pad(day)}T${pad(hour)}:${pad(minute)}:00-03:00`;
}

export function normName(value: string): string {
  let text = value.toLowerCase().normalize("NFD").replace(/\p{Diacritic}/gu, "");
  let stripped = text.replace(/^(?:vencimiento de |entrega de )/, "");
  while (stripped !== text) {
    text = stripped;
    stripped = text.replace(/^(?:vencimiento de |entrega de )/, "");
  }
  return text.replace(/[^a-z0-9]+/g, " ").trim();
}

export function shapeDeadlines(args: {
  now: number;
  daysBack: number;
  daysAhead: number;
  limit: number;
  assignments: { course: { id: number; name: string }; items: Assignment[] }[];
  events: unknown[];
  baseUrl: string;
}): { deadlines: Deadline[]; note?: string; skipped: number } {
  const from = args.now - args.daysBack * DAY_MS;
  const to = args.now + args.daysAhead * DAY_MS;
  const candidates: Deadline[] = [];
  let skipped = 0;

  for (const { course, items } of args.assignments) {
    for (const item of items) {
      const due = parseSpanishDue(item.due);
      if (!due) {
        skipped++;
        continue;
      }
      const ms = Date.parse(due);
      if (ms < from) continue;
      candidates.push({
        course: { id: course.id, name: course.name },
        name: item.name,
        due,
        source: "assignment",
        overdue: ms < args.now && !/^(entregado|enviado|calificado)/i.test(item.status ?? ""),
        status: item.status,
        url: null,
      });
    }
  }

  for (const event of shapeEvents(args.events, args.baseUrl, Number.MAX_SAFE_INTEGER).events) {
    const ms = Date.parse(event.when);
    if (ms < from) continue;
    const name = normName(event.name);
    const duplicate = name.length > 0 && candidates.some((deadline) => {
      const other = normName(deadline.name);
      return (
        deadline.course.id === event.course.id &&
        Math.abs(Date.parse(deadline.due) - ms) <= 3_600_000 &&
        (other.includes(name) || name.includes(other))
      );
    });
    if (duplicate) continue;
    candidates.push({
      course: event.course,
      name: event.name,
      due: event.when,
      source: "event",
      overdue: false,
      url: event.url,
    });
  }

  const inWindow = candidates.filter((deadline) => Date.parse(deadline.due) <= to);
  inWindow.sort((a, b) => Date.parse(a.due) - Date.parse(b.due));
  const deadlines = inWindow.slice(0, args.limit);

  const notes: string[] = [];
  if (skipped > 0) notes.push(`Omití ${skipped} filas con fecha ilegible.`);
  // M cuenta los candidatos desde daysBack; el brief pide este total aunque daysAhead también recorte.
  if (candidates.length > deadlines.length) notes.push(`Mostré ${deadlines.length} de ${candidates.length} vencimientos.`);

  return notes.length > 0 ? { deadlines, note: notes.join(" "), skipped } : { deadlines, skipped };
}

function isoLocal(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, "0");
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? "+" : "-";
  const abs = Math.abs(offset);
  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

function pick(cells: string[], index: number): string | null {
  if (index < 0) return null;
  const value = cells[index]?.trim() ?? "";
  return value && !/^[-–—]$|^sin calificar$/i.test(value) ? value : null;
}
