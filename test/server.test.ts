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
  upcoming: async () => ({ events: [] }),
  announcements: async () => ({ forum: null, posts: [], note: "" }),
} as unknown as MoodleClient;

function stubClient(overrides: Partial<MoodleClient>): MoodleClient {
  return { ...fakeClient, ...overrides } as MoodleClient;
}

async function connect(client: MoodleClient) {
  const server = buildServer(client);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  await server.connect(serverTransport);
  const mcp = new Client({ name: "test", version: "0.0.0" });
  await mcp.connect(clientTransport);
  return { client: mcp, server };
}

function text(res: Awaited<ReturnType<Client["callTool"]>>) {
  return (res.content as { type: string; text: string }[])[0].text;
}

test("el servidor expone las 8 tools", async () => {
  const { client, server } = await connect(fakeClient);
  try {
    const { tools } = await client.listTools();
    assert.deepEqual(
      [...tools.map((tool) => tool.name)].sort(),
      [
        "download_course_file",
        "get_course_contents",
        "get_grades",
        "get_item_content",
        "list_announcements",
        "list_assignments",
        "list_courses",
        "list_upcoming",
      ],
    );
  } finally {
    await client.close();
    await server.close();
  }
});

test("list_upcoming acepta curso opcional", async () => {
  const client = stubClient({ upcoming: async () => ({ events: [] }) });
  const { client: mcp, server } = await connect(client);
  try {
    const res = await mcp.callTool({ name: "list_upcoming", arguments: {} });
    assert.deepEqual(JSON.parse(text(res)), { events: [] });
  } finally {
    await mcp.close();
    await server.close();
  }
});

test("list_upcoming muestra el error de formato del parser", async () => {
  const message = "No pude leer el calendario del campus (¿cambió el formato?).";
  const client = stubClient({
    upcoming: async () => {
      throw new Error(message);
    },
  });
  const { client: mcp, server } = await connect(client);
  try {
    const res = await mcp.callTool({ name: "list_upcoming", arguments: {} });
    assert.equal(res.isError, true);
    assert.equal(text(res), message);
  } finally {
    await mcp.close();
    await server.close();
  }
});
