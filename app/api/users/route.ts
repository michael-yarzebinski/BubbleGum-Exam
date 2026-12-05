import { getUser, listUsers, updateUserSettings } from "@/lib/db";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  if (id) {
    const user = await getUser(id);
    if (!user) return Response.json({ error: "That person is not available." }, { status: 404 });
    return Response.json({ user });
  }
  return Response.json({ users: await listUsers() });
}

export async function PATCH(req: Request) {
  const body = (await req.json()) as { userId?: string; name?: string; speakLike?: string };
  const userId = body.userId ?? "";
  const name = (body.name ?? "").trim();
  const speakLike = (body.speakLike ?? "").trim();
  if (!userId) return Response.json({ error: "Choose a person first." }, { status: 400 });
  if (!name || name.length > 80) {
    return Response.json({ error: "Enter a name." }, { status: 400 });
  }
  if (speakLike.length > 280) {
    return Response.json({ error: "Keep the speaking style under 280 characters." }, { status: 400 });
  }
  const saved = await updateUserSettings(userId, name, speakLike || null);
  if (!saved) return Response.json({ error: "That person is not available." }, { status: 404 });
  return Response.json({ user: saved });
}
