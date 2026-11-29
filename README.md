# moodle-mcp

Servidor MCP de **solo lectura** para Moodle: cursos, materiales, tareas y notas.

- Node 24 (ejecuta TypeScript sin compilar)
- Transporte stdio, SDK oficial `@modelcontextprotocol/sdk`
- 5 tools curadas, sin tool genérica
- Ninguna función de escritura

## Configuración

```powershell
npm install
$env:MOODLE_URL = "https://campusvirtual.frm.utn.edu.ar"
```

`MOODLE_URL` es obligatoria. El token se resuelve en este orden:

1. `MOODLE_TOKEN` en el entorno (portátil, sirve en Linux/macOS/CI).
2. En Windows, `%LOCALAPPDATA%\moodle-mcp\token.bin` cifrado con DPAPI.

## Token

### Windows

```powershell
npm run setup
```

Pide usuario y contraseña **una vez**, obtiene el token con `login/token.php` y lo guarda cifrado para tu usuario. La contraseña no se guarda ni se imprime.

### Cualquier sistema

```bash
export MOODLE_URL="https://tu-campus"
export MOODLE_TOKEN="..."
```

El servicio móvil de Moodle tiene que estar habilitado. Si `npm run setup` responde `enablewsdescription` o `servicenotavailable`, el campus lo tiene apagado y este enfoque no funciona.

## Registro en OpenCode

```powershell
opencode mcp add moodle --global
```

Comando: `node C:/dev/moodle-mcp/src/index.ts`, con `MOODLE_URL` en el entorno del servidor. El token no va en la config: sale del fichero DPAPI. Para otros equipos, usa `{env:MOODLE_TOKEN}`.

## Tools

| Tool | Devuelve |
|---|---|
| `list_courses()` | `id`, `shortname`, `fullname`, `visible` |
| `get_course_contents(course_id)` | módulos con `id`, `section`, `type`, `name`, `files` |
| `list_assignments(course_id)` | `id`, `name`, `due`, `status`, `grade` |
| `get_grades(course_id)` | `item`, `grade`, `percentage` |
| `download_course_file(course_id, module_id)` | rutas locales de los archivos descargados |

Los archivos se guardan en `%LOCALAPPDATA%\moodle-mcp\files\<course_id>\`. Tope: 25 MB por archivo, 20 por módulo. El agente los lee con su propia herramienta de lectura.

## Seguridad

- El token nunca se devuelve, se imprime ni aparece en errores.
- Las peticiones REST lo mandan en el cuerpo (POST), no en la URL.
- Las descargas solo aceptan `module_id`, nunca una URL; el host se valida contra `MOODLE_URL`.
- `.gitignore` cubre `token`, `token.bin` y `.env`.
- Para revocar: borra el token en Moodle y ejecuta `npm run setup` otra vez.

## Desarrollo

```powershell
npm run check   # tsc --noEmit + node:test
npm run smoke   # prueba real contra el campus, sin escribir nada
```
