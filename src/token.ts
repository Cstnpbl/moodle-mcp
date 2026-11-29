import { execFile } from "node:child_process";
import { access } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const MISSING =
  "Falta el token de Moodle. Ejecuta `npm run setup` o define MOODLE_TOKEN. Ver README#token.";
const UNDECRYPTABLE = "No pude descifrar el token guardado. Vuelve a ejecutar `npm run setup`.";

export async function loadToken(env: NodeJS.ProcessEnv = process.env): Promise<string> {
  const fromEnv = env.MOODLE_TOKEN?.trim();
  if (fromEnv) return fromEnv;

  if (process.platform !== "win32" || !env.LOCALAPPDATA) throw new Error(MISSING);

  const blob = join(env.LOCALAPPDATA, "moodle-mcp", "token.bin");
  try {
    await access(blob);
  } catch {
    throw new Error(MISSING);
  }

  const script =
    "Add-Type -AssemblyName System.Security; [Convert]::ToBase64String([Security.Cryptography.ProtectedData]::Unprotect([IO.File]::ReadAllBytes($env:MOODLE_BLOB), $null, 'CurrentUser'))";

  let token = "";
  try {
    const { stdout } = await execFileAsync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", script], {
      env: { ...env, MOODLE_BLOB: blob },
      windowsHide: true,
    });
    token = Buffer.from(stdout.trim(), "base64").toString("utf8").trim();
  } catch {
    throw new Error(UNDECRYPTABLE);
  }

  if (!token) throw new Error(UNDECRYPTABLE);
  return token;
}
