import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { MoodleAjaxError, renewSession, type Session } from "../src/session.ts";

const stale: Session = {
  base: "https://campus.test",
  sesskey: "vieja",
  cookies: [],
  savedAt: "2026-01-01T00:00:00.000Z",
};

const fresh: Session = { ...stale, sesskey: "nueva", savedAt: "2026-01-01T00:10:00.000Z" };

async function tempDir(): Promise<string> {
  return mkdtemp(join(tmpdir(), "moodle-session-"));
}

test("renewSession reusa la sesión que otro proceso ya renovó", async () => {
  const dir = await tempDir();
  try {
    let loggedIn = false;
    const result = await renewSession(stale, join(dir, "session.bin"), {
      read: async () => fresh,
      login: async () => {
        loggedIn = true;
      },
    });
    assert.equal(result.sesskey, "nueva");
    assert.equal(loggedIn, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("renewSession respeta el lock de otro proceso y reusa su sesión", async () => {
  const dir = await tempDir();
  try {
    await writeFile(join(dir, "login.lock"), "");
    let loggedIn = false;
    const result = await renewSession(stale, join(dir, "session.bin"), {
      read: async () => fresh,
      login: async () => {
        loggedIn = true;
      },
    });
    assert.equal(result.sesskey, "nueva");
    assert.equal(loggedIn, false);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("renewSession corre el login y devuelve la sesión nueva", async () => {
  const dir = await tempDir();
  try {
    let loggedIn = false;
    const result = await renewSession(stale, join(dir, "session.bin"), {
      read: async () => (loggedIn ? fresh : stale),
      login: async () => {
        loggedIn = true;
      },
    });
    assert.equal(result.sesskey, "nueva");
    assert.equal(loggedIn, true);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test("renewSession explica cuando la contraseña guardada ya no sirve", async () => {
  const dir = await tempDir();
  try {
    await assert.rejects(
      renewSession(stale, join(dir, "session.bin"), {
        read: async () => stale,
        login: async () => {
          throw new Error("login falló");
        },
      }),
      (err: unknown) => err instanceof MoodleAjaxError && err.code === "relogin_failed",
    );
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
