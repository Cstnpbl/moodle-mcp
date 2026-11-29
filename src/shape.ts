import type { RawAssignments, RawContents, RawGrades, RawSubmissionStatus } from "./client.ts";

export interface Course {
  id: number;
  shortname: string;
  fullname: string;
  visible: boolean;
}

export interface Module {
  id: number;
  section: string;
  type: string;
  name: string;
  files: Array<{ name: string; size: number | null; mime: string | null }>;
}

export interface Assignment {
  id: number;
  name: string;
  due: string | null;
  status: string | null;
  grade: string | null;
}

export interface GradeItem {
  item: string;
  grade: string | null;
  percentage: string | null;
}

const MAX_MODULES = 200;
const MAX_ASSIGNMENTS = 50;

export function shapeCourses(raw: unknown): Course[] {
  if (!Array.isArray(raw)) return [];
  return raw.map((course) => {
    const c = course as Record<string, unknown>;
    return {
      id: Number(c.id),
      shortname: String(c.shortname ?? ""),
      fullname: String(c.fullname ?? ""),
      visible: Number(c.visible ?? 1) === 1,
    };
  });
}

export function shapeContents(raw: RawContents): { modules: Module[]; note?: string } {
  const modules: Module[] = [];
  for (const section of raw.sections ?? []) {
    for (const module of section.modules ?? []) {
      if (module.visible === 0) continue;
      const files = (module.contents ?? [])
        .filter((f) => f.fileurl)
        .map((f) => ({ name: f.filename ?? "", size: f.filesize ?? null, mime: f.mimetype ?? null }));
      modules.push({
        id: module.id,
        section: section.name?.trim() || "General",
        type: module.modname ?? "unknown",
        name: module.name ?? "",
        files,
      });
    }
  }
  if (modules.length <= MAX_MODULES) return { modules };
  return { modules: modules.slice(0, MAX_MODULES), note: `Lista cortada a ${MAX_MODULES} módulos.` };
}

export function shapeAssignments(
  raw: RawAssignments,
  statuses: Map<number, RawSubmissionStatus>,
): { assignments: Assignment[]; note?: string } {
  const all = (raw.courses ?? []).flatMap((c) => c.assignments ?? []);
  const assignments = all.slice(0, MAX_ASSIGNMENTS).map((a) => {
    const status = statuses.get(a.id);
    return {
      id: a.id,
      name: a.name ?? "",
      due: isoDate(a.duedate),
      status: status?.lastattempt?.submission?.status ?? null,
      grade: status?.feedback?.grade?.gradeformatted ?? null,
    };
  });
  if (all.length <= MAX_ASSIGNMENTS) return { assignments };
  return { assignments, note: `Solo se consultó el estado de las primeras ${MAX_ASSIGNMENTS} tareas; hay ${all.length}.` };
}

export function shapeGrades(raw: RawGrades): GradeItem[] {
  const items = raw.usergrades?.[0]?.gradeitems ?? [];
  return items
    .filter((i) => i.hidden !== true)
    .map((i) => ({
      item: i.itemname ?? "",
      grade: i.gradeformatted ?? null,
      percentage: i.percentageformatted ?? null,
    }));
}

export function isoDate(seconds: number | undefined): string | null {
  if (!seconds || seconds <= 0) return null;
  return new Date(seconds * 1000).toISOString();
}
