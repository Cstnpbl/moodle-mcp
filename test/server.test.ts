import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import assert from "node:assert/strict";
import test from "node:test";
import type { MoodleClient } from "../src/client.ts";
import { buildServer } from "../src/server.ts";

const fakeClient = {
  listCourses: async () => [],
  contents: async () => ({ sections: [] }),
  assignments: async () => [],
  grades: async () => [],
  download: async () => ({ dir: "", files: [] }),
  content: async () => ({ text: "" }),
} as unknown as MoodleClient;

test("el servidor expone las 6 tools", async () => {
  const server = buildServer(fakeClient);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientTransport);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(
      [...tools.map((tool) => tool.name)].sort(),
      ["download_course_file", "get_course_contents", "get_grades", "get_item_content", "list_assignments", "list_courses"],
    );
  } finally {
    await client.close();
    await server.close();
  }
});
