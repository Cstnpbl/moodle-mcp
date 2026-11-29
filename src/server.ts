import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { MoodleError, type MoodleClient } from "./client.ts";
import { MoodleAjaxError } from "./session.ts";

export function buildServer(client: MoodleClient): McpServer {
  const server = new McpServer({ name: "moodle", version: "0.3.0" });
  const readOnly = { readOnlyHint: true };

  server.registerTool(
    "list_courses",
    {
      description: "Lista los cursos del campus en los que estás inscripto, con su id y nombre.",
      annotations: readOnly,
    },
    async () => {
      try {
        return ok(await client.listCourses());
      } catch (err) {
        return fail(err);
      }
    },
  );

  const courseId = {
    course_id: z.number().int().positive().describe("Id del curso, de list_courses"),
  };

  server.registerTool(
    "get_course_contents",
    {
      description:
        "Lista las secciones y los ítems de un curso (nombre, tipo, id y URL). Usá el id del ítem con download_course_file para bajar recursos y carpetas.",
      inputSchema: courseId,
      annotations: readOnly,
    },
    async ({ course_id }) => {
      try {
        return ok(await client.contents(course_id));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "get_item_content",
    {
      description:
        "Devuelve el texto de un ítem del curso (página, etiqueta, tarea, foro, enlace externo) y el resumen de su sección. Para recursos y carpetas usá download_course_file.",
      inputSchema: {
        course_id: z.number().int().positive().describe("Id del curso, de list_courses"),
        module_id: z.number().int().positive().describe("Id del ítem, de get_course_contents"),
      },
      annotations: readOnly,
    },
    async ({ course_id, module_id }) => {
      try {
        return ok(await client.content(course_id, module_id));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "list_assignments",
    {
      description:
        "Lista las tareas del curso con su tema, fecha de entrega, estado de entrega y calificación.",
      inputSchema: courseId,
      annotations: readOnly,
    },
    async ({ course_id }) => {
      try {
        return ok(await client.assignments(course_id));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "get_grades",
    {
      description: "Devuelve las notas del curso para tu usuario, incluido el total del curso.",
      inputSchema: courseId,
      annotations: readOnly,
    },
    async ({ course_id }) => {
      try {
        return ok(await client.grades(course_id));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "list_upcoming",
    {
      description: "Próximos eventos del campus (entregas, exámenes, clases).",
      inputSchema: {
        course_id: z.number().int().positive().optional().describe("Id del curso, de list_courses"),
        limit: z.number().int().positive().max(50).optional().describe("Máximo de eventos (1 a 50, por defecto 20)"),
      },
      annotations: readOnly,
    },
    async ({ course_id, limit }) => {
      try {
        return ok(await client.upcoming(course_id, limit));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "list_announcements",
    {
      description: "Últimos avisos del foro de novedades de una materia.",
      inputSchema: {
        course_id: z.number().int().positive().describe("Id del curso, de list_courses"),
        limit: z.number().int().positive().max(20).optional().describe("Máximo de avisos (1 a 20, por defecto 5)"),
      },
      annotations: readOnly,
    },
    async ({ course_id, limit }) => {
      try {
        return ok(await client.announcements(course_id, limit));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "list_deadlines",
    {
      description: "Vencimientos de tareas y eventos del campus, ordenados por fecha.",
      inputSchema: {
        course_id: z.number().int().positive().optional().describe("Id del curso, de list_courses"),
        days_back: z
          .number()
          .int()
          .min(0)
          .max(60)
          .optional()
          .describe("Días hacia atrás (0 a 60, por defecto 7)"),
        days_ahead: z
          .number()
          .int()
          .min(0)
          .max(180)
          .optional()
          .describe("Días hacia adelante (0 a 180, por defecto 30)"),
        limit: z.number().int().positive().max(100).optional().describe("Máximo de vencimientos (1 a 100, por defecto 50)"),
      },
      annotations: readOnly,
    },
    async ({ course_id, days_back, days_ahead, limit }) => {
      try {
        return ok(await client.deadlines(course_id, days_back, days_ahead, limit));
      } catch (err) {
        return fail(err);
      }
    },
  );

  server.registerTool(
    "download_course_file",
    {
      description:
        "Descarga a disco los archivos de un módulo (recurso o carpeta) y devuelve las rutas locales. No descarga enlaces externos ni actividades.",
      inputSchema: {
        course_id: z.number().int().positive().describe("Id del curso, de list_courses"),
        module_id: z.number().int().positive().describe("Id del ítem, de get_course_contents"),
      },
      annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true },
    },
    async ({ course_id, module_id }) => {
      try {
        return ok(await client.download(course_id, module_id));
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
  if (err instanceof MoodleError || err instanceof MoodleAjaxError) {
    return { content: [{ type: "text" as const, text: `Error: ${err.message}` }], isError: true };
  }
  if (err instanceof Error && err.message.startsWith("No pude leer el")) {
    return { content: [{ type: "text" as const, text: err.message }], isError: true };
  }
  console.error("moodle-mcp: unexpected error", err instanceof Error ? err.name : typeof err);
  return { content: [{ type: "text" as const, text: "Error inesperado en el servidor MCP." }], isError: true };
}
