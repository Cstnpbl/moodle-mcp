import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { MoodleError, type MoodleClient } from "./client.ts";
import { shapeAssignments, shapeContents, shapeCourses, shapeGrades } from "./shape.ts";

export function buildServer(client: MoodleClient): McpServer {
  const server = new McpServer({ name: "moodle", version: "0.1.0" });

  server.registerTool(
    "list_courses",
    {
      description: "List the Moodle courses the current user is enrolled in.",
      annotations: { readOnlyHint: true },
    },
    async () => {
      try {
        return ok(shapeCourses(await client.listCourses()));
      } catch (err) {
        return fail(err);
      }
    },
  );

  const courseId = {
    course_id: z.number().int().positive().describe("Moodle course id, from list_courses"),
  };

  server.registerTool(
    "get_course_contents",
    {
      description:
        "List the sections and modules of a course. Each module includes its id, type, name and files (no URLs). Use the module id with download_course_file to get a local copy.",
      inputSchema: courseId,
      annotations: { readOnlyHint: true },
    },
    async ({ course_id }) => {
      try {
        return ok(shapeContents(await client.contents(course_id)));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "list_assignments",
    {
      description:
        "List the assignments of a course with due date, submission status and grade. Status is fetched per assignment.",
      inputSchema: courseId,
      annotations: { readOnlyHint: true },
    },
    async ({ course_id }) => {
      try {
        const raw = await client.assignments(course_id);
        const all = (raw.courses ?? []).flatMap((c) => c.assignments ?? []);
        const capped = all.slice(0, 50);
        const statuses = new Map(
          await Promise.all(
            capped.map(async (a) => [a.id, await client.submissionStatus(a.id)] as const),
          ),
        );
        return ok(shapeAssignments(raw, statuses));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "get_grades",
    {
      description:
        "Get the grade items of a course for the current user, including the course total.",
      inputSchema: courseId,
      annotations: { readOnlyHint: true },
    },
    async ({ course_id }) => {
      try {
        return ok(shapeGrades(await client.grades(course_id)));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "download_course_file",
    {
      description:
        "Download the file(s) of a course module to local disk and return the paths. Works for resource and folder modules.",
      inputSchema: {
        course_id: z.number().int().positive().describe("Moodle course id, from list_courses"),
        module_id: z.number().int().positive().describe("Module id, from get_course_contents"),
      },
      annotations: { readOnlyHint: true },
    },
    async ({ course_id, module_id }) => {
      try {
        return ok(await client.downloadModuleFiles(course_id, module_id));
      } catch (err) {
        return fail(err);
      }
    },
  );

  return server;
}

function ok(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data) }] };
}

function fail(err: unknown) {
  if (err instanceof MoodleError) {
    return { content: [{ type: "text" as const, text: `Error: ${err.message}` }], isError: true };
  }
  console.error("moodle-mcp: unexpected error", err instanceof Error ? err.name : typeof err);
  return { content: [{ type: "text" as const, text: "Error inesperado en el servidor MCP." }], isError: true };
}
