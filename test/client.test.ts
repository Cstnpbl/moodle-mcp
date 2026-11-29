import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createClient, MAX_FILES, MoodleError, safeName } from "../src/client.ts";

const BASE = "https://campus.test";
const TOKEN = "0123456789abcdef0123456789abcdef";

function json(body: unknown): Response {
  return new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
}

function fakeFetch(handler: (url: string, body: URLSearchParams) => Response | Promise<Response>) {
  const calls: Array<{ url: string; body: URLSearchParams }> = [];
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const body = new URLSearchParams(String(init?.body ?? ""));
    calls.push({ url, body });
    return handler(url, body);
  }) as typeof fetch;
  return { impl, calls };
}

test("list_courses resolves the user id once and sends the token in the body", async () => {
  const { impl, calls } = fakeFetch((_url, body) => {
    if (body.get("wsfunction") === "core_webservice_get_site_info") return json({ userid: 7 });
    return json([{ id: 1, shortname: "c1", fullname: "Curso", visible: 1 }]);
  });
  const client = createClient({ baseUrl: BASE, token: TOKEN, fetchImpl: impl });

  const courses = await client.listCourses();
  assert.deepEqual(courses, [{ id: 1, shortname: "c1", fullname: "Curso", visible: 1 }]);
  assert.equal(calls.length, 2);
  assert.equal(calls[0].body.get("wstoken"), TOKEN);
  assert.equal(new URL(calls[0].url).pathname, "/webservice/rest/server.php");
  assert.equal(calls[1].body.get("userid"), "7");

  await client.listCourses();
  assert.equal(calls.length, 3, "site info is cached");
});

test("invalidtoken becomes a friendly error", async () => {
  const { impl } = fakeFetch(() => json({ errorcode: "invalidtoken", message: "Invalid token - token not found" }));
  const client = createClient({ baseUrl: BASE, token: TOKEN, fetchImpl: impl });
  await assert.rejects(client.listCourses(), (err: unknown) => {
    assert.ok(err instanceof MoodleError);
    assert.equal(err.code, "invalidtoken");
    assert.match(err.message, /Token inválido/);
    return true;
  });
});

test("errors never leak the token", async () => {
  const { impl } = fakeFetch(() => json({ errorcode: "weird", message: `boom ${TOKEN}` }));
  const client = createClient({ baseUrl: BASE, token: TOKEN, fetchImpl: impl });
  await assert.rejects(client.listCourses(), (err: unknown) => {
    assert.ok(err instanceof Error);
    assert.equal(err.message.includes(TOKEN), false);
    assert.match(err.message, /\*\*\*/);
    return true;
  });
});

test("http failures are reported without the body", async () => {
  const { impl } = fakeFetch(() => new Response("secret stack trace", { status: 500 }));
  const client = createClient({ baseUrl: BASE, token: TOKEN, fetchImpl: impl });
  await assert.rejects(client.listCourses(), (err: unknown) => {
    assert.ok(err instanceof MoodleError);
    assert.equal(err.code, "http_500");
    assert.equal(err.message.includes("stack"), false);
    return true;
  });
});

test("download rejects a fileurl outside the campus host", async () => {
  const { impl, calls } = fakeFetch((_url, body) => {
    if (body.get("wsfunction") === "mod_assign_get_assignments") return json({});
    return json({
      sections: [
        {
          name: "S",
          modules: [
            { id: 5, name: "Guía", modname: "resource", contents: [{ filename: "guia.pdf", fileurl: "https://evil.test/guia.pdf" }] },
          ],
        },
      ],
    });
  });
  const client = createClient({ baseUrl: BASE, token: TOKEN, fetchImpl: impl });
  await assert.rejects(client.downloadModuleFiles(1, 5), (err: unknown) => {
    assert.ok(err instanceof MoodleError);
    assert.equal(err.code, "unsafe_url");
    return true;
  });
  assert.equal(calls.length, 1, "the file request never happened");
});

test("download writes inside the files dir and appends the token", async () => {
  const tmp = await mkdtemp(join(tmpdir(), "moodle-mcp-"));
  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = tmp;
  try {
    const { impl, calls } = fakeFetch((url, body) => {
      if (body.get("wsfunction") === "core_course_get_contents") {
        return json({
          sections: [
            {
              name: "S",
              modules: [
                {
                  id: 5,
                  name: "Guía",
                  modname: "resource",
                  contents: [{ filename: "..\\..\\guia.pdf", fileurl: "https://campus.test/webservice/pluginfile.php/9/guia.pdf" }],
                },
              ],
            },
          ],
        });
      }
      return new Response(new Uint8Array([1, 2, 3]), { status: 200, headers: { "content-length": "3" } });
    });
    const client = createClient({ baseUrl: BASE, token: TOKEN, fetchImpl: impl });

    const [file] = await client.downloadModuleFiles(1, 5);
    assert.equal(file.size, 3);
    assert.ok(file.path.startsWith(join(tmp, "moodle-mcp", "files", "1")));
    assert.equal(file.path.includes(".."), false);
    assert.deepEqual([...new Uint8Array(await readFile(file.path))], [1, 2, 3]);

    const fileUrl = new URL(calls[1].url);
    assert.equal(fileUrl.searchParams.get("token"), TOKEN);
  } finally {
    process.env.LOCALAPPDATA = previous;
    await rm(tmp, { recursive: true, force: true });
  }
});

test("safeName strips traversal and illegal characters", () => {
  assert.equal(safeName("../../etc/passwd"), "passwd");
  assert.equal(safeName("..\\..\\guia.pdf"), "guia.pdf");
  assert.equal(safeName("a/b:c.pdf"), "b_c.pdf");
  assert.equal(safeName(""), "archivo");
});

test("MAX_FILES stays small enough for one tool call", () => {
  assert.ok(MAX_FILES > 0 && MAX_FILES <= 20);
});
