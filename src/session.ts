import { execFile } from "node:child_process";
import { access, mkdir, open, rm, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const execFileAsync = promisify(execFile);

export type Cookie = { name: string; value: string };

export type Session = {
  base: string;
  sesskey: string;
  cookies: Cookie[];
  savedAt: string;
};

export class MoodleAjaxError extends Error {
  readonly code: string;

  constructor(code: string, message: string) {
    super(message);
    this.name = "MoodleAjaxError";
    this.code = code;
  }
}

const AUTH_CODES = new Set(["servicerequireslogin", "sessionexpired", "invalidsesskey"]);

export function defaultSessionPath(env: NodeJS.ProcessEnv = process.env): string {
  const local = env.LOCALAPPDATA ?? join(homedir(), ".local", "share");
  return join(local, "moodle-mcp", "session.bin");
}

export type Relogin = (stale: Session) => Promise<Session>;

let pendingRelogin: Promise<Session> | null = null;

// Renueva la sesión con la contraseña cifrada que guarda `npm run login`.
// Varios procesos de OpenCode comparten session.bin: el lock y la relectura evitan logins en cadena.
export function relogin(stale: Session, env: NodeJS.ProcessEnv = process.env): Promise<Session> {
  if (pendingRelogin) return pendingRelogin;
  const script = fileURLToPath(new URL("../scripts/login.ps1", import.meta.url));
  pendingRelogin = renewSession(stale, defaultSessionPath(env), {
    login: async () => {
      await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-Auto"],
        { env, windowsHide: true, timeout: 90_000 },
      );
    },
  });
  const done = pendingRelogin;
  const clear = () => {
    // Deja la promesa viva un segundo para que dos llamadas simultáneas no repitan el login.
    const timer = setTimeout(() => {
      if (pendingRelogin === done) pendingRelogin = null;
    }, 1_000);
    timer.unref();
  };
  done.then(clear, clear);
  return pendingRelogin;
}

export async function renewSession(
  stale: Session,
  path: string,
  deps: { login: () => Promise<void>; read?: (path: string) => Promise<Session> },
): Promise<Session> {
  const read = deps.read ?? loadSession;
  const lock = join(dirname(path), "login.lock");
  await mkdir(dirname(path), { recursive: true });

  const refreshed = async (): Promise<Session | null> => {
    const disk = await read(path).catch(() => null);
    return disk && Date.parse(disk.savedAt) > Date.parse(stale.savedAt) ? disk : null;
  };

  for (let attempt = 0; attempt < 40; attempt++) {
    let handle;
    try {
      handle = await open(lock, "wx");
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "EEXIST") throw err;
      const fresh = await refreshed();
      if (fresh) return fresh;
      if (await staleLock(lock)) continue;
      await delay(150);
      continue;
    }
    try {
      const fresh = await refreshed();
      if (fresh) return fresh;
      try {
        await deps.login();
      } catch {
        throw new MoodleAjaxError("relogin_failed", "No pude renovar la sesión. Ejecutá `npm run login`.");
      }
      return await read(path);
    } finally {
      await handle.close();
      await rm(lock, { force: true });
    }
  }
  throw new MoodleAjaxError("relogin_busy", "Otro proceso está renovando la sesión. Probá de nuevo en unos segundos.");
}

async function staleLock(lock: string): Promise<boolean> {
  try {
    const info = await stat(lock);
    if (Date.now() - info.mtimeMs < 120_000) return false;
    await rm(lock, { force: true });
    return true;
  } catch {
    return true;
  }
}

export function parseSession(json: string): Session {
  const damaged = "La sesión guardada está dañada. Ejecuta `npm run login` de nuevo.";
  let parsed: unknown;
  try {
    parsed = JSON.parse(json);
  } catch {
    throw new Error(damaged);
  }
  const session = parsed as Session;
  const valid =
    typeof session?.base === "string" && session.base.startsWith("https://") &&
    typeof session?.sesskey === "string" && Array.isArray(session?.cookies);
  if (!valid) throw new Error(damaged);
  return session;
}

export async function loadSession(path = defaultSessionPath()): Promise<Session> {
  if (process.platform !== "win32") throw new Error("La sesión guardada usa DPAPI, solo disponible en Windows.");
  try {
    await access(path);
  } catch {
    throw new Error("No hay sesión guardada. Ejecuta `npm run login`.");
  }

  const script =
    "Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($env:MOODLE_BLOB), $null, 'CurrentUser'))";

  let json = "";
  // PowerShell a veces falla al arrancar ("Acceso denegado"); un reintento basta.
  for (let attempt = 0; attempt < 2 && !json; attempt++) {
    try {
      const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
        env: { ...process.env, MOODLE_BLOB: path },
        windowsHide: true,
      });
      json = Buffer.from(stdout.trim(), "base64").toString("utf8");
    } catch {
      // reintento
    }
  }
  if (!json) throw new Error("No pude descifrar la sesión. Vuelve a ejecutar `npm run login`.");

  return parseSession(json);
}

export function cookieHeader(session: Session): string {
  return session.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

export async function callAjax(
  session: Session,
  methodname: string,
  args: Record<string, unknown> = {},
  fetchImpl: typeof fetch = fetch,
  reloginImpl: Relogin | false = relogin,
): Promise<any> {
  const url = `${session.base}/lib/ajax/service.php?sesskey=${encodeURIComponent(session.sesskey)}`;
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookieHeader(session) },
      body: JSON.stringify([{ index: 0, methodname, args }]),
      redirect: "error",
      signal: AbortSignal.timeout(20_000),
    });
  } catch {
    throw new MoodleAjaxError("network", "No pude contactar el campus. Revisa tu conexión.");
  }
  if (!res.ok) throw new MoodleAjaxError(`http_${res.status}`, `El campus respondió HTTP ${res.status}.`);

  let payload: Array<{
    error?: boolean;
    exception?: { errorcode?: string; message?: string };
    data?: unknown;
  }>;
  try {
    payload = (await res.json()) as typeof payload;
  } catch {
    throw new MoodleAjaxError("bad_response", "El campus devolvió una respuesta inválida. Si persiste, ejecuta `npm run login`.");
  }
  const first = payload[0];
  if (!first) throw new MoodleAjaxError("empty_response", "El campus devolvió una respuesta AJAX vacía.");

  if (first.error) {
    const code = first.exception?.errorcode ?? "error";
    if (AUTH_CODES.has(code) && reloginImpl) {
      const fresh = await reloginImpl(session);
      Object.assign(session, fresh);
      return callAjax(session, methodname, args, fetchImpl, false);
    }
    if (AUTH_CODES.has(code)) {
      throw new MoodleAjaxError(code, "La sesión caducó. Ejecuta `npm run login`.");
    }
    throw new MoodleAjaxError(code, first.exception?.message ?? code);
  }
  return first.data;
}
