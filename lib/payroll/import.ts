import "server-only";
import { randomBytes } from "node:crypto";
import { mkdir, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import ExcelJS from "exceljs";
import { plainValue } from "@/lib/excel/cells";
import { xlsxTooBig } from "@/lib/upload-guards";
import { IMPORT_MAX_BYTES } from "@/lib/validations/payroll";
import { detectHeaderRow, guessColumns, type Cell, type ImportComponent } from "./import-map";

/** Uploaded salary sheets wait here (by a random token) until HR saves or leaves; a day later they're removed. */
const DIR = path.join(process.cwd(), "storage", "imports", "payroll");
const MAX_ROWS = 3000;
const MAX_COLS = 80;
const KEEP_MS = 24 * 60 * 60 * 1000;

export class SheetError extends Error {}

const fileFor = (token: string) => {
  if (!/^[a-f0-9]{24}$/.test(token)) throw new SheetError("This upload has expired. Upload the file again.");
  return path.join(DIR, `${token}.xlsx`);
};

function toCell(v: ExcelJS.CellValue | undefined): Cell {
  const p = plainValue(v);
  if (p instanceof Date) return p.toISOString().slice(0, 10);
  if (typeof p === "string") return p.trim() || null;
  return p;
}

/** Every sheet as rows of plain cells (trailing empty rows dropped). */
function grids(wb: ExcelJS.Workbook): { name: string; rows: Cell[][] }[] {
  return wb.worksheets.map((ws) => {
    const rows: Cell[][] = [];
    const last = Math.min(ws.rowCount, MAX_ROWS);
    const width = Math.min(ws.columnCount, MAX_COLS);
    for (let r = 1; r <= last; r++) {
      const row = ws.getRow(r);
      const cells: Cell[] = [];
      for (let c = 1; c <= width; c++) cells.push(toCell(row.getCell(c).value));
      rows.push(cells);
    }
    while (rows.length && rows.at(-1)!.every((c) => c === null)) rows.pop();
    return { name: ws.name, rows };
  });
}

async function load(buffer: Buffer) {
  const tooBig = xlsxTooBig(buffer);
  if (tooBig) throw new SheetError(tooBig);
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(buffer as unknown as ArrayBuffer);
  } catch {
    throw new SheetError("This file couldn't be opened as an Excel workbook.");
  }
  return grids(wb);
}

async function sweep() {
  try {
    const now = Date.now();
    for (const f of await readdir(DIR)) {
      const p = path.join(DIR, f);
      if (now - (await stat(p)).mtimeMs > KEEP_MS) await unlink(p).catch(() => undefined);
    }
  } catch {
    // Nothing to clean
  }
}

/** Stores the upload and returns each sheet's first rows with a guessed header row and columns. */
export async function storeSheet(file: File, components: ImportComponent[]) {
  if (!/\.xlsx$/i.test(file.name)) throw new SheetError("Upload an Excel .xlsx file. Older .xls files: open in Excel and Save As .xlsx.");
  if (file.size === 0) throw new SheetError("The file is empty.");
  if (file.size > IMPORT_MAX_BYTES) throw new SheetError("The file is larger than 5 MB.");
  const buffer = Buffer.from(await file.arrayBuffer());
  const sheets = await load(buffer);
  if (!sheets.some((s) => s.rows.length > 1)) throw new SheetError("The file has no rows to import.");

  await mkdir(DIR, { recursive: true });
  await sweep();
  const token = randomBytes(12).toString("hex");
  await writeFile(fileFor(token), buffer);

  return {
    token,
    fileName: file.name.slice(0, 120),
    sheets: sheets.map((s, index) => {
      const headerRow = detectHeaderRow(s.rows);
      return {
        index,
        name: s.name,
        rowCount: s.rows.length,
        top: s.rows.slice(0, 15),
        headerRow,
        columns: guessColumns(s.rows[headerRow - 1] ?? [], components),
      };
    }),
  };
}
export type StoredSheet = Awaited<ReturnType<typeof storeSheet>>;

/** The stored upload's rows for one sheet. */
export async function readSheet(token: string, sheet: number): Promise<Cell[][]> {
  let buffer: Buffer;
  try {
    buffer = await readFile(fileFor(token));
  } catch {
    throw new SheetError("This upload has expired. Upload the file again.");
  }
  const sheets = await load(buffer);
  const s = sheets[sheet];
  if (!s) throw new SheetError("Pick a sheet from the file.");
  return s.rows;
}

export async function dropSheet(token: string) {
  await unlink(fileFor(token)).catch(() => undefined);
}
