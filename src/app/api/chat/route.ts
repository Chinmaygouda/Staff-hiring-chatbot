import { NextResponse } from "next/server";
import { z } from "zod";
import { processHRMessage } from "@/lib/hr/conversation";
import { requisitionDraftSchema } from "@/lib/hr/requisition";
import {
  AllProvidersFailedError,
  NoProvidersConfiguredError,
} from "@/lib/ai/providers";

const chatRequestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant"]),
        content: z.string().trim().min(1).max(4_000),
      }),
    )
    .min(1)
    .max(40),
  requisition: requisitionDraftSchema,
  awaitingConfirmation: z.boolean(),
  awaitingAdditionalCriteria: z.boolean().default(false),
  additionalCriteriaChecked: z.boolean().default(false),
});

export async function POST(request: Request) {
  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Request body must be valid JSON." },
      { status: 400 },
    );
  }

  const parsed = chatRequestSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid chat request. Check the message and hiring details." },
      { status: 400 },
    );
  }

  const latestMessage = parsed.data.messages.at(-1);
  if (latestMessage?.role !== "user") {
    return NextResponse.json(
      { error: "The latest chat message must be from the user." },
      { status: 400 },
    );
  }

  const totalCharacters = parsed.data.messages.reduce(
    (total, message) => total + message.content.length,
    0,
  );
  if (totalCharacters > 24_000) {
    return NextResponse.json(
      { error: "This conversation is too long. Start a new conversation." },
      { status: 413 },
    );
  }

  try {
    const result = await processHRMessage(parsed.data);
    return NextResponse.json(result);
  } catch (error) {
    if (error instanceof NoProvidersConfiguredError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }
    if (error instanceof AllProvidersFailedError) {
      return NextResponse.json({ error: error.message }, { status: 503 });
    }

    console.error("HR chat request failed", {
      error: error instanceof Error ? error.name : "UnknownError",
    });
    return NextResponse.json(
      { error: "The chat request could not be completed. Please try again." },
      { status: 500 },
    );
  }
}
