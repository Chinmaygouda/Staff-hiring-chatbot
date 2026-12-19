"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, KeyboardEvent } from "react";
import { z } from "zod";
import {
  atsSubmissionSchema,
  emptyRequisition,
  getSuggestedReplies,
  requisitionDraftSchema,
  toCompleteRequisition,
} from "@/lib/hr/requisition";

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
};

type RequisitionDraft = z.infer<typeof requisitionDraftSchema>;
type RequisitionFieldKey = keyof Omit<
  RequisitionDraft,
  "role" | "additional_criteria"
>;

type Conversation = {
  id: string;
  title: string;
  createdAt: number;
  updatedAt: number;
  messages: Message[];
  requisition: RequisitionDraft;
  awaitingConfirmation: boolean;
  awaitingAdditionalCriteria: boolean;
  additionalCriteriaChecked: boolean;
  submittedRequisitionId?: string;
};

const storageKey = "aster-hr-conversations-v1";
const maxSavedConversations = 40;
const maxMessagesPerConversation = 100;
const requisitionFields: Array<{
  key: RequisitionFieldKey;
  label: string;
}> = [
  { key: "domain", label: "Hiring area" },
  { key: "experience_years", label: "Experience" },
  { key: "qualification", label: "Qualification" },
  { key: "eligibility_criteria", label: "Eligibility" },
  { key: "shift", label: "Shift" },
  { key: "location", label: "Location" },
  { key: "salary_band", label: "Salary band" },
  { key: "joining_timeline", label: "Joining timeline" },
];

const messageSchema = z.object({
  id: z.string(),
  role: z.enum(["user", "assistant"]),
  content: z.string().min(1).max(8_000),
});

const conversationSchema = z.object({
  id: z.string(),
  title: z.string().min(1).max(80),
  createdAt: z.number(),
  updatedAt: z.number(),
  messages: z.array(messageSchema).min(1).max(maxMessagesPerConversation),
  requisition: requisitionDraftSchema,
  awaitingConfirmation: z.boolean(),
  awaitingAdditionalCriteria: z.boolean().default(false),
  additionalCriteriaChecked: z.boolean().default(false),
  submittedRequisitionId: z.string().optional(),
});

const chatResponseSchema = z.object({
  action: z.enum(["reply", "submit", "cancel"]),
  reply: z.string().optional(),
  requisition: requisitionDraftSchema,
  awaitingConfirmation: z.boolean(),
  awaitingAdditionalCriteria: z.boolean(),
  additionalCriteriaChecked: z.boolean(),
  atsPayload: atsSubmissionSchema.optional(),
  provider: z.string().optional(),
  model: z.string().optional(),
  fallbackNotice: z.string().optional(),
});

const mockSubmissionSchema = z.object({
  status: z.literal("accepted"),
  requisition_id: z.string(),
  message: z.string(),
});

const providerCatalogSchema = z.object({
  provider: z.string(),
  catalogAvailable: z.boolean(),
  availableModels: z.array(z.string()),
  selectedModel: z.string().nullable(),
  fromCache: z.boolean(),
  error: z.string().optional(),
  cacheWarning: z.string().optional(),
});

const providerStatusSchema = z.object({
  ready: z.boolean(),
  providers: z.array(z.string()),
  catalogs: z.array(providerCatalogSchema),
});
type ProviderStatus = z.infer<typeof providerStatusSchema>;

const savedHistorySchema = z.array(conversationSchema).max(maxSavedConversations);

function createId(): string {
  return crypto.randomUUID();
}

function createConversation(): Conversation {
  const now = Date.now();
  return {
    id: createId(),
    title: "New conversation",
    createdAt: now,
    updatedAt: now,
    messages: [
      {
        id: createId(),
        role: "assistant",
        content:
          "Hello! I can help prepare an HR hiring request. Which area are you hiring for: Teaching, Marketing, Admin, or IT Support?",
      },
    ],
    requisition: emptyRequisition(),
    awaitingConfirmation: false,
    awaitingAdditionalCriteria: false,
    additionalCriteriaChecked: false,
  };
}

function titleFromMessage(message: string): string {
  const title = message.trim().replace(/\s+/g, " ");
  return title.length > 36 ? `${title.slice(0, 33)}...` : title || "New conversation";
}

async function readJson(response: Response): Promise<unknown> {
  try {
    return await response.json();
  } catch {
    throw new Error("The server returned an unreadable response. Please try again.");
  }
}

function RequestOverview({
  requisition,
  awaitingConfirmation,
  compact = false,
}: {
  requisition: RequisitionDraft;
  awaitingConfirmation: boolean;
  compact?: boolean;
}) {
  const completedCount = requisitionFields.filter(({ key }) =>
    Boolean(requisition[key]?.trim()),
  ).length;
  const progress = Math.round(
    (completedCount / requisitionFields.length) * 100,
  );
  const nextField = requisitionFields.find(
    ({ key }) => !requisition[key]?.trim(),
  );

  return (
    <div
      className={
        compact
          ? "rounded-2xl border border-[#e5e7e1] bg-white p-4"
          : "space-y-6"
      }
    >
      <div>
        <div className="mb-3 flex items-end justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-[#29312a]">
              {awaitingConfirmation ? "Ready for review" : "Request progress"}
            </p>
            <p className="mt-1 text-xs text-[#81877f]">
              {awaitingConfirmation
                ? "Check the summary in chat before submitting."
                : nextField
                  ? `Next: ${nextField.label}`
                  : "All required details are collected."}
            </p>
          </div>
          <span className="shrink-0 text-xs font-semibold tabular-nums text-[#697263]">
            {completedCount}/{requisitionFields.length}
          </span>
        </div>
        <div
          aria-label={`${completedCount} of ${requisitionFields.length} hiring details collected`}
          aria-valuemax={requisitionFields.length}
          aria-valuemin={0}
          aria-valuenow={completedCount}
          className="h-2 overflow-hidden rounded-full bg-[#e8ebe4]"
          role="progressbar"
        >
          <div
            className="h-full rounded-full bg-[#8eaa64] transition-[width] duration-500"
            style={{ width: `${progress}%` }}
          />
        </div>
      </div>

      <ol className="space-y-1">
        {requisitionFields.map((field, index) => {
          const value = requisition[field.key];
          const isComplete = typeof value === "string" && value.trim() !== "";

          return (
            <li
              className="flex min-w-0 items-start gap-3 rounded-xl px-2.5 py-2.5 transition-colors hover:bg-[#f5f6f2]"
              key={field.key}
            >
              <span
                className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full ${
                  isComplete
                    ? "bg-[#eaf2df] text-[#52723b]"
                    : "bg-[#f0f1ee] text-[#979d94]"
                }`}
              >
                {isComplete ? <CheckIcon /> : index + 1}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-xs font-medium text-[#646b63]">
                  {field.label}
                </span>
                <span
                  className={`mt-0.5 block break-words text-sm ${
                    isComplete ? "text-[#29312a]" : "text-[#a0a59e]"
                  }`}
                >
                  {isComplete ? value : "Not provided"}
                </span>
              </span>
            </li>
          );
        })}
      </ol>

      <div
        className={`rounded-xl px-3.5 py-3 text-xs leading-5 ${
          awaitingConfirmation
            ? "border border-[#dce8cd] bg-[#f2f7eb] text-[#506542]"
            : "border border-[#e9e9e3] bg-[#f7f7f4] text-[#727970]"
        }`}
      >
        {awaitingConfirmation
          ? "Nothing is sent until you confirm the request in chat."
          : "You can provide several details in one message or correct them later."}
      </div>
    </div>
  );
}

export default function Home() {
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [isBusy, setIsBusy] = useState(false);
  const [error, setError] = useState("");
  const [historyError, setHistoryError] = useState("");
  const [historyReady, setHistoryReady] = useState(false);
  const [canPersistHistory, setCanPersistHistory] = useState(false);
  const historyWriteDisabled = useRef(false);
  const messagesEndRef = useRef<HTMLDivElement>(null);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [providerStatusFailed, setProviderStatusFailed] = useState(false);
  const [providerStatusData, setProviderStatusData] =
    useState<ProviderStatus | null>(null);

  const activeConversation = useMemo(
    () => conversations.find((conversation) => conversation.id === activeId),
    [activeId, conversations],
  );
  const currentRequisition =
    activeConversation?.requisition ?? emptyRequisition();
  const completedFieldCount = requisitionFields.filter(({ key }) =>
    Boolean(currentRequisition[key]?.trim()),
  ).length;
  const suggestedReplies = activeConversation
    ? getSuggestedReplies(
        currentRequisition,
        activeConversation.awaitingAdditionalCriteria,
      )
    : [];
  const printableRequisition = toCompleteRequisition(currentRequisition);
  const canPrintSummary = Boolean(
    printableRequisition &&
      (activeConversation?.awaitingConfirmation ||
        activeConversation?.additionalCriteriaChecked ||
        activeConversation?.submittedRequisitionId),
  );
  const showWelcomeScreen = Boolean(
    activeConversation?.messages.length === 1 &&
      activeConversation.messages[0]?.role === "assistant" &&
      !activeConversation.requisition.domain,
  );

  useEffect(() => {
    if (showWelcomeScreen) {
      return;
    }

    const prefersReducedMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    messagesEndRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
      block: "end",
    });
  }, [activeId, activeConversation?.messages.length, isBusy, showWelcomeScreen]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      let history: Conversation[] = [];
      let canWrite = true;

      try {
        const saved = window.localStorage.getItem(storageKey);
        if (saved) {
          const parsed = savedHistorySchema.safeParse(JSON.parse(saved));
          if (parsed.success) {
            history = parsed.data;
          } else {
            canWrite = false;
            setHistoryError(
              "Saved chat history could not be read. It has not been overwritten.",
            );
          }
        }
      } catch {
        canWrite = false;
        setHistoryError(
          "Browser storage is unavailable. This chat may not be saved after closing the app.",
        );
      }

      if (history.length === 0) {
        const initial = createConversation();
        history = [initial];
        setActiveId(initial.id);
      } else {
        setActiveId(history[0].id);
      }
      historyWriteDisabled.current = !canWrite;
      setConversations(history);
      setCanPersistHistory(canWrite);
      setHistoryReady(true);
    }, 0);

    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (
      !historyReady ||
      !canPersistHistory ||
      historyWriteDisabled.current
    ) {
      return;
    }

    try {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify(conversations.slice(0, maxSavedConversations)),
      );
    } catch {
      historyWriteDisabled.current = true;
      window.setTimeout(
        () =>
          setHistoryError(
            "Chat history could not be saved. The current conversation will remain available until this page closes.",
          ),
        0,
      );
    }
  }, [canPersistHistory, conversations, historyReady]);

  useEffect(() => {
    let active = true;
    void fetch("/api/providers/status", { cache: "no-store" })
      .then(async (response) => {
        const data = await readJson(response);
        const parsed = providerStatusSchema.safeParse(data);
        if (!response.ok || !parsed.success) {
          throw new Error("Could not check provider configuration.");
        }
        if (active) setProviderStatusData(parsed.data);
      })
      .catch(() => {
        if (active) {
          setProviderStatusFailed(true);
        }
      });

    return () => {
      active = false;
    };
  }, []);

  function updateConversation(
    id: string,
    update: (conversation: Conversation) => Conversation,
  ) {
    setConversations((current) =>
      current
        .map((conversation) =>
          conversation.id === id ? update(conversation) : conversation,
        )
        .sort((left, right) => right.updatedAt - left.updatedAt)
        .slice(0, maxSavedConversations),
    );
  }

  function startNewConversation() {
    if (isBusy) return;
    const conversation = createConversation();
    setConversations((current) =>
      [conversation, ...current].slice(0, maxSavedConversations),
    );
    setActiveId(conversation.id);
    setDraft("");
    setError("");
    setIsHistoryOpen(false);
  }

  function selectConversation(id: string) {
    if (isBusy) return;
    setActiveId(id);
    setDraft("");
    setError("");
    setIsHistoryOpen(false);
  }

  function deleteConversation(id: string) {
    if (isBusy) return;
    const remaining = conversations.filter(
      (conversation) => conversation.id !== id,
    );
    if (remaining.length === 0) {
      const replacement = createConversation();
      setConversations([replacement]);
      setActiveId(replacement.id);
    } else {
      setConversations(remaining);
      if (activeId === id) setActiveId(remaining[0].id);
    }
    setError("");
  }

  async function submitMessage(text: string) {
    const trimmedText = text.trim();
    if (!trimmedText || isBusy || !activeConversation) return;

    setDraft("");
    setError("");
    setIsBusy(true);

    const userMessage: Message = {
      id: createId(),
      role: "user",
      content: trimmedText,
    };
    const messages = [...activeConversation.messages, userMessage].slice(
      -maxMessagesPerConversation,
    );
    const conversationId = activeConversation.id;
    const conversationTitle =
      activeConversation.title === "New conversation"
        ? titleFromMessage(trimmedText)
        : activeConversation.title;

    updateConversation(conversationId, (conversation) => ({
      ...conversation,
      title: conversationTitle,
      updatedAt: Date.now(),
      messages,
    }));

    try {
      const response = await fetch("/api/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: messages
            .slice(-10)
            .map(({ role, content }) => ({ role, content })),
          requisition: activeConversation.requisition,
          awaitingConfirmation: activeConversation.awaitingConfirmation,
          awaitingAdditionalCriteria:
            activeConversation.awaitingAdditionalCriteria,
          additionalCriteriaChecked:
            activeConversation.additionalCriteriaChecked,
        }),
      });
      const data = await readJson(response);

      if (!response.ok) {
        const failure = z
          .object({ error: z.string() })
          .safeParse(data);
        throw new Error(
          failure.success
            ? failure.data.error
            : "The chat request failed. Please try again.",
        );
      }

      const parsed = chatResponseSchema.safeParse(data);
      if (!parsed.success) {
        throw new Error("The chat server returned an unexpected response.");
      }

      const result = parsed.data;
      if (result.action === "submit") {
        if (!result.atsPayload) {
          throw new Error("The chat server did not return an ATS payload.");
        }
        const submissionResponse = await fetch(
          "/api/v1/erp/hr/requisitions",
          {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(result.atsPayload),
          },
        );
        const submissionData = await readJson(submissionResponse);
        if (!submissionResponse.ok) {
          const failure = z
            .object({ error: z.string() })
            .safeParse(submissionData);
          throw new Error(
            failure.success
              ? failure.data.error
              : "The hiring request could not be submitted.",
          );
        }

        const accepted = mockSubmissionSchema.safeParse(submissionData);
        if (!accepted.success) {
          throw new Error("The mock ATS returned an unexpected response.");
        }

        const assistantMessage: Message = {
          id: createId(),
          role: "assistant",
          content: `Submitted to the local mock ATS. Requisition ID: ${accepted.data.requisition_id}.`,
        };
        updateConversation(conversationId, (conversation) => ({
          ...conversation,
          updatedAt: Date.now(),
          messages: [...messages, assistantMessage],
          requisition: result.requisition,
          awaitingConfirmation: false,
          awaitingAdditionalCriteria: false,
          additionalCriteriaChecked: true,
          submittedRequisitionId: accepted.data.requisition_id,
        }));
      } else {
        const assistantMessage: Message = {
          id: createId(),
          role: "assistant",
          content: [
            result.fallbackNotice,
            result.reply ?? "I could not prepare a reply. Please try again.",
          ]
            .filter(Boolean)
            .join("\n\n"),
        };
        updateConversation(conversationId, (conversation) => ({
          ...conversation,
          updatedAt: Date.now(),
          messages: [...messages, assistantMessage],
          requisition: result.requisition,
          awaitingConfirmation: result.awaitingConfirmation,
          awaitingAdditionalCriteria: result.awaitingAdditionalCriteria,
          additionalCriteriaChecked: result.additionalCriteriaChecked,
          submittedRequisitionId: undefined,
        }));
      }
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "The message could not be sent. Please try again.",
      );
    } finally {
      setIsBusy(false);
    }
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submitMessage(draft);
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      event.currentTarget.form?.requestSubmit();
    }
  }

  const providerStatus = !providerStatusData
    ? providerStatusFailed
      ? "Provider status unavailable"
      : "Checking provider setup…"
    : providerStatusData.providers.length === 0
      ? "Provider setup required"
      : providerStatusData.ready
        ? `Ready: ${providerStatusData.catalogs
            .filter((catalog) => catalog.selectedModel)
            .map((catalog) => catalog.provider)
            .join(", ")}`
        : "Configured, but no compatible models are available";

  return (
    <>
    <main className="no-print flex min-h-screen bg-[#f7f7f4] text-[#202321]">
      {isHistoryOpen && (
        <button
          aria-label="Close conversation history"
          className="fixed inset-0 z-20 bg-black/30 lg:hidden"
          onClick={() => setIsHistoryOpen(false)}
          type="button"
        />
      )}

      <aside
        className={`${
          isHistoryOpen ? "fixed inset-y-0 left-0 z-30 flex" : "hidden lg:flex"
        } w-[280px] shrink-0 flex-col bg-[#171b19] px-4 py-5 text-[#f3f4ef]`}
      >
        <Link
          className="mb-9 flex items-center gap-3 px-2"
          href="/"
          aria-label="Aster home"
        >
          <span className="flex size-9 items-center justify-center rounded-xl bg-[#c4f06b] text-[#17200e]">
            <SparkIcon />
          </span>
          <span className="text-[17px] font-semibold tracking-[-0.04em]">
            aster
          </span>
        </Link>

        <button
          className="flex h-11 items-center gap-3 rounded-xl border border-white/10 bg-white/[0.06] px-3 text-left text-sm font-medium transition hover:bg-white/10 disabled:opacity-50"
          disabled={isBusy}
          onClick={startNewConversation}
          type="button"
        >
          <PlusIcon />
          New conversation
        </button>

        <div className="mb-3 mt-8 px-2 text-xs font-semibold uppercase tracking-[0.12em] text-white/45">
          History
        </div>
        <div className="min-h-0 flex-1 space-y-1 overflow-y-auto">
          {conversations.map((conversation) => (
            <div
              className={`group flex items-center gap-1 rounded-xl ${
                activeId === conversation.id
                  ? "bg-white/10"
                  : "hover:bg-white/[0.06]"
              }`}
              key={conversation.id}
            >
              <button
                className="min-w-0 flex-1 truncate px-3 py-2.5 text-left text-sm text-white/80"
                disabled={isBusy}
                onClick={() => selectConversation(conversation.id)}
                type="button"
              >
                {conversation.title}
              </button>
              <button
                aria-label={`Delete ${conversation.title}`}
                className="mr-2 rounded-md p-1 text-white/40 opacity-100 transition hover:bg-white/10 hover:text-white sm:opacity-0 sm:group-hover:opacity-100"
                disabled={isBusy}
                onClick={() => deleteConversation(conversation.id)}
                type="button"
              >
                <TrashIcon />
              </button>
            </div>
          ))}
        </div>

        <div className="mt-4 rounded-2xl border border-white/10 bg-white/[0.04] p-4">
          <div className="mb-2 flex items-center gap-2 text-xs font-semibold uppercase tracking-[0.12em] text-[#c4f06b]">
            <span className="size-1.5 rounded-full bg-[#c4f06b]" />
            AI provider
          </div>
          <p className="text-sm leading-6 text-white/65">{providerStatus}</p>
          {providerStatusData && providerStatusData.catalogs.length > 0 && (
            <details className="mt-3 border-t border-white/10 pt-3">
              <summary className="cursor-pointer text-xs font-medium text-white/75">
                Available models
              </summary>
              <p className="mt-2 text-xs leading-5 text-white/50">
                The app picks a model automatically; this list is informational.
              </p>
              <div className="mt-3 space-y-3">
                {providerStatusData.catalogs.map((catalog) => (
                  <div key={catalog.provider}>
                    <p className="text-xs font-semibold text-white/80">
                      {catalog.provider}
                    </p>
                    {catalog.selectedModel && (
                      <p className="mt-1 break-all text-xs text-[#c4f06b]">
                        Auto-selected: {catalog.selectedModel}
                      </p>
                    )}
                    {catalog.error && (
                      <p className="mt-1 text-xs text-[#f1bf83]">
                        Catalog check failed: {catalog.error}
                      </p>
                    )}
                    {catalog.catalogAvailable &&
                      !catalog.selectedModel &&
                      !catalog.error && (
                        <p className="mt-1 text-xs text-white/50">
                          Catalog reachable, but no compatible text model was found.
                        </p>
                      )}
                    {catalog.availableModels.length > 0 && (
                      <ul className="mt-1 max-h-32 space-y-1 overflow-y-auto text-xs text-white/55">
                        {catalog.availableModels.map((model) => (
                          <li className="break-all" key={model}>
                            {model}
                            {model === catalog.selectedModel
                              ? " (selected)"
                              : ""}
                          </li>
                        ))}
                      </ul>
                    )}
                    {catalog.cacheWarning && (
                      <p className="mt-1 text-xs text-[#f1bf83]">
                        {catalog.cacheWarning}
                      </p>
                    )}
                    {catalog.fromCache && (
                      <p className="mt-1 text-[10px] text-white/35">
                        Loaded from local cache
                      </p>
                    )}
                  </div>
                ))}
              </div>
            </details>
          )}
        </div>
      </aside>

      <section className="flex h-dvh min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-[72px] shrink-0 items-center justify-between border-b border-[#e7e8e3] px-4 sm:px-8">
          <div className="flex items-center gap-3 lg:hidden">
            <span className="flex size-8 items-center justify-center rounded-lg bg-[#c4f06b] text-[#17200e]">
              <SparkIcon />
            </span>
            <span className="font-semibold tracking-[-0.04em]">aster</span>
          </div>
          <div className="hidden text-sm font-medium text-[#686d68] lg:block">
            HR hiring assistant
          </div>
          <div className="flex items-center gap-2">
            <button
              className="rounded-full border border-[#e6e8df] bg-white px-3 py-1.5 text-xs font-medium text-[#626960] lg:hidden"
              onClick={() => setIsHistoryOpen(true)}
              type="button"
            >
              History
            </button>
            <div className="flex items-center gap-2 rounded-full border border-[#e6e8df] bg-white px-3 py-1.5 text-xs font-medium text-[#626960]">
              <span
                className={`size-1.5 rounded-full ${
                  providerStatusData?.ready
                    ? "bg-[#72a344]"
                    : "bg-[#e6a848]"
                }`}
              />
              <span className="hidden sm:inline">{providerStatus}</span>
              <span className="sm:hidden">
                {providerStatusData?.ready
                  ? "AI ready"
                  : "AI setup needed"}
              </span>
            </div>
          </div>
        </header>

        <div className="border-b border-[#e7e8e3] px-4 py-3 sm:px-8 2xl:hidden">
          <details className="group">
            <summary className="flex cursor-pointer list-none items-center justify-between gap-4">
              <span>
                <span className="block text-sm font-semibold text-[#29312a]">
                  Hiring request
                </span>
                <span className="mt-0.5 block text-xs text-[#81877f]">
                  {completedFieldCount} of {requisitionFields.length} details
                  collected
                </span>
              </span>
              <span className="flex items-center gap-3">
                <span
                  aria-hidden="true"
                  className="h-1.5 w-16 overflow-hidden rounded-full bg-[#e1e4dc]"
                >
                  <span
                    className="block h-full rounded-full bg-[#8eaa64] transition-[width] duration-500"
                    style={{
                      width: `${Math.round(
                        (completedFieldCount / requisitionFields.length) * 100,
                      )}%`,
                    }}
                  />
                </span>
                <ChevronDownIcon />
              </span>
            </summary>
            <div className="pt-4">
              <RequestOverview
                awaitingConfirmation={
                  activeConversation?.awaitingConfirmation ?? false
                }
                compact
                requisition={currentRequisition}
              />
            </div>
          </details>
        </div>

        <div className="mx-auto flex min-h-0 w-full max-w-[860px] flex-1 flex-col px-4 sm:px-8">
          <div
            className={`flex min-h-0 flex-1 flex-col overflow-y-auto py-4 sm:py-6 ${
              showWelcomeScreen ? "justify-start" : "justify-end"
            }`}
          >
            {showWelcomeScreen ? (
              <div className="mx-auto w-full max-w-[680px] py-2 sm:py-4">
                <div className="mb-4 flex flex-wrap items-center gap-2">
                  <span className="inline-flex items-center gap-2 rounded-full bg-[#eaf4d9] px-3 py-1.5 text-[11px] font-semibold uppercase tracking-[0.12em] text-[#49643a]">
                    <span className="size-1.5 rounded-full bg-[#82a84a]" />
                    Guided HR intake
                  </span>
                  <span className="text-xs text-[#81877f]">
                    3 simple steps · Review before submitting
                  </span>
                </div>

                <h1 className="max-w-[620px] text-3xl font-semibold leading-[1.08] tracking-[-0.055em] text-[#202622] sm:text-[44px]">
                  Let’s shape your next great hire.
                </h1>
                <p className="mt-3 max-w-[570px] text-sm leading-6 text-[#697168] sm:text-base sm:leading-7">
                  I’ll gather the role details, shape a clear brief, and wait
                  for your approval before submitting.
                </p>

                <div className="mt-5 rounded-[24px] border border-[#e2e6dd] bg-white p-4 sm:p-5">
                  <div className="flex items-start gap-3">
                    <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#f0f5e8] text-[#55713e]">
                      <SparkIcon />
                    </span>
                    <div className="pt-0.5">
                      <p className="text-sm font-semibold text-[#29312a]">
                        Start with the hiring area
                      </p>
                      <p className="mt-1 text-sm leading-5 text-[#81877f]">
                        Choose a team, or type your request below.
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {suggestedReplies.map((reply) => (
                      <button
                        className="min-h-11 rounded-xl border border-[#e2e6dd] bg-[#fbfcf9] px-3 py-2 text-sm font-medium text-[#3e4c38] transition-colors hover:border-[#9fb285] hover:bg-[#f2f7eb] disabled:cursor-not-allowed disabled:opacity-50"
                        disabled={isBusy || !historyReady}
                        key={reply}
                        onClick={() => void submitMessage(reply)}
                        type="button"
                      >
                        {reply}
                      </button>
                    ))}
                  </div>
                </div>

                <ol
                  aria-label="Hiring request steps"
                  className="mt-4 grid grid-cols-3 gap-1 sm:gap-2"
                >
                  {[
                    ["01", "Gather", "Role requirements"],
                    ["02", "Review", "Check every detail"],
                    ["03", "Confirm", "Submit to mock ATS"],
                  ].map(([number, title, description]) => (
                    <li
                      className="flex items-center gap-3 rounded-xl px-2 py-2"
                      key={number}
                    >
                      <span className="flex size-8 shrink-0 items-center justify-center rounded-full border border-[#e0e5da] text-xs font-semibold text-[#64705d]">
                        {number}
                      </span>
                      <span>
                        <span className="block text-xs font-semibold text-[#414a3d]">
                          {title}
                        </span>
                        <span className="mt-0.5 block text-xs text-[#8a9087]">
                          {description}
                        </span>
                      </span>
                    </li>
                  ))}
                </ol>
              </div>
            ) : (
              <div className="space-y-7 pb-6">
                {(activeConversation?.messages ?? []).map((message) => (
                  <div
                    className={`flex gap-3 ${
                      message.role === "user" ? "justify-end" : "justify-start"
                    }`}
                    key={message.id}
                  >
                    {message.role === "assistant" && (
                      <span className="mt-1 flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#eaf4d9] text-[#385326]">
                        <SparkIcon />
                      </span>
                    )}
                    <div
                      className={`max-w-[min(100%,650px)] whitespace-pre-wrap rounded-2xl px-4 py-3.5 text-[15px] leading-7 ${
                        message.role === "user"
                          ? "bg-[#202622] text-white"
                          : "border border-[#e8e9e4] bg-white text-[#343934]"
                      }`}
                    >
                      {message.content}
                    </div>
                    {message.role === "user" && (
                      <span className="mt-1 flex size-8 shrink-0 items-center justify-center rounded-xl bg-[#e7e9e4] text-xs font-semibold text-[#515750]">
                        You
                      </span>
                    )}
                  </div>
                ))}
                {isBusy && (
                  <div className="flex items-center gap-3 text-sm text-[#737970]">
                    <span className="flex size-8 items-center justify-center rounded-xl bg-[#eaf4d9] text-[#385326]">
                      <SparkIcon />
                    </span>
                    Checking the hiring details…
                  </div>
                )}
              </div>
            )}
            <div aria-hidden="true" ref={messagesEndRef} />
          </div>

          <div className="pb-5 pt-3 sm:pb-7">
            {(error || historyError) && (
              <div
                className="mb-3 flex items-start justify-between gap-4 rounded-xl border border-[#ead4b9] bg-[#fff9ef] px-4 py-3 text-sm text-[#76552f]"
                role="alert"
              >
                <p>{error || historyError}</p>
                <button
                  className="shrink-0 font-medium underline underline-offset-2"
                  onClick={() => {
                    setError("");
                    setHistoryError("");
                  }}
                  type="button"
                >
                  Dismiss
                </button>
              </div>
            )}
            {canPrintSummary && (
              <button
                className="mb-3 rounded-xl border border-[#dfe2da] bg-white px-4 py-2.5 text-sm font-medium text-[#374234] transition hover:bg-[#f4f6f0]"
                onClick={() => window.print()}
                type="button"
              >
                Print / Save PDF
              </button>
            )}
            {!showWelcomeScreen && suggestedReplies.length > 0 && (
              <div aria-label="Suggested replies" className="mb-3">
                <p className="mb-2 px-1 text-xs font-medium text-[#81877f]">
                  Quick replies
                </p>
                <div className="flex flex-wrap gap-2">
                  {suggestedReplies.map((reply) => (
                    <button
                      className="rounded-full border border-[#dfe2da] bg-white px-3.5 py-2 text-sm text-[#4c5946] transition hover:border-[#aab99a] hover:bg-[#f4f7ef] disabled:opacity-50"
                      disabled={isBusy || !historyReady}
                      key={reply}
                      onClick={() => void submitMessage(reply)}
                      type="button"
                    >
                      {reply}
                    </button>
                  ))}
                </div>
              </div>
            )}
            <form
              className="rounded-[22px] border border-[#dfe2da] bg-white p-2 shadow-[0_8px_32px_rgba(33,40,31,0.07)] focus-within:border-[#aab99a]"
              onSubmit={handleSubmit}
            >
              <label className="sr-only" htmlFor="chat-message">
                Message Aster
              </label>
              <textarea
                className="max-h-40 min-h-12 w-full resize-y bg-transparent px-3 py-3 text-[15px] leading-6 text-[#242924] outline-none placeholder:text-[#9a9f98]"
                id="chat-message"
                maxLength={4_000}
                onChange={(event) => setDraft(event.target.value)}
                onKeyDown={handleKeyDown}
                placeholder="Tell me about the role you need to hire…"
                value={draft}
              />
              <div className="flex items-center justify-between px-1 pb-1">
                <span className="px-2 text-xs text-[#8b9089]">
                  Shift + Enter for a new line
                </span>
                <button
                  aria-label="Send message"
                  className="flex size-10 items-center justify-center rounded-xl bg-[#202622] text-white transition hover:bg-[#39443a] disabled:cursor-not-allowed disabled:bg-[#dfe2da] disabled:text-[#939990]"
                  disabled={!draft.trim() || isBusy || !historyReady}
                  type="submit"
                >
                  {isBusy ? (
                    <span className="size-4 animate-spin rounded-full border-2 border-current border-t-transparent" />
                  ) : (
                    <SendIcon />
                  )}
                </button>
              </div>
            </form>
            <p className="mt-3 text-center text-xs leading-5 text-[#92978f]">
              Review the request before submission. Messages are sent to the
              configured AI provider; hiring requests are submitted to a local
              mock ATS.
            </p>
          </div>
        </div>
      </section>

      <aside className="hidden w-[320px] shrink-0 border-l border-[#e7e8e3] bg-[#fbfbf9] px-5 py-7 2xl:flex 2xl:flex-col">
        <div className="mb-6">
          <p className="text-[11px] font-semibold uppercase tracking-[0.14em] text-[#858b81]">
            Workspace
          </p>
          <h2 className="mt-2 text-lg font-semibold tracking-[-0.03em] text-[#29312a]">
            Hiring request
          </h2>
          <p className="mt-1 text-sm leading-5 text-[#81877f]">
            Your details stay with this conversation.
          </p>
        </div>
        <RequestOverview
          awaitingConfirmation={
            activeConversation?.awaitingConfirmation ?? false
          }
          requisition={currentRequisition}
        />
      </aside>
    </main>
    {canPrintSummary && printableRequisition && (
      <section aria-label="Printable hiring summary" className="printable-summary">
        <h1>HR Hiring Requirements</h1>
        <p className="print-date">
          Prepared {new Date().toLocaleDateString()}
        </p>
        {activeConversation?.submittedRequisitionId && (
          <p>
            <strong>Requisition ID:</strong>{" "}
            {activeConversation.submittedRequisitionId}
          </p>
        )}
        <dl>
          <div>
            <dt>Role</dt>
            <dd>{printableRequisition.role}</dd>
          </div>
          <div>
            <dt>Hiring area</dt>
            <dd>{printableRequisition.domain}</dd>
          </div>
          <div>
            <dt>Experience</dt>
            <dd>{printableRequisition.experience_years}</dd>
          </div>
          <div>
            <dt>Qualification</dt>
            <dd>{printableRequisition.qualification}</dd>
          </div>
          <div>
            <dt>Eligibility</dt>
            <dd>{printableRequisition.eligibility_criteria}</dd>
          </div>
          <div>
            <dt>Shift</dt>
            <dd>{printableRequisition.shift}</dd>
          </div>
          <div>
            <dt>Location</dt>
            <dd>{printableRequisition.location}</dd>
          </div>
          <div>
            <dt>Salary band</dt>
            <dd>{printableRequisition.salary_band}</dd>
          </div>
          <div>
            <dt>Joining timeline</dt>
            <dd>{printableRequisition.joining_timeline}</dd>
          </div>
        </dl>
        {printableRequisition.additional_criteria.length > 0 && (
          <div className="print-additional">
            <h2>Other requirements</h2>
            <ul>
              {printableRequisition.additional_criteria.map((criterion) => (
                <li key={criterion}>{criterion}</li>
              ))}
            </ul>
          </div>
        )}
        <p className="print-note">
          The local mock ATS receives only role, domain, experience_years,
          qualification, location, and joining_timeline. Eligibility, shift,
          salary, and other requirements are included in this saved summary.
        </p>
      </section>
    )}
    </>
  );
}

function SparkIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="19"
      viewBox="0 0 24 24"
      width="19"
    >
      <path
        d="M12 2.8 14.2 9.8 21.2 12l-7 2.2-2.2 7-2.2-7-7-2.2 7-2.2L12 2.8Z"
        fill="currentColor"
      />
      <path
        d="m19 2 .8 2.2L22 5l-2.2.8L19 8l-.8-2.2L16 5l2.2-.8L19 2Z"
        fill="currentColor"
      />
    </svg>
  );
}

function PlusIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="18"
      viewBox="0 0 24 24"
      width="18"
    >
      <path
        d="M12 5v14M5 12h14"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.8"
      />
    </svg>
  );
}

function SendIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="19"
      viewBox="0 0 24 24"
      width="19"
    >
      <path
        d="m5 12 14-7-4.5 14-2.6-5.7L5 12Z"
        stroke="currentColor"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
      <path
        d="m11.9 13.3 3.8-3.8"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.7"
      />
    </svg>
  );
}

function TrashIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="16"
      viewBox="0 0 24 24"
      width="16"
    >
      <path
        d="M4 7h16M10 11v6m4-6v6M6 7l1 14h10l1-14M9 7V4h6v3"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.6"
      />
    </svg>
  );
}

function CheckIcon() {
  return (
    <svg
      aria-hidden="true"
      fill="none"
      height="14"
      viewBox="0 0 16 16"
      width="14"
    >
      <path
        d="m3.5 8.2 2.8 2.7 6.2-6"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.7"
      />
    </svg>
  );
}

function ChevronDownIcon() {
  return (
    <svg
      aria-hidden="true"
      className="size-4 shrink-0 text-[#858b81] transition-transform group-open:rotate-180"
      fill="none"
      viewBox="0 0 20 20"
    >
      <path
        d="m5 7.5 5 5 5-5"
        stroke="currentColor"
        strokeLinecap="round"
        strokeLinejoin="round"
        strokeWidth="1.5"
      />
    </svg>
  );
}
