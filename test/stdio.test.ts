import assert from "node:assert/strict";
import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));

function send(child: ChildProcessWithoutNullStreams, message: unknown) {
  child.stdin.write(`${JSON.stringify(message)}\n`);
}

function waitFor(child: ChildProcessWithoutNullStreams, id: number, timeoutMs = 10_000): Promise<any> {
  return new Promise((resolve, reject) => {
    let buffer = "";
    let stderr = "";
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`timeout waiting for id ${id}. stderr: ${stderr}`));
    }, timeoutMs);
    const onData = (chunk: Buffer) => {
      buffer += chunk.toString("utf8");
      let index: number;
      while ((index = buffer.indexOf("\n")) >= 0) {
        const line = buffer.slice(0, index).trim();
        buffer = buffer.slice(index + 1);
        if (!line) continue;
        let message: { id?: number } | undefined;
        try {
          message = JSON.parse(line);
        } catch {
          continue;
        }
        if (message?.id === id) {
          cleanup();
          resolve(message);
          return;
        }
      }
    };
    const onErr = (chunk: Buffer) => {
      stderr += chunk.toString("utf8");
    };
    const cleanup = () => {
      clearTimeout(timer);
      child.stdout.off("data", onData);
      child.stderr.off("data", onErr);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onErr);
  });
}

test("stdio server answers initialize and lists the five tools", async () => {
  const child = spawn(process.execPath, ["src/index.ts"], {
    cwd: root,
    env: { ...process.env, MOODLE_URL: "https://campus.test", MOODLE_TOKEN: "fake" },
    stdio: ["pipe", "pipe", "pipe"],
  });

  try {
    send(child, {
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "test", version: "1" },
      },
    });
    const init = await waitFor(child, 1);
    assert.equal(init.result.serverInfo.name, "moodle");

    send(child, { jsonrpc: "2.0", method: "notifications/initialized" });
    send(child, { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} });
    const list = await waitFor(child, 2);

    const names = list.result.tools.map((t: { name: string }) => t.name).sort();
    assert.deepEqual(names, [
      "download_course_file",
      "get_course_contents",
      "get_grades",
      "list_assignments",
      "list_courses",
    ]);
  } finally {
    child.kill();
  }
});
