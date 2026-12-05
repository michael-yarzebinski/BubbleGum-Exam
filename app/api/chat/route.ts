import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import { buildInstructions, createBrieflyTools, modelId } from "@/lib/agent";
import { appendChatMessage, getChat, renameChatIfNew, type StoredMessage } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const body = (await req.json()) as {
    messages?: UIMessage[];
    userId?: string;
    chatId?: string;
  };
  const messages = body.messages ?? [];
  const userId = body.userId ?? "";
  const chatId = body.chatId ?? "";
  const chat = userId && chatId ? await getChat(userId, chatId) : null;
  if (!chat || chat.channel !== "web" || chat.kind !== "conversation") {
    return Response.json({ error: "Start a chat first." }, { status: 400 });
  }

  const last = messages.at(-1);
  if (last?.role === "user") {
    const stored = toStored(last);
    await appendChatMessage(chat.id, stored);
    await renameChatIfNew(chat.id, textOf(stored));
  }

  const result = streamText({
    model: modelId,
    instructions: await buildInstructions("web", userId),
    messages: await convertToModelMessages(messages),
    tools: createBrieflyTools({ destination: "web", destinationRef: null, userId }),
    stopWhen: isStepCount(8),
    onFinish: async ({ text }) => {
      await appendChatMessage(chat.id, {
        id: crypto.randomUUID(),
        role: "assistant",
        parts: [{ type: "text", text: text.trim() || "I couldn't generate a response." }],
      });
    },
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({ stream: result.stream }),
  });
}

function toStored(message: UIMessage): StoredMessage {
  return {
    id: message.id,
    role: "user",
    parts: message.parts.flatMap((part) =>
      part.type === "text" ? [{ type: "text", text: part.text }] : [],
    ),
  };
}

function textOf(message: StoredMessage) {
  return message.parts
    .map((part) => part.text ?? "")
    .join(" ")
    .trim();
}
