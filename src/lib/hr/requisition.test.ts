import { describe, expect, it } from "vitest";
import {
  emptyRequisition,
  formatRequisitionSummary,
  getSuggestedReplies,
  getNextMissingQuestion,
  isCancellation,
  isConfirmation,
  mergeRequisitionUpdates,
  atsSubmissionSchema,
  requisitionDraftSchema,
  requisitionSchema,
  toATSPayload,
  toCompleteRequisition,
} from "./requisition";

const completeRequisition = {
  role: "HR" as const,
  domain: "Marketing" as const,
  experience_years: "2-4 years",
  qualification: "MBA/BBA",
  eligibility_criteria: "Meets campus eligibility criteria",
  shift: "Day shift",
  location: "Mangaluru Campus",
  salary_band: "5-7 LPA",
  joining_timeline: "Immediate",
  additional_criteria: ["Comfortable with weekend events"],
};

describe("HR requisition validation", () => {
  it("accepts a complete request and rejects an unsupported hiring area", () => {
    expect(requisitionSchema.safeParse(completeRequisition).success).toBe(true);
    expect(
      requisitionSchema.safeParse({
        ...completeRequisition,
        domain: "Sales",
      }).success,
    ).toBe(false);
  });

  it("requires experience in a recognizable year format", () => {
    expect(
      requisitionSchema.safeParse({
        ...completeRequisition,
        experience_years: "a few years",
      }).success,
    ).toBe(false);
    expect(
      requisitionSchema.safeParse({
        ...completeRequisition,
        experience_years: "4-2 years",
      }).success,
    ).toBe(false);
    expect(
      requisitionSchema.safeParse({
        ...completeRequisition,
        experience_years: "3+ years",
      }).success,
    ).toBe(true);
  });

  it("asks the next missing question in the assessment flow order", () => {
    const draft = emptyRequisition();
    expect(getNextMissingQuestion(draft)).toContain("Which area");
    expect(
      getNextMissingQuestion({ ...draft, domain: "Marketing" }),
    ).toContain("experience range");
  });

  it("preserves collected values when a turn provides only a correction", () => {
    const draft = { ...emptyRequisition(), domain: "Marketing" as const };
    const merged = mergeRequisitionUpdates(draft, {
      domain: null,
      experience_years: "2-4 years",
      qualification: null,
      eligibility_criteria: null,
      shift: null,
      location: null,
      salary_band: null,
      joining_timeline: null,
      additional_criteria: null,
    });

    expect(merged.domain).toBe("Marketing");
    expect(merged.experience_years).toBe("2-4 years");
  });

  it("clears an unsupported domain correction so the user must choose an allowed area", () => {
    const draft = { ...emptyRequisition(), domain: "Marketing" as const };
    const merged = mergeRequisitionUpdates(draft, {
      domain: "Sales",
      experience_years: null,
      qualification: null,
      eligibility_criteria: null,
      shift: null,
      location: null,
      salary_band: null,
      joining_timeline: null,
      additional_criteria: null,
    });

    expect(merged.domain).toBeNull();
    expect(getNextMissingQuestion(merged)).toContain("Which area");
  });

  it("creates a review summary containing the salary and joining details", () => {
    const complete = toCompleteRequisition(completeRequisition);
    expect(complete).toBeDefined();
    expect(formatRequisitionSummary(complete!)).toContain("5-7 LPA");
    expect(formatRequisitionSummary(complete!)).toContain("Immediate");
    expect(formatRequisitionSummary(complete!)).toContain(
      "Comfortable with weekend events",
    );
    expect(formatRequisitionSummary(complete!)).toContain(
      "only these documented fields",
    );
  });

  it("keeps the ATS payload limited to the documented six fields", () => {
    const complete = toCompleteRequisition(completeRequisition);
    expect(complete).toBeDefined();
    expect(toATSPayload(complete!)).toEqual({
      role: "HR",
      domain: "Marketing",
      experience_years: "2-4 years",
      qualification: "MBA/BBA",
      location: "Mangaluru Campus",
      joining_timeline: "Immediate",
    });
    expect(
      atsSubmissionSchema.safeParse({
        ...toATSPayload(complete!),
        salary_band: "5-7 LPA",
      }).success,
    ).toBe(false);
  });

  it("supports the updated domain and offers quick replies for it", () => {
    const empty = emptyRequisition();
    expect(getSuggestedReplies(empty, false)).toEqual([
      "Teaching",
      "Marketing",
      "Admin",
      "IT Support",
    ]);
    expect(
      mergeRequisitionUpdates(empty, {
        domain: "IT",
        experience_years: null,
        qualification: null,
        eligibility_criteria: null,
        shift: null,
        location: null,
        salary_band: null,
        joining_timeline: null,
        additional_criteria: null,
      }).domain,
    ).toBe("IT Support");
  });

  it("migrates saved legacy domain values without rejecting chat history", () => {
    const empty = emptyRequisition();
    expect(
      requisitionDraftSchema.parse({ ...empty, domain: "IT" }).domain,
    ).toBe("IT Support");
    expect(
      requisitionDraftSchema.parse({ ...empty, domain: "Lab Assistant" }).domain,
    ).toBeNull();
  });

  it("recognizes explicit confirmation and cancellation", () => {
    expect(isConfirmation("Yes, submit")).toBe(true);
    expect(isConfirmation("yes")).toBe(true);
    expect(isCancellation("cancel")).toBe(true);
  });
});
