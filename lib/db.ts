import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Sheet } from "@/lib/sheet";
import { querySheet, type Filter } from "@/lib/sheet";

type SqliteStatement = {
  run(...params: unknown[]): { changes: number | bigint; lastInsertRowid: number | bigint };
  all(...params: unknown[]): Record<string, unknown>[];
  get(...params: unknown[]): Record<string, unknown> | undefined;
};

type SqliteDatabase = {
  exec(sql: string): void;
  prepare(sql: string): SqliteStatement;
};

const globalForDb = globalThis as unknown as { brieflyDb?: SqliteDatabase };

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

export function getWorkbook(): WorkbookRecord | null {
  const row = getDb()
    .prepare("SELECT filename, sheets, updated_at FROM workbook WHERE id = 1")
    .get();
  if (!row) return null;
  return {
    filename: String(row.filename),
    updatedAt: String(row.updated_at),
    sheets: JSON.parse(String(row.sheets)) as Sheet[],
  };
}

export function saveWorkbook(filename: string, sheets: Sheet[]) {
  const updatedAt = new Date().toISOString();
  getDb()
    .prepare(
      `INSERT INTO workbook (id, filename, sheets, updated_at)
       VALUES (1, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         filename = excluded.filename,
         sheets = excluded.sheets,
         updated_at = excluded.updated_at`,
    )
    .run(filename, JSON.stringify(sheets), updatedAt);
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

export function askSheet(input: {
  sheet?: string;
  filters?: Filter[];
  sortBy?: string;
  sortDir?: "asc" | "desc";
  limit?: number;
  aggregate?: "count" | "sum" | "avg" | "min" | "max";
  aggregateColumn?: string;
}) {
  const workbook = getWorkbook();
  if (!workbook) return { error: "No spreadsheet is uploaded." };

  const sheet = pickSheet(workbook.sheets, input.sheet);
  if ("error" in sheet) return sheet;
  return querySheet(sheet, input);
}

export function createSchedule(message: string, deliverAt: Date): Schedule {
  return createScheduleForTarget(message, deliverAt, "web", null);
}

export function createScheduleForTarget(
  message: string,
  deliverAt: Date,
  destination: "web" | "teams",
  destinationRef: string | null,
): Schedule {
  const text = message.trim();
  if (!text) throw new Error("The scheduled message needs some text.");
  if (text.length > 2000) throw new Error("Keep the scheduled message under 2000 characters.");

  const pending = getDb()
    .prepare("SELECT COUNT(*) AS count FROM schedules WHERE status = 'pending'")
    .get();
  if (Number(pending?.count ?? 0) >= 20) {
    throw new Error("There are already 20 messages waiting. Cancel one first.");
  }

  const createdAt = new Date().toISOString();
  const result = getDb()
    .prepare(
      `INSERT INTO schedules (message, deliver_at, status, created_at, destination, destination_ref)
       VALUES (?, ?, 'pending', ?, ?, ?)`,
    )
    .run(text, deliverAt.toISOString(), createdAt, destination, destinationRef);

  const row = getDb()
    .prepare("SELECT * FROM schedules WHERE id = ?")
    .get(Number(result.lastInsertRowid));
  if (!row) throw new Error("The message was not saved.");
  return mapSchedule(row);
}

export function listSchedules(): Schedule[] {
  return getDb()
    .prepare(
      `SELECT * FROM schedules
       WHERE status != 'cancelled'
       ORDER BY CASE status WHEN 'pending' THEN 0 ELSE 1 END, deliver_at ASC
       LIMIT 40`,
    )
    .all()
    .map(mapSchedule);
}

export function cancelSchedule(id: number): Schedule | null {
  const result = getDb()
    .prepare(
      "UPDATE schedules SET status = 'cancelled' WHERE id = ? AND status = 'pending'",
    )
    .run(id);
  if (Number(result.changes) === 0) return null;
  const row = getDb().prepare("SELECT * FROM schedules WHERE id = ?").get(id);
  return row ? mapSchedule(row) : null;
}

export function claimDue(now = new Date()): Schedule[] {
  const db = getDb();
  const due = db
    .prepare(
      `SELECT * FROM schedules
       WHERE status = 'pending' AND deliver_at <= ?
       ORDER BY deliver_at ASC`,
    )
    .all(now.toISOString());
  const claim = db.prepare(
    "UPDATE schedules SET status = 'sending' WHERE id = ? AND status = 'pending'",
  );
  const claimed: Schedule[] = [];
  for (const row of due) {
    const result = claim.run(Number(row.id));
    if (Number(result.changes) > 0) {
      claimed.push(mapSchedule({ ...row, status: "sending" }));
    }
  }
  return claimed;
}

export function releaseSchedule(id: number) {
  getDb()
    .prepare("UPDATE schedules SET status = 'pending' WHERE id = ? AND status = 'sending'")
    .run(id);
}

export function markScheduleSent(id: number): boolean {
  const result = getDb()
    .prepare("UPDATE schedules SET status = 'sent' WHERE id = ? AND status = 'pending'")
    .run(id);
  return Number(result.changes) > 0;
}

export function saveTeamsConversationReference(
  conversationId: string,
  reference: string,
) {
  getDb()
    .prepare(
      `INSERT INTO teams_references (conversation_id, reference, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(conversation_id) DO UPDATE SET
         reference = excluded.reference,
         updated_at = excluded.updated_at`,
    )
    .run(conversationId, reference, new Date().toISOString());
}

export function getTeamsConversationReference(
  conversationId: string,
): string | null {
  const row = getDb()
    .prepare("SELECT reference FROM teams_references WHERE conversation_id = ?")
    .get(conversationId);
  return row ? String(row.reference) : null;
}

export function latestTeamsConversation(): { conversationId: string; reference: string } | null {
  const row = getDb()
    .prepare(
      `SELECT conversation_id, reference FROM teams_references
       ORDER BY updated_at DESC LIMIT 1`,
    )
    .get();
  if (!row) return null;
  return {
    conversationId: String(row.conversation_id),
    reference: String(row.reference),
  };
}

export type TeamsTurn = { role: "user" | "assistant"; text: string };

export function teamsHistory(conversationId: string): TeamsTurn[] {
  return getDb()
    .prepare(
      `SELECT role, text FROM teams_turns
       WHERE conversation_id = ?
       ORDER BY id DESC
       LIMIT 12`,
    )
    .all(conversationId)
    .reverse()
    .map((row) => ({
      role: String(row.role) === "assistant" ? "assistant" : "user",
      text: String(row.text),
    }));
}

export function appendTeamsTurn(
  conversationId: string,
  role: TeamsTurn["role"],
  text: string,
) {
  const db = getDb();
  db.prepare(
    `INSERT INTO teams_turns (conversation_id, role, text, created_at)
     VALUES (?, ?, ?, ?)`,
  ).run(conversationId, role, text, new Date().toISOString());
  db.prepare(
    `DELETE FROM teams_turns
     WHERE conversation_id = ?
       AND id NOT IN (
         SELECT id FROM teams_turns
         WHERE conversation_id = ?
         ORDER BY id DESC
         LIMIT 12
       )`,
  ).run(conversationId, conversationId);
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

function mapSchedule(row: Record<string, unknown>): Schedule {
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

function getDb(): SqliteDatabase {
  if (!globalForDb.brieflyDb) {
    const directory = path.join(process.cwd(), "data");
    mkdirSync(directory, { recursive: true });
    const db = new DatabaseSync(path.join(directory, "briefly.sqlite")) as SqliteDatabase;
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
      db.exec(
        "ALTER TABLE schedules ADD COLUMN destination TEXT NOT NULL DEFAULT 'web'",
      );
    }
    if (!names.has("destination_ref")) {
      db.exec("ALTER TABLE schedules ADD COLUMN destination_ref TEXT");
    }
    globalForDb.brieflyDb = db;
  }
  return globalForDb.brieflyDb;
}
