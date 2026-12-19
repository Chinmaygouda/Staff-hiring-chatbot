import { createHash } from "node:crypto";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { createGoogle } from "@ai-sdk/google";
import { createGroq } from "@ai-sdk/groq";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { generateText, Output } from "ai";
import type { LanguageModel } from "ai";
import { z } from "zod";
import {
  requisitionUpdatesSchema,
  type RequisitionUpdates,
} from "@/lib/hr/requisition";

export const providerOrder = ["groq", "gemini", "nvidia"] as const;
export type ProviderId = (typeof providerOrder)[number];

type ProviderSpec = {
  id: ProviderId;
  label: string;
  keyFingerprint: string;
  listModels: () => Promise<string[]>;
  model: (modelId: string) => LanguageModel;
};

type ProviderFailure = {
  provider: string;
  reason: string;
};

const persistedCatalogSchema = z.object({
  version: z.literal(1),
  providers: z.record(
    z.string(),
    z.object({
      keyFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
      modelIds: z.array(z.string()),
      checkedAt: z.string(),
    }),
  ),
});

const defaultCatalogCachePath = join(
  process.cwd(),
  ".cache",
  "provider-model-catalog.json",
);
const catalogTimeoutMs = 6_000;

export type ProviderModelCatalog = {
  provider: string;
  catalogAvailable: boolean;
  availableModels: string[];
  selectedModel: string | null;
  fromCache: boolean;
  error?: string;
  cacheWarning?: string;
};

const inFlightCatalogLoads = new Map<
  string,
  Promise<ProviderModelCatalog[]>
>();

const openAIModelsSchema = z.object({
  data: z.array(z.object({ id: z.string() })),
});

const googleModelsSchema = z.object({
  models: z.array(
    z.object({
      name: z.string(),
      supportedGenerationMethods: z.array(z.string()).optional(),
    }),
  ),
  nextPageToken: z.string().optional(),
});

export class NoProvidersConfiguredError extends Error {
  constructor() {
    super(
      "No AI provider is configured. Add GROQ_API_KEY, GEMINI_API_KEY, or NVIDIA_API_KEY to .env.local or .env and restart the app.",
    );
    this.name = "NoProvidersConfiguredError";
  }
}

export class AllProvidersFailedError extends Error {
  readonly failures: ProviderFailure[];

  constructor(failures: ProviderFailure[]) {
    const details = failures
      .map((failure) => `${failure.provider}: ${failure.reason}`)
      .join("; ");
    super(
      details
        ? `All configured AI providers failed. ${details}`
        : "All configured AI providers failed. Please try again later.",
    );
    this.name = "AllProvidersFailedError";
    this.failures = failures;
  }
}

function isRetryableError(error: unknown): boolean {
  const status = getStatusCode(error);
  if (status !== undefined) {
    return status === 408 || status === 429 || status >= 500;
  }
  return !(
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  );
}

function getStatusCode(error: unknown): number | undefined {
  if (!error || typeof error !== "object") return undefined;
  const candidate = error as { statusCode?: unknown; status?: unknown };
  if (typeof candidate.statusCode === "number") return candidate.statusCode;
  if (typeof candidate.status === "number") return candidate.status;
  return undefined;
}

function describeFailure(error: unknown): string {
  const status = getStatusCode(error);
  if (status === 401 || status === 403) return "the API key was rejected";
  if (status === 429) return "the rate limit was reached";
  if (status && status >= 500) return "the provider service is unavailable";
  if (status === 404) return "the model or API endpoint was not found";
  if (
    error instanceof Error &&
    (error.name === "AbortError" || error.name === "TimeoutError")
  ) {
    return "the request timed out";
  }
  return "the request could not be completed";
}

function fingerprintKey(apiKey: string): string {
  return createHash("sha256").update(apiKey).digest("hex");
}

function createSpecs(): ProviderSpec[] {
  const specs: ProviderSpec[] = [];
  const groqKey = process.env.GROQ_API_KEY?.trim();
  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  const nvidiaKey = process.env.NVIDIA_API_KEY?.trim();

  if (groqKey) {
    const groq = createGroq({ apiKey: groqKey });
    specs.push({
      id: "groq",
      label: "Groq",
      keyFingerprint: fingerprintKey(groqKey),
      listModels: () => listOpenAICompatibleModels("groq", groqKey),
      model: (modelId) => groq(modelId),
    });
  }

  if (geminiKey) {
    const google = createGoogle({ apiKey: geminiKey });
    specs.push({
      id: "gemini",
      label: "Gemini",
      keyFingerprint: fingerprintKey(geminiKey),
      listModels: () => listGoogleModels(geminiKey),
      model: (modelId) => google(modelId),
    });
  }

  if (nvidiaKey) {
    const nvidia = createOpenAICompatible({
      name: "nvidia",
      baseURL: "https://integrate.api.nvidia.com/v1",
      apiKey: nvidiaKey,
      supportsStructuredOutputs: true,
    });
    specs.push({
      id: "nvidia",
      label: "NVIDIA",
      keyFingerprint: fingerprintKey(nvidiaKey),
      listModels: () => listOpenAICompatibleModels("nvidia", nvidiaKey),
      model: (modelId) => nvidia.chatModel(modelId),
    });
  }

  const priority = new Map<ProviderId, number>(
    providerOrder.map((id, index) => [id, index]),
  );
  return specs.sort(
    (left, right) =>
      (priority.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
      (priority.get(right.id) ?? Number.MAX_SAFE_INTEGER),
  );
}

async function fetchCatalog(
  providerId: ProviderId,
  url: string,
  apiKey: string,
): Promise<unknown> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), catalogTimeoutMs);
  try {
    const response = await fetch(url, {
      headers: {
        ...(providerId === "gemini"
          ? { "x-goog-api-key": apiKey }
          : { Authorization: `Bearer ${apiKey}` }),
      },
      cache: "no-store",
      signal: controller.signal,
    });
    if (!response.ok) {
      throw Object.assign(new Error("Provider model catalog request failed."), {
        statusCode: response.status,
      });
    }
    return await response.json();
  } finally {
    clearTimeout(timeout);
  }
}

async function listOpenAICompatibleModels(
  providerId: "groq" | "nvidia",
  apiKey: string,
): Promise<string[]> {
  const endpoint =
    providerId === "groq"
      ? "https://api.groq.com/openai/v1/models"
      : "https://integrate.api.nvidia.com/v1/models";
  const response = await fetchCatalog(providerId, endpoint, apiKey);
  const parsed = openAIModelsSchema.safeParse(response);
  if (!parsed.success) {
    throw new Error("Provider returned an unsupported model catalog.");
  }
  return parsed.data.data.map((model) => model.id);
}

async function listGoogleModels(apiKey: string): Promise<string[]> {
  const allModels: string[] = [];
  let pageToken: string | undefined;

  for (let page = 0; page < 5; page += 1) {
    const url = new URL("https://generativelanguage.googleapis.com/v1beta/models");
    url.searchParams.set("pageSize", "100");
    if (pageToken) url.searchParams.set("pageToken", pageToken);

    const response = await fetchCatalog("gemini", url.toString(), apiKey);
    const parsed = googleModelsSchema.safeParse(response);
    if (!parsed.success) {
      throw new Error("Gemini returned an unsupported model catalog.");
    }

    allModels.push(
      ...parsed.data.models
        .filter((model) =>
          model.supportedGenerationMethods?.includes("generateContent"),
        )
        .map((model) => model.name.replace(/^models\//, "")),
    );
    pageToken = parsed.data.nextPageToken;
    if (!pageToken) break;
  }

  return allModels;
}

function isTextGenerationModel(modelId: string): boolean {
  return !/(embed|embedding|whisper|transcri|text-to-speech|tts|rerank|moderation|guard)/i.test(
    modelId,
  );
}

const preferredModelIds: Partial<Record<ProviderId, readonly string[]>> = {
  groq: [
    "openai/gpt-oss-20b",
    "openai/gpt-oss-120b",
    "qwen/qwen3.8-27b",
  ],
  gemini: [
    "gemini-flash-latest",
    "gemini-3.8-flash",
    "gemini-3.6-flash",
    "gemini-3.5-flash-lite",
  ],
};

export function selectModelId(
  providerId: ProviderId,
  modelIds: string[],
): string | undefined {
  const candidates = [...new Set(modelIds)].filter(isTextGenerationModel);
  const preferred = preferredModelIds[providerId];
  if (preferred) {
    return preferred.find((modelId) => candidates.includes(modelId));
  }

  const score = (modelId: string): number => {
    const id = modelId.toLowerCase();
    let value = 0;
    if (/flash|instant|fast/.test(id)) value += 30;
    if (/instruct|chat|versatile/.test(id)) value += 20;
    if (/pro/.test(id)) value += 8;
    if (/preview|experimental|reasoning/.test(id)) value -= 4;
    if (providerId === "groq" && /llama/.test(id)) value += 2;
    return value;
  };

  return candidates.sort(
    (left, right) => score(right) - score(left) || left.localeCompare(right),
  )[0];
}

function getErrorCode(error: unknown): string | undefined {
  if (!error || typeof error !== "object") return undefined;
  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : undefined;
}

async function readPersistedCatalog(
  cacheFilePath: string,
): Promise<z.infer<typeof persistedCatalogSchema>> {
  try {
    const raw = await readFile(cacheFilePath, "utf8");
    const parsed = persistedCatalogSchema.safeParse(JSON.parse(raw));
    if (!parsed.success) {
      throw new Error("Provider model cache has an unsupported format.");
    }
    return parsed.data;
  } catch (error) {
    if (getErrorCode(error) === "ENOENT") {
      return { version: 1, providers: {} };
    }

    console.warn("Provider model cache could not be read; refreshing catalogs.", {
      error: error instanceof Error ? error.name : "UnknownError",
    });
    return { version: 1, providers: {} };
  }
}

async function writePersistedCatalog(
  cacheFilePath: string,
  catalog: z.infer<typeof persistedCatalogSchema>,
): Promise<string | undefined> {
  const temporaryPath = `${cacheFilePath}.${process.pid}.${Date.now()}.tmp`;
  try {
    await mkdir(dirname(cacheFilePath), { recursive: true });
    await writeFile(temporaryPath, JSON.stringify(catalog, null, 2), {
      encoding: "utf8",
      mode: 0o600,
    });
    await rename(temporaryPath, cacheFilePath);
    return undefined;
  } catch (error) {
    try {
      await rm(temporaryPath, { force: true });
    } catch (cleanupError) {
      console.warn("Temporary provider cache file could not be removed.", {
        error:
          cleanupError instanceof Error
            ? cleanupError.name
            : "UnknownError",
      });
    }

    console.error("Provider model catalog cache could not be saved.", {
      error: error instanceof Error ? error.name : "UnknownError",
    });
    return "Model catalogs could not be saved; they may be checked again after restart.";
  }
}

async function discoverProviderModelCatalogs(
  specs: ProviderSpec[],
  cacheFilePath: string,
): Promise<ProviderModelCatalog[]> {
  const persisted = await readPersistedCatalog(cacheFilePath);
  const updatedProviders = { ...persisted.providers };
  let hasUpdates = false;

  const catalogs = await Promise.all(
    specs.map(async (spec): Promise<ProviderModelCatalog> => {
      const cached = persisted.providers[spec.id];
      if (cached?.keyFingerprint === spec.keyFingerprint) {
        return {
          provider: spec.label,
          catalogAvailable: true,
          availableModels: cached.modelIds,
          selectedModel: selectModelId(spec.id, cached.modelIds) ?? null,
          fromCache: true,
        };
      }

      delete updatedProviders[spec.id];
      hasUpdates = true;

      try {
        const modelIds = [
          ...new Set(await listModelsWithRetry(spec)),
        ].filter(isTextGenerationModel);
        updatedProviders[spec.id] = {
          keyFingerprint: spec.keyFingerprint,
          modelIds,
          checkedAt: new Date().toISOString(),
        };
        return {
          provider: spec.label,
          catalogAvailable: true,
          availableModels: modelIds,
          selectedModel: selectModelId(spec.id, modelIds) ?? null,
          fromCache: false,
        };
      } catch (error) {
        return {
          provider: spec.label,
          catalogAvailable: false,
          availableModels: [],
          selectedModel: null,
          fromCache: false,
          error: describeFailure(error),
        };
      }
    }),
  );

  if (hasUpdates) {
    const cacheWarning = await writePersistedCatalog(cacheFilePath, {
      version: 1,
      providers: updatedProviders,
    });
    if (cacheWarning) {
      return catalogs.map((catalog) => ({ ...catalog, cacheWarning }));
    }
  }

  return catalogs;
}

export function getProviderModelCatalogs(options?: {
  cacheFilePath?: string;
}): Promise<ProviderModelCatalog[]> {
  const specs = createSpecs();
  if (specs.length === 0) return Promise.resolve([]);

  const cacheFilePath = options?.cacheFilePath ?? defaultCatalogCachePath;
  const keySignature = specs
    .map((spec) => `${spec.id}:${spec.keyFingerprint}`)
    .join("|");
  const inFlightKey = `${cacheFilePath}|${keySignature}`;
  const inFlight = inFlightCatalogLoads.get(inFlightKey);
  if (inFlight) return inFlight;

  const pending = discoverProviderModelCatalogs(specs, cacheFilePath);
  inFlightCatalogLoads.set(inFlightKey, pending);
  void pending.then(
    () => inFlightCatalogLoads.delete(inFlightKey),
    () => inFlightCatalogLoads.delete(inFlightKey),
  );
  return pending;
}

async function listModelsWithRetry(spec: ProviderSpec): Promise<string[]> {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      return await spec.listModels();
    } catch (error) {
      if (attempt === 0 && isRetryableError(error)) {
        await new Promise((resolve) => setTimeout(resolve, 300));
        continue;
      }
      throw error;
    }
  }
  return [];
}

export async function generateWithProviderFallback(
  prompt: string,
  options?: { cacheFilePath?: string },
): Promise<{
  output: RequisitionUpdates;
  provider: string;
  model: string;
  fallbackNotice?: string;
}> {
  const specs = createSpecs();
  if (specs.length === 0) throw new NoProvidersConfiguredError();

  const catalogs = await getProviderModelCatalogs(options);
  const catalogByProvider = new Map(
    catalogs.map((catalog) => [catalog.provider, catalog]),
  );
  const failures: ProviderFailure[] = [];

  for (const spec of specs) {
    const catalog = catalogByProvider.get(spec.label);
    if (!catalog?.catalogAvailable) {
      failures.push({
        provider: spec.label,
        reason: catalog?.error ?? "the model catalog is unavailable",
      });
      console.warn("AI model discovery failed", {
        provider: spec.id,
      });
      continue;
    }

    const modelId = catalog.selectedModel;
    if (!modelId) {
      failures.push({
        provider: spec.label,
        reason: "no compatible text model was found",
      });
      continue;
    }

    for (let attempt = 0; attempt < 2; attempt += 1) {
      try {
        const { output } = await generateText({
          model: spec.model(modelId),
          output: Output.object({ schema: requisitionUpdatesSchema }),
          prompt,
          temperature: 0,
          maxOutputTokens: 512,
          maxRetries: 0,
          abortSignal: AbortSignal.timeout(12_000),
        });
        return {
          output,
          provider: spec.label,
          model: modelId,
          fallbackNotice:
            failures.length > 0
              ? `${spec.label} handled this message after ${[
                  ...new Set(failures.map((failure) => failure.provider)),
                ].join(", ")} could not be used.`
              : undefined,
        };
      } catch (error) {
        if (attempt === 0 && isRetryableError(error)) {
          await new Promise((resolve) => setTimeout(resolve, 300));
          continue;
        }
        failures.push({ provider: spec.label, reason: describeFailure(error) });
        console.warn("AI provider request failed", {
          provider: spec.id,
          model: modelId,
          statusCode: getStatusCode(error),
        });
        break;
      }
    }
  }

  throw new AllProvidersFailedError(failures);
}

export function getConfiguredProviders(): string[] {
  return createSpecs().map((spec) => spec.label);
}
