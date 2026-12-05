import { generateText, isStepCount } from "ai";
import {
  CloudAdapter,
  ConfigurationBotFrameworkAuthentication,
  TurnContext,
  type Activity,
} from "botbuilder";
import type { ConversationReference } from "botframework-schema";
import {
  appendChatMessage,
  chatHistory,
  ensureConversationChat,
  getTeamsConversationReference,
  renameChatIfNew,
  saveTeamsConversationReference,
  upsertTeamsUser,
} from "@/lib/db";
import { buildInstructions, createBrieflyTools, modelId } from "@/lib/agent";

const appId = firstEnv("MicrosoftAppId", "MICROSOFT_APP_ID", "BOT_APP_ID");
const appPassword = firstEnv(
  "MicrosoftAppPassword",
  "MICROSOFT_APP_PASSWORD",
  "BOT_APP_PASSWORD",
);
const tenantId = firstEnv(
  "MicrosoftAppTenantId",
  "MICROSOFT_APP_TENANT_ID",
  "BOT_APP_TENANT_ID",
);
const appType = firstEnv("MicrosoftAppType", "MICROSOFT_APP_TYPE") ||
  (tenantId ? "SingleTenant" : "MultiTenant");

let adapter: CloudAdapter | undefined;

export async function handleTeamsRequest(authorization: string, activity: Activity) {
  const configured = botConfigError();
  if (configured) return { status: 503, body: { error: configured } };
  if (!authorization.trim()) {
    return { status: 401, body: { error: "Missing authorization." } };
  }

  return runAdapter(authorization, activity);
}

export async function sendTeamsScheduledMessage(conversationId: string, message: string) {
  const configured = botConfigError();
  if (configured) throw new Error(configured);
  const referenceJson = await getTeamsConversationReference(conversationId);
  if (!referenceJson) {
    throw new Error(`No saved Teams conversation for ${conversationId}.`);
  }
  const reference = JSON.parse(referenceJson) as Partial<ConversationReference>;
  await getAdapter().continueConversationAsync(appId, reference, async (context) => {
    await context.sendActivity(`Scheduled message\n\n${message}`);
  });
}

async function runAdapter(authorization: string, activity: Activity) {
  let status = 200;
  let body: unknown;
  const request = {
    method: "POST",
    body: activity,
    headers: { authorization },
  };
  const response = {
    status(code: number) {
      status = code;
      return this;
    },
    send(payload: unknown) {
      body = payload;
      return this;
    },
    header() {
      return this;
    },
    end() {
      return this;
    },
  };

  await getAdapter().process(
    request as never,
    response as never,
    async (context) => {
      await onTurn(context);
    },
  );

  return { status, body };
}

async function onTurn(context: TurnContext) {
  const reference = TurnContext.getConversationReference(context.activity);
  const conversationId = reference.conversation?.id ?? "";
  if (conversationId) {
    await saveTeamsConversationReference(conversationId, JSON.stringify(reference));
  }

  if (context.activity.type === "conversationUpdate") {
    const botId = context.activity.recipient?.id;
    const joined = (context.activity.membersAdded ?? []).some((member) => member.id !== botId);
    if (joined) {
      await context.sendActivity(
        "I'm Briefly. Ask about the spreadsheet, or ask me to message you later.",
      );
    }
    return;
  }

  if (context.activity.type !== "message") return;
  const text = plainTeamsText(context.activity);
  if (!text || !conversationId) {
    await context.sendActivity("Ask about the spreadsheet, or ask me to message you later.");
    return;
  }

  const senderId = context.activity.from?.id;
  if (!senderId) {
    await context.sendActivity("I couldn't tell who sent that message.");
    return;
  }
  await upsertTeamsUser(senderId, context.activity.from?.name ?? "");
  const chat = await ensureConversationChat(senderId, "teams");
  const history = await chatHistory(chat.id);
  const result = await generateText({
    model: modelId,
    instructions: await buildInstructions("teams", senderId),
    messages: [
      ...history.map((turn) => ({ role: turn.role, content: turn.text })),
      { role: "user" as const, content: text },
    ],
    tools: createBrieflyTools({
      destination: "teams",
      destinationRef: conversationId,
      userId: senderId,
    }),
    stopWhen: isStepCount(8),
  });

  const reply = result.text.trim() || "I couldn't generate a response.";
  await appendChatMessage(chat.id, {
    id: crypto.randomUUID(),
    role: "user",
    parts: [{ type: "text", text }],
  });
  await renameChatIfNew(chat.id, text);
  await appendChatMessage(chat.id, {
    id: crypto.randomUUID(),
    role: "assistant",
    parts: [{ type: "text", text: reply }],
  });
  await context.sendActivity(reply);
}

function getAdapter() {
  if (!adapter) {
    adapter = new CloudAdapter(
      new ConfigurationBotFrameworkAuthentication({
        MicrosoftAppId: appId,
        MicrosoftAppPassword: appPassword,
        MicrosoftAppType: appType,
        MicrosoftAppTenantId: tenantId,
      }),
    );
    adapter.onTurnError = async (context, error) => {
      console.error("[teams onTurnError]", error);
      try {
        await context.sendActivity("Sorry, I hit an error.");
      } catch (sendError) {
        console.error("[teams onTurnError send]", sendError);
      }
    };
  }
  return adapter;
}

function botConfigError() {
  if (!appId || !appPassword) {
    return "Set the Teams bot app id and password before using /api/messages.";
  }
  if (appType.toLowerCase() === "singletenant" && !tenantId) {
    return "Set MicrosoftAppTenantId for this single-tenant bot.";
  }
  return "";
}

function plainTeamsText(activity: Activity) {
  let text = activity.text ?? "";
  for (const entity of activity.entities ?? []) {
    if (entity.type === "mention" && typeof entity.text === "string") {
      text = text.replace(entity.text, " ");
    }
  }
  return text.replace(/<at\b[^>]*>.*?<\/at>/gi, " ").replace(/\s+/g, " ").trim();
}

function firstEnv(...names: string[]) {
  for (const name of names) {
    const value = process.env[name]?.trim();
    if (value) return value;
  }
  return "";
}
