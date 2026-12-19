import { beforeEach, describe, expect, it, vi } from "vitest";
import { emptyRequisition } from "./requisition";

const { generateWithProviderFallback } = vi.hoisted(() => ({
  generateWithProviderFallback: vi.fn(),
}));

vi.mock("@/lib/ai/providers", () => ({
  generateWithProviderFallback,
}));

import { processHRMessage } from "./conversation";

beforeEach(() => {
  generateWithProviderFallback.mockReset();
});

describe("HR conversation control", () => {
  it("cancels without calling an AI provider", async () => {
    const result = await processHRMessage({
      messages: [{ role: "user", content: "cancel" }],
      requisition: emptyRequisition(),
      awaitingConfirmation: false,
    });

    expect(result.action).toBe("cancel");
    expect(generateWithProviderFallback).not.toHaveBeenCalled();
  });

  it("submits only after explicit confirmation of a complete request", async () => {
    const requisition = {
      role: "HR" as const,
      domain: "Marketing" as const,
      experience_years: "2-4 years",
      qualification: "MBA",
      eligibility_criteria: "Eligible candidates",
      shift: "Day",
      location: "Mangaluru",
      salary_band: "5-7 LPA",
      joining_timeline: "Immediate",
      additional_criteria: ["Weekend event support"],
    };

    const result = await processHRMessage({
      messages: [{ role: "user", content: "yes" }],
      requisition,
      awaitingConfirmation: true,
    });

    expect(result.action).toBe("submit");
    expect(result.requisition).toEqual(requisition);
    expect(result.atsPayload).toEqual({
      role: "HR",
      domain: "Marketing",
      experience_years: "2-4 years",
      qualification: "MBA",
      location: "Mangaluru",
      joining_timeline: "Immediate",
    });
    expect(generateWithProviderFallback).not.toHaveBeenCalled();
  });

  it("asks the next required question after extracting a field", async () => {
    generateWithProviderFallback.mockResolvedValue({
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
      provider: "Groq",
      model: "test-model",
    });

    const result = await processHRMessage({
      messages: [{ role: "user", content: "Marketing" }],
      requisition: emptyRequisition(),
      awaitingConfirmation: false,
    });

    expect(result.requisition.domain).toBe("Marketing");
    expect(result.reply).toContain("experience range");
  });

  it("asks about extra requirements before showing the final summary", async () => {
    generateWithProviderFallback.mockResolvedValue({
      output: {
        domain: "Marketing",
        experience_years: "2-4 years",
        qualification: "MBA",
        eligibility_criteria: "Meets campus criteria",
        shift: "Day shift",
        location: "Mangaluru",
        salary_band: "5-7 LPA",
        joining_timeline: "Immediate",
        additional_criteria: ["Comfortable with weekend events"],
      },
      provider: "Groq",
      model: "test-model",
    });

    const result = await processHRMessage({
      messages: [{ role: "user", content: "Hire for marketing, 2-4 years..." }],
      requisition: emptyRequisition(),
      awaitingConfirmation: false,
    });

    expect(result.awaitingAdditionalCriteria).toBe(true);
    expect(result.awaitingConfirmation).toBe(false);
    expect(result.reply).toContain("Any other requirements");
    expect(result.requisition.additional_criteria).toEqual([
      "Comfortable with weekend events",
    ]);
  });

  it("summarizes extra requirements and submits only the ATS fields", async () => {
    const requisition = {
      role: "HR" as const,
      domain: "Marketing" as const,
      experience_years: "2-4 years",
      qualification: "MBA",
      eligibility_criteria: "Meets campus criteria",
      shift: "Day shift",
      location: "Mangaluru",
      salary_band: "5-7 LPA",
      joining_timeline: "Immediate",
      additional_criteria: ["Comfortable with weekend events"],
    };

    generateWithProviderFallback.mockResolvedValue({
      output: {
        domain: null,
        experience_years: null,
        qualification: null,
        eligibility_criteria: null,
        shift: null,
        location: null,
        salary_band: null,
        joining_timeline: null,
        additional_criteria: ["Comfortable with weekend events"],
      },
      provider: "Groq",
      model: "test-model",
    });

    const summary = await processHRMessage({
      messages: [{ role: "user", content: "Comfortable with weekend events" }],
      requisition,
      awaitingConfirmation: false,
      awaitingAdditionalCriteria: true,
    });

    expect(summary.awaitingConfirmation).toBe(true);
    expect(summary.reply).toContain("Comfortable with weekend events");
    expect(summary.reply).toContain("only these documented fields");

    const submission = await processHRMessage({
      messages: [{ role: "user", content: "yes" }],
      requisition: summary.requisition,
      awaitingConfirmation: true,
      additionalCriteriaChecked: true,
    });

    expect(submission.action).toBe("submit");
    expect(submission.atsPayload).toEqual({
      role: "HR",
      domain: "Marketing",
      experience_years: "2-4 years",
      qualification: "MBA",
      location: "Mangaluru",
      joining_timeline: "Immediate",
    });
  });

  it("accepts no extra requirements without making an AI call", async () => {
    const requisition = {
      role: "HR" as const,
      domain: "Marketing" as const,
      experience_years: "2-4 years",
      qualification: "MBA",
      eligibility_criteria: "Meets campus criteria",
      shift: "Day shift",
      location: "Mangaluru",
      salary_band: "5-7 LPA",
      joining_timeline: "Immediate",
      additional_criteria: [],
    };

    const result = await processHRMessage({
      messages: [{ role: "user", content: "No additional criteria" }],
      requisition,
      awaitingConfirmation: false,
      awaitingAdditionalCriteria: true,
    });

    expect(result.awaitingConfirmation).toBe(true);
    expect(result.additionalCriteriaChecked).toBe(true);
    expect(generateWithProviderFallback).not.toHaveBeenCalled();
  });
});
