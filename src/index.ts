import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { createClient } from "./client.ts";
import { buildServer } from "./server.ts";
import { loadToken } from "./token.ts";

async function main() {
  const baseUrl = process.env.MOODLE_URL?.trim();
  if (!baseUrl) throw new Error("Falta MOODLE_URL. Ver README#configuracion.");

  const token = await loadToken();
  const server = buildServer(createClient({ baseUrl, token }));
  await server.connect(new StdioServerTransport());
}

main().catch((err) => {
  console.error(`moodle-mcp: ${err instanceof Error ? err.message : "error desconocido"}`);
  process.exit(1);
});
