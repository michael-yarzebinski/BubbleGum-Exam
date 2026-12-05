"use client";

import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { ArrowUp, Eye, PanelLeft, PanelLeftClose, PanelRight, Pencil, Plus, Upload, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { FileDialog, type SavedFile } from "@/components/file-dialog";
import { Button } from "@/components/ui/button";

type FileSummary = {
  id: string;
  filename: string;
  updatedAt: string;
  description: string | null;
};

type Schedule = {
  id: number;
  message: string;
  deliverAt: string;
  deliverAtEastern: string;
  status: "pending" | "sending" | "sent" | "cancelled";
  destination?: "web" | "teams";
};

type BrieflyUser = { id: string; name: string; speakLike: string | null };

type ChatSummary = {
  id: string;
  title: string;
  channel: "web" | "teams";
  kind: "conversation" | "reminder";
  updatedAt: string;
};

type StoredMessage = {
  id: string;
  role: "user" | "assistant";
  parts: Array<{ type: string; text?: string }>;
};

const userStorageKey = "briefly-user-id";

function displayName(user: BrieflyUser, users: BrieflyUser[]) {
  const shared = users.filter((item) => item.name === user.name).length > 1;
  return shared ? `${user.name} (${user.id.slice(-4)})` : user.name;
}

function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "?";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function starterPrompts(filename: string | undefined) {
  return [
    filename ? `What stands out in ${filename}?` : "Help me think something through.",
    "Remind me tomorrow morning.",
  ];
}

function greeting(name: string, index: number) {
  const who = name ? `, ${name}` : "";
  const lines = [
    `How can I help you today${who}?`,
    `What are you working on${who}?`,
    `Where should we start${who}?`,
    `What do you need${who}?`,
  ];
  return lines[index % lines.length];
}

function asUIMessages(messages: StoredMessage[]): UIMessage[] {
  return messages.map((message) => ({
    id: message.id,
    role: message.role,
    parts: message.parts.flatMap((part) =>
      part.type === "text" ? [{ type: "text" as const, text: part.text ?? "" }] : [],
    ),
  }));
}

export function Chat() {
  const userIdRef = useRef("");
  const chatIdRef = useRef<string | null>(null);
  const chatKindRef = useRef<ChatSummary["kind"] | null>(null);
  const transport = useMemo(
    () =>
      new DefaultChatTransport({
        api: "/api/chat",
        prepareSendMessagesRequest: ({ messages }) => ({
          body: {
            messages,
            userId: userIdRef.current,
            chatId: chatIdRef.current,
          },
        }),
      }),
    [],
  );
  const { messages, sendMessage, status, error, setMessages } = useChat({
    transport,
    onFinish: () => {
      const userId = userIdRef.current;
      if (!userId) return;
      void fetch(`/api/chats?userId=${encodeURIComponent(userId)}`)
        .then((response) => response.json())
        .then((body: { chats: ChatSummary[] }) => setChats(body.chats))
        .catch(() => undefined);
      void fetch(`/api/schedules?userId=${encodeURIComponent(userId)}`)
        .then((response) => response.json())
        .then((body: { schedules: Schedule[] }) => setSchedules(body.schedules))
        .catch(() => undefined);
    },
  });
  const [users, setUsers] = useState<BrieflyUser[]>([]);
  const [usersLoaded, setUsersLoaded] = useState(false);
  const [sessionReady, setSessionReady] = useState(false);
  const [draftUserId, setDraftUserId] = useState("");
  const [userId, setUserId] = useState("");
  const [chatsOpen, setChatsOpen] = useState(true);
  const [mobilePanel, setMobilePanel] = useState<"chats" | "files" | null>(null);
  const [chats, setChats] = useState<ChatSummary[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [files, setFiles] = useState<FileSummary[]>([]);
  const [openFile, setOpenFile] = useState<{ id: string; mode: "view" | "edit" } | null>(null);
  const [describeFailed, setDescribeFailed] = useState<Record<string, true>>({});
  const [sheetError, setSheetError] = useState("");
  const fileInputRef = useRef<HTMLInputElement>(null);
  const attachRef = useRef<HTMLDivElement>(null);
  const accountRef = useRef<HTMLDivElement>(null);
  const [accountOpen, setAccountOpen] = useState(false);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [attachOpen, setAttachOpen] = useState(false);
  const [dragOver, setDragOver] = useState(false);
  const dragDepth = useRef(0);
  const [composerTall, setComposerTall] = useState(false);
  const describeKeys = useRef(new Set<string>());
  const [schedules, setSchedules] = useState<Schedule[]>([]);
  const [reminder, setReminder] = useState("");
  const [reminderAt, setReminderAt] = useState("");
  const [reminderError, setReminderError] = useState("");
  const bottomRef = useRef<HTMLDivElement>(null);
  const busy = status === "submitted" || status === "streaming";

  function rememberUser(next: string) {
    userIdRef.current = next;
    setUserId(next);
    if (next) localStorage.setItem(userStorageKey, next);
    else localStorage.removeItem(userStorageKey);
  }

  function rememberChat(next: string | null, kind: ChatSummary["kind"] | null = null) {
    chatIdRef.current = next;
    chatKindRef.current = kind;
    setChatId(next);
  }

  useLayoutEffect(() => {
    const saved = localStorage.getItem(userStorageKey) ?? "";
    if (saved) {
      userIdRef.current = saved;
      setUserId(saved);
    }
    setSessionReady(true);
  }, []);

  useEffect(() => {
    let ignore = false;
    void fetch("/api/users")
      .then((response) => response.json())
      .then((body: { users: BrieflyUser[] }) => {
        if (ignore) return;
        setUsers(body.users);
        const saved = localStorage.getItem(userStorageKey) ?? "";
        if (saved && body.users.some((user) => user.id === saved)) rememberUser(saved);
        else if (saved) rememberUser("");
        setUsersLoaded(true);
      })
      .catch(() => {
        if (!ignore) setUsersLoaded(true);
      });
    return () => {
      ignore = true;
    };
  }, []);

  useEffect(() => {
    if (!userId) return;
    let ignore = false;

    async function loadPerson() {
      const [sheetResponse, scheduleResponse, chatResponse] = await Promise.all([
        fetch(`/api/sheet?userId=${encodeURIComponent(userId)}`),
        fetch(`/api/schedules?userId=${encodeURIComponent(userId)}`),
        fetch(`/api/chats?userId=${encodeURIComponent(userId)}`),
      ]);
      const sheet = (await sheetResponse.json()) as { files: FileSummary[] };
      const scheduleBody = (await scheduleResponse.json()) as { schedules: Schedule[] };
      const chatBody = (await chatResponse.json()) as { chats: ChatSummary[] };
      if (ignore) return;
      setFiles(sheet.files ?? []);
      setSchedules(scheduleBody.schedules);
      setChats(chatBody.chats);
    }

    void loadPerson();

    const deliverDue = () => {
      void fetch("/api/dispatch", { method: "POST" })
        .then((response) => response.json())
        .then((body: { opened?: { userId: string; chatId: string }[] }) => {
          if (!body.opened?.some((item) => item.userId === userIdRef.current)) return;
          const current = userIdRef.current;
          void fetch(`/api/chats?userId=${encodeURIComponent(current)}`)
            .then((response) => response.json())
            .then((chatBody: { chats: ChatSummary[] }) => setChats(chatBody.chats))
            .catch(() => undefined);
          void fetch(`/api/schedules?userId=${encodeURIComponent(current)}`)
            .then((response) => response.json())
            .then((scheduleBody: { schedules: Schedule[] }) => setSchedules(scheduleBody.schedules))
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
  }, [userId]);

  useEffect(() => {
    if (!userId) return;
    const missing = files.filter((file) => {
      const key = `${file.id}:${file.updatedAt}`;
      return !file.description && !describeKeys.current.has(key);
    });
    for (const file of missing) {
      const key = `${file.id}:${file.updatedAt}`;
      describeKeys.current.add(key);
      void fetch("/api/sheet/describe", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId, id: file.id, updatedAt: file.updatedAt }),
      })
        .then(async (response) => {
          const body = (await response.json()) as { description?: string };
          if (response.status === 409) {
            describeKeys.current.delete(key);
            const list = await fetch(`/api/sheet?userId=${encodeURIComponent(userId)}`);
            const next = (await list.json()) as { files: FileSummary[] };
            setFiles(next.files ?? []);
            return;
          }
          if (!response.ok || !body.description) {
            setDescribeFailed((current) => ({ ...current, [key]: true }));
            return;
          }
          setFiles((current) =>
            current.map((item) =>
              item.id === file.id && item.updatedAt === file.updatedAt
                ? { ...item, description: body.description ?? null }
                : item,
            ),
          );
        })
        .catch(() => {
          setDescribeFailed((current) => ({ ...current, [key]: true }));
        });
    }
  }, [files, userId]);

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ block: "end" });
  }, [messages, status]);

  async function openChat(id: string) {
    if (!userId || busy) return;
    const response = await fetch(`/api/chats/${id}?userId=${encodeURIComponent(userId)}`);
    if (!response.ok) return;
    const chat = (await response.json()) as { messages: StoredMessage[] };
    const summary = chats.find((item) => item.id === id);
    rememberChat(id, summary?.kind ?? "conversation");
    setMessages(asUIMessages(chat.messages));
  }

  async function onNewChat() {
    if (!userId || busy) return;
    const response = await fetch("/api/chats", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ userId }),
    });
    if (!response.ok) return;
    const chat = (await response.json()) as ChatSummary;
    setChats((current) => [chat, ...current.filter((item) => item.id !== chat.id)]);
    rememberChat(chat.id, "conversation");
    setMessages([]);
  }

  async function onDeleteChat(id: string) {
    if (!userId || busy) return;
    const response = await fetch(`/api/chats/${id}?userId=${encodeURIComponent(userId)}`, {
      method: "DELETE",
    });
    if (!response.ok) return;
    setChats((current) => current.filter((chat) => chat.id !== id));
    if (chatIdRef.current === id) {
      rememberChat(null);
      setMessages([]);
    }
  }

  async function onUpload(file: File | undefined) {
    if (!file || !userId) return;
    setSheetError("");
    const body = new FormData();
    body.set("file", file);
    body.set("userId", userId);
    const response = await fetch("/api/sheet", { method: "POST", body });
    const payload = (await response.json()) as FileSummary & { error?: string };
    if (!response.ok) {
      setSheetError(payload.error ?? "Could not read that file.");
      return;
    }
    setFiles((current) => [payload, ...current.filter((item) => item.id !== payload.id)]);
  }

  async function onDeleteFile(id: string) {
    if (!userId) return;
    const response = await fetch(
      `/api/sheet?id=${encodeURIComponent(id)}&userId=${encodeURIComponent(userId)}`,
      { method: "DELETE" },
    );
    if (!response.ok) return;
    setFiles((current) => current.filter((file) => file.id !== id));
    setOpenFile((current) => (current?.id === id ? null : current));
  }

  function onFileSaved(saved: SavedFile) {
    setFiles((current) =>
      current.map((file) => (file.id === saved.id ? saved : file)),
    );
  }

  async function onSchedule(event: React.FormEvent) {
    event.preventDefault();
    if (!userId) return;
    setReminderError("");
    const response = await fetch("/api/schedules", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ message: reminder, deliverAt: reminderAt, userId }),
    });
    const payload = (await response.json()) as { error?: string };
    if (!response.ok) {
      setReminderError(payload.error ?? "Could not schedule that.");
      return;
    }
    setReminder("");
    setReminderAt("");
    const list = await fetch(`/api/schedules?userId=${encodeURIComponent(userId)}`);
    const body = (await list.json()) as { schedules: Schedule[] };
    setSchedules(body.schedules);
  }

  async function onCancel(id: number) {
    if (!userId) return;
    await fetch(`/api/schedules?id=${id}&userId=${encodeURIComponent(userId)}`, { method: "DELETE" });
    const list = await fetch(`/api/schedules?userId=${encodeURIComponent(userId)}`);
    const body = (await list.json()) as { schedules: Schedule[] };
    setSchedules(body.schedules);
  }

  async function sendText(text: string) {
    const trimmed = text.trim();
    if (!trimmed || busy || !userId) return;
    if (!chatIdRef.current || chatKindRef.current !== "conversation") {
      const response = await fetch("/api/chats", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ userId }),
      });
      if (!response.ok) return;
      const chat = (await response.json()) as ChatSummary;
      setChats((current) => [chat, ...current.filter((item) => item.id !== chat.id)]);
      rememberChat(chat.id, "conversation");
    }
    sendMessage({ text: trimmed });
    setInput("");
  }

  function onSend(event: React.FormEvent) {
    event.preventDefault();
    void sendText(input);
  }

  function onDragEnter(event: React.DragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragOver(true);
  }

  function onDragOver(event: React.DragEvent) {
    if (!event.dataTransfer.types.includes("Files")) return;
    event.preventDefault();
  }

  function onDragLeave() {
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragOver(false);
  }

  function onDrop(event: React.DragEvent) {
    event.preventDefault();
    dragDepth.current = 0;
    setDragOver(false);
    void onUpload(event.dataTransfer.files?.[0]);
  }

  useEffect(() => {
    const element = composerRef.current;
    if (!element) return;
    element.style.height = "0px";
    const full = element.scrollHeight;
    element.style.height = `${Math.min(Math.max(full, 24), 176)}px`;
    setComposerTall(full > 40);
  }, [input]);

  useEffect(() => {
    if (!accountOpen) return;
    function onPointer(event: MouseEvent) {
      if (!accountRef.current?.contains(event.target as Node)) setAccountOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setAccountOpen(false);
    }
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [accountOpen]);

  useEffect(() => {
    if (!attachOpen) return;
    function onPointer(event: MouseEvent) {
      if (!attachRef.current?.contains(event.target as Node)) setAttachOpen(false);
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setAttachOpen(false);
    }
    window.addEventListener("mousedown", onPointer);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onPointer);
      window.removeEventListener("keydown", onKey);
    };
  }, [attachOpen]);

  useEffect(() => {
    if (!mobilePanel) return;
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") setMobilePanel(null);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobilePanel]);

  const signedIn = users.find((user) => user.id === userId);
  const showChatList = chatsOpen || mobilePanel === "chats";
  const firstName = signedIn?.name.split(" ")[0] ?? "";
  const [greetingIndex, setGreetingIndex] = useState(0);

  useEffect(() => {
    if (messages.length > 0) return;
    const timer = setInterval(() => setGreetingIndex((index) => index + 1), 4500);
    return () => clearInterval(timer);
  }, [messages.length]);

  return (
    <div className="flex h-screen flex-col bg-background">
      {userId && <header className="flex h-14 shrink-0 items-center justify-between gap-4 border-b border-border/80 bg-background/80 px-4 backdrop-blur">
        <div className="flex items-center gap-2.5">
          <span className="flex size-8 items-center justify-center rounded-lg bg-primary text-sm font-semibold text-primary-foreground">
            B
          </span>
          <div className="leading-tight">
            <p className="text-[11px] font-medium tracking-[0.14em] text-muted-foreground uppercase">BubbleGum</p>
            <h1 className="text-sm font-semibold tracking-tight">Briefly</h1>
          </div>
        </div>
        {userId && (
          <div className="flex items-center gap-1">
            <div className="flex items-center md:hidden">
              <button
                type="button"
                aria-label="Chats"
                aria-expanded={mobilePanel === "chats"}
                onClick={() => setMobilePanel((panel) => (panel === "chats" ? null : "chats"))}
                className="icon-btn"
              >
                <PanelLeft className="size-4" />
              </button>
              <button
                type="button"
                aria-label="Files"
                aria-expanded={mobilePanel === "files"}
                onClick={() => setMobilePanel((panel) => (panel === "files" ? null : "files"))}
                className="icon-btn"
              >
                <PanelRight className="size-4" />
              </button>
            </div>
          <div ref={accountRef} className="relative">
            <button
              type="button"
              aria-label="Account"
              aria-expanded={accountOpen}
              onClick={() => setAccountOpen((open) => !open)}
              className="flex size-9 items-center justify-center rounded-full bg-primary text-xs font-semibold text-primary-foreground"
            >
              {initials(signedIn?.name ?? "")}
            </button>
            {accountOpen && (
              <div className="absolute top-full right-0 z-20 mt-2 w-44 rounded-xl border border-border bg-popover p-1 shadow-xl shadow-black/40">
                <Link
                  href="/settings"
                  className="block rounded-lg px-2.5 py-2 text-sm hover:bg-muted"
                  onClick={() => setAccountOpen(false)}
                >
                  Settings
                </Link>
                <button
                  type="button"
                  onClick={() => {
                    setAccountOpen(false);
                    rememberChat(null);
                    setMessages([]);
                    setFiles([]);
                    setOpenFile(null);
                    setDescribeFailed({});
                    setChats([]);
                    setSchedules([]);
                    setDraftUserId("");
                    rememberUser("");
                  }}
                  className="block w-full rounded-lg px-2.5 py-2 text-left text-sm hover:bg-muted"
                >
                  Switch account
                </button>
              </div>
            )}
          </div>
          </div>
        )}
      </header>}
      {!sessionReady ? (
        <div className="flex-1" />
      ) : !userId ? (
        <div className="relative flex flex-1 items-center justify-center px-5">
          <div className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,oklch(0.74_0.15_350/0.18),transparent_55%)]" />
          <form
            role="dialog"
            aria-modal="true"
            aria-labelledby="sign-in-title"
            className="relative w-full max-w-sm rounded-2xl border border-border bg-card px-8 py-10 shadow-2xl shadow-black/40"
            onSubmit={(event) => {
              event.preventDefault();
              if (!draftUserId) return;
              rememberUser(draftUserId);
            }}
          >
            <p className="text-sm text-muted-foreground">BubbleGum</p>
            <h2 id="sign-in-title" className="mt-2 text-2xl font-semibold tracking-tight">
              Sign in to Briefly
            </h2>
            <p className="mt-2 text-sm text-muted-foreground">
              Choose the name from your Teams chat. Message Briefly there first if you
              do not see yourself.
            </p>
            <label className="mt-8 block text-sm font-medium" htmlFor="person">
              Name
            </label>
            <select
              id="person"
              value={draftUserId}
              disabled={!usersLoaded || users.length === 0}
              onChange={(event) => setDraftUserId(event.target.value)}
              className="field mt-2"
            >
              <option value="">
                {usersLoaded ? "Choose a name" : "Loading names…"}
              </option>
              {users.map((user) => (
                <option key={user.id} value={user.id}>
                  {displayName(user, users)}
                </option>
              ))}
            </select>
            {usersLoaded && users.length === 0 && (
              <p className="mt-3 text-sm text-muted-foreground">
                No one has messaged Briefly in Teams yet.
              </p>
            )}
            <Button type="submit" className="mt-6 h-10 w-full" disabled={!draftUserId}>
              Continue
            </Button>
          </form>
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          {mobilePanel && (
            <button
              type="button"
              aria-label="Close panel"
              className="fixed inset-x-0 top-14 bottom-0 z-20 bg-black/50 md:hidden"
              onClick={() => setMobilePanel(null)}
            />
          )}
          <aside
            className={`min-h-0 shrink-0 flex-col border-border/80 bg-sidebar md:flex md:border-r ${
              chatsOpen ? "md:w-72" : "md:w-12"
            } ${
              mobilePanel === "chats"
                ? "fixed top-14 bottom-0 left-0 z-30 flex w-[min(100%,18rem)] border-r shadow-2xl shadow-black/50 md:static md:z-auto md:shadow-none"
                : "hidden"
            }`}
          >
            <div className={`flex items-center gap-2 px-3 py-3 ${showChatList ? "justify-between" : "justify-center"}`}>
              {showChatList && <h2 className="px-1 text-xs font-medium tracking-[0.14em] text-muted-foreground uppercase">Chats</h2>}
              <div className="flex items-center gap-0.5">
                {showChatList && (
                  <button
                    type="button"
                    aria-label="New chat"
                    onClick={() => {
                      setMobilePanel(null);
                      void onNewChat();
                    }}
                    disabled={busy}
                    className="icon-btn"
                  >
                    <Plus className="size-4" />
                  </button>
                )}
                <button
                  type="button"
                  aria-expanded={chatsOpen}
                  aria-label={chatsOpen ? "Collapse chats" : "Expand chats"}
                  onClick={() => setChatsOpen((open) => !open)}
                  className="icon-btn hidden md:inline-flex"
                >
                  {chatsOpen ? <PanelLeftClose className="size-4" /> : <PanelLeft className="size-4" />}
                </button>
                <button
                  type="button"
                  aria-label="Close chats"
                  onClick={() => setMobilePanel(null)}
                  className="icon-btn md:hidden"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>
            {showChatList && (
              <ul className="scroll-quiet min-h-0 flex-1 space-y-1 px-2 pb-4">
                {chats.map((chat) => (
                  <li
                    key={chat.id}
                    className={`rounded-lg px-2.5 py-2 text-sm transition-colors ${chat.id === chatId ? "bg-primary/15" : "hover:bg-muted/80"}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setMobilePanel(null);
                          void openChat(chat.id);
                        }}
                        className={chat.id === chatId ? "min-w-0 text-left font-medium" : "min-w-0 text-left text-foreground/90"}
                      >
                        {chat.title}
                      </button>
                      <button
                        type="button"
                        aria-label={`Delete ${chat.title}`}
                        onClick={() => void onDeleteChat(chat.id)}
                        className="danger-icon shrink-0"
                      >
                        <X className="size-4" />
                      </button>
                    </div>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {chat.channel === "teams" ? "Teams" : "Web"}
                      {chat.kind === "reminder" ? " · Reminder" : ""}
                    </p>
                  </li>
                ))}
              </ul>
            )}
          </aside>
          <section
            className="flex min-h-0 min-w-0 flex-1 flex-col"
            onDragEnter={onDragEnter}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
          >
            <div className="scroll-quiet flex min-h-0 flex-1 flex-col px-4 md:px-6">
              {messages.length === 0 ? (
                <div className="flex flex-1 flex-col items-center justify-center px-4 text-center">
                  <p key={greetingIndex} className="text-lg font-medium [animation:greet-in_400ms_ease]">
                    {greeting(firstName, greetingIndex)}
                  </p>
                  <p className="mt-2 max-w-sm text-sm text-muted-foreground">
                    Ask a question, work through a file, or set a reminder.
                  </p>
                  <div className="mt-6 flex max-w-md flex-col gap-2">
                    {starterPrompts(files[0]?.filename).map((prompt) => (
                      <button
                        key={prompt}
                        type="button"
                        disabled={busy}
                        onClick={() => void sendText(prompt)}
                        className="rounded-full border border-border bg-card px-4 py-2 text-sm text-foreground/90 transition-colors hover:bg-muted disabled:opacity-50"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              ) : (
                <div className="space-y-4 py-6" aria-live="polite">
              {messages.map((message) => (
                <article
                  key={message.id}
                  className={
                    message.role === "user"
                      ? "ml-auto w-fit max-w-[40rem] rounded-2xl rounded-br-md bg-primary px-4 py-2.5 text-sm text-primary-foreground"
                      : "w-fit max-w-[40rem] rounded-2xl rounded-bl-md border border-border bg-card px-4 py-2.5 text-sm whitespace-pre-wrap"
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
              )}
            </div>
            <form className="px-4 pb-4" onSubmit={(event) => void onSend(event)}>
              {dragOver && (
                <p className="mx-auto mb-2 max-w-3xl text-center text-xs text-primary">
                  Drop to add the file
                </p>
              )}
              {signedIn?.speakLike && (
                <p className="mx-auto mb-2 max-w-3xl truncate text-center text-xs text-muted-foreground">
                  Voice · {signedIn.speakLike}
                </p>
              )}
              <div
                className={`mx-auto grid w-full max-w-3xl border bg-card shadow-lg shadow-black/30 ${
                  dragOver ? "border-primary" : "border-border"
                } ${
                  composerTall
                    ? "grid-cols-[auto_1fr_auto] rounded-[1.75rem] px-3 pt-3 pb-2"
                    : "grid-cols-[auto_1fr_auto] items-center rounded-full px-2 py-1.5"
                }`}
              >
                <div ref={attachRef} className={`relative ${composerTall ? "col-start-1 row-start-2" : ""}`}>
                  <button
                    type="button"
                    aria-label="Add"
                    aria-expanded={attachOpen}
                    onClick={() => setAttachOpen((open) => !open)}
                    className="icon-btn size-9 rounded-full"
                  >
                    <Plus className="size-5" />
                  </button>
                  {attachOpen && (
                    <div className="absolute bottom-full left-0 z-10 mb-2 w-44 rounded-xl border border-border bg-popover p-1 shadow-xl shadow-black/40">
                      <button
                        type="button"
                        onClick={() => {
                          setAttachOpen(false);
                          fileInputRef.current?.click();
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-2 text-left text-sm hover:bg-muted"
                      >
                        <Upload className="size-4 text-muted-foreground" />
                        Upload a file
                      </button>
                    </div>
                  )}
                </div>
                <textarea
                  ref={composerRef}
                  value={input}
                  onChange={(event) => setInput(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && !event.shiftKey) {
                      event.preventDefault();
                      event.currentTarget.form?.requestSubmit();
                    }
                  }}
                  rows={1}
                  placeholder="Message Briefly"
                  className={`scroll-quiet resize-none bg-transparent text-sm leading-5 outline-none placeholder:text-muted-foreground ${
                    composerTall ? "col-span-3 row-start-1 mb-2 max-h-44 px-2" : "px-1 py-2"
                  }`}
                />
                <Button
                  type="submit"
                  size="icon"
                  aria-label="Send"
                  disabled={busy || input.trim() === ""}
                  className={`size-9 rounded-full ${composerTall ? "col-start-3 row-start-2 justify-self-end" : ""}`}
                >
                  <ArrowUp className="size-4" />
                </Button>
              </div>
            </form>
            {error && (
              <p className="px-5 pb-4 text-sm text-destructive">
                {error.message.replace(/vck_\S+/g, "[key]")}
              </p>
            )}
          </section>
          <aside
            className={`scroll-quiet min-h-0 shrink-0 space-y-8 overflow-y-auto border-border/80 bg-sidebar px-4 py-4 md:block md:w-80 md:border-l ${
              mobilePanel === "files"
                ? "fixed top-14 right-0 bottom-0 z-30 block w-[min(100%,20rem)] border-l shadow-2xl shadow-black/50 md:static md:z-auto md:shadow-none"
                : "hidden"
            }`}
          >
            <section className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-medium tracking-[0.14em] text-muted-foreground uppercase">Files</h2>
                <button
                  type="button"
                  aria-label="Upload file"
                  onClick={() => fileInputRef.current?.click()}
                  className="icon-btn"
                >
                  <Plus className="size-4" />
                </button>
              </div>
              <input
                ref={fileInputRef}
                type="file"
                accept=".csv,.xlsx"
                aria-label="Upload spreadsheet"
                onChange={(event) => {
                  void onUpload(event.target.files?.[0]);
                  event.target.value = "";
                }}
                className="sr-only"
              />
              {sheetError && <p className="text-sm text-destructive">{sheetError}</p>}
              {files.length === 0 && (
                <p className="text-sm text-muted-foreground">No files yet.</p>
              )}
              <ul className="space-y-2">
                {files.map((file) => {
                  const key = `${file.id}:${file.updatedAt}`;
                  return (
                    <li key={file.id} className="rounded-xl border border-border/80 bg-background/50 px-3 py-2.5 text-sm">
                      <div className="flex items-start justify-between gap-2">
                        <p className="min-w-0 truncate font-medium" title={file.filename}>{file.filename}</p>
                        <div className="flex shrink-0 items-center">
                          <button
                            type="button"
                            aria-label={`View ${file.filename}`}
                            onClick={() => setOpenFile({ id: file.id, mode: "view" })}
                            className="icon-btn p-0.5"
                          >
                            <Eye className="size-4" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Edit ${file.filename}`}
                            onClick={() => setOpenFile({ id: file.id, mode: "edit" })}
                            className="icon-btn p-0.5"
                          >
                            <Pencil className="size-4" />
                          </button>
                          <button
                            type="button"
                            aria-label={`Delete ${file.filename}`}
                            onClick={() => void onDeleteFile(file.id)}
                            className="danger-icon"
                          >
                            <X className="size-4" />
                          </button>
                        </div>
                      </div>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {file.description
                          ? file.description
                          : describeFailed[key]
                            ? "Description unavailable."
                            : "Describing…"}
                      </p>
                    </li>
                  );
                })}
              </ul>
            </section>
            <section className="space-y-3">
              <h2 className="text-xs font-medium tracking-[0.14em] text-muted-foreground uppercase">Scheduled messages</h2>
              <p className="text-xs text-muted-foreground">
                While this page is open, waiting messages are checked every 15 seconds.
                Times are Eastern. A delivered reminder becomes its own chat.
              </p>
              <form className="space-y-2" onSubmit={(event) => void onSchedule(event)}>
                <textarea
                  value={reminder}
                  onChange={(event) => setReminder(event.target.value)}
                  rows={2}
                  placeholder="Message to send"
                  className="field resize-none"
                />
                <input
                  type="datetime-local"
                  value={reminderAt}
                  onChange={(event) => setReminderAt(event.target.value)}
                  aria-label="Delivery time, Eastern"
                  className="field"
                />
                <Button type="submit" variant="outline" disabled={reminder.trim() === "" || reminderAt === ""}>
                  Schedule
                </Button>
              </form>
              {reminderError && <p className="text-sm text-destructive">{reminderError}</p>}
              <ul className="space-y-2">
                {schedules.map((schedule) => (
                  <li key={schedule.id} className="rounded-xl border border-border/80 bg-background/50 px-3 py-2.5 text-sm">
                    <p>{schedule.message}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {schedule.deliverAtEastern} · {schedule.destination === "teams" ? "Teams" : "Web"} · {schedule.status}
                    </p>
                    {schedule.status === "pending" && (
                      <button
                        type="button"
                        onClick={() => void onCancel(schedule.id)}
                        className="mt-1 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline"
                      >
                        Cancel
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          </aside>
          {openFile && (
            <FileDialog
              userId={userId}
              fileId={openFile.id}
              mode={openFile.mode}
              onClose={() => setOpenFile(null)}
              onSaved={onFileSaved}
            />
          )}
        </div>
      )}
    </div>
  );
}
