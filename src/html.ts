export interface Table {
  headers: string[];
  rows: string[][];
}

const ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  ldquo: "“",
  rdquo: "”",
  aacute: "á",
  eacute: "é",
  iacute: "í",
  oacute: "ó",
  uacute: "ú",
  ntilde: "ñ",
  Aacute: "Á",
  Eacute: "É",
  Iacute: "Í",
  Oacute: "Ó",
  Uacute: "Ú",
  Ntilde: "Ñ",
  deg: "°",
  laquo: "«",
  raquo: "»",
  middot: "·",
  iexcl: "¡",
  iquest: "¿",
  ordf: "ª",
  ordm: "º",
};

export function clean(html: string): string {
  return html
    .replace(/<(script|style)\b[\s\S]*?<\/\1>/gi, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<[^>]*>/g, " ")
    .replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (match, code: string) => {
      if (code[0] === "#") {
        const value = code[1]?.toLowerCase() === "x" ? parseInt(code.slice(2), 16) : parseInt(code.slice(1), 10);
        return value >= 0 && value <= 0x10ffff ? String.fromCodePoint(value) : match;
      }
      return ENTITIES[code] ?? match;
    })
    .replace(/\s+/g, " ")
    .trim();
}

// Devuelve el elemento que contiene el atributo buscado, contando anidados.
export function block(html: string, needle: string): string {
  const at = html.indexOf(needle);
  if (at < 0) return "";
  const open = html.lastIndexOf("<", at);
  if (open < 0) return "";
  const name = /^<([a-z][a-z0-9]*)/i.exec(html.slice(open, open + 20))?.[1];
  if (!name) return "";

  const tag = new RegExp(`<${name}\\b|</${name}>`, "gi");
  tag.lastIndex = open;
  let depth = 0;
  for (let match; (match = tag.exec(html)); ) {
    depth += match[0][1] === "/" ? -1 : 1;
    if (depth === 0) return html.slice(open, tag.lastIndex);
  }
  return "";
}

export function mainText(html: string): string {
  return clean(block(html, 'role="main"') || block(html, 'id="region-main"'));
}

export function parseTables(html: string): Table[] {
  const tables: Table[] = [];
  for (const table of html.matchAll(/<table\b[\s\S]*?<\/table>/gi)) {
    const rows = [...table[0].matchAll(/<tr\b[\s\S]*?<\/tr>/gi)]
      .map((row) => {
        const cells = [...row[0].matchAll(/<(td|th)\b[^>]*>([\s\S]*?)<\/\1>/gi)].map((cell) => clean(cell[2]));
        return { cells, header: cells.length > 0 && !/<td\b/i.test(row[0]) };
      })
      .filter((row) => row.cells.length > 0);

    const headerRow = rows.find((row) => row.header && row.cells.length >= 2);
    if (!headerRow) continue;

    tables.push({
      headers: headerRow.cells,
      rows: rows.filter((row) => row !== headerRow && !row.header).map((row) => row.cells),
    });
  }
  return tables;
}

export function findTable(html: string, test: RegExp): Table | null {
  for (const table of parseTables(html)) {
    if (test.test(table.headers.join(" "))) return table;
  }
  return null;
}

export function column(headers: string[], ...tests: RegExp[]): number {
  return headers.findIndex((header) => tests.some((test) => test.test(header)));
}
