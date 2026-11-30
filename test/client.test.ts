import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createClient, MoodleError } from "../src/client.ts";
import { MoodleAjaxError, type Session } from "../src/session.ts";

const session: Session = {
  base: "https://campus.test",
  sesskey: "clave",
  cookies: [{ name: "MoodleSession", value: "secreta" }],
  savedAt: "2026-01-01T00:00:00Z",
};

const state = (cm: Record<string, unknown>) => ({
  section: [{ title: "General", cmlist: [String(cm.id)], visible: true }],
  cm: [{ visible: true, uservisible: true, name: "Material", ...cm }],
});

function ajax(data: unknown): Response {
  return new Response(JSON.stringify([{ error: false, data }]), { status: 200 });
}

function file(url: string, bytes: Buffer): Response {
  return {
    ok: true,
    status: 200,
    url,
    headers: new Headers({ "content-length": String(bytes.length) }),
    arrayBuffer: async () => bytes,
    text: async () => bytes.toString("utf8"),
  } as unknown as Response;
}

test("listCourses llama al AJAX con la sesión y normaliza", async () => {
  let seenUrl = "";
  let seenBody = "";
  const client = createClient(session, async (input, init) => {
    seenUrl = String(input);
    seenBody = String(init?.body);
    assert.match(String((init?.headers as Record<string, string>).Cookie), /MoodleSession=secreta/);
    return ajax({ courses: [{ id: 7, shortname: "AM2", fullname: "Análisis Matemático II" }] });
  });
  assert.deepEqual(await client.listCourses(), [{ id: 7, shortname: "AM2", fullname: "Análisis Matemático II" }]);
  assert.match(seenUrl, /lib\/ajax\/service\.php\?sesskey=clave/);
  assert.match(seenBody, /core_course_get_enrolled_courses_by_timeline_classification/);
});

test("contents parsea el estado aunque venga como string JSON", async () => {
  const client = createClient(session, async () =>
    ajax(JSON.stringify(state({ id: "9", module: "resource", url: "https://campus.test/mod/resource/view.php?id=9" }))),
  );
  const shaped = await client.contents(1);
  assert.equal(shaped.sections[0].items[0].id, 9);
});

test("download guarda el PDF del recurso y sanea el nombre", async () => {
  const local = await mkdtemp(join(tmpdir(), "moodle-mcp-"));
  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = local;
  try {
    const client = createClient(session, async (input) => {
      const url = String(input);
      if (url.includes("/lib/ajax/")) return ajax(JSON.stringify(state({ id: "9", module: "resource", url: "https://campus.test/mod/resource/view.php?id=9" })));
      return file("https://campus.test/pluginfile.php/1/mod_resource/content/0/Guia%20A.pdf", Buffer.from("%PDF-1.4"));
    });

    const result = await client.download(1, 9);
    assert.equal(result.files[0].name, "Guia A.pdf");
    assert.match(result.dir, /files[\\/]1[\\/]9$/);
    assert.equal(await readFile(result.files[0].path, "utf8"), "%PDF-1.4");
  } finally {
    process.env.LOCALAPPDATA = previous;
    await rm(local, { recursive: true, force: true });
  }
});

test("download de carpeta sigue los enlaces pluginfile", async () => {
  const local = await mkdtemp(join(tmpdir(), "moodle-mcp-"));
  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = local;
  try {
    const client = createClient(session, async (input) => {
      const url = String(input);
      if (url.includes("/lib/ajax/")) return ajax(JSON.stringify(state({ id: "5", module: "folder", url: "https://campus.test/mod/folder/view.php?id=5" })));
      if (url.includes("/mod/folder/")) {
        return new Response('<a href="https://campus.test/pluginfile.php/2/mod_folder/content/0/a.pdf">a</a>', { status: 200 });
      }
      return file("https://campus.test/pluginfile.php/2/mod_folder/content/0/a.pdf", Buffer.from("abc"));
    });

    const result = await client.download(1, 5);
    assert.equal(result.files.length, 1);
    assert.equal(result.files[0].name, "a.pdf");
  } finally {
    process.env.LOCALAPPDATA = previous;
    await rm(local, { recursive: true, force: true });
  }
});

test("download de carpeta no pisa dos archivos con el mismo nombre", async () => {
  const local = await mkdtemp(join(tmpdir(), "moodle-mcp-"));
  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = local;
  try {
    const client = createClient(session, async (input) => {
      const url = String(input);
      if (url.includes("/lib/ajax/")) return ajax(JSON.stringify(state({ id: "5", module: "folder", url: "https://campus.test/mod/folder/view.php?id=5" })));
      if (url.includes("/mod/folder/")) {
        return new Response(
          '<a href="https://campus.test/pluginfile.php/2/mod_folder/content/0/a.pdf">a</a>' +
            '<a href="https://campus.test/pluginfile.php/2/mod_folder/content/1/a.pdf">b</a>',
          { status: 200 },
        );
      }
      return file(url, Buffer.from(url.includes("/0/") ? "uno" : "dos"));
    });

    const result = await client.download(1, 5);
    assert.deepEqual(result.files.map((item) => item.name), ["a.pdf", "a-2.pdf"]);
    assert.equal(await readFile(result.files[1].path, "utf8"), "dos");
  } finally {
    process.env.LOCALAPPDATA = previous;
    await rm(local, { recursive: true, force: true });
  }
});

test("download avisa cuando la carpeta supera el tope", async () => {
  const local = await mkdtemp(join(tmpdir(), "moodle-mcp-"));
  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = local;
  try {
    const links = Array.from(
      { length: 21 },
      (_, i) => `<a href="https://campus.test/pluginfile.php/2/mod_folder/content/${i}/f${i}.pdf">f</a>`,
    ).join("");
    const client = createClient(session, async (input) => {
      const url = String(input);
      if (url.includes("/lib/ajax/")) return ajax(JSON.stringify(state({ id: "5", module: "folder", url: "https://campus.test/mod/folder/view.php?id=5" })));
      if (url.includes("/mod/folder/")) return new Response(links, { status: 200 });
      return file(url, Buffer.from("x"));
    });

    const result = await client.download(1, 5);
    assert.equal(result.files.length, 20);
    assert.match(result.note ?? "", /20 de 21/);
  } finally {
    process.env.LOCALAPPDATA = previous;
    await rm(local, { recursive: true, force: true });
  }
});

test("download rechaza enlaces fuera del campus", async () => {
  const client = createClient(session, async (input) => {
    if (String(input).includes("/lib/ajax/")) {
      return ajax(JSON.stringify(state({ id: "5", module: "folder", url: "https://campus.test/mod/folder/view.php?id=5" })));
    }
    return new Response('<a href="https://evil.test/pluginfile.php/2/x.pdf">x</a>', { status: 200 });
  });
  await assert.rejects(client.download(1, 5), (err: unknown) => err instanceof MoodleError && err.code === "unsafe_url");
});

test("download no pisa nombres que solo difieren en mayúsculas", async () => {
  const local = await mkdtemp(join(tmpdir(), "moodle-mcp-"));
  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = local;
  try {
    const client = createClient(session, async (input) => {
      const url = String(input);
      if (url.includes("/lib/ajax/")) return ajax(JSON.stringify(state({ id: "5", module: "folder", url: "https://campus.test/mod/folder/view.php?id=5" })));
      if (url.includes("/mod/folder/")) {
        return new Response(
          '<a href="https://campus.test/pluginfile.php/2/mod_folder/content/0/a.pdf">a</a>' +
            '<a href="https://campus.test/pluginfile.php/2/mod_folder/content/1/A.pdf">b</a>',
          { status: 200 },
        );
      }
      return file(url, Buffer.from(url.includes("/0/") ? "uno" : "dos"));
    });

    const result = await client.download(1, 5);
    assert.deepEqual(result.files.map((item) => item.name), ["a.pdf", "A-2.pdf"]);
  } finally {
    process.env.LOCALAPPDATA = previous;
    await rm(local, { recursive: true, force: true });
  }
});

test("un HTTP 500 se explica en vez de ser inesperado", async () => {
  const client = createClient(session, async () => new Response("boom", { status: 500 }), false);
  await assert.rejects(client.listCourses(), /El campus respondió HTTP 500/);
});

test("un fallo de red se explica", async () => {
  const client = createClient(session, async () => { throw new TypeError("fetch failed"); }, false);
  await assert.rejects(client.listCourses(), /No pude contactar el campus/);
});

test("una respuesta HTML no revienta el parseo AJAX", async () => {
  const client = createClient(session, async () => new Response("<html>login</html>", { status: 200 }), false);
  await assert.rejects(client.listCourses(), /respuesta inválida/);
});

test("una redirección al login se reporta como sesión caducada", async () => {
  const client = createClient(session, async () => ({
    ok: true,
    status: 200,
    url: "https://campus.test/login/index.php",
    headers: new Headers(),
    text: async () => "",
  }) as unknown as Response, false);
  await assert.rejects(client.assignments(1), (err: unknown) => err instanceof MoodleError && err.code === "sessionexpired");
});

test("si el re-login falla, llega el mensaje accionable", async () => {
  const client = createClient(session, async () => ({
    ok: true,
    status: 200,
    url: "https://campus.test/login/index.php",
    headers: new Headers(),
    text: async () => "",
  }) as unknown as Response, () => {
    throw new MoodleAjaxError("relogin_failed", "No pude renovar la sesión. Ejecutá `npm run login`.");
  });
  await assert.rejects(client.assignments(1), (err: unknown) =>
    err instanceof MoodleAjaxError && err.code === "relogin_failed" && /npm run login/.test(err.message),
  );
});

test("una página del mismo host se acepta", async () => {
  const client = createClient(session, async () => ({
    ok: true,
    status: 200,
    url: "https://campus.test/mod/assign/index.php?id=1",
    headers: new Headers(),
    text: async () => `<table><tr><th>Tema</th><th>Tareas</th><th>Fecha de entrega</th></tr>
      <tr><td>U1</td><td>TP 1</td><td>14/10</td></tr></table>`,
  }) as unknown as Response, false);
  assert.equal((await client.assignments(1))[0].name, "TP 1");
});

test("una página redirigida a otro host se cancela", async () => {
  const client = createClient(session, async () => ({
    ok: true,
    status: 200,
    url: "https://evil.test/mod/assign/index.php?id=1",
    headers: new Headers(),
    text: async () => "",
  }) as unknown as Response, false);
  await assert.rejects(client.assignments(1), (err: unknown) => err instanceof MoodleError && err.code === "unsafe_url");
});

test("si la sesión caduca, reintenta con la sesión renovada", async () => {
  const expiring = { ...session, cookies: [...session.cookies] };
  let calls = 0;
  const client = createClient(expiring, async () => {
    calls++;
    if (calls === 1) {
      return new Response(JSON.stringify([{ error: true, exception: { errorcode: "servicerequireslogin" } }]), { status: 200 });
    }
    return ajax({ courses: [] });
  }, async () => ({ ...expiring, sesskey: "nueva" }));

  assert.deepEqual(await client.listCourses(), []);
  assert.equal(calls, 2);
  assert.equal(expiring.sesskey, "nueva");
});

test("assignments y grades leen las tablas HTML", async () => {
  const client = createClient(session, async (input) => {
    const url = String(input);
    if (url.includes("/mod/assign/")) {
      return new Response(
        `<table><tr><th>Tema</th><th>Tareas</th><th>Fecha de entrega</th><th>Entrega</th><th>Calificación</th></tr>
         <tr><td>U1</td><td>TP 1</td><td>14/10</td><td>Sin entrega</td><td>-</td></tr></table>`,
        { status: 200 },
      );
    }
    return new Response(
      `<table><tr><th>Ítem de calificación</th><th>Ponderación calculada</th><th>Calificación</th><th>Rango</th><th>Porcentaje</th><th>Retroalimentación</th></tr>
       <tr><td>U1</td></tr><tr><td>TP 1</td><td>-</td><td>8,00</td><td>0&ndash;10</td><td>80&nbsp;%</td><td>Bien</td></tr></table>`,
      { status: 200 },
    );
  });
  assert.equal((await client.assignments(1))[0].name, "TP 1");
  assert.equal((await client.grades(1))[0].grade, "8,00");
});

test("assignments sin tabla legible es un error", async () => {
  const client = createClient(session, async (input) =>
    String(input).includes("/mod/assign/")
      ? new Response('<a href="https://campus.test/mod/assign/view.php?id=9">TP</a><table><tr><th>Otro</th><th>Formato</th></tr></table>', { status: 200 })
      : new Response("", { status: 200 }),
  false);
  await assert.rejects(client.assignments(1), /No pude leer la tabla de tareas/);
});

test("grades sin tabla legible es un error", async () => {
  const client = createClient(session, async (input) =>
    String(input).includes("/grade/")
      ? new Response('<a href="/grade/report/user/index.php">Notas</a><table class="generaltable boxaligncenter user-grade"><tr><th>Otro</th><th>Formato</th></tr></table>', { status: 200 })
      : new Response("", { status: 200 }),
  false);
  await assert.rejects(client.grades(1), /No pude leer la tabla de notas/);
});

test("grades lee la tabla con la clase real de Moodle 4.5", async () => {
  const client = createClient(session, async (input) =>
    String(input).includes("/grade/")
      ? new Response(`<table class="generaltable boxaligncenter user-grade">
           <tr><th>Ítem de calificación</th><th>Ponderación calculada</th><th>Calificación</th><th>Rango</th><th>Porcentaje</th><th>Retroalimentación</th></tr>
           <tr><td>TP 1</td><td>-</td><td>8,00</td><td>0&ndash;10</td><td>80&nbsp;%</td><td>Bien</td></tr></table>`, { status: 200 })
      : new Response("", { status: 200 }),
  false);
  assert.equal((await client.grades(1))[0].grade, "8,00");
});

test("grades sin tabla de notas devuelve lista vacía", async () => {
  const client = createClient(session, async (input) =>
    String(input).includes("/grade/")
      ? new Response('<nav><a href="/grade/index.php">Calificaciones</a></nav><p>No hay notas.</p>', { status: 200 })
      : new Response("", { status: 200 }),
  false);
  assert.deepEqual(await client.grades(1), []);
});

test("content lee páginas, etiquetas y el resumen de la sección", async () => {
  const data = {
    section: [{
      id: "1",
      title: "General",
      sectionurl: "https://campus.test/course/view.php?id=1&section=0",
      hassummary: true,
      cmlist: ["9", "10"],
      visible: true,
    }],
    cm: [
      { id: "9", module: "page", modname: "Página", name: "Guía", sectionid: "1", uservisible: true, url: "https://campus.test/mod/page/view.php?id=9" },
      { id: "10", module: "label", modname: "Área de texto", name: "Aviso", sectionid: "1", uservisible: true, url: "https://campus.test/mod/label/view.php?id=10" },
    ],
  };
  const client = createClient(session, async (input) => {
    const url = String(input);
    if (url.includes("/lib/ajax/")) return ajax(data);
    if (url.includes("/course/view.php")) {
      return new Response('<div class="summarytext"><p>Resumen</p></div><ul><li id="module-9">otro</li><li id="module-10"><p>Texto del aviso</p></li></ul>', { status: 200 });
    }
    return new Response('<nav>menú</nav><div role="main"><p>Contenido de la página</p></div>', { status: 200 });
  }, false);

  const page = await client.content(1, 9);
  assert.equal(page.text, "Contenido de la página");
  assert.equal(page.section.summary, "Resumen");

  const label = await client.content(1, 10);
  assert.equal(label.text, "Texto del aviso");
});

test("content toma el resumen de su propia sección", async () => {
  // El campus real usa `&section=N`; el ancla `#section-N` es la forma alternativa.
  for (const sectionurl of [
    "https://campus.test/course/view.php?id=1&section=2",
    "https://campus.test/course/view.php?id=1#section-2",
  ]) {
    const data = {
      section: [{ id: "2", title: "Comisión X", sectionurl, hassummary: true, cmlist: ["9"], visible: true }],
      cm: [{ id: "9", module: "page", modname: "Página", name: "Guía", sectionid: "2", uservisible: true, url: "https://campus.test/mod/page/view.php?id=9" }],
    };
    const client = createClient(session, async (input) => {
      const url = String(input);
      if (url.includes("/lib/ajax/")) return ajax(data);
      if (url.includes("/course/view.php")) {
        return new Response(
          '<li id="section-1"><div class="summarytext">Resumen de otra sección</div></li>' +
          '<li id="section-2"><div class="summarytext">Resumen correcto</div></li>',
          { status: 200 },
        );
      }
      return new Response('<div role="main">Cuerpo</div>', { status: 200 });
    }, false);
    const item = await client.content(1, 9);
    assert.equal(item.section?.summary, "Resumen correcto", sectionurl);
  }
});

test("content de un módulo url devuelve el enlace externo", async () => {
  const data = {
    section: [{ id: "1", title: "General", sectionurl: "https://campus.test/course/view.php?id=1&section=0", cmlist: ["9"], visible: true }],
    cm: [{ id: "9", module: "url", modname: "Enlace", name: "Zoom", sectionid: "1", uservisible: true, url: "https://zoom.us/j/123" }],
  };
  const client = createClient(session, async (input) => (String(input).includes("/lib/ajax/") ? ajax(data) : new Response("", { status: 200 })), false);
  const item = await client.content(1, 9);
  assert.equal(item.text, null);
  assert.equal("section" in item ? item.section?.title : "", "General");
  assert.match(String("hint" in item ? item.hint : ""), /zoom\.us/);
});

test("decode no revienta con un string que no es JSON", async () => {
  const client = createClient(session, async () => ajax("no es json"), false);
  assert.deepEqual(await client.contents(1), { sections: [] });
});

test("content avisa cuando no encuentra texto", async () => {
  const data = {
    section: [],
    cm: [{ id: "9", module: "page", name: "Vacía", sectionid: "1", uservisible: true, url: "https://campus.test/mod/page/view.php?id=9" }],
  };
  const client = createClient(
    session,
    async (input) =>
      String(input).includes("/lib/ajax/") ? ajax(data) : new Response("<nav>solo menú</nav>", { status: 200 }),
    false,
  );
  const page = await client.content(1, 9);
  assert.equal(page.text, "");
  assert.match("hint" in page ? String(page.hint) : "", /No pude extraer texto/);
});

test("download rehúsa un módulo oculto", async () => {
  const client = createClient(session, async () =>
    ajax(JSON.stringify(state({ id: "9", module: "resource", url: "https://campus.test/mod/resource/view.php?id=9", uservisible: false }))),
  );
  await assert.rejects(client.download(1, 9), (err: unknown) => err instanceof MoodleError && err.code === "not_visible");
});

test("una lectura cortada se explica", async () => {
  const client = createClient(session, async () => ({
    ok: true, status: 200, url: "https://campus.test/mod/assign/index.php?id=1",
    headers: new Headers(),
    text: async () => { throw new TypeError("aborted"); },
  }) as unknown as Response, false);
  await assert.rejects(client.assignments(1), /No pude leer la respuesta del campus/);
});

test("una descarga cortada se explica", async () => {
  const local = await mkdtemp(join(tmpdir(), "moodle-mcp-"));
  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = local;
  try {
    const client = createClient(session, async (input) => {
      if (String(input).includes("/lib/ajax/")) {
        return ajax(JSON.stringify(state({ id: "9", module: "resource", url: "https://campus.test/mod/resource/view.php?id=9" })));
      }
      return {
        ok: true, status: 200, url: "https://campus.test/pluginfile.php/1/x.pdf",
        headers: new Headers({ "content-length": "4" }),
        arrayBuffer: async () => { throw new TypeError("aborted"); },
      } as unknown as Response;
    });
    await assert.rejects(client.download(1, 9), /No pude leer la respuesta del campus/);
  } finally {
    process.env.LOCALAPPDATA = previous;
    await rm(local, { recursive: true, force: true });
  }
});

test("download rehúsa una respuesta HTML", async () => {
  const local = await mkdtemp(join(tmpdir(), "moodle-mcp-"));
  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = local;
  try {
    const client = createClient(session, async (input) => {
      if (String(input).includes("/lib/ajax/")) {
        return ajax(JSON.stringify(state({ id: "9", module: "resource", url: "https://campus.test/mod/resource/view.php?id=9" })));
      }
      return {
        ok: true, status: 200, url: "https://campus.test/pluginfile.php/1/mod_resource/content/0/x.pdf",
        headers: new Headers({ "content-type": "text/html; charset=utf-8", "content-length": "5" }),
        arrayBuffer: async () => Buffer.from("<html>"),
      } as unknown as Response;
    });
    await assert.rejects(client.download(1, 9), /página web en lugar del archivo/);
  } finally {
    process.env.LOCALAPPDATA = previous;
    await rm(local, { recursive: true, force: true });
  }
});

test("upcoming pide todos los cursos por timesort", async () => {
  const fetched: string[] = [];
  const client = createClient(session, async (_input, init) => {
    fetched.push(String(init?.body));
    return ajax({ events: [{ timesort: 1762300000, course: { id: 1, fullname: "A" }, name: "E" }] });
  });
  const out = await client.upcoming();
  assert.equal(out.events[0].name, "E");
  assert.match(fetched[0], /core_calendar_get_action_events_by_timesort/);
  assert.match(fetched[0], /timesortfrom":\d+/);
});

test("upcoming filtra por curso", async () => {
  let body = "";
  const client = createClient(session, async (_input, init) => {
    body = String(init?.body);
    return ajax({ events: [] });
  });
  await client.upcoming(21, 5);
  assert.match(body, /core_calendar_get_action_events_by_course/);
  assert.match(body, /courseid":21/);
});

test("upcoming pide un evento extra para saber si recorta", async () => {
  let body = "";
  const client = createClient(session, async (_input, init) => {
    body = String(init?.body);
    return ajax({ events: [] });
  });
  await client.upcoming(undefined, 5);
  assert.match(body, /limitnum":6/);
});

test("upcoming acota el límite y no pide más de 50", async () => {
  const bodies: string[] = [];
  const client = createClient(session, async (_input, init) => {
    bodies.push(String(init?.body));
    return ajax({ events: [] });
  });
  await client.upcoming(undefined, 0);
  await client.upcoming(undefined, 99);
  await client.upcoming(undefined, 50);
  assert.match(bodies[0], /limitnum":2/);
  assert.match(bodies[1], /limitnum":50/);
  assert.match(bodies[2], /limitnum":50/);
  assert.doesNotMatch(bodies[2], /limitnum":51/);
});

test("upcoming recorta los eventos sobrantes con note", async () => {
  const client = createClient(session, async () =>
    ajax({ events: [
      { timesort: 1762300000, course: { id: 1, fullname: "A" }, name: "E1" },
      { timesort: 1762400000, course: { id: 1, fullname: "A" }, name: "E2" },
    ] }),
  );
  const out = await client.upcoming(undefined, 1);
  assert.equal(out.events.length, 1);
  assert.equal(out.note, "Mostré 1 eventos; hay más.");
});

test("upcoming vuelve a 20 (y pide 21) cuando el límite no es un número", async () => {
  let body = "";
  const client = createClient(session, async (_input, init) => {
    body = String(init?.body);
    return ajax({ events: [] });
  });
  await client.upcoming(undefined, NaN);
  assert.match(body, /limitnum":21/);
});

test("announcements elige el foro de avisos y lee un post", async () => {
  const view = readFileSync("test/fixtures/forum-view.html", "utf8");
  const discuss = readFileSync("test/fixtures/forum-discuss.html", "utf8");
  const client = createClient(session, async (input) => {
    const url = String(input);
    if (url.includes("/lib/ajax/")) {
      return ajax({ state: JSON.stringify({ cm: [
        { id: 1, module: "forum", name: "Foro general", visible: true },
        { id: 2, module: "forum", name: "Avisos de la cátedra", visible: true },
      ] }) });
    }
    return new Response(url.includes("discuss.php") ? discuss : view, { status: 200 });
  });
  const out = await client.announcements(21, 1);
  assert.equal(out.forum?.id, 2);
  assert.equal(out.forum?.name, "Avisos de la cátedra");
  assert.equal(out.posts.length, 1);
  assert.equal(out.posts[0].subject, "Aviso de ejemplo");
});

test("announcements sin foros devuelve forum null y note", async () => {
  const client = createClient(session, async () => ajax({ state: JSON.stringify({ cm: [] }) }));
  const out = await client.announcements(21);
  assert.equal(out.forum, null);
  assert.deepEqual(out.posts, []);
  assert.equal(out.note, "La materia no tiene foros.");
});

const MONTHS_ES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

function spanishDue(days: number): string {
  const date = new Date(Date.now() + days * 86_400_000);
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getDate()} de ${MONTHS_ES[date.getMonth()]} de ${date.getFullYear()}, ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

test("deadlines junta tareas y calendario y tolera un aula caída", async () => {
  const eventSort = Math.floor((Date.now() + 2 * 86_400_000) / 1000);
  const client = createClient(session, async (input, init) => {
    const body = String(init?.body);
    if (body.includes("core_course_get_enrolled_courses")) {
      return ajax({ courses: [
        { id: 1, shortname: "AM2", fullname: "Análisis Matemático II" },
        { id: 2, shortname: "F1", fullname: "Física I" },
      ] });
    }
    if (body.includes("core_calendar")) {
      return ajax({ events: [{ timesort: eventSort, course: { id: 3, fullname: "Química" }, name: "Parcial de Química" }] });
    }
    if (String(input).includes("/mod/assign/index.php?id=1")) {
      return new Response(
        `<table><tr><th>Tema</th><th>Tareas</th><th>Fecha de entrega</th><th>Entrega</th></tr>
         <tr><td>U1</td><td>TP 3</td><td>${spanishDue(5)}</td><td>Sin entrega</td></tr></table>`,
        { status: 200 },
      );
    }
    return new Response("boom", { status: 500 });
  }, false);

  const out = await client.deadlines();
  assert.deepEqual(out.deadlines.map((deadline) => deadline.name), ["Parcial de Química", "TP 3"]);
  assert.deepEqual(out.deadlines.map((deadline) => deadline.course.name), ["Química", "Análisis Matemático II"]);
  assert.deepEqual(out.errors, [{ course_id: 2, message: "El campus respondió HTTP 500." }]);
});

test("deadlines recorta parámetros y falla si no queda ninguna fuente", async () => {
  const bodies: string[] = [];
  const client = createClient(session, async (_input, init) => {
    const body = String(init?.body);
    if (body.includes("core_course_get_enrolled_courses")) {
      return ajax({ courses: [{ id: 1, shortname: "AM2", fullname: "Análisis Matemático II" }] });
    }
    if (body.includes("core_calendar")) bodies.push(body);
    return new Response("boom", { status: 500 });
  }, false);

  await assert.rejects(client.deadlines(undefined, -5, 999, 0), /El campus respondió HTTP 500/);
  await assert.rejects(client.deadlines(undefined, 999, -5, 999), /El campus respondió HTTP 500/);

  const now = Date.now() / 1000;
  const froms = bodies.map((body) => Number(/"timesortfrom":(\d+)/.exec(body)?.[1]));
  assert.ok(Math.abs(froms[0] - now) <= 2, `back negativo debe recortarse a 0 (${froms[0]} vs ${now})`);
  assert.ok(Math.abs(froms[1] - (now - 60 * 86_400)) <= 2, `back debe recortarse a 60 días (${froms[1]} vs ${now})`);
});

test("deadlines con course_id consulta solo ese curso y avisa si falla el calendario", async () => {
  const assignUrls: string[] = [];
  let calendarBody = "";
  const client = createClient(session, async (input, init) => {
    const body = String(init?.body);
    if (body.includes("core_course_get_enrolled_courses")) {
      return ajax({ courses: [
        { id: 1, shortname: "AM2", fullname: "Análisis Matemático II" },
        { id: 2, shortname: "F1", fullname: "Física I" },
      ] });
    }
    if (body.includes("core_calendar")) {
      calendarBody = body;
      return new Response("boom", { status: 500 });
    }
    assignUrls.push(String(input));
    return new Response(
      `<table><tr><th>Tema</th><th>Tareas</th><th>Fecha de entrega</th></tr>
       <tr><td>U1</td><td>TP 2</td><td>${spanishDue(4)}</td></tr></table>`,
      { status: 200 },
    );
  }, false);

  const out = await client.deadlines(2);
  assert.deepEqual(assignUrls, ["https://campus.test/mod/assign/index.php?id=2"]);
  assert.match(calendarBody, /core_calendar_get_action_events_by_course/);
  assert.match(calendarBody, /"courseid":2/);
  assert.deepEqual(out.deadlines.map((deadline) => deadline.name), ["TP 2"]);
  assert.deepEqual(out.errors, [{ course_id: null, message: "El campus respondió HTTP 500." }]);
});

test("deadlines devuelve el calendario aunque fallen todas las tareas", async () => {
  const eventSort = Math.floor((Date.now() + 3 * 86_400_000) / 1000);
  const client = createClient(session, async (_input, init) => {
    const body = String(init?.body);
    if (body.includes("core_course_get_enrolled_courses")) {
      return ajax({ courses: [{ id: 1, shortname: "AM2", fullname: "Análisis Matemático II" }] });
    }
    if (body.includes("core_calendar")) {
      return ajax({ events: [{ timesort: eventSort, course: { id: 1, fullname: "Análisis Matemático II" }, name: "Coloquio" }] });
    }
    return new Response("boom", { status: 500 });
  }, false);

  const out = await client.deadlines();
  assert.deepEqual(out.deadlines.map((deadline) => deadline.name), ["Coloquio"]);
  assert.deepEqual(out.errors, [{ course_id: 1, message: "El campus respondió HTTP 500." }]);
});

test("deadlines conserva las tareas si el calendario viene mal formado", async () => {
  const client = createClient(session, async (_input, init) => {
    const body = String(init?.body);
    if (body.includes("core_course_get_enrolled_courses")) {
      return ajax({ courses: [{ id: 1, shortname: "AM2", fullname: "Análisis Matemático II" }] });
    }
    if (body.includes("core_calendar")) return ajax({ events: [{ course: { id: 1, fullname: "A" }, name: "Sin fecha" }] });
    return new Response(
      `<table><tr><th>Tema</th><th>Tareas</th><th>Fecha de entrega</th></tr>
       <tr><td>U1</td><td>TP 1</td><td>${spanishDue(3)}</td></tr></table>`,
      { status: 200 },
    );
  }, false);

  const out = await client.deadlines();
  assert.deepEqual(out.deadlines.map((deadline) => deadline.name), ["TP 1"]);
  assert.deepEqual(out.errors, [{ course_id: null, message: "No pude leer el calendario del campus (¿cambió el formato?)." }]);
});

test("deadlines pagina el calendario cuando hay más de 50 eventos", async () => {
  const base = Math.floor((Date.now() + 86_400_000) / 1000);
  const bodies: string[] = [];
  const client = createClient(session, async (_input, init) => {
    const body = String(init?.body);
    if (body.includes("core_course_get_enrolled_courses")) return ajax({ courses: [] });
    if (body.includes("core_calendar")) {
      bodies.push(body);
      const from = Number(/"timesortfrom":(\d+)/.exec(body)?.[1]);
      const events = Array.from({ length: 51 }, (_, i) => ({
        id: i + 1,
        timesort: base + i,
        course: { id: 9, fullname: "Aula" },
        name: `Evento ${i + 1}`,
      }))
        .filter((event) => event.timesort >= from)
        .slice(0, 50);
      return ajax({ events });
    }
    return new Response("boom", { status: 500 });
  }, false);

  const out = await client.deadlines(undefined, 7, 30, 100);
  assert.equal(out.deadlines.length, 51);
  assert.equal(out.deadlines[50].name, "Evento 51");
  assert.equal(bodies.length, 2);
  assert.match(bodies[1], new RegExp(`"timesortfrom":${base + 49}`));
});

test("el calendario no pierde eventos empatados en el corte de página", async () => {
  const base = Math.floor((Date.now() + 86_400_000) / 1000);
  const bodies: string[] = [];
  const client = createClient(session, async (_input, init) => {
    const body = String(init?.body);
    if (body.includes("core_course_get_enrolled_courses")) return ajax({ courses: [] });
    if (body.includes("core_calendar")) {
      bodies.push(body);
      const from = Number(/"timesortfrom":(\d+)/.exec(body)?.[1]);
      const events = Array.from({ length: 51 }, (_, i) => ({
        id: i + 1,
        timesort: i < 49 ? base : base + 100,
        course: { id: 9, fullname: "Aula" },
        name: `Evento ${i + 1}`,
      }))
        .filter((event) => event.timesort >= from)
        .slice(0, 50);
      return ajax({ events });
    }
    return new Response("boom", { status: 500 });
  }, false);

  const out = await client.deadlines(undefined, 7, 30, 100);
  assert.equal(out.deadlines.length, 51);
  assert.equal(bodies.length, 2);
  assert.match(bodies[1], new RegExp(`"timesortfrom":${base + 100}`));
});

function forumClient(cm: Record<string, unknown>[]) {
  return createClient(session, async (input) => {
    const url = String(input);
    if (url.includes("/lib/ajax/")) return ajax({ state: JSON.stringify({ cm }) });
    return new Response(url.includes("discuss.php") ? '<div class="post-content-container">Hola</div>' : '<a href="discuss.php?d=11">hilo</a>', { status: 200 });
  });
}

test("announcements ignora un foro de avisos no visible para el usuario", async () => {
  const client = forumClient([
    { id: 1, module: "forum", name: "Avisos 2025", visible: true, uservisible: false },
    { id: 2, module: "forum", name: "Avisos", visible: true, uservisible: true },
  ]);
  const out = await client.announcements(21, 1);
  assert.equal(out.forum?.id, 2);
  assert.equal(out.forum?.name, "Avisos");
  assert.equal(out.posts.length, 1);
});

test("announcements descarta foros ocultos", async () => {
  const client = forumClient([
    { id: 1, module: "forum", name: "Avisos", visible: false, uservisible: true },
    { id: 2, module: "forum", name: "Foro general", visible: true, uservisible: true },
  ]);
  const out = await client.announcements(21, 1);
  assert.equal(out.forum?.id, 2);
});

test("announcements sin nombre de avisos usa el primer foro visible y usable", async () => {
  const client = forumClient([
    { id: 5, module: "forum", name: "Foro general", visible: true, uservisible: true },
    { id: 6, module: "forum", name: "Consultas", visible: true, uservisible: true },
  ]);
  const out = await client.announcements(21, 1);
  assert.equal(out.forum?.id, 5);
});

test("announcements acota el límite a 1..20", async () => {
  const links = Array.from({ length: 25 }, (_, i) => `<a href="discuss.php?d=${i + 1}">hilo</a>`).join("");
  const client = createClient(session, async (input) => {
    const url = String(input);
    if (url.includes("/lib/ajax/")) return ajax({ state: JSON.stringify({ cm: [{ id: 1, module: "forum", name: "Avisos", visible: true, uservisible: true }] }) });
    return new Response(url.includes("discuss.php") ? '<div class="post-content-container">Hola</div>' : links, { status: 200 });
  });
  assert.equal((await client.announcements(21, 0)).posts.length, 1);
  assert.equal((await client.announcements(21, 99)).posts.length, 20);
  assert.equal((await client.announcements(21, NaN)).posts.length, 5);
});

test("announcements tolera un hilo caído y avisa", async () => {
  const client = createClient(session, async (input) => {
    const url = String(input);
    if (url.includes("/lib/ajax/")) {
      return ajax({ state: JSON.stringify({ cm: [{ id: 1, module: "forum", name: "Avisos", visible: true, uservisible: true }] }) });
    }
    if (url.includes("discuss.php?d=12")) return new Response("boom", { status: 500 });
    return new Response(
      url.includes("discuss.php") ? '<div class="post-content-container">Hola</div>' : '<a href="discuss.php?d=11">a</a> <a href="discuss.php?d=12">b</a>',
      { status: 200 },
    );
  });
  const out = await client.announcements(21, 2);
  assert.equal(out.posts.length, 1);
  assert.equal(out.note, "No pude leer 1 de 2 avisos.");
});
