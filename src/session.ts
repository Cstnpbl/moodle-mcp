import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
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

let pendingRelogin: Promise<Session> | null = null;

// Renueva la sesión con la contraseña cifrada que guarda `npm run login`.
export function relogin(env: NodeJS.ProcessEnv = process.env): Promise<Session> {
  if (pendingRelogin) return pendingRelogin;
  const script = fileURLToPath(new URL("../scripts/login.ps1", import.meta.url));
  pendingRelogin = (async () => {
    try {
      await execFileAsync(
        "powershell.exe",
        ["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-File", script, "-Auto"],
        { env, windowsHide: true, timeout: 90_000 },
      );
      return await loadSession(defaultSessionPath(env));
    } finally {
      pendingRelogin = null;
    }
  })();
  return pendingRelogin;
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

  return JSON.parse(json) as Session;
}

export function cookieHeader(session: Session): string {
  return session.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join("; ");
}

export async function callAjax(
  session: Session,
  methodname: string,
  args: Record<string, unknown> = {},
  fetchImpl: typeof fetch = fetch,
  reloginImpl: (() => Promise<Session>) | false = relogin,
): Promise<any> {
  const url = `${session.base}/lib/ajax/service.php?sesskey=${encodeURIComponent(session.sesskey)}`;
  const res = await fetchImpl(url, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookieHeader(session) },
    body: JSON.stringify([{ index: 0, methodname, args }]),
    redirect: "error",
    signal: AbortSignal.timeout(20_000),
  });
  if (!res.ok) throw new Error(`El campus respondió HTTP ${res.status}.`);

  const payload = (await res.json()) as Array<{
    error?: boolean;
    exception?: { errorcode?: string; message?: string };
    data?: unknown;
  }>;
  const first = payload[0];
  if (!first) throw new Error("Respuesta AJAX vacía.");

  if (first.error) {
    const code = first.exception?.errorcode ?? "error";
    if (AUTH_CODES.has(code) && reloginImpl) {
      const fresh = await reloginImpl();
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
