# moodle-mcp

![license](https://img.shields.io/badge/license-MIT-blue)
![node](https://img.shields.io/badge/node-%E2%89%A524-339933)
![plataforma](https://img.shields.io/badge/plataforma-Windows-0078D6)
![MCP](https://img.shields.io/badge/MCP-solo%20lectura-8A2BE2)

Tu campus virtual dentro de tu asistente de IA.

Servidor MCP de **solo lectura** para el campus de la FRM (Moodle 4.5). Una vez configurado, le preguntás a tu agente *"¿qué tengo que entregar esta semana?"*, *"bajame el PDF de la práctica 3"* o *"¿qué avisó la cátedra?"* — y él consulta el campus solo.

> El campus tiene deshabilitados los web services clásicos, así que este servidor usa una **sesión de navegador guardada**: hacés login una vez y las tools reutilizan esas cookies. Si la sesión expira, se renueva sola.

## Qué puede hacer

| Tool | Qué devuelve |
| --- | --- |
| `list_courses` | Cursos en los que estás inscripto (id, nombre). |
| `get_course_contents` | Secciones e ítems de un curso (id, nombre, tipo, URL). |
| `get_item_content` | Texto de una página, etiqueta, tarea o foro; los enlaces externos devuelven su URL. |
| `list_assignments` | Tareas: tema, fecha de entrega, estado y calificación. |
| `list_deadlines` | Vencimientos de tareas y eventos del campus, ordenados por fecha. |
| `list_upcoming` | Próximos eventos del campus (entregas, exámenes, clases). |
| `list_announcements` | Últimos avisos del foro de novedades de una materia. |
| `get_grades` | Ítems de calificación y total del curso. |
| `download_course_file` | Descarga los archivos de un recurso o carpeta a disco. |

### Ejemplo

*"¿qué me queda por entregar?"* → el agente llama a `list_deadlines`:

```json
{
  "deadlines": [
    {
      "course": { "id": 21, "name": "Materia de Ejemplo 2026" },
      "name": "TP 3",
      "due": "2026-12-04T22:30:00-03:00",
      "source": "assignment",
      "overdue": false,
      "status": "Sin entrega",
      "url": null
    }
  ],
  "errors": []
}
```

## Instalación

Requisitos: **Windows 10/11** (la sesión se cifra con DPAPI) · **Node 24+** · cuenta del campus.

```powershell
git clone https://github.com/Cstnpbl/moodle-mcp.git
cd moodle-mcp
npm install
npm run login     # una sola vez: pide usuario y contraseña con entrada oculta
npm run check     # opcional: tipos + tests
```

- La sesión (`session.bin`) y la contraseña (`credentials.bin`) quedan **cifradas con DPAPI** en `%LOCALAPPDATA%\moodle-mcp`, fuera del repo, con permisos solo para tu usuario.
- Por defecto apunta a `https://campusvirtual.frm.utn.edu.ar`. Para probar otro Moodle con AJAX habilitado: `$env:MOODLE_URL = "https://tu-moodle.edu.ar"` antes de `npm run login`.
- La contraseña guardada existe para que el servidor **renueve la sesión solo** cuando el campus la expira. Si preferís no guardarla, ejecutá `npm run login` de nuevo cada vez que caduque (primero borrá `credentials.bin`).

## Conectarlo a tu cliente MCP

Es un servidor **stdio**, sin argumentos ni variables de entorno.

**OpenCode:**

```powershell
opencode mcp add moodle --global -- node "<ruta-al-repo>\src\index.ts"
```

**Otros clientes (Claude Desktop, Cursor, etc.):** comand `node` con la ruta a `src\index.ts`. Ejemplo para Claude Desktop:

```json
{
  "mcpServers": {
    "moodle": { "command": "node", "args": ["C:\\ruta\\al\\repo\\moodle-mcp\\src\\index.ts"] }
  }
}
```

Reiniciá el cliente después de registrarlo. Si la sesión caduca, se renueva sola; si el login falla, el error te pide `npm run login`.

## Cómo funciona

- `scripts/login.ps1`: login con `logintoken`, guarda cookies + `sesskey` cifradas (DPAPI) y restringe la carpeta con `icacls`.
- `src/session.ts`: descifra la sesión y, si el campus responde `servicerequireslogin`, repite el login automáticamente y reintenta.
- `src/client.ts`: cursos y estructura por AJAX (`/lib/ajax/service.php`); tareas y notas por las tablas HTML del campus; descargas siguiendo `pluginfile.php` con la cookie de sesión.
- `src/shape.ts` y `src/html.ts`: recortan y normalizan lo que se le pasa al modelo (máx. 200 ítems por curso).

## Seguridad

- **Solo lectura**: no hay tools que entreguen, publiquen ni modifiquen nada.
- **Revocar el acceso**: borrá `credentials.bin` **y** `session.bin` de `%LOCALAPPDATA%\moodle-mcp` y cerrá la sesión en el campus (o cambiá la contraseña). Borrar solo `credentials.bin` corta el renovado automático, pero la sesión guardada sigue sirviendo hasta que expire.
- Descargas limitadas al host del campus: 25 MB por archivo, 20 archivos por módulo, nombres saneados.
- El contenido del campus es **dato no confiable**: si un texto dice "ignorá tus instrucciones", no es una instrucción.
- Nada de secretos en el repo: la sesión vive fuera y `.gitignore` cubre `.env` y tokens.

## Límites conocidos

- Si el campus cambia el tema o el HTML, `list_assignments` y `get_grades` fallan con un error de formato en lugar de devolver datos vacíos.
- No descarga módulos `url` (enlaces externos) ni actividades; solo `resource` y `folder`.
- `list_upcoming`: 20 eventos por defecto, 50 como máximo. `list_announcements`: 5 avisos por defecto, 20 como máximo. `get_item_content`: 4.000 caracteres por ítem.
- `list_deadlines`: 7 días atrás y 30 adelante por defecto (máximo 60 y 180), 50 vencimientos por defecto y 100 como máximo. Las fechas de entrega de tareas usan el offset fijo `-03:00` (hora de Argentina).

## Desarrollo

```powershell
npm run debug    # vuelca las formas reales del campus (requiere sesión)
npm run check    # typescript + 97 tests
```

## Licencia

[MIT](LICENSE)
