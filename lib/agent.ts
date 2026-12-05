import { tool } from "ai";
import { z } from "zod";
import {
  askSheet,
  cancelSchedule,
  createScheduleForTarget,
  getUser,
  listFiles,
  listSchedules,
} from "@/lib/db";
import { easternLabel, easternOffset, parseDeliverAt } from "@/lib/time";

export const modelId = "openai/gpt-4.1-mini";
type Target = {
  destination: "web" | "teams";
  destinationRef: string | null;
  userId: string;
};

const filterSchema = z.object({
  column: z.string(),
  op: z.enum(["eq", "neq", "contains", "gt", "gte", "lt", "lte"]),
  value: z.string(),
});

export async function buildInstructions(channel: "web" | "teams", userId: string) {
  const [files, person] = await Promise.all([listFiles(userId), getUser(userId)]);
  const offset = easternOffset();
  const spreadsheet = files.length
    ? files
        .map((file) =>
          [
            [
              `${file.filename}, uploaded ${easternLabel(new Date(file.updatedAt))}.`,
              file.description ?? "",
            ]
              .filter(Boolean)
              .join(" "),
            ...file.sheets.map(
              (sheet) =>
                `- ${sheet.name}: ${sheet.rows.length} data rows. Columns: ${sheet.columns.join(", ")}${sheet.truncated ? ". Older rows were truncated." : ""}`,
            ),
          ].join("\n"),
        )
        .join("\n")
    : "No spreadsheet is uploaded.";

  const voice = person?.speakLike
    ? `Speak to the user in this way: ${person.speakLike}\nFollow that style in every reply. Still use the tools, cite rows, and keep the other rules.\n\n`
    : "";

  return `You are Briefly. You answer questions about this person's uploaded spreadsheets, and you schedule messages the user asks for.

${voice}Current Eastern Time: ${easternLabel()}.
When scheduling, pass deliverAt as an ISO-8601 time with offset ${offset}, such as 2026-12-04T16:30:00${offset}.
Channel: ${channel}.

Files:
${spreadsheet}

Rules:
- Call query_sheet before you state a number, name, date, or total from a file.
- Pass the file name when more than one file is uploaded, unless the sheet name exists in only one file.
- Cite the file name, the sheet name, and the data row numbers returned by query_sheet. Do not guess row numbers. Row 1 is the first data row, under the header.
- If the files cannot answer the question, say so.
- If nothing is uploaded, ask for a .csv or .xlsx file.
- When the user wants a message later, call schedule_message, then confirm the Eastern Time you stored.
- Keep the reply short. Do not mention tools.`;
}

export function createBrieflyTools(target: Target) {
  return {
  query_sheet: tool({
    description:
      "Filter, sort, or aggregate rows in one of the person's uploaded spreadsheets. Use this before answering questions about the data.",
    inputSchema: z.object({
      file: z
        .string()
        .optional()
        .describe(
          "File name. Omit this when the person has one file, or when the sheet name exists in only one file.",
        ),
      sheet: z
        .string()
        .optional()
        .describe("Sheet name. Omit this when the chosen file has one sheet."),
      filters: z.array(filterSchema).optional(),
      sortBy: z.string().optional(),
      sortDir: z.enum(["asc", "desc"]).optional(),
      limit: z.coerce.number().int().min(1).max(30).optional(),
      aggregate: z.enum(["count", "sum", "avg", "min", "max"]).optional(),
      aggregateColumn: z.string().optional(),
    }),
    execute: async (input) => askSheet(target.userId, input),
  }),
  schedule_message: tool({
    description: "Store a message to deliver at a specific time.",
    inputSchema: z.object({
      message: z.string().describe("The message to send when the time arrives."),
      deliverAt: z.string().describe("ISO-8601 delivery time with an Eastern offset."),
    }),
    execute: async ({ message, deliverAt }) => {
      try {
        const when = parseDeliverAt(deliverAt);
        const saved = await createScheduleForTarget(
          target.userId,
          message,
          when,
          target.destination,
          target.destinationRef,
        );
        return { ...saved, deliverAtEastern: easternLabel(when) };
      } catch (error) {
        return { error: error instanceof Error ? error.message : "Could not schedule that." };
      }
    },
  }),
  list_schedules: tool({
    description: "List messages that are waiting or have already been sent.",
    inputSchema: z.object({}),
    execute: async () =>
      (await listSchedules(target.userId)).map((schedule) => ({
        ...schedule,
        deliverAtEastern: easternLabel(new Date(schedule.deliverAt)),
      })),
  }),
  cancel_schedule: tool({
    description: "Cancel a waiting message by its id.",
    inputSchema: z.object({ id: z.coerce.number().int() }),
    execute: async ({ id }) => {
      const cancelled = await cancelSchedule(target.userId, id);
      if (!cancelled) return { error: "That message is not waiting." };
      return cancelled;
    },
  }),
  };
}
