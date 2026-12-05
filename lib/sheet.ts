const MAX_SHEETS = 8;
const MAX_ROWS = 2000;
const MAX_COLUMNS = 40;

export type Sheet = {
  name: string;
  columns: string[];
  rows: Record<string, string>[];
  truncated: boolean;
};

export type Filter = {
  column: string;
  op: "eq" | "neq" | "contains" | "gt" | "gte" | "lt" | "lte";
  value: string;
};

export async function parseSpreadsheet(
  filename: string,
  bytes: Buffer,
): Promise<Sheet[]> {
  const lower = filename.toLowerCase();
  if (lower.endsWith(".csv")) {
    const sheet = matrixToSheet(
      filename.replace(/\.csv$/i, "") || "Sheet",
      parseCsv(bytes.toString("utf8")),
    );
    return [sheet];
  }

  if (!lower.endsWith(".xlsx")) {
    throw new Error("Upload a .csv or .xlsx file.");
  }

  const excel = await import("exceljs");
  const workbook = new excel.Workbook();
  await workbook.xlsx.load(bytes as never);
  const sheets: Sheet[] = [];

  workbook.eachSheet((worksheet) => {
    if (sheets.length >= MAX_SHEETS) return;
    const matrix: string[][] = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      const values = Array.isArray(row.values) ? row.values : [];
      matrix.push(values.slice(1, MAX_COLUMNS + 1).map((value) => cellText(value)));
    });
    if (matrix.length === 0) return;
    sheets.push(matrixToSheet(worksheet.name, matrix));
  });

  if (sheets.length === 0) throw new Error("That workbook has no rows.");
  return sheets;
}

export function querySheet(
  sheet: Sheet,
  input: {
    filters?: Filter[];
    sortBy?: string;
    sortDir?: "asc" | "desc";
    limit?: number;
    aggregate?: "count" | "sum" | "avg" | "min" | "max";
    aggregateColumn?: string;
  },
) {
  let indexed = sheet.rows.map((data, index) => ({ row: index + 1, data }));

  for (const filter of input.filters ?? []) {
    const column = findColumn(sheet.columns, filter.column);
    if (!column) return unknownColumn(sheet, filter.column);
    indexed = indexed.filter((item) =>
      compare(item.data[column] ?? "", filter.op, filter.value),
    );
  }

  if (input.sortBy) {
    const column = findColumn(sheet.columns, input.sortBy);
    if (!column) return unknownColumn(sheet, input.sortBy);
    const direction = input.sortDir === "desc" ? -1 : 1;
    indexed.sort((left, right) => {
      const a = left.data[column] ?? "";
      const b = right.data[column] ?? "";
      const aNumber = numberValue(a);
      const bNumber = numberValue(b);
      const compared =
        aNumber != null && bNumber != null
          ? aNumber - bNumber
          : a.localeCompare(b);
      return compared * direction;
    });
  }

  const matchedRows = indexed.slice(0, 30).map((item) => item.row);

  if (input.aggregate) {
    if (input.aggregate === "count") {
      return {
        sheet: sheet.name,
        aggregate: "count",
        matched: indexed.length,
        value: indexed.length,
        rows: matchedRows,
      };
    }

    if (!input.aggregateColumn) {
      return { error: "aggregateColumn is required for sum, avg, min, and max." };
    }
    const column = findColumn(sheet.columns, input.aggregateColumn);
    if (!column) return unknownColumn(sheet, input.aggregateColumn);
    const numbers = indexed
      .map((item) => numberValue(item.data[column] ?? ""))
      .filter((value): value is number => value != null);
    const value = aggregate(input.aggregate, numbers);
    return {
      sheet: sheet.name,
      aggregate: input.aggregate,
      column,
      matched: indexed.length,
      numericRows: numbers.length,
      value,
      rows: matchedRows,
    };
  }

  const limit = input.limit ?? 20;
  return {
    sheet: sheet.name,
    matched: indexed.length,
    returned: Math.min(limit, indexed.length),
    rows: indexed.slice(0, limit),
  };
}

export function normalizeSheets(input: unknown): Sheet[] {
  if (!Array.isArray(input) || input.length === 0 || input.length > MAX_SHEETS) {
    throw new Error("Keep between 1 and 8 sheets.");
  }
  return input.map((item, sheetIndex) => {
    const source = item as { name?: unknown; columns?: unknown; rows?: unknown };
    const name = String(source.name ?? "").trim() || `Sheet ${sheetIndex + 1}`;
    const rawColumns = Array.isArray(source.columns) ? source.columns : [];
    if (rawColumns.length === 0 || rawColumns.length > MAX_COLUMNS) {
      throw new Error("Each sheet needs 1 to 40 columns.");
    }
    const used = new Set<string>();
    const columns = rawColumns.map((value, index) => {
      let label = String(value ?? "").trim() || `Column ${index + 1}`;
      const original = label;
      let suffix = 2;
      while (used.has(label.toLowerCase())) {
        label = `${original} (${suffix})`;
        suffix += 1;
      }
      used.add(label.toLowerCase());
      return label;
    });
    const rawRows = Array.isArray(source.rows) ? source.rows : [];
    if (rawRows.length > MAX_ROWS) throw new Error("Keep each sheet under 2,000 rows.");
    const rows: Record<string, string>[] = [];
    for (const raw of rawRows) {
      const values = Array.isArray(raw) ? raw : [];
      const data: Record<string, string> = {};
      let empty = true;
      columns.forEach((column, index) => {
        const value = String(values[index] ?? "").trim();
        if (value) empty = false;
        data[column] = value;
      });
      if (!empty) rows.push(data);
    }
    return { name, columns, rows, truncated: false };
  });
}

export function matrixToSheet(name: string, matrix: string[][]): Sheet {
  const header = matrix[0] ?? [];
  const used = new Set<string>();
  const columns = header.slice(0, MAX_COLUMNS).map((value, index) => {
    let label = value.trim() || `Column ${index + 1}`;
    const original = label;
    let suffix = 2;
    while (used.has(label.toLowerCase())) {
      label = `${original} (${suffix})`;
      suffix += 1;
    }
    used.add(label.toLowerCase());
    return label;
  });

  if (columns.length === 0) throw new Error(`${name} has no header row.`);

  const source = matrix.slice(1);
  const truncated = source.length > MAX_ROWS;
  const rows: Record<string, string>[] = [];
  for (const line of source.slice(0, MAX_ROWS)) {
    const data: Record<string, string> = {};
    let empty = true;
    columns.forEach((column, index) => {
      const value = (line[index] ?? "").trim();
      if (value) empty = false;
      data[column] = value;
    });
    if (!empty) rows.push(data);
  }

  return { name, columns, rows, truncated };
}

function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let inQuotes = false;
  const source = text.replace(/^\uFEFF/, "");

  for (let index = 0; index < source.length; index += 1) {
    const char = source[index];
    if (inQuotes) {
      if (char === '"') {
        if (source[index + 1] === '"') {
          cell += '"';
          index += 1;
        } else {
          inQuotes = false;
        }
      } else {
        cell += char;
      }
      continue;
    }

    if (char === '"') {
      inQuotes = true;
    } else if (char === ",") {
      row.push(cell);
      cell = "";
    } else if (char === "\n" || char === "\r") {
      if (char === "\r" && source[index + 1] === "\n") index += 1;
      row.push(cell);
      cell = "";
      if (row.some((value) => value.trim() !== "")) rows.push(row);
      row = [];
    } else {
      cell += char;
    }
  }

  if (cell.length > 0 || row.length > 0) {
    row.push(cell);
    if (row.some((value) => value.trim() !== "")) rows.push(row);
  }

  return rows;
}

function cellText(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    if (typeof record.text === "string") return record.text;
    if (Array.isArray(record.richText)) {
      return record.richText
        .map((part) => String((part as { text?: string }).text ?? ""))
        .join("");
    }
    if ("result" in record && record.result != null) return cellText(record.result);
  }
  return String(value);
}

function findColumn(columns: string[], name: string) {
  const target = name.trim().toLowerCase();
  return columns.find((column) => column.toLowerCase() === target);
}

function unknownColumn(sheet: Sheet, name: string) {
  return {
    error: `No column named "${name}" on ${sheet.name}. Columns: ${sheet.columns.join(", ")}`,
  };
}

function numberValue(value: string): number | null {
  const cleaned = value.replace(/[$,%\s]/g, "").replace(/,/g, "");
  if (cleaned === "" || !/^-?\d+(\.\d+)?$/.test(cleaned)) return null;
  return Number(cleaned);
}

function compare(left: string, op: Filter["op"], right: string): boolean {
  const leftNumber = numberValue(left);
  const rightNumber = numberValue(right);
  if (leftNumber != null && rightNumber != null && op !== "contains") {
    if (op === "eq") return leftNumber === rightNumber;
    if (op === "neq") return leftNumber !== rightNumber;
    if (op === "gt") return leftNumber > rightNumber;
    if (op === "gte") return leftNumber >= rightNumber;
    if (op === "lt") return leftNumber < rightNumber;
    if (op === "lte") return leftNumber <= rightNumber;
  }

  const a = left.toLowerCase();
  const b = right.toLowerCase();
  if (op === "eq") return a === b;
  if (op === "neq") return a !== b;
  if (op === "contains") return a.includes(b);
  return false;
}

function aggregate(
  kind: "sum" | "avg" | "min" | "max",
  numbers: number[],
): number | null {
  if (numbers.length === 0) return null;
  if (kind === "sum") return numbers.reduce((sum, value) => sum + value, 0);
  if (kind === "avg") {
    return numbers.reduce((sum, value) => sum + value, 0) / numbers.length;
  }
  if (kind === "min") return Math.min(...numbers);
  return Math.max(...numbers);
}
