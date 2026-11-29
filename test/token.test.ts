import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { loadToken } from "../src/token.ts";

test("MOODLE_TOKEN wins", async () => {
  assert.equal(await loadToken({ MOODLE_TOKEN: "abc" }), "abc");
});

test("missing token gives an actionable error", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "moodle-mcp-token-"));
  try {
    await assert.rejects(loadToken({ LOCALAPPDATA: tmp }), /Falta el token de Moodle/);
  } finally {
    await rm(tmp, { recursive: true, force: true });
  }
});
