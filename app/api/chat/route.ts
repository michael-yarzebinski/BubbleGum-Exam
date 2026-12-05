import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import { buildInstructions, createBrieflyTools, modelId } from "@/lib/agent";

export const runtime = "nodejs";
export const maxDuration = 60;  

export async function POST(req: Request) {
  const { messages }: { messages: UIMessage[] } = await req.json();

  const result = streamText({
    model: modelId,
    instructions: await buildInstructions("web"),
    messages: await convertToModelMessages(messages),
    tools: createBrieflyTools({ destination: "web", destinationRef: null }),
    stopWhen: isStepCount(8),
  });

  return createUIMessageStreamResponse({
    stream: toUIMessageStream({ stream: result.stream }),
  });
}
