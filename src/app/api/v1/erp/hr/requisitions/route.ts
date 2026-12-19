import { randomUUID } from "node:crypto";
import { NextResponse } from "next/server";
import { atsSubmissionSchema } from "@/lib/hr/requisition";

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

  const parsed = atsSubmissionSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "The hiring request is incomplete or invalid.",
        issues: parsed.error.issues.map((issue) => ({
          field: issue.path.join("."),
          message: issue.message,
        })),
      },
      { status: 400 },
    );
  }

  return NextResponse.json(
    {
      status: "accepted",
      requisition_id: `HR-${randomUUID().slice(0, 8).toUpperCase()}`,
      requisition: parsed.data,
      message: "Mock ATS accepted the hiring request.",
    },
    { status: 201 },
  );
}
