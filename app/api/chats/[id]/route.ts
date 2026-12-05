import { getChat, softDeleteChat } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const userId = new URL(req.url).searchParams.get("userId") ?? "";
  if (!userId) return Response.json({ error: "Choose a person first." }, { status: 400 });
  const chat = await getChat(userId, id);
  if (!chat) return Response.json({ error: "That chat is not available." }, { status: 404 });
  return Response.json(chat);
}

export async function DELETE(req: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const userId = new URL(req.url).searchParams.get("userId") ?? "";
  if (!userId) return Response.json({ error: "Choose a person first." }, { status: 400 });
  const deleted = await softDeleteChat(userId, id);
  if (!deleted) return Response.json({ error: "That chat is not available." }, { status: 404 });
  return Response.json({ ok: true });
}
