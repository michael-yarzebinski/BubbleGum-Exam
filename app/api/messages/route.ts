import type { Activity } from "botbuilder";
import { handleTeamsRequest } from "@/lib/teams";

export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  let activity: Activity;
  try {
    activity = (await req.json()) as Activity;
  } catch {
    return Response.json({ error: "Expected a JSON activity." }, { status: 400 });
  }

  try {
    const result = await handleTeamsRequest(req.headers.get("authorization") ?? "", activity);
    if (result.body === undefined) return new Response(null, { status: result.status });
    return Response.json(result.body, { status: result.status });
  } catch (error) {
    console.error("[teams endpoint]", error);
    return Response.json({ error: "Teams message handling failed." }, { status: 500 });
  }
}
