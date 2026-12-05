import { createChat, listChats } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const userId = new URL(req.url).searchParams.get("userId") ?? "";
  if (!userId) return Response.json({ error: "Choose a person first." }, { status: 400 });
  return Response.json({ chats: await listChats(userId) });
}

export async function POST(req: Request) {
  const body = (await req.json()) as { userId?: string };
  if (!body.userId) return Response.json({ error: "Choose a person first." }, { status: 400 });
  const chat = await createChat(body.userId, "web", "conversation", "New chat");
  return Response.json(chat);
}
