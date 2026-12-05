import { cancelSchedule, createSchedule, listSchedules } from "@/lib/db";
import { easternLabel, parseDeliverAt } from "@/lib/time";

export const runtime = "nodejs";

export async function GET(req: Request) {
  const userId = new URL(req.url).searchParams.get("userId") ?? "";
  if (!userId) return Response.json({ schedules: [] });
  return Response.json({
    schedules: (await listSchedules(userId)).map((schedule) => ({
      ...schedule,
      deliverAtEastern: easternLabel(new Date(schedule.deliverAt)),
    })),
  });
}

export async function POST(req: Request) {
  const body = (await req.json()) as { message?: string; deliverAt?: string; userId?: string };
  if (!body.userId) return Response.json({ error: "Choose a person first." }, { status: 400 });
  try {
    const when = parseDeliverAt(body.deliverAt ?? "");
    const saved = await createSchedule(body.userId, body.message ?? "", when);
    return Response.json({
      ...saved,
      deliverAtEastern: easternLabel(when),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not schedule that.";
    return Response.json({ error: message }, { status: 400 });
  }
}

export async function DELETE(req: Request) {
  const url = new URL(req.url);
  const id = Number(url.searchParams.get("id"));
  const userId = url.searchParams.get("userId") ?? "";
  if (!userId || !Number.isInteger(id)) {
    return Response.json({ error: "Missing schedule id." }, { status: 400 });
  }
  const cancelled = await cancelSchedule(userId, id);
  if (!cancelled) {
    return Response.json({ error: "That message is not waiting." }, { status: 404 });
  }
  return Response.json(cancelled);
}
