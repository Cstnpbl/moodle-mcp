import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createClient } from "./client.ts";
import { buildServer } from "./server.ts";
import { loadSession } from "./session.ts";

async function main() {
  const session = await loadSession();
  const server = buildServer(createClient(session));
  await server.connect(new StdioServerTransport());
}

main().catch((err) => {
  console.error(`moodle-mcp: ${err instanceof Error ? err.message : "error desconocido"}`);
  process.exit(1);
});
