import { timingSafeEqual } from "node:crypto";
import { claimDue, latestTeamsConversation, markScheduleSent, releaseSchedule } from "@/lib/db";
import { sendTeamsScheduledMessage } from "@/lib/teams";
import { easternLabel } from "@/lib/time";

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

  const webDelivered = [];
  const teamsDelivered = [];

  for (const schedule of await claimDue()) {
    if (schedule.destination === "teams") {
      const conversationId =
        schedule.destinationRef ?? (await latestTeamsConversation())?.conversationId;
      if (!conversationId) {
        await releaseSchedule(schedule.id);
        continue;
      }
      try {
        await sendTeamsScheduledMessage(conversationId, schedule.message);
        if (await markScheduleSent(schedule.id)) teamsDelivered.push(schedule.id);
      } catch (error) {
        console.error("[dispatch teams]", error);
        await releaseSchedule(schedule.id);
      }
      continue;
    }

    if (await markScheduleSent(schedule.id)) {
      webDelivered.push({
        ...schedule,
        deliverAtEastern: easternLabel(new Date(schedule.deliverAt)),
      });
    }
  }

  return Response.json({ delivered: webDelivered, teamsDelivered });
}
