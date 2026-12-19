import { generateWithProviderFallback } from "@/lib/ai/providers";
import {
  emptyRequisition,
  formatRequisitionSummary,
  getNextMissingQuestion,
  isCancellation,
  isConfirmation,
  isDecline,
  isNoAdditionalCriteria,
  mergeRequisitionUpdates,
  toATSPayload,
  toCompleteRequisition,
  type ATSSubmission,
  type RequisitionDraft,
} from "@/lib/hr/requisition";

export type TranscriptMessage = {
  role: "user" | "assistant";
  content: string;
};

export type HRConversationResult = {
  action: "reply" | "submit" | "cancel";
  reply?: string;
  requisition: RequisitionDraft;
  awaitingConfirmation: boolean;
  awaitingAdditionalCriteria: boolean;
  additionalCriteriaChecked: boolean;
  atsPayload?: ATSSubmission;
  provider?: string;
  model?: string;
  fallbackNotice?: string;
};

function buildExtractionPrompt(
  messages: TranscriptMessage[],
  current: RequisitionDraft,
): string {
  const recentMessages = messages
    .slice(-10)
    .map((message) => `${message.role}: ${message.content}`)
    .join("\n");

  return [
    "You extract HR hiring-request details from a chat.",
    "Use only facts the user explicitly provided. Do not invent, infer, or fill missing values.",
    "Return a value only when the latest user message provides or corrects it; use null for fields not changed in that message.",
    "Use prior messages only to understand what a short answer refers to.",
    "For domain, copy the hiring area the user stated as a short label. Do not change or invent it; the application validates the allowed options.",
    "Capture any explicit requirements not covered by the named fields as concise additional_criteria items. If the user adds, corrects, or removes extra requirements, return the complete updated list; return null if they did not change those requirements. Return an empty list if they explicitly remove all extra requirements.",
    "Keep values concise and preserve the user's meaning. Do not turn a question or hypothetical into a confirmed value.",
    `Current saved details: ${JSON.stringify(current)}`,
    `Recent conversation:\n${recentMessages}`,
    "Extract updated details from the latest user message.",
  ].join("\n\n");
}

export async function processHRMessage(input: {
  messages: TranscriptMessage[];
  requisition: RequisitionDraft;
  awaitingConfirmation: boolean;
  awaitingAdditionalCriteria?: boolean;
  additionalCriteriaChecked?: boolean;
}): Promise<HRConversationResult> {
  const latestUserMessage = [...input.messages]
    .reverse()
    .find((message) => message.role === "user")?.content;

  if (!latestUserMessage) {
    throw new Error("A user message is required.");
  }

  if (isCancellation(latestUserMessage)) {
    return {
      action: "cancel",
      reply: "Canceled. No hiring request was submitted.",
      requisition: emptyRequisition(),
      awaitingConfirmation: false,
      awaitingAdditionalCriteria: false,
      additionalCriteriaChecked: false,
    };
  }

  if (input.awaitingConfirmation && isConfirmation(latestUserMessage)) {
    const complete = toCompleteRequisition(input.requisition);
    if (complete) {
      return {
        action: "submit",
        requisition: complete,
        awaitingConfirmation: false,
        awaitingAdditionalCriteria: false,
        additionalCriteriaChecked: true,
        atsPayload: toATSPayload(complete),
      };
    }
  }

  if (input.awaitingConfirmation && isDecline(latestUserMessage)) {
    return {
      action: "reply",
      reply:
        "No problem. It has not been submitted. Tell me what you would like to change, or type cancel.",
      requisition: input.requisition,
      awaitingConfirmation: false,
      awaitingAdditionalCriteria: false,
      additionalCriteriaChecked: true,
    };
  }

  if (
    input.awaitingAdditionalCriteria &&
    isNoAdditionalCriteria(latestUserMessage)
  ) {
    const complete = toCompleteRequisition(input.requisition);
    if (complete) {
      return {
        action: "reply",
        reply: formatRequisitionSummary(complete),
        requisition: input.requisition,
        awaitingConfirmation: true,
        awaitingAdditionalCriteria: false,
        additionalCriteriaChecked: true,
      };
    }
  }

  const generated = await generateWithProviderFallback(
    buildExtractionPrompt(input.messages, input.requisition),
  );
  const requisition = mergeRequisitionUpdates(
    input.requisition,
    generated.output,
  );
  const complete = toCompleteRequisition(requisition);

  if (complete) {
    const answeredOptionalQuestion = input.awaitingAdditionalCriteria ?? false;
    const alreadyChecked = input.additionalCriteriaChecked ?? false;
    if (!answeredOptionalQuestion && !alreadyChecked) {
      return {
        action: "reply",
        reply:
          "Any other requirements to include that I have not asked about? Share them, or reply “No additional criteria.”",
        requisition,
        awaitingConfirmation: false,
        awaitingAdditionalCriteria: true,
        additionalCriteriaChecked: false,
        provider: generated.provider,
        model: generated.model,
        fallbackNotice: generated.fallbackNotice,
      };
    }

    return {
      action: "reply",
      reply: formatRequisitionSummary(complete),
      requisition,
      awaitingConfirmation: true,
      awaitingAdditionalCriteria: false,
      additionalCriteriaChecked: true,
      provider: generated.provider,
      model: generated.model,
      fallbackNotice: generated.fallbackNotice,
    };
  }

  return {
    action: "reply",
    reply:
      getNextMissingQuestion(requisition) ??
      "Please provide the remaining hiring details.",
    requisition,
    awaitingConfirmation: false,
    awaitingAdditionalCriteria: false,
    additionalCriteriaChecked: input.additionalCriteriaChecked ?? false,
    provider: generated.provider,
    model: generated.model,
    fallbackNotice: generated.fallbackNotice,
  };
}
