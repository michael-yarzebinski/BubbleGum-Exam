import { describeSpreadsheet } from "@/lib/describe";
import { getFile, setFileDescription } from "@/lib/db";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const body = (await req.json()) as { userId?: string; id?: string; updatedAt?: string };
  const userId = body.userId ?? "";
  const id = body.id ?? "";
  if (!userId || !id) return Response.json({ error: "Choose a file." }, { status: 400 });

  const file = await getFile(userId, id);
  if (!file) return Response.json({ error: "That file is not available." }, { status: 404 });
  if (body.updatedAt && file.updatedAt !== body.updatedAt) {
    return Response.json({ error: "That file changed." }, { status: 409 });
  }
  if (file.description) {
    return Response.json({ description: file.description, updatedAt: file.updatedAt });
  }

  try {
    const description = await describeSpreadsheet(file);
    const saved = await setFileDescription(userId, id, description, file.updatedAt);
    if (!saved) return Response.json({ error: "That file changed." }, { status: 409 });
    return Response.json({ description: saved.description, updatedAt: saved.updatedAt });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not describe that file.";
    return Response.json({ error: message }, { status: 500 });
  }
}
