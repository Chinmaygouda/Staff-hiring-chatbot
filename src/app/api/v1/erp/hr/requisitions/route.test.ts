import { describe, expect, it } from "vitest";
import { POST } from "./route";

const atsPayload = {
  role: "HR",
  domain: "Marketing",
  experience_years: "2-4 years",
  qualification: "MBA/BBA",
  location: "Mangaluru Campus",
  joining_timeline: "Immediate",
};

describe("local mock ATS endpoint", () => {
  it("accepts and returns only the documented ATS payload", async () => {
    const response = await POST(
      new Request("http://localhost/api/v1/erp/hr/requisitions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(atsPayload),
      }),
    );
    const data = await response.json();

    expect(response.status).toBe(201);
    expect(data.status).toBe("accepted");
    expect(data.requisition).toEqual(atsPayload);
    expect(data.requisition_id).toMatch(/^HR-[A-F0-9]{8}$/);
  });

  it("rejects extra internal fields instead of silently dropping them", async () => {
    const response = await POST(
      new Request("http://localhost/api/v1/erp/hr/requisitions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...atsPayload, salary_band: "5-7 LPA" }),
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toHaveProperty("issues");
  });

  it("rejects incomplete requests", async () => {
    const response = await POST(
      new Request("http://localhost/api/v1/erp/hr/requisitions", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ role: "HR", domain: "Marketing" }),
      }),
    );

    expect(response.status).toBe(400);
    await expect(response.json()).resolves.toHaveProperty("issues");
  });
});
