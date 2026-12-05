"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { useEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";

type PreviewRow = { row: number; data: Record<string, string> };

type SheetSummary = {
  name: string;
  columns: string[];
  rowCount: number;
  truncated: boolean;
  preview: PreviewRow[];
};

type WorkbookSummary = {
  filename: string;
  updatedAt: string;
  sheets: SheetSummary[];
};

type Schedule = {
  id: number;
  message: string;
  deliverAt: string;
  deliverAtEastern: string;
  status: "pending" | "sending" | "sent" | "cancelled";
  destination?: "web" | "teams";
};

function appendScheduled(current: UIMessage[], items: Schedule[]) {
  const seen = new Set(current.map((message) => message.id));
  const added = items.flatMap((item): UIMessage[] => {
    const id = `schedule-${item.id}`;
    if (seen.has(id)) return [];
    seen.add(id);
    return [
      {
        id,
        role: "assistant",
        parts: [{ type: "text", text: `Scheduled message\n\n${item.message}` }],
      },
    ];
  });
  return added.length ? [...current, ...added] : current;
}

export function Chat() {
  const { messages, sendMessage, status, error, setMessages } = useChat({
    transport: new DefaultChatTransport({ api: "/api/chat" }),
    onFinish: () => {
      void fetch("/api/schedules")
        .then((response) => response.json())
        .then((body: { schedules: Schedule[] }) => setSchedules(body.schedules))
        .catch(() => undefined);
    },
  });
  const [input, setInput] = useState("");
  const [workbook, setWorkbook] = useState<WorkbookSummary | null>(null);
  const [sheetError, setSheetError] = useState("");
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [reminder, setReminder] = useState("");
  const [reminderAt, setReminderAt] = useState("");
  const [reminderError, setReminderError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const busy = status === "submitted" || status === "streaming";

  async function refreshSchedules() {
    const response = await fetch("/api/schedules");
    const body = (await response.json()) as { schedules: Schedule[] };
    setSchedules(body.schedules);
  }

  useEffect(() => {
    let ignore = false;

    async function load() {
      const [sheetResponse, scheduleResponse] = await Promise.all([
        fetch("/api/sheet"),
        fetch("/api/schedules"),
      ]);
      const sheet = (await sheetResponse.json()) as WorkbookSummary | null;
      const scheduleBody = (await scheduleResponse.json()) as { schedules: Schedule[] };
      if (!ignore) {
        setWorkbook(sheet);
        setSchedules(scheduleBody.schedules);
        const alreadySent = scheduleBody.schedules.filter(
          (item) => item.status === "sent" && item.destination !== "teams",
        );
        if (alreadySent.length) {
          setMessages((current) => appendScheduled(current, alreadySent));
        }
      }
    }

    void load();

    const deliverDue = () => {
      void fetch("/api/dispatch", { method: "POST" })
        .then((response) => response.json())
        .then((body: { delivered: Schedule[] }) => {
          if (!body.delivered?.length) return;
          setMessages((current) => appendScheduled(current, body.delivered));
          void fetch("/api/schedules")
            .then((response) => response.json())
            .then((scheduleBody: { schedules: Schedule[] }) => {
              setSchedules(scheduleBody.schedules);
            })
            .catch(() => undefined);
        })
        .catch(() => undefined);
    };

    deliverDue();
    const timer = setInterval(deliverDue, 15000);

    return () => {
      ignore = true;
      clearInterval(timer);
    };
  }, [setMessages]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages, status]);

  async function onUpload(file: File | undefined) {
    if (!file) return;
    setSheetError("");
    const body = new FormData();
    body.set("file", file);
    const response = await fetch("/api/sheet", { method: "POST", body });
    const payload = (await response.json()) as WorkbookSummary & { error?: string };
    if (!response.ok) {
      setSheetError(payload.error ?? "Could not read that file.");
      return;
    }
    setWorkbook(payload);
  }

  async function onSchedule(event: React.FormEvent) {
    event.preventDefault();
    setReminderError("");
    const response = await fetch("/api/schedules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: reminder, deliverAt: reminderAt }),
    });
    const payload = (await response.json()) as { error?: string };
    if (!response.ok) {
      setReminderError(payload.error ?? "Could not schedule that.");
      return;
    }
    setReminder("");
    setReminderAt("");
    await refreshSchedules();
  }

  async function onCancel(id: number) {
    await fetch(`/api/schedules?id=${id}`, { method: "DELETE" });
    await refreshSchedules();
  }

  return (
    <div className="flex h-screen flex-col">
      <header className="border-b px-5 py-4">
        <p className="text-sm text-muted-foreground">BubbleGum</p>
        <h1 className="text-xl font-semibold tracking-tight">Briefly</h1>
      </header>
      <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,1fr)_320px]">
        <section className="flex min-h-0 flex-col">
          <div className="min-h-0 flex-1 space-y-4 overflow-y-auto px-5 py-4" aria-live="polite">
            {messages.length === 0 && (
              <p className="text-sm text-muted-foreground">
                Upload a spreadsheet, then ask about it. You can also ask Briefly
                to message you later.
              </p>
            )}
            {messages.map((message) => (
              <article
                key={message.id}
                className={
                  message.role === "user"
                    ? "ml-auto max-w-[40rem] rounded-lg bg-primary px-3 py-2 text-sm text-primary-foreground"
                    : "max-w-[40rem] whitespace-pre-wrap text-sm"
                }
              >
                {message.parts.map((part, index) =>
                  part.type === "text" ? <span key={index}>{part.text}</span> : null,
                )}
              </article>
            ))}
            {busy && <p className="text-sm text-muted-foreground">Looking…</p>}
            <div ref={bottomRef} />
          </div>
          <form
            className="flex gap-2 border-t px-5 py-4"
            onSubmit={(event) => {
              event.preventDefault();
              const text = input.trim();
              if (!text || busy) return;
              sendMessage({ text });
              setInput("");
            }}
          >
            <textarea
              value={input}
              onChange={(event) => setInput(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter" && !event.shiftKey) {
                  event.preventDefault();
                  event.currentTarget.form?.requestSubmit();
                }
              }}
              rows={2}
              placeholder="Ask about the sheet, or ask for a message later"
              className="min-w-0 flex-1 resize-none rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            />
            <Button type="submit" disabled={busy || input.trim() === ""}>
              Send
            </Button>
          </form>
          {error && (
            <p className="px-5 pb-4 text-sm text-destructive">
              {error.message.replace(/vck_\S+/g, "[key]")}
            </p>
          )}
        </section>
        <aside className="space-y-6 overflow-y-auto border-t px-5 py-4 md:border-t-0 md:border-l">
          <section className="space-y-3">
            <h2 className="text-sm font-medium">Spreadsheet</h2>
            <label className="inline-flex cursor-pointer rounded-md bg-secondary px-3 py-1.5 text-sm">
              Choose file
              <input
                type="file"
                accept=".csv,.xlsx"
                aria-label="Upload spreadsheet"
                onChange={(event) => {
                  void onUpload(event.target.files?.[0]);
                  event.target.value = "";
                }}
                className="sr-only"
              />
            </label>
            <p className="text-sm text-muted-foreground">
              {workbook ? workbook.filename : "No file chosen"}
            </p>
            {sheetError && <p className="text-sm text-destructive">{sheetError}</p>}
            {workbook ? (
              workbook.sheets.map((sheet) => (
                <div key={sheet.name} className="space-y-2">
                  <p className="text-sm">
                    {sheet.name} · {sheet.rowCount} rows
                  </p>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead>
                        <tr className="border-b text-muted-foreground">
                          {sheet.columns.slice(0, 4).map((column) => (
                            <th key={column} className="px-1 py-1 font-medium">
                              {column}
                            </th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {sheet.preview.map((row) => (
                          <tr key={row.row} className="border-b">
                            {sheet.columns.slice(0, 4).map((column) => (
                              <td key={column} className="px-1 py-1">
                                {row.data[column]}
                              </td>
                            ))}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              ))
            ) : null}
          </section>
          <section className="space-y-3">
            <h2 className="text-sm font-medium">Scheduled messages</h2>
            <p className="text-xs text-muted-foreground">
              While this page is open, waiting messages are checked every 15 seconds.
              Times are Eastern.
            </p>
            <form className="space-y-2" onSubmit={(event) => void onSchedule(event)}>
              <textarea
                value={reminder}
                onChange={(event) => setReminder(event.target.value)}
                rows={2}
                placeholder="Message to send"
                className="w-full resize-none rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <input
                type="datetime-local"
                value={reminderAt}
                onChange={(event) => setReminderAt(event.target.value)}
                aria-label="Delivery time, Eastern"
                className="w-full rounded-lg border bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <Button type="submit" variant="outline" disabled={reminder.trim() === "" || reminderAt === ""}>
                Schedule
              </Button>
            </form>
            {reminderError && <p className="text-sm text-destructive">{reminderError}</p>}
            <ul className="space-y-2">
              {schedules.map((schedule) => (
                <li key={schedule.id} className="rounded-lg border px-3 py-2 text-sm">
                  <p>{schedule.message}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {schedule.deliverAtEastern} · {schedule.destination === "teams" ? "Teams" : "Web"} · {schedule.status}
                  </p>
                  {schedule.status === "pending" && (
                    <button
                      type="button"
                      onClick={() => void onCancel(schedule.id)}
                      className="mt-1 text-xs text-muted-foreground underline"
                    >
                      Cancel
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </aside>
      </div>
    </div>
  );
}
