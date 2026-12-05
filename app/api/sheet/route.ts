import { addFile, deleteFile, fileDetail, fileSummary, getFile, listFiles, updateFile } from "@/lib/db";
import { normalizeSheets, parseSpreadsheet } from "@/lib/sheet";

export const runtime = "nodejs";

const MAX_BYTES = 2_000_000;

export async function GET(req: Request) {
  const url = new URL(req.url);
  const userId = url.searchParams.get("userId") ?? "";
  const id = url.searchParams.get("id") ?? "";
  if (!userId) return Response.json({ files: [] });
  if (id) {
    const file = await getFile(userId, id);
    if (!file) return Response.json({ error: "That file is not available." }, { status: 404 });
    return Response.json(fileDetail(file));
  }
  const files = await listFiles(userId);
  return Response.json({ files: files.map(fileSummary) });
}

export async function POST(req: Request) {
  const form = await req.formData();
  const userId = String(form.get("userId") ?? "");
  if (!userId) return Response.json({ error: "Choose a person first." }, { status: 400 });
  const file = form.get("file");
  if (!(file instanceof File)) {
    return Response.json({ error: "Choose a .csv or .xlsx file." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return Response.json({ error: "Keep the file under 2 MB." }, { status: 400 });
  }

  try {
    const sheets = await parseSpreadsheet(
      file.name,
      Buffer.from(await file.arrayBuffer()),
    );
    const saved = await addFile(userId, file.name, sheets);
    if (!saved) return Response.json({ error: "Could not save that file." }, { status: 500 });
    return Response.json(fileSummary(saved));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read that file.";
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function PUT(req: Request) {
  const body = (await req.json()) as {
    userId?: string;
    id?: string;
    filename?: string;
    sheets?: unknown;
  };
  const userId = body.userId ?? "";
  const id = body.id ?? "";
  const filename = (body.filename ?? "").trim();
  if (!userId || !id) return Response.json({ error: "Choose a file." }, { status: 400 });
  if (!filename || filename.length > 200) {
    return Response.json({ error: "Enter a file name." }, { status: 400 });
  }

  try {
    const sheets = normalizeSheets(body.sheets);
    const saved = await updateFile(userId, id, filename, sheets);
    if (!saved) return Response.json({ error: "That file is not available." }, { status: 404 });
    return Response.json(fileSummary(saved));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save that file.";
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const url = new URL(req.url);
  const userId = url.searchParams.get("userId") ?? "";
  const id = url.searchParams.get("id") ?? "";
  if (!userId || !id) {
    return Response.json({ error: "Choose a file." }, { status: 400 });
  }
  const removed = await deleteFile(userId, id);
  if (!removed) return Response.json({ error: "That file is not available." }, { status: 404 });
  return Response.json({ ok: true });
}
