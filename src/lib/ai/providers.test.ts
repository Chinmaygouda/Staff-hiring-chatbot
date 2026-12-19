import { afterEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import { readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { mockedGenerateText } = vi.hoisted(() => ({
  mockedGenerateText: vi.fn(),
}));

vi.mock("ai", async (importOriginal) => {
  const actual = await importOriginal<typeof import("ai")>();
  return { ...actual, generateText: mockedGenerateText };
});

import {
  generateWithProviderFallback,
  getProviderModelCatalogs,
  NoProvidersConfiguredError,
  providerOrder,
  selectModelId,
} from "./providers";

const cacheFiles: string[] = [];

function createCacheFilePath(): string {
  const filePath = join(tmpdir(), `aster-provider-cache-${randomUUID()}.json`);
  cacheFiles.push(filePath);
  return filePath;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  mockedGenerateText.mockReset();
  for (const filePath of cacheFiles.splice(0)) {
    rmSync(filePath, { force: true });
  }
});

describe("automatic provider/model selection", () => {
  it("uses the agreed provider priority", () => {
    expect(providerOrder).toEqual(["groq", "gemini", "nvidia"]);
  });

  it("chooses a Groq model with structured-output support", () => {
    expect(
      selectModelId("groq", [
        "text-embedding-model",
        "whisper-transcription",
        "allam-2-7b",
        "openai/gpt-oss-120b",
        "openai/gpt-oss-20b",
        "llama-3.1-8b-instant",
      ]),
    ).toBe("openai/gpt-oss-20b");
    expect(selectModelId("groq", ["allam-2-7b"])).toBeUndefined();
  });

  it("prefers Gemini's current Flash alias over deprecated model IDs", () => {
    expect(
      selectModelId("gemini", [
        "gemini-2.5-flash",
        "gemini-3.8-flash",
        "gemini-flash-latest",
      ]),
    ).toBe("gemini-flash-latest");
    expect(selectModelId("gemini", ["gemini-2.5-flash"])).toBeUndefined();
    expect(
      selectModelId("gemini", ["gemini-2.5-flash", "gemini-3.8-flash"]),
    ).toBe("gemini-3.8-flash");
  });

  it("reports missing provider configuration instead of pretending chat is available", async () => {
    vi.stubEnv("GROQ_API_KEY", "");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("NVIDIA_API_KEY", "");

    await expect(generateWithProviderFallback("extract fields")).rejects.toBeInstanceOf(
      NoProvidersConfiguredError,
    );
  });

  it("persists catalogs per key and refreshes only when that key changes", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-groq-key");
    vi.stubEnv("GEMINI_API_KEY", "");
    vi.stubEnv("NVIDIA_API_KEY", "");

    const mockedFetch = vi.fn(async () =>
      new Response(
        JSON.stringify({
          data: [
            { id: "openai/gpt-oss-20b" },
            { id: "whisper-transcription" },
          ],
        }),
        { status: 200, headers: { "Content-Type": "application/json" } },
      ),
    );
    vi.stubGlobal("fetch", mockedFetch);
    const cacheFilePath = createCacheFilePath();

    const firstCheck = await getProviderModelCatalogs({ cacheFilePath });
    expect(firstCheck[0]).toMatchObject({
      catalogAvailable: true,
      availableModels: ["openai/gpt-oss-20b"],
      selectedModel: "openai/gpt-oss-20b",
      fromCache: false,
    });
    expect(mockedFetch).toHaveBeenCalledTimes(1);
    expect(readFileSync(cacheFilePath, "utf8")).not.toContain("test-groq-key");

    const secondCheck = await getProviderModelCatalogs({ cacheFilePath });
    expect(secondCheck[0].fromCache).toBe(true);
    expect(mockedFetch).toHaveBeenCalledTimes(1);

    vi.stubEnv("GROQ_API_KEY", "changed-groq-key");
    const changedKeyCheck = await getProviderModelCatalogs({ cacheFilePath });
    expect(changedKeyCheck[0].fromCache).toBe(false);
    expect(mockedFetch).toHaveBeenCalledTimes(2);
    expect(readFileSync(cacheFilePath, "utf8")).not.toContain("changed-groq-key");
  });

  it("discovers available models and falls back from Groq to Gemini", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-groq-key");
    vi.stubEnv("GEMINI_API_KEY", "test-gemini-key");
    vi.stubEnv("NVIDIA_API_KEY", "");

    vi.stubGlobal(
      "fetch",
      vi.fn(async (input: RequestInfo | URL) => {
        const url = input.toString();
        const body = url.includes("groq.com")
          ? {
              data: [
                { id: "allam-2-7b" },
                { id: "openai/gpt-oss-20b" },
              ],
            }
          : {
              models: [
                {
                  name: "models/gemini-2.5-flash",
                  supportedGenerationMethods: ["generateContent"],
                },
                {
                  name: "models/gemini-flash-latest",
                  supportedGenerationMethods: ["generateContent"],
                },
              ],
            };
        return new Response(JSON.stringify(body), {
          status: 200,
          headers: { "Content-Type": "application/json" },
        });
      }),
    );

    mockedGenerateText
      .mockRejectedValueOnce(new Error("temporary provider failure"))
      .mockRejectedValueOnce(new Error("temporary provider failure"))
      .mockResolvedValueOnce({
        output: {
          domain: "Marketing",
          experience_years: null,
          qualification: null,
          eligibility_criteria: null,
          shift: null,
          location: null,
          salary_band: null,
          joining_timeline: null,
          additional_criteria: null,
        },
      });

    const result = await generateWithProviderFallback(
      "extract current-turn details",
      { cacheFilePath: createCacheFilePath() },
    );

    expect(result.provider).toBe("Gemini");
    expect(result.model).toBe("gemini-flash-latest");
    expect(result.fallbackNotice).toContain("Groq");
    expect(mockedGenerateText).toHaveBeenCalledTimes(3);
  });
});
