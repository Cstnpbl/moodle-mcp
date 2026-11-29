import { createWriteStream } from "node:fs";
import { mkdir, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";

export interface RawFile {
  filename?: string;
  fileurl?: string;
  filesize?: number;
  mimetype?: string;
}

export interface RawModule {
  id: number;
  name?: string;
  modname?: string;
  visible?: number;
  contents?: RawFile[];
}

export interface RawSection {
  name?: string;
  modules?: RawModule[];
}

export interface RawContents {
  sections?: RawSection[];
}

export interface RawAssignment {
  id: number;
  name?: string;
  duedate?: number;
  cutoffdate?: number;
}

export interface RawAssignments {
  courses?: Array<{ assignments?: RawAssignment[] }>;
}

export interface RawGradeItem {
  itemname?: string;
  itemtype?: string;
  gradeformatted?: string;
  percentageformatted?: string;
  hidden?: boolean;
}

export interface RawGrades {
  usergrades?: Array<{ gradeitems?: RawGradeItem[] }>;
}

export interface RawSubmissionStatus {
  lastattempt?: { submission?: { status?: string } };
  feedback?: { grade?: { gradeformatted?: string } };
}

const TIMEOUT_MS = 15_000;
const DOWNLOAD_TIMEOUT_MS = 60_000;
export const MAX_FILE_BYTES = 25 * 1024 * 1024;
export const MAX_FILES = 20;

const FRIENDLY: Record<string, string> = {
  invalidtoken: "Token inválido o caducado. Genera otro (README#token).",
  accessexception: "Tu cuenta no tiene permiso para eso en ese curso.",
  nopermissions: "Tu cuenta no tiene permiso para eso en ese curso.",
  enablewsdescription: "El campus no tiene habilitado el servicio móvil.",
  servicenotavailable: "El campus no tiene habilitado el servicio móvil.",
  webservicesnotenabled: "El campus no tiene habilitado el servicio móvil.",
};

export class MoodleError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.code = code;
    this.name = "MoodleError";
  }
}

export interface ClientOptions {
  baseUrl: string;
  token: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}

export function createClient({ baseUrl, token, fetchImpl = fetch, timeoutMs = TIMEOUT_MS }: ClientOptions) {
  const base = baseUrl.replace(/\/+$/, "");
  const baseHost = new URL(base).host;
  let cachedUserid: number | undefined;

  function clean(text: string): string {
    return text
      .replace(/<[^>]*>/g, " ")
      .replace(/\s+/g, " ")
      .trim()
      .replaceAll(token, "***")
      .slice(0, 200);
  }

  async function call<T>(
    fn: string,
    params: Record<string, string | number | ReadonlyArray<string | number>> = {},
  ): Promise<T> {
    const body = new URLSearchParams();
    body.set("wstoken", token);
    body.set("wsfunction", fn);
    body.set("moodlewsrestformat", "json");
    for (const [key, value] of Object.entries(params)) {
      if (Array.isArray(value)) value.forEach((item, i) => body.set(`${key}[${i}]`, String(item)));
      else body.set(key, String(value));
    }

    let res: Response;
    try {
      res = await fetchImpl(`${base}/webservice/rest/server.php`, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body,
        redirect: "error",
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      throw new MoodleError("network", `No se pudo contactar el campus (${errorName(err)}).`);
    }

    if (!res.ok) throw new MoodleError(`http_${res.status}`, `El campus respondió HTTP ${res.status}.`);

    const data = (await res.json()) as unknown;
    if (isApiError(data)) {
      const known = FRIENDLY[data.errorcode];
      const detail = data.message ? clean(data.message) : "";
      throw new MoodleError(data.errorcode, known ?? (detail ? `Moodle devolvió ${data.errorcode}: ${detail}` : `Moodle devolvió ${data.errorcode}.`));
    }
    return data as T;
  }

  async function userid(): Promise<number> {
    if (cachedUserid) return cachedUserid;
    const info = await call<{ userid: number }>("core_webservice_get_site_info");
    cachedUserid = info.userid;
    return info.userid;
  }

  async function listCourses(): Promise<unknown> {
    return call("core_enrol_get_users_courses", { userid: await userid() });
  }

  async function contents(courseid: number): Promise<RawContents> {
    return call<RawContents>("core_course_get_contents", { courseid });
  }

  async function assignments(courseid: number): Promise<RawAssignments> {
    return call<RawAssignments>("mod_assign_get_assignments", { courseids: [courseid] });
  }

  async function submissionStatus(assignid: number): Promise<RawSubmissionStatus> {
    return call<RawSubmissionStatus>("mod_assign_get_submission_status", { assignid });
  }

  async function grades(courseid: number): Promise<RawGrades> {
    return call<RawGrades>("gradereport_user_get_grade_items", { courseid, userid: await userid() });
  }

  function filesDir(courseid: number): string {
    const root = process.env.LOCALAPPDATA
      ? join(process.env.LOCALAPPDATA, "moodle-mcp")
      : join(homedir(), ".local", "share", "moodle-mcp");
    return join(root, "files", String(courseid));
  }

  async function downloadOne(fileurl: string, dir: string, name: string): Promise<{ path: string; size: number }> {
    const url = new URL(fileurl);
    if (url.host !== baseHost) throw new MoodleError("unsafe_url", "El archivo apunta fuera del campus; descarga cancelada.");
    url.searchParams.set("token", token);

    let res: Response;
    try {
      res = await fetchImpl(url, { redirect: "error", signal: AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS) });
    } catch (err) {
      throw new MoodleError("network", `No se pudo descargar el archivo (${errorName(err)}).`);
    }
    if (!res.ok) throw new MoodleError(`http_${res.status}`, `La descarga respondió HTTP ${res.status}.`);

    const declared = Number(res.headers.get("content-length") ?? "0");
    if (declared > MAX_FILE_BYTES) throw new MoodleError("too_large", "El archivo supera 25 MB.");

    await mkdir(dir, { recursive: true });
    const target = join(dir, `${safeName(name)}`);
    await pipeline(Readable.fromWeb(res.body as never), createWriteStream(target));

    const size = (await stat(target)).size;
    if (size > MAX_FILE_BYTES) {
      await rm(target, { force: true });
      throw new MoodleError("too_large", "El archivo supera 25 MB.");
    }
    return { path: target, size };
  }

  async function downloadModuleFiles(courseid: number, moduleid: number) {
    const raw = await contents(courseid);
    const module = (raw.sections ?? []).flatMap((s) => s.modules ?? []).find((m) => m.id === moduleid);
    if (!module) throw new MoodleError("not_found", `No encontré el módulo ${moduleid} en el curso ${courseid}.`);

    const files = (module.contents ?? []).filter((f) => f.fileurl);
    if (files.length === 0) throw new MoodleError("no_files", "Ese módulo no tiene archivos descargables (puede ser un enlace).");

    const dir = filesDir(courseid);
    const out: Array<{ path: string; name: string; size: number; mime: string | null }> = [];
    for (const file of files.slice(0, MAX_FILES)) {
      const name = `${moduleid}-${file.filename ?? "archivo"}`;
      const saved = await downloadOne(file.fileurl!, dir, name);
      out.push({ path: saved.path, name: file.filename ?? name, size: saved.size, mime: file.mimetype ?? null });
    }
    return out;
  }

  return { listCourses, contents, assignments, submissionStatus, grades, downloadModuleFiles };
}

export type MoodleClient = ReturnType<typeof createClient>;

export function safeName(name: string): string {
  const base = name.split(/[\\/]/).pop() ?? "";
  const cleaned = base.replace(/[<>:"|?*\u0000-\u001f]/g, "_").replace(/^\.+/, "").trim();
  return (cleaned || "archivo").slice(0, 120);
}

function isApiError(value: unknown): value is { errorcode: string; message?: string } {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { errorcode?: unknown }).errorcode === "string"
  );
}

function errorName(err: unknown): string {
  return err instanceof Error ? err.name : "error de red";
}
