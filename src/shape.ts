import { column, findTable } from "./html.ts";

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
  visible: boolean;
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

export interface Grade {
  item: string;
  weight: string | null;
  grade: string | null;
  range: string | null;
  percentage: string | null;
  feedback: string | null;
}

const MAX_ITEMS = 200;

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
        visible: true,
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

function pick(cells: string[], index: number): string | null {
  if (index < 0) return null;
  const value = cells[index]?.trim() ?? "";
  return value && value !== "-" ? value : null;
}
