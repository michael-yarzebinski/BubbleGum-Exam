import { mkdirSync } from "node:fs";
import path from "node:path";
import { neon } from "@neondatabase/serverless";
import { DatabaseSync } from "node:sqlite";
import type { Sheet } from "@/lib/sheet";
import { querySheet, type Filter } from "@/lib/sheet";

type Row = Record<string, unknown>;

type SqliteStatement = {
  all(...params: unknown[]): Row[];
  get(...params: unknown[]): Row | undefined;
  run(...params: unknown[]): { changes: number | bigint };
};

type SqliteDatabase = {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
};

const globalForDb = globalThis as unknown as {
  brieflyDb?: SqliteDatabase;
  brieflyReady?: Promise<void>;
};

export type WorkbookRecord = {
  filename: string;
  updatedAt: string;
  sheets: Sheet[];
};

export type Schedule = {
  id: number;
  message: string;
  deliverAt: string;
  status: "pending" | "sending" | "sent" | "cancelled";
  createdAt: string;
  destination: "web" | "teams";
  destinationRef: string | null;
};

export async function getWorkbook(): Promise<WorkbookRecord | null> {
  const row = await getOne(
    "SELECT filename, sheets, updated_at FROM workbook WHERE id = 1",
  );
  if (!row) return null;
  return {
    filename: String(row.filename),
    updatedAt: String(row.updated_at),
    sheets: JSON.parse(String(row.sheets)) as Sheet[],
  };
}

export async function saveWorkbook(filename: string, sheets: Sheet[]) {
  const updatedAt = new Date().toISOString();
  await execute(
    `INSERT INTO workbook (id, filename, sheets, updated_at)
     VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       filename = excluded.filename,
       sheets = excluded.sheets,
       updated_at = excluded.updated_at`,
    [filename, JSON.stringify(sheets), updatedAt],
  );
  return getWorkbook();
}

export function workbookSummary(workbook: WorkbookRecord | null) {
  if (!workbook) return null;
  return {
    filename: workbook.filename,
    updatedAt: workbook.updatedAt,
    sheets: workbook.sheets.map((sheet) => ({
      name: sheet.name,
      columns: sheet.columns,
      rowCount: sheet.rows.length,
      truncated: sheet.truncated,
      preview: sheet.rows.slice(0, 5).map((data, index) => ({
        row: index + 1,
        data,
      })),
    })),
  };
}

export async function askSheet(input: {
  sheet?: string;
  filters?: Filter[];
  sortBy?: string;
  sortDir?: "asc" | "desc";
  limit?: number;
  aggregate?: "count" | "sum" | "avg" | "min" | "max";
  aggregateColumn?: string;
}) {
  const workbook = await getWorkbook();
  if (!workbook) return { error: "No spreadsheet is uploaded." };

  const sheet = pickSheet(workbook.sheets, input.sheet);
  if ("error" in sheet) return sheet;
  return querySheet(sheet, input);
}

export async function createSchedule(message: string, deliverAt: Date) {
  return createScheduleForTarget(message, deliverAt, "web", null);
}

export async function createScheduleForTarget(
  message: string,
  deliverAt: Date,
  destination: "web" | "teams",
  destinationRef: string | null,
): Promise<Schedule> {
  const text = message.trim();
  if (!text) throw new Error("The scheduled message needs some text.");
  if (text.length > 2000) throw new Error("Keep the scheduled message under 2000 characters.");

  const pending = await getOne(
    "SELECT COUNT(*) AS count FROM schedules WHERE status = 'pending'",
  );
  if (Number(pending?.count ?? 0) >= 20) {
    throw new Error("There are already 20 messages waiting. Cancel one first.");
  }

  const createdAt = new Date().toISOString();
  const row = await getOne(
    `INSERT INTO schedules (message, deliver_at, status, created_at, destination, destination_ref)
     VALUES (?, ?, 'pending', ?, ?, ?)
     RETURNING *`,
    [text, deliverAt.toISOString(), createdAt, destination, destinationRef],
  );
  if (!row) throw new Error("The message was not saved.");
  return mapSchedule(row);
}

export async function listSchedules(): Promise<Schedule[]> {
  const rows = await getAll(
    `SELECT * FROM schedules
     WHERE status != 'cancelled'
     ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'sending' THEN 0 ELSE 1 END, deliver_at ASC
     LIMIT 40`,
  );
  return rows.map(mapSchedule);
}

export async function cancelSchedule(id: number): Promise<Schedule | null> {
  const row = await getOne(
    `UPDATE schedules SET status = 'cancelled'
     WHERE id = ? AND status = 'pending'
     RETURNING *`,
    [id],
  );
  return row ? mapSchedule(row) : null;
}

export async function claimDue(now = new Date()): Promise<Schedule[]> {
  const due = await getAll(
    `SELECT id FROM schedules
     WHERE status = 'pending' AND deliver_at <= ?
     ORDER BY deliver_at ASC`,
    [now.toISOString()],
  );
  const claimed: Schedule[] = [];
  for (const item of due) {
    const row = await getOne(
      `UPDATE schedules SET status = 'sending'
       WHERE id = ? AND status = 'pending'
       RETURNING *`,
      [Number(item.id)],
    );
    if (row) claimed.push(mapSchedule(row));
  }
  return claimed;
}

export async function releaseSchedule(id: number) {
  await execute(
    "UPDATE schedules SET status = 'pending' WHERE id = ? AND status = 'sending'",
    [id],
  );
}

export async function markScheduleSent(id: number): Promise<boolean> {
  const row = await getOne(
    `UPDATE schedules SET status = 'sent'
     WHERE id = ? AND status = 'sending'
     RETURNING id`,
    [id],
  );
  return Boolean(row);
}

export async function saveTeamsConversationReference(
  conversationId: string,
  reference: string,
) {
  await execute(
    `INSERT INTO teams_references (conversation_id, reference, updated_at)
     VALUES (?, ?, ?)
     ON CONFLICT(conversation_id) DO UPDATE SET
       reference = excluded.reference,
       updated_at = excluded.updated_at`,
    [conversationId, reference, new Date().toISOString()],
  );
}

export async function getTeamsConversationReference(conversationId: string) {
  const row = await getOne(
    "SELECT reference FROM teams_references WHERE conversation_id = ?",
    [conversationId],
  );
  return row ? String(row.reference) : null;
}

export async function latestTeamsConversation() {
  const row = await getOne(
    `SELECT conversation_id, reference FROM teams_references
     ORDER BY updated_at DESC LIMIT 1`,
  );
  if (!row) return null;
  return {
    conversationId: String(row.conversation_id),
    reference: String(row.reference),
  };
}

export type TeamsTurn = { role: "user" | "assistant"; text: string };

export async function teamsHistory(conversationId: string): Promise<TeamsTurn[]> {
  const rows = await getAll(
    `SELECT role, text FROM teams_turns
     WHERE conversation_id = ?
     ORDER BY id DESC
     LIMIT 12`,
    [conversationId],
  );
  return rows.reverse().map((row) => ({
    role: String(row.role) === "assistant" ? "assistant" : "user",
    text: String(row.text),
  }));
}

export async function appendTeamsTurn(
  conversationId: string,
  role: TeamsTurn["role"],
  text: string,
) {
  await execute(
    `INSERT INTO teams_turns (conversation_id, role, text, created_at)
     VALUES (?, ?, ?, ?)`,
    [conversationId, role, text, new Date().toISOString()],
  );
  await execute(
    `DELETE FROM teams_turns
     WHERE conversation_id = ?
       AND id NOT IN (
         SELECT id FROM teams_turns
         WHERE conversation_id = ?
         ORDER BY id DESC
         LIMIT 12
       )`,
    [conversationId, conversationId],
  );
}

async function getAll(query: string, params: unknown[] = []): Promise<Row[]> {
  await ensureReady();
  if (process.env.DATABASE_URL) {
    const sql = neon(process.env.DATABASE_URL);
    return (await sql.query(toPostgres(query), params)) as Row[];
  }
  return getSqlite().prepare(query).all(...params);
}

async function getOne(query: string, params: unknown[] = []) {
  const rows = await getAll(query, params);
  return rows[0];
}

async function execute(query: string, params: unknown[] = []) {
  await getAll(query, params);
}

function toPostgres(query: string) {
  let index = 0;
  return query.replace(/\?/g, () => {
    index += 1;
    return `$${index}`;
  });
}

async function ensureReady() {
  if (!globalForDb.brieflyReady) globalForDb.brieflyReady = initialize();
  await globalForDb.brieflyReady;
}

async function initialize() {
  if (process.env.DATABASE_URL) {
    const sql = neon(process.env.DATABASE_URL);
    const statements = [
      `CREATE TABLE IF NOT EXISTS workbook (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        filename TEXT NOT NULL,
        sheets TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS schedules (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        message TEXT NOT NULL,
        deliver_at TEXT NOT NULL,
        status TEXT NOT NULL,
        created_at TEXT NOT NULL,
        destination TEXT NOT NULL DEFAULT 'web',
        destination_ref TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS teams_references (
        conversation_id TEXT PRIMARY KEY,
        reference TEXT NOT NULL,
        updated_at TEXT NOT NULL
      )`,
      `CREATE TABLE IF NOT EXISTS teams_turns (
        id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
        conversation_id TEXT NOT NULL,
        role TEXT NOT NULL,
        text TEXT NOT NULL,
        created_at TEXT NOT NULL
      )`,
      "UPDATE schedules SET status = 'pending' WHERE status = 'sending'",
    ];
    for (const statement of statements) await sql.query(statement);
    return;
  }

  const db = getSqlite();
  db.exec(`
    PRAGMA journal_mode = WAL;
    CREATE TABLE IF NOT EXISTS workbook (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      filename TEXT NOT NULL,
      sheets TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS schedules (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      message TEXT NOT NULL,
      deliver_at TEXT NOT NULL,
      status TEXT NOT NULL,
      created_at TEXT NOT NULL,
      destination TEXT NOT NULL DEFAULT 'web',
      destination_ref TEXT
    );
    CREATE TABLE IF NOT EXISTS teams_references (
      conversation_id TEXT PRIMARY KEY,
      reference TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS teams_turns (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      conversation_id TEXT NOT NULL,
      role TEXT NOT NULL,
      text TEXT NOT NULL,
      created_at TEXT NOT NULL
    );
  `);
  db.exec("UPDATE schedules SET status = 'pending' WHERE status = 'sending'");
  const columns = db.prepare("PRAGMA table_info(schedules)").all();
  const names = new Set(columns.map((column) => String(column.name)));
  if (!names.has("destination")) {
    db.exec("ALTER TABLE schedules ADD COLUMN destination TEXT NOT NULL DEFAULT 'web'");
  }
  if (!names.has("destination_ref")) {
    db.exec("ALTER TABLE schedules ADD COLUMN destination_ref TEXT");
  }
}

function getSqlite() {
  if (!globalForDb.brieflyDb) {
    const directory = path.join(process.cwd(), "data");
    mkdirSync(directory, { recursive: true });
    globalForDb.brieflyDb = new DatabaseSync(
      path.join(directory, "briefly.sqlite"),
    ) as SqliteDatabase;
  }
  return globalForDb.brieflyDb;
}

function pickSheet(sheets: Sheet[], name?: string): Sheet | { error: string } {
  if (sheets.length === 0) return { error: "The spreadsheet has no sheets." };
  if (!name) {
    if (sheets.length === 1) return sheets[0];
    return {
      error: `Name a sheet. Available sheets: ${sheets.map((sheet) => sheet.name).join(", ")}`,
    };
  }
  const match = sheets.find(
    (sheet) => sheet.name.toLowerCase() === name.trim().toLowerCase(),
  );
  if (!match) {
    return {
      error: `No sheet named "${name}". Available sheets: ${sheets.map((sheet) => sheet.name).join(", ")}`,
    };
  }
  return match;
}

function mapSchedule(row: Row): Schedule {
  return {
    id: Number(row.id),
    message: String(row.message),
    deliverAt: String(row.deliver_at),
    status: String(row.status) as Schedule["status"],
    createdAt: String(row.created_at),
    destination: String(row.destination ?? "web") as Schedule["destination"],
    destinationRef: row.destination_ref == null ? null : String(row.destination_ref),
  };
}
