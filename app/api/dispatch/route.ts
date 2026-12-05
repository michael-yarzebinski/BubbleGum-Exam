import { claimDue, latestTeamsConversation, markScheduleSent, releaseSchedule } from "@/lib/db";
import { sendTeamsScheduledMessage } from "@/lib/teams";
import { easternLabel } from "@/lib/time";

export const runtime = "nodejs";

export async function POST() {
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
