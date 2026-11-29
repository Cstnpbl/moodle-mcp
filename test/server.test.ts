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
  deadlines: async () => ({ deadlines: [] }),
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

test("el servidor expone las 9 tools", async () => {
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
        "list_deadlines",
        "list_upcoming",
      ],
    );
  } finally {
    await client.close();
    await server.close();
  }
});

test("list_deadlines reenvía los filtros y devuelve los vencimientos", async () => {
  const calls: number[][] = [];
  const result = {
    deadlines: [
      {
        course: { id: 22, name: "Álgebra" },
        name: "TP 1",
        due: "2026-11-20T23:59:00-03:00",
        source: "assignment" as const,
        overdue: true,
        url: null,
      },
    ],
  };
  const client = stubClient({
    deadlines: async (...args) => {
      calls.push(args as number[]);
      return result;
    },
  });
  const { client: mcp, server } = await connect(client);
  try {
    const res = await mcp.callTool({
      name: "list_deadlines",
      arguments: { course_id: 22, days_back: 60, days_ahead: 180, limit: 100 },
    });
    assert.deepEqual(calls, [[22, 60, 180, 100]]);
    assert.deepEqual(JSON.parse(text(res)), result);
  } finally {
    await mcp.close();
    await server.close();
  }
});

test("list_deadlines acota sus ventanas y es de solo lectura", async () => {
  const { client, server } = await connect(fakeClient);
  try {
    const { tools } = await client.listTools();
    const tool = tools.find((candidate) => candidate.name === "list_deadlines");
    assert.ok(tool);
    const properties = (tool.inputSchema as { properties: Record<string, { maximum?: number }> })
      .properties;
    assert.equal(properties.days_back?.maximum, 60);
    assert.equal(properties.days_ahead?.maximum, 180);
    assert.equal(properties.limit?.maximum, 100);
    assert.equal(tool.annotations?.readOnlyHint, true);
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
