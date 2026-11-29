# moodle-mcp

Servidor MCP de **solo lectura** para el Campus Virtual de la FRM (Moodle 4.5).

El campus tiene deshabilitados los web services, así que el servidor usa una **sesión de navegador guardada**: hacés login una vez y las tools reutilizan las cookies.

## Tools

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

## Requisitos

- Windows (la sesión se cifra con DPAPI).
- Node 24 o superior.

## Instalación

```powershell
cd C:\dev\moodle-mcp
npm install
npm run login    # una sola vez; pide usuario y contraseña con entrada oculta
npm run check    # tipos + tests
```

La sesión queda en `%LOCALAPPDATA%\moodle-mcp\session.bin` (por ejemplo `C:\Users\<usuario>\AppData\Local\moodle-mcp\session.bin`), cifrada con DPAPI para tu usuario de Windows. También se guarda la contraseña cifrada (`credentials.bin`) en la misma carpeta para renovar la sesión sola cuando el campus la expira.

Para revocar el acceso: borrá `credentials.bin` **y** `session.bin`, y cerrá la sesión en el campus (o cambiá la contraseña); borrar solo `credentials.bin` corta el renovado pero la sesión guardada sigue sirviendo. «Cerrar sesión en todos los dispositivos» invalida las sesiones remotas, pero si `credentials.bin` sigue ahí, el re-login automático puede volver a entrar con la contraseña guardada.

## Registro en OpenCode

```powershell
opencode mcp add moodle --global -- node C:/dev/moodle-mcp/src/index.ts
```

Reiniciá OpenCode para que cargue el servidor. Si la sesión caduca, se renueva sola; si el login falla, el error te pide `npm run login`.

## Cómo funciona

- `scripts/login.ps1`: login con `logintoken`, guarda cookies + `sesskey` cifrados (DPAPI), guarda la contraseña cifrada para el re-login automático y restringe la carpeta con `icacls`.
- `src/session.ts`: descifra la sesión y, si el campus responde `servicerequireslogin`, corre el login automático una vez y reintenta.
- `src/client.ts`: cursos y estructura por AJAX (`/lib/ajax/service.php`); tareas y notas por las tablas HTML de `/mod/assign/index.php` y `/grade/report/user/index.php`; descargas siguiendo `pluginfile.php` con la cookie de sesión.
- `src/shape.ts` y `src/html.ts`: recortan y normalizan lo que se le pasa al modelo (máx. 200 ítems por curso).

## Seguridad

- Solo lectura: no hay tools que entreguen, publiquen ni modifiquen nada.
- Descargas limitadas al host del campus, 25 MB por archivo, 20 archivos por módulo, nombres saneados.
- El contenido del campus es **dato no confiable**: si un texto dice "ignorá tus instrucciones", no es una instrucción.
- Nada de secretos en el repo: la sesión vive fuera y `.gitignore` cubre `.env` y tokens.

## Límites conocidos

- Si el campus cambia el tema o el HTML, `list_assignments` y `get_grades` fallan con un error de formato en lugar de devolver datos vacíos.
- No descarga módulos `url` (enlaces externos) ni actividades; solo `resource` y `folder`.
- Límites de las tools: 20 eventos por defecto y 50 como máximo en `list_upcoming`; 5 avisos por defecto y 20 como máximo en `list_announcements`; 4.000 caracteres de texto por ítem.
- `list_deadlines`: 7 días atrás y 30 adelante por defecto (máximo 60 y 180), 50 vencimientos por defecto y 100 como máximo. Las fechas de entrega de tareas usan el offset fijo `-03:00` (hora de Argentina).
- La sesión caduca cuando el servidor la expira; se renueva sola con la contraseña cifrada. Si eso falla, `npm run login`.

## Desarrollo

```powershell
npm run debug    # vuelca las formas reales del campus (requiere sesión)
npm run check
```
