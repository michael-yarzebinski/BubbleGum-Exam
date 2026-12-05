import { timingSafeEqual } from "node:crypto";
import { claimDue, createReminderChat, markScheduleSent, releaseSchedule } from "@/lib/db";
import { sendTeamsScheduledMessage } from "@/lib/teams";

export const runtime = "nodejs";

function isAuthorizedCron(request: Request) {
  const secret = process.env.CRON_SECRET ?? "";
  const authorization = request.headers.get("authorization") ?? "";
  const expected = `Bearer ${secret}`;
  const received = Buffer.from(authorization);
  const wanted = Buffer.from(expected);
  return (
    secret.length >= 16 &&
    received.length === wanted.length &&
    timingSafeEqual(received, wanted)
  );
}

export async function POST(request: Request) {
  if (request.headers.get("user-agent") === "vercel-cron/1.0" && !isAuthorizedCron(request)) {
    return Response.json({ error: "Unauthorized." }, { status: 401 });
  }

  const opened: { userId: string; chatId: string }[] = [];

  for (const schedule of await claimDue()) {
    if (!schedule.userId) {
      await markScheduleSent(schedule.id);
      continue;
    }

    if (schedule.destination === "teams") {
      if (!schedule.destinationRef) {
        await releaseSchedule(schedule.id);
        continue;
      }
      try {
        await sendTeamsScheduledMessage(schedule.destinationRef, schedule.message);
      } catch (error) {
        console.error("[dispatch teams]", error);
        await releaseSchedule(schedule.id);
        continue;
      }
    }

    const chat = await createReminderChat(schedule.userId, schedule.destination, schedule.message);
    if (await markScheduleSent(schedule.id)) {
      opened.push({ userId: schedule.userId, chatId: chat.id });
    }
  }

  return Response.json({ opened });
}
