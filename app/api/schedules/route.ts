import { cancelSchedule, createSchedule, listSchedules } from "@/lib/db";
import { easternLabel, parseDeliverAt } from "@/lib/time";

export const runtime = "nodejs";

export async function GET() {
  return Response.json({
    schedules: (await listSchedules()).map((schedule) => ({
      ...schedule,
      deliverAtEastern: easternLabel(new Date(schedule.deliverAt)),
    })),
  });
}

export async function POST(req: Request) {
  const body = (await req.json()) as { message?: string; deliverAt?: string };
  try {
    const when = parseDeliverAt(body.deliverAt ?? "");
    const saved = await createSchedule(body.message ?? "", when);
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
  const id = Number(new URL(req.url).searchParams.get("id"));
  if (!Number.isInteger(id)) {
    return Response.json({ error: "Missing schedule id." }, { status: 400 });
  }
  const cancelled = await cancelSchedule(id);
  if (!cancelled) {
    return Response.json({ error: "That message is not waiting." }, { status: 404 });
  }
  return Response.json(cancelled);
}
