import { collectMarkdownTables, decodeTableCell, encodeTableCell, serializeTable, type NoteTable, type TableAlignment } from "./notes-tables";

function readTabSeparatedRows(text: string): string[][] | null {
  if (!text.includes("\t")) return null;

  const fields = /(?:"((?:[^"]|"")*)"|([^\t\n]*))([\t\n]|$)/y;
  const rows: string[][] = [];
  let row: string[] = [];
  for (let field; (field = fields.exec(text));) {
    row.push(field[1] === undefined ? field[2] : field[1].replaceAll('""', '"'));
    if (field[3] === "\t") continue;
    rows.push(row);
    row = [];
    if (!field[3] || fields.lastIndex === text.length) break;
  }

  const columns = rows[0]?.length ?? 0;
  return columns > 1 && rows.every((row) => row.length === columns) ? rows : null;
}

function readHtmlTable(table: HTMLTableElement): NoteTable | null {
  const sourceRows = Array.from(table.rows);
  const rows: string[][] = sourceRows.map(() => []);
  const alignments: TableAlignment[] = [];
  let width = 0;

  sourceRows.forEach((row, rowIndex) => {
    const section = row.parentElement as HTMLTableSectionElement;
    let column = 0;
    for (const cell of row.cells) {
      while (rows[rowIndex][column] !== undefined) column++;
      const remainingRows = section.rows.length - row.sectionRowIndex;
      const height = Math.min(cell.rowSpan || remainingRows, remainingRows);
      const alignment = cell.style.textAlign || cell.getAttribute("align");

      cell.querySelectorAll("br, div, p, li").forEach((element) => {
        if (element.tagName === "BR") element.replaceWith("\n");
        else element.append("\n");
      });
      rows[rowIndex][column] = encodeTableCell(cell.textContent.trim().replace(/\r\n?/g, "\n"));

      for (let offset = 0; offset < cell.colSpan; offset++) {
        const index = column + offset;
        if (alignments[index] === undefined) alignments[index] = alignment === "center" || alignment === "right" ? alignment : "left";
        for (let down = 0; down < height; down++) rows[rowIndex + down][index] ??= "";
      }
      column += cell.colSpan;
    }
    width = Math.max(width, rows[rowIndex].length);
  });

  if (!width) return null;
  return { rows: rows.map((row) => Array.from({ length: width }, (_, column) => row[column] ?? "")), alignments };
}

export function readClipboardTable(text: string, html: string): string | null {
  const plain = text.replace(/\r\n?/g, "\n");
  const markdown = plain.trim();
  const [table] = collectMarkdownTables(markdown);
  if (table?.start === 0 && table.end === markdown.length) return markdown;

  if (/<table[\s>]/i.test(html)) {
    const template = document.createElement("template");
    template.innerHTML = html;
    template.content.querySelectorAll("script, style").forEach((element) => element.remove());
    const tables = Array.from(template.content.querySelectorAll("table"))
      .filter((element) => !element.parentElement?.closest("table"));
    tables.forEach((element) => element.remove());
    // Allow ordinary paste to keep prose copied along with a table.
    if (tables.length && !template.content.textContent?.trim()) {
      const converted = tables.map(readHtmlTable).filter((table) => table !== null);
      if (converted.length) return converted.map(serializeTable).join("\n\n");
    }
  }

  const rows = readTabSeparatedRows(plain);
  return rows && serializeTable({ rows: rows.map((row) => row.map(encodeTableCell)), alignments: rows[0].map(() => "left") });
}

export function clipboardTableInsertion(content: string, start: number, end: number, markdown: string) {
  const before = content.slice(0, start);
  const after = content.slice(end);
  const leadingBreak = !before || before.endsWith("\n\n") ? "" : before.endsWith("\n") ? "\n" : "\n\n";
  const trailingBreak = after.startsWith("\n\n") ? "" : after.startsWith("\n") ? "\n" : "\n\n";
  return {
    replacement: leadingBreak + markdown + trailingBreak,
    cursor: leadingBreak.length + markdown.length + (after ? 1 : 2),
  };
}

export async function copyNoteTable(table: NoteTable) {
  const text = serializeTable(table);
  if (typeof ClipboardItem !== "undefined" && navigator.clipboard?.write) {
    const html = document.createElement("table");
    const header = html.createTHead();
    const body = html.createTBody();
    table.rows.forEach((cells, rowIndex) => {
      const row = (rowIndex === 0 ? header : body).insertRow();
      cells.forEach((value, column) => {
        const cell = document.createElement(rowIndex === 0 ? "th" : "td");
        cell.style.textAlign = table.alignments[column];
        decodeTableCell(value).split("\n").forEach((line, index) => {
          if (index) cell.append(document.createElement("br"));
          cell.append(line);
        });
        row.append(cell);
      });
    });
    try {
      await navigator.clipboard.write([new ClipboardItem({
        "text/plain": new Blob([text], { type: "text/plain" }),
        "text/html": new Blob([html.outerHTML], { type: "text/html" }),
      })]);
      return;
    } catch {
      // Fall back to Markdown on browsers with limited rich clipboard support.
    }
  }
  await navigator.clipboard.writeText(text);
}
