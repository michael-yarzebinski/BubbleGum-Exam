import { getWorkbook, saveWorkbook, workbookSummary } from "@/lib/db";
import { parseSpreadsheet } from "@/lib/sheet";

export const runtime = "nodejs";

const MAX_BYTES = 2_000_000;

export async function GET() {
  return Response.json(workbookSummary(await getWorkbook()));
}

export async function POST(req: Request) {
  const form = await req.formData();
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
    const saved = await saveWorkbook(file.name, sheets);
    return Response.json(workbookSummary(saved));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not read that file.";
    return Response.json({ error: message }, { status: 400 });
  }
}
