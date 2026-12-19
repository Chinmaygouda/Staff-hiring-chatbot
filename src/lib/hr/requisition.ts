import { z } from "zod";

export const hiringDomains = [
  "Teaching",
  "Marketing",
  "Admin",
  "IT Support",
] as const;

const requiredText = (max: number) => z.string().trim().min(1).max(max);

function isValidExperienceRange(value: string): boolean {
  const match = value
    .trim()
    .match(
      /^(\d+(?:\.\d+)?)(?:\s*(?:-|to)\s*(\d+(?:\.\d+)?)|\s*\+)?\s*(?:years?|yrs?)?$/i,
    );
  if (!match) return false;
  return match[2] === undefined || Number(match[2]) >= Number(match[1]);
}

export const requisitionSchema = z.object({
  role: z.literal("HR"),
  domain: z.enum(hiringDomains),
  experience_years: requiredText(80).refine(
    isValidExperienceRange,
    "Enter experience as a year range, such as 2-4 years.",
  ),
  qualification: requiredText(160),
  eligibility_criteria: requiredText(300),
  shift: requiredText(100),
  location: requiredText(160),
  salary_band: requiredText(100),
  joining_timeline: requiredText(120),
  additional_criteria: z.array(requiredText(300)).max(10).default([]),
});

export type Requisition = z.infer<typeof requisitionSchema>;

export const atsSubmissionSchema = z
  .object({
    role: z.literal("HR"),
    domain: z.enum(hiringDomains),
    experience_years: requiredText(80).refine(
      isValidExperienceRange,
      "Enter experience as a year range, such as 2-4 years.",
    ),
    qualification: requiredText(160),
    location: requiredText(160),
    joining_timeline: requiredText(120),
  })
  .strict();

export type ATSSubmission = z.infer<typeof atsSubmissionSchema>;

const storedHiringDomainSchema = z.enum([
  ...hiringDomains,
  "IT",
  "Lab Assistant",
]);

export const requisitionDraftSchema = z
  .object({
    role: z.literal("HR"),
    domain: storedHiringDomainSchema.nullable(),
    experience_years: z.string().max(80).nullable(),
    qualification: z.string().max(160).nullable(),
    eligibility_criteria: z.string().max(300).nullable(),
    shift: z.string().max(100).nullable(),
    location: z.string().max(160).nullable(),
    salary_band: z.string().max(100).nullable(),
    joining_timeline: z.string().max(120).nullable(),
    additional_criteria: z.array(requiredText(300)).max(10).default([]),
  })
  .transform((draft) => ({
    ...draft,
    domain:
      draft.domain === "IT"
        ? "IT Support"
        : draft.domain === "Lab Assistant"
          ? null
          : draft.domain,
  }));
export type RequisitionDraft = z.infer<typeof requisitionDraftSchema>;

const optionalText = (max: number) => z.string().trim().max(max).nullable();

export const requisitionUpdatesSchema = z.object({
  domain: z.string().max(80).nullable(),
  experience_years: optionalText(80),
  qualification: optionalText(160),
  eligibility_criteria: optionalText(300),
  shift: optionalText(100),
  location: optionalText(160),
  salary_band: optionalText(100),
  joining_timeline: optionalText(120),
  additional_criteria: z
    .array(requiredText(300))
    .max(10)
    .nullable(),
});

export type RequisitionUpdates = z.infer<typeof requisitionUpdatesSchema>;

function normalizeDomain(value: string): (typeof hiringDomains)[number] | null {
  const normalized = value.trim().toLowerCase().replace(/\s+/g, " ");
  const aliases: Record<string, (typeof hiringDomains)[number]> = {
    teaching: "Teaching",
    teacher: "Teaching",
    education: "Teaching",
    marketing: "Marketing",
    admin: "Admin",
    administration: "Admin",
    it: "IT Support",
    "it support": "IT Support",
    "information technology": "IT Support",
  };
  return aliases[normalized] ?? null;
}

export const emptyRequisition = (): RequisitionDraft => ({
  role: "HR",
  domain: null,
  experience_years: null,
  qualification: null,
  eligibility_criteria: null,
  shift: null,
  location: null,
  salary_band: null,
  joining_timeline: null,
  additional_criteria: [],
});

const fieldQuestions: Array<{
  key: keyof Omit<RequisitionDraft, "role" | "additional_criteria">;
  question: string;
}> = [
  {
    key: "domain",
    question:
      "Which area are you hiring for: Teaching, Marketing, Admin, or IT Support?",
  },
  {
    key: "experience_years",
    question: "What experience range in years do you need, for example 2-4 years?",
  },
  {
    key: "qualification",
    question: "What educational qualification is required?",
  },
  {
    key: "eligibility_criteria",
    question: "What age or other eligibility criteria should applicants meet?",
  },
  {
    key: "shift",
    question: "What shift or working hours should the employee follow?",
  },
  {
    key: "location",
    question: "Where will the employee work?",
  },
  {
    key: "salary_band",
    question: "What salary band should I include?",
  },
  {
    key: "joining_timeline",
    question: "When should the new employee join?",
  },
];

export type RequisitionQuestionKey = (typeof fieldQuestions)[number]["key"];

export function getNextMissingField(
  draft: RequisitionDraft,
): RequisitionQuestionKey | undefined {
  const experience = draft.experience_years;
  if (experience && !isValidExperienceRange(experience)) {
    return "experience_years";
  }

  return fieldQuestions.find((field) => !draft[field.key]?.trim())?.key;
}

export function getSuggestedReplies(
  draft: RequisitionDraft,
  awaitingAdditionalCriteria: boolean,
): string[] {
  if (awaitingAdditionalCriteria) return ["No additional criteria"];

  switch (getNextMissingField(draft)) {
    case "domain":
      return [...hiringDomains];
    case "experience_years":
      return ["0-2 years", "2-4 years", "5+ years"];
    case "qualification":
      return ["Bachelor's degree", "Master's degree", "No specific qualification"];
    case "eligibility_criteria":
      return ["No additional eligibility criteria"];
    case "shift":
      return ["Day shift", "Evening shift", "Flexible"];
    case "joining_timeline":
      return ["Immediately", "Within 1 month", "Flexible"];
    default:
      return [];
  }
}

export function mergeRequisitionUpdates(
  current: RequisitionDraft,
  updates: RequisitionUpdates,
): RequisitionDraft {
  const merged = { ...current };
  for (const field of fieldQuestions) {
    if (field.key === "domain") {
      if (updates.domain?.trim()) {
        merged.domain = normalizeDomain(updates.domain);
      }
      continue;
    }

    const value = updates[field.key];
    if (typeof value === "string" && value.trim()) {
      merged[field.key] = value.trim();
    }
  }
  if (updates.additional_criteria !== null) {
    merged.additional_criteria = [
      ...new Set(updates.additional_criteria.map((criterion) => criterion.trim())),
    ];
  }
  return merged;
}

export function getNextMissingQuestion(
  draft: RequisitionDraft,
): string | undefined {
  const experience = draft.experience_years;
  if (experience && !isValidExperienceRange(experience)) {
    return "Please give the experience requirement as a year range, such as 2-4 years.";
  }

  const missing = fieldQuestions.find((field) => !draft[field.key]?.trim());
  return missing?.question;
}

export function toCompleteRequisition(
  draft: RequisitionDraft,
): Requisition | undefined {
  const result = requisitionSchema.safeParse(draft);
  return result.success ? result.data : undefined;
}

export function toATSPayload(requisition: Requisition): ATSSubmission {
  return {
    role: requisition.role,
    domain: requisition.domain,
    experience_years: requisition.experience_years,
    qualification: requisition.qualification,
    location: requisition.location,
    joining_timeline: requisition.joining_timeline,
  };
}

export function isCancellation(text: string): boolean {
  return /^(cancel|cancel request|start over|stop)([.! ]*)$/i.test(text.trim());
}

export function isConfirmation(text: string): boolean {
  return /^(yes|yeah|yep|confirm(?:ed)?|submit|go ahead|looks good|that'?s correct)(?:\s*(?:,|\.)?\s*(?:please|submit(?: it)?|go ahead|now|it))?[.! ]*$/i.test(
    text.trim(),
  );
}

export function isDecline(text: string): boolean {
  return /^(no|nope|not yet|do not submit|don't submit)([.! ]*)$/i.test(
    text.trim(),
  );
}

export function isNoAdditionalCriteria(text: string): boolean {
  return /^(none|no|nope|no additional criteria|nothing else|not applicable)([.! ]*)$/i.test(
    text.trim(),
  );
}

export function formatRequisitionSummary(requisition: Requisition): string {
  return [
    "Here is the hiring request I collected:",
    `- Area: ${requisition.domain}`,
    `- Experience: ${requisition.experience_years}`,
    `- Qualification: ${requisition.qualification}`,
    `- Eligibility: ${requisition.eligibility_criteria}`,
    `- Shift: ${requisition.shift}`,
    `- Location: ${requisition.location}`,
    `- Salary: ${requisition.salary_band}`,
    `- Joining: ${requisition.joining_timeline}`,
    ...(requisition.additional_criteria.length > 0
      ? [
          "- Other requirements:",
          ...requisition.additional_criteria.map((criterion) => `  - ${criterion}`),
        ]
      : []),
    "",
    "The mock ATS receives only these documented fields: role, domain, experience_years, qualification, location, and joining_timeline. Eligibility, shift, salary, and other requirements remain in this saved summary and its printout.",
    "",
    "Would you like me to submit it? Reply yes to submit, or tell me what to change.",
  ].join("\n");
}
