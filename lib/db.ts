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

const schemaVersion = 5;

const globalForDb = globalThis as unknown as {
  brieflyDb?: SqliteDatabase;
  brieflyReady?: Promise<void>;
  brieflySchema?: number;
};

export type FileRecord = {
  id: string;
  userId: string;
  filename: string;
  createdAt: string;
  updatedAt: string;
  description: string | null;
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
  userId: string | null;
};

export type BrieflyUser = { id: string; name: string; speakLike: string | null };

export type ChatRecord = {
  id: string;
  userId: string;
  title: string;
  channel: "web" | "teams";
  kind: "conversation" | "reminder";
  updatedAt: string;
};

export type StoredMessage = {
  id: string;
  role: "user" | "assistant";
  parts: Array<{ type: string; text?: string }>;
};

export async function listUsers(): Promise<BrieflyUser[]> {
  const rows = await getAll(
    "SELECT id, name, speak_like FROM users ORDER BY LOWER(name), id",
  );
  return rows.map(mapUser);
}

export async function getUser(id: string): Promise<BrieflyUser | null> {
  const row = await getOne("SELECT id, name, speak_like FROM users WHERE id = ?", [id]);
  return row ? mapUser(row) : null;
}

export async function updateUserSettings(id: string, name: string, speakLike: string | null) {
  const existing = await getUser(id);
  if (!existing) return null;
  await execute(
    "UPDATE users SET name = ?, speak_like = ?, name_custom = 1 WHERE id = ?",
    [name, speakLike, id],
  );
  return getUser(id);
}

export async function upsertTeamsUser(id: string, name: string) {
  const trimmed = name.trim() || "Teams user";
  await execute(
    `INSERT INTO users (id, name, created_at)
     VALUES (?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       name = CASE
         WHEN users.name_custom = 1 THEN users.name
         WHEN excluded.name = 'Teams user' THEN users.name
         ELSE excluded.name
       END`,
    [id, trimmed, new Date().toISOString()],
  );
}

export async function listFiles(userId: string): Promise<FileRecord[]> {
  const rows = await getAll(
    `SELECT id, user_id, filename, sheets, created_at, updated_at, description
     FROM user_files
     WHERE user_id = ? AND deleted_at IS NULL
     ORDER BY updated_at DESC`,
    [userId],
  );
  return rows.map(mapFile);
}

export async function addFile(userId: string, filename: string, sheets: Sheet[]) {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  await execute(
    `INSERT INTO user_files (id, user_id, filename, sheets, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)`,
    [id, userId, filename, JSON.stringify(sheets), now, now],
  );
  const files = await listFiles(userId);
  return files.find((file) => file.id === id) ?? null;
}

export async function deleteFile(userId: string, id: string) {
  const existing = await getOne(
    "SELECT id FROM user_files WHERE id = ? AND user_id = ? AND deleted_at IS NULL",
    [id, userId],
  );
  if (!existing) return false;
  await execute("UPDATE user_files SET deleted_at = ? WHERE id = ?", [
    new Date().toISOString(),
    id,
  ]);
  return true;
}

export async function getFile(userId: string, id: string): Promise<FileRecord | null> {
  const row = await getOne(
    `SELECT id, user_id, filename, sheets, created_at, updated_at, description
     FROM user_files
     WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [id, userId],
  );
  return row ? mapFile(row) : null;
}

export async function updateFile(
  userId: string,
  id: string,
  filename: string,
  sheets: Sheet[],
) {
  const existing = await getFile(userId, id);
  if (!existing) return null;
  const updatedAt = new Date().toISOString();
  await execute(
    `UPDATE user_files
     SET filename = ?, sheets = ?, updated_at = ?, description = NULL
     WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [filename, JSON.stringify(sheets), updatedAt, id, userId],
  );
  return getFile(userId, id);
}

export async function setFileDescription(
  userId: string,
  id: string,
  description: string,
  updatedAt: string,
) {
  await execute(
    `UPDATE user_files
     SET description = ?
     WHERE id = ? AND user_id = ? AND updated_at = ? AND deleted_at IS NULL`,
    [description, id, userId, updatedAt],
  );
  const saved = await getFile(userId, id);
  if (!saved || saved.updatedAt !== updatedAt || saved.description !== description) return null;
  return saved;
}

export function fileSummary(file: FileRecord) {
  return {
    id: file.id,
    filename: file.filename,
    updatedAt: file.updatedAt,
    description: file.description,
  };
}

export function fileDetail(file: FileRecord) {
  return {
    ...fileSummary(file),
    sheets: file.sheets.map((sheet) => ({
      name: sheet.name,
      columns: sheet.columns,
      rows: sheet.rows.map((row) => sheet.columns.map((column) => row[column] ?? "")),
    })),
  };
}

export async function askSheet(
  userId: string,
  input: {
    file?: string;
    sheet?: string;
    filters?: Filter[];
    sortBy?: string;
    sortDir?: "asc" | "desc";
    limit?: number;
    aggregate?: "count" | "sum" | "avg" | "min" | "max";
    aggregateColumn?: string;
  },
) {
  const files = await listFiles(userId);
  const file = pickFile(files, input.file, input.sheet);
  if ("error" in file) return file;

  const sheet = pickSheet(file.sheets, input.sheet);
  if ("error" in sheet) return sheet;
  const result = querySheet(sheet, input);
  if ("error" in result) return result;
  return { file: file.filename, ...result };
}

export async function createSchedule(userId: string, message: string, deliverAt: Date) {
  return createScheduleForTarget(userId, message, deliverAt, "web", null);
}

export async function createScheduleForTarget(
  userId: string,
  message: string,
  deliverAt: Date,
  destination: "web" | "teams",
  destinationRef: string | null,
): Promise<Schedule> {
  const text = message.trim();
  if (!text) throw new Error("The scheduled message needs some text.");
  if (text.length > 2000) throw new Error("Keep the scheduled message under 2000 characters.");

  const pending = await getOne(
    "SELECT COUNT(*) AS count FROM schedules WHERE user_id = ? AND status = 'pending'",
    [userId],
  );
  if (Number(pending?.count ?? 0) >= 20) {
    throw new Error("There are already 20 messages waiting. Cancel one first.");
  }

  const createdAt = new Date().toISOString();
  const row = await getOne(
    `INSERT INTO schedules (message, deliver_at, status, created_at, destination, destination_ref, user_id)
     VALUES (?, ?, 'pending', ?, ?, ?, ?)
     RETURNING *`,
    [text, deliverAt.toISOString(), createdAt, destination, destinationRef, userId],
  );
  if (!row) throw new Error("The message was not saved.");
  return mapSchedule(row);
}

export async function listSchedules(userId: string): Promise<Schedule[]> {
  const rows = await getAll(
    `SELECT * FROM schedules
     WHERE user_id = ? AND status != 'cancelled'
     ORDER BY CASE status WHEN 'pending' THEN 0 WHEN 'sending' THEN 0 ELSE 1 END, deliver_at ASC
     LIMIT 40`,
    [userId],
  );
  return rows.map(mapSchedule);
}

export async function cancelSchedule(userId: string, id: number): Promise<Schedule | null> {
  const row = await getOne(
    `UPDATE schedules SET status = 'cancelled'
     WHERE id = ? AND user_id = ? AND status = 'pending'
     RETURNING *`,
    [id, userId],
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

export async function listChats(userId: string): Promise<ChatRecord[]> {
  const rows = await getAll(
    `SELECT id, user_id, title, channel, kind, updated_at FROM chats
     WHERE user_id = ? AND deleted_at IS NULL
     ORDER BY updated_at DESC
     LIMIT 50`,
    [userId],
  );
  return rows.map(mapChat);
}

export async function createChat(
  userId: string,
  channel: "web" | "teams",
  kind: "conversation" | "reminder",
  title: string,
): Promise<ChatRecord> {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const row = await getOne(
    `INSERT INTO chats (id, user_id, title, channel, kind, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     RETURNING *`,
    [id, userId, title.slice(0, 80) || "New chat", channel, kind, now, now],
  );
  if (!row) throw new Error("The chat was not saved.");
  return mapChat(row);
}

export async function ensureConversationChat(userId: string, channel: "web" | "teams") {
  const existing = await getOne(
    `SELECT id, user_id, title, channel, kind, updated_at FROM chats
     WHERE user_id = ? AND channel = ? AND kind = 'conversation' AND deleted_at IS NULL
     ORDER BY updated_at DESC
     LIMIT 1`,
    [userId, channel],
  );
  if (existing) return mapChat(existing);
  return createChat(userId, channel, "conversation", "New chat");
}

export async function getChat(userId: string, chatId: string) {
  const chat = await getOne(
    `SELECT id, user_id, title, channel, kind, updated_at FROM chats
     WHERE id = ? AND user_id = ? AND deleted_at IS NULL`,
    [chatId, userId],
  );
  if (!chat) return null;
  const messages = await getAll(
    `SELECT id, role, body FROM chat_messages
     WHERE chat_id = ?
     ORDER BY position ASC`,
    [chatId],
  );
  return {
    ...mapChat(chat),
    messages: messages.map(mapStoredMessage),
  };
}

export async function softDeleteChat(userId: string, chatId: string) {
  const row = await getOne(
    `UPDATE chats SET deleted_at = ?
     WHERE id = ? AND user_id = ? AND deleted_at IS NULL
     RETURNING id`,
    [new Date().toISOString(), chatId, userId],
  );
  return Boolean(row);
}

export async function appendChatMessage(chatId: string, message: StoredMessage) {
  const now = new Date().toISOString();
  await execute(
    `INSERT INTO chat_messages (id, chat_id, role, body, created_at, position)
     VALUES (
       ?, ?, ?, ?, ?,
       (SELECT COALESCE(MAX(position), 0) + 1 FROM chat_messages WHERE chat_id = ?)
     )`,
    [message.id, chatId, message.role, JSON.stringify(message), now, chatId],
  );
  await execute("UPDATE chats SET updated_at = ? WHERE id = ?", [now, chatId]);
}

export async function renameChatIfNew(chatId: string, title: string) {
  const text = title.trim().slice(0, 80);
  if (!text) return;
  await execute(
    `UPDATE chats SET title = ?, updated_at = ?
     WHERE id = ? AND title = 'New chat' AND deleted_at IS NULL`,
    [text, new Date().toISOString(), chatId],
  );
}

export async function createReminderChat(
  userId: string,
  channel: "web" | "teams",
  message: string,
) {
  const chat = await createChat(userId, channel, "reminder", message);
  await appendChatMessage(chat.id, {
    id: crypto.randomUUID(),
    role: "assistant",
    parts: [{ type: "text", text: `Scheduled message\n\n${message}` }],
  });
  return chat;
}

export async function chatHistory(chatId: string, limit = 12) {
  const rows = await getAll(
    `SELECT role, body FROM chat_messages
     WHERE chat_id = ?
     ORDER BY position DESC
     LIMIT ?`,
    [chatId, limit],
  );
  return rows.reverse().map((row) => ({
    role: String(row.role) === "assistant" ? ("assistant" as const) : ("user" as const),
    text: textFromStored(String(row.body)),
  }));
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
  if (globalForDb.brieflySchema !== schemaVersion || !globalForDb.brieflyReady) {
    globalForDb.brieflySchema = schemaVersion;
    globalForDb.brieflyReady = initialize();
  }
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
      `CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        created_at TEXT NOT NULL,
        speak_like TEXT,
        name_custom INTEGER NOT NULL DEFAULT 0
      )`,
      "ALTER TABLE users ADD COLUMN IF NOT EXISTS speak_like TEXT",
      "ALTER TABLE users ADD COLUMN IF NOT EXISTS name_custom INTEGER NOT NULL DEFAULT 0",
      `CREATE TABLE IF NOT EXISTS user_files (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        filename TEXT NOT NULL,
        sheets TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT,
        description TEXT
      )`,
      "ALTER TABLE user_files ADD COLUMN IF NOT EXISTS description TEXT",
      `CREATE TABLE IF NOT EXISTS chats (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL,
        title TEXT NOT NULL,
        channel TEXT NOT NULL,
        kind TEXT NOT NULL,
        created_at TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        deleted_at TEXT
      )`,
      `CREATE TABLE IF NOT EXISTS chat_messages (
        id TEXT PRIMARY KEY,
        chat_id TEXT NOT NULL,
        role TEXT NOT NULL,
        body TEXT NOT NULL,
        created_at TEXT NOT NULL,
        position INTEGER NOT NULL
      )`,
      "ALTER TABLE schedules ADD COLUMN IF NOT EXISTS user_id TEXT",
      "UPDATE schedules SET status = 'pending' WHERE status = 'sending'",
    ];
    for (const statement of statements) await sql.query(statement);
    await migratePostgresFiles(sql);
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
    CREATE TABLE IF NOT EXISTS users (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      created_at TEXT NOT NULL,
      speak_like TEXT,
      name_custom INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS user_files (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      filename TEXT NOT NULL,
      sheets TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT,
      description TEXT
    );
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      title TEXT NOT NULL,
      channel TEXT NOT NULL,
      kind TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      deleted_at TEXT
    );
    CREATE TABLE IF NOT EXISTS chat_messages (
      id TEXT PRIMARY KEY,
      chat_id TEXT NOT NULL,
      role TEXT NOT NULL,
      body TEXT NOT NULL,
      created_at TEXT NOT NULL,
      position INTEGER NOT NULL
    );
  `);
  db.exec("UPDATE schedules SET status = 'pending' WHERE status = 'sending'");
  const columns = db.prepare("PRAGMA table_info(schedules)").all();
  const names = new Set(columns.map((column) => String(column.name)));
  if (!names.has("user_id")) {
    db.exec("ALTER TABLE schedules ADD COLUMN user_id TEXT");
  }
  if (!names.has("destination")) {
    db.exec("ALTER TABLE schedules ADD COLUMN destination TEXT NOT NULL DEFAULT 'web'");
  }
  if (!names.has("destination_ref")) {
    db.exec("ALTER TABLE schedules ADD COLUMN destination_ref TEXT");
  }
  migrateSqliteFiles(db);
  const fileColumns = db.prepare("PRAGMA table_info(user_files)").all();
  if (!fileColumns.some((column) => String(column.name) === "description")) {
    db.exec("ALTER TABLE user_files ADD COLUMN description TEXT");
  }
  const userColumns = db.prepare("PRAGMA table_info(users)").all();
  const userNames = new Set(userColumns.map((column) => String(column.name)));
  if (!userNames.has("speak_like")) {
    db.exec("ALTER TABLE users ADD COLUMN speak_like TEXT");
  }
  if (!userNames.has("name_custom")) {
    db.exec("ALTER TABLE users ADD COLUMN name_custom INTEGER NOT NULL DEFAULT 0");
  }
}

async function migratePostgresFiles(sql: { query: (statement: string) => Promise<unknown> }) {
  const columns = (await sql.query(
    `SELECT column_name FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = 'user_workbooks'`,
  )) as { column_name: string }[];
  const names = new Set(columns.map((column) => column.column_name));
  if (!names.has("user_id") || names.has("id")) return;
  await sql.query(
    `INSERT INTO user_files (id, user_id, filename, sheets, created_at, updated_at)
     SELECT user_id || '-legacy', user_id, filename, sheets, updated_at, updated_at
     FROM user_workbooks
     WHERE NOT EXISTS (
       SELECT 1 FROM user_files WHERE user_files.id = user_workbooks.user_id || '-legacy'
     )`,
  );
  await sql.query("DROP TABLE user_workbooks");
}

function migrateSqliteFiles(db: SqliteDatabase) {
  const table = db
    .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'user_workbooks'")
    .get();
  if (!table) return;
  const columns = db.prepare("PRAGMA table_info(user_workbooks)").all();
  const names = new Set(columns.map((column) => String(column.name)));
  if (names.has("id")) return;
  db.exec(`
    INSERT INTO user_files (id, user_id, filename, sheets, created_at, updated_at)
    SELECT user_id || '-legacy', user_id, filename, sheets, updated_at, updated_at
    FROM user_workbooks
    WHERE NOT EXISTS (
      SELECT 1 FROM user_files WHERE user_files.id = user_workbooks.user_id || '-legacy'
    );
    DROP TABLE user_workbooks;
  `);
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

function mapUser(row: Row): BrieflyUser {
  const speakLike = row.speak_like == null ? "" : String(row.speak_like).trim();
  return {
    id: String(row.id),
    name: String(row.name),
    speakLike: speakLike || null,
  };
}

function mapFile(row: Row): FileRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    filename: String(row.filename),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
    description: row.description == null || String(row.description).trim() === ""
      ? null
      : String(row.description),
    sheets: JSON.parse(String(row.sheets)) as Sheet[],
  };
}

function pickFile(
  files: FileRecord[],
  fileName?: string,
  sheetName?: string,
): FileRecord | { error: string } {
  if (files.length === 0) return { error: "No spreadsheet is uploaded." };
  const requested = fileName?.trim();
  if (requested) {
    const matches = files.filter((file) => file.filename.toLowerCase() === requested.toLowerCase());
    if (matches.length === 1) return matches[0];
    if (matches.length === 0) {
      return {
        error: `No file named "${requested}". Available files: ${files.map((file) => file.filename).join(", ")}`,
      };
    }
    return { error: `More than one file is named "${requested}".` };
  }
  if (files.length === 1) return files[0];
  const sheet = sheetName?.trim();
  if (sheet) {
    const matches = files.filter((file) =>
      file.sheets.some((item) => item.name.toLowerCase() === sheet.toLowerCase()),
    );
    if (matches.length === 1) return matches[0];
  }
  return {
    error: `Name a file. Available files: ${files.map((file) => file.filename).join(", ")}`,
  };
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
    userId: row.user_id == null ? null : String(row.user_id),
  };
}

function mapChat(row: Row): ChatRecord {
  return {
    id: String(row.id),
    userId: String(row.user_id),
    title: String(row.title),
    channel: String(row.channel) === "teams" ? "teams" : "web",
    kind: String(row.kind) === "reminder" ? "reminder" : "conversation",
    updatedAt: String(row.updated_at),
  };
}

function mapStoredMessage(row: Row): StoredMessage {
  const parsed = JSON.parse(String(row.body)) as StoredMessage;
  return {
    id: String(parsed.id || row.id),
    role: parsed.role === "assistant" ? "assistant" : "user",
    parts: Array.isArray(parsed.parts) ? parsed.parts : [],
  };
}

function textFromStored(body: string) {
  try {
    const parsed = JSON.parse(body) as StoredMessage;
    return parsed.parts
      .map((part) => part.text ?? "")
      .join("")
      .trim();
  } catch {
    return "";
  }
}
