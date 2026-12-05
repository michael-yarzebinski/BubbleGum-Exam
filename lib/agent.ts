import { tool } from "ai";
import { z } from "zod";
import {
  askSheet,
  cancelSchedule,
  createScheduleForTarget,
  getWorkbook,
  listSchedules,
} from "@/lib/db";
import { easternLabel, easternOffset, parseDeliverAt } from "@/lib/time";

export const modelId = "openai/gpt-4.1-mini";
type Target = { destination: "web" | "teams"; destinationRef: string | null };

const filterSchema = z.object({
  column: z.string(),
  op: z.enum(["eq", "neq", "contains", "gt", "gte", "lt", "lte"]),
  value: z.string(),
});

export async function buildInstructions(channel: "web" | "teams" = "web") {
  const workbook = await getWorkbook();
  const offset = easternOffset();
  const spreadsheet = workbook
    ? [
        `${workbook.filename}, uploaded ${easternLabel(new Date(workbook.updatedAt))}.`,
        ...workbook.sheets.map(
          (sheet) =>
            `- ${sheet.name}: ${sheet.rows.length} data rows. Columns: ${sheet.columns.join(", ")}${sheet.truncated ? ". Older rows were truncated." : ""}`,
        ),
      ].join("\n")
    : "No spreadsheet is uploaded.";

  return `You are Briefly. You answer questions about one uploaded spreadsheet, and you schedule messages the user asks for.

Current Eastern Time: ${easternLabel()}.
When scheduling, pass deliverAt as an ISO-8601 time with offset ${offset}, such as 2026-12-04T16:30:00${offset}.
Channel: ${channel}.

Spreadsheet:
${spreadsheet}

Rules:
- Call query_sheet before you state a number, name, date, or total from the file.
- Cite the sheet name and the data row numbers returned by query_sheet. Do not guess row numbers. Row 1 is the first data row, under the header.
- If the file cannot answer the question, say so.
- If nothing is uploaded, ask for a .csv or .xlsx file.
- When the user wants a message later, call schedule_message, then confirm the Eastern Time you stored.
- Keep the reply short. Do not mention tools.`;
}

export function createBrieflyTools(target: Target) {
  return {
  query_sheet: tool({
    description:
      "Filter, sort, or aggregate rows in the uploaded spreadsheet. Use this before answering questions about the data.",
    inputSchema: z.object({
      sheet: z
        .string()
        .optional()
        .describe("Sheet name. Omit this when the workbook has one sheet."),
      filters: z.array(filterSchema).optional(),
      sortBy: z.string().optional(),
      sortDir: z.enum(["asc", "desc"]).optional(),
      limit: z.coerce.number().int().min(1).max(30).optional(),
      aggregate: z.enum(["count", "sum", "avg", "min", "max"]).optional(),
      aggregateColumn: z.string().optional(),
    }),
    execute: async (input) => askSheet(input),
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
      (await listSchedules()).map((schedule) => ({
        ...schedule,
        deliverAtEastern: easternLabel(new Date(schedule.deliverAt)),
      })),
  }),
  cancel_schedule: tool({
    description: "Cancel a waiting message by its id.",
    inputSchema: z.object({ id: z.coerce.number().int() }),
    execute: async ({ id }) => {
      const cancelled = await cancelSchedule(id);
      if (!cancelled) return { error: "That message is not waiting." };
      return cancelled;
    },
  }),
  };
}
