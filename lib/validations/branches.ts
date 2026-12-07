import { z } from "zod";
import { invalidEntries, tidyEntries } from "@/lib/office-network";
import { STATES } from "@/lib/validations/payroll-statutory";

/** Empty number fields arrive as NaN (valueAsNumber) or ""; both mean "not set". */
const optionalNumber = (min: number, max: number, label: string) =>
  z.preprocess(
    (v) => (v === "" || v === null || v === undefined || (typeof v === "number" && Number.isNaN(v)) ? null : v),
    z.coerce.number({ invalid_type_error: `Enter a ${label}` }).min(min, `${label[0]!.toUpperCase()}${label.slice(1)} is between ${min} and ${max}`).max(max, `${label[0]!.toUpperCase()}${label.slice(1)} is between ${min} and ${max}`).nullable(),
  );

/** Settings → Branches: one office or site. Shared by the branch sheet (client) and the actions (server). */
export const branchSchema = z
  .object({
    name: z.string().trim().min(2, "Enter the branch name").max(100),
    code: z
      .string()
      .trim()
      .max(20, "Up to 20 characters")
      .regex(/^[A-Za-z0-9-]*$/, "Letters, numbers and dashes only")
      .transform((s) => s.toUpperCase()),
    address: z.string().trim().max(500, "Up to 500 characters"),
    lat: optionalNumber(-90, 90, "latitude"),
    lng: optionalNumber(-180, 180, "longitude"),
    /** Indian state code (professional tax and Labour Welfare Fund follow it); empty = the company's default state */
    state: z.preprocess((v) => (v === "" || v === undefined ? null : v), z.string().refine((c) => c in STATES, "Pick a state from the list").nullable()),
    radiusMeters: z.coerce.number({ invalid_type_error: "Enter the radius" }).int("Whole metres").min(20, "At least 20 m").max(5000, "At most 5,000 m"),
    /** The office Wi-Fi's public addresses (see lib/office-network.ts) */
    officeIps: z
      .string()
      .default("")
      .superRefine((v, ctx) => {
        const bad = invalidEntries(v);
        if (bad.length) ctx.addIssue({ code: "custom", message: `Not an address or a /16 to /32 range: ${bad.slice(0, 3).join(", ")}` });
      })
      .transform(tidyEntries)
      .refine((v) => v.length <= 500, "Up to 500 characters"),
  })
  .superRefine((v, ctx) => {
    // A location needs both halves.
    if ((v.lat === null) !== (v.lng === null)) ctx.addIssue({ code: "custom", path: [v.lat === null ? "lat" : "lng"], message: "Enter both latitude and longitude, or neither" });
  });

export type BranchInput = z.input<typeof branchSchema>;
export type BranchValues = z.output<typeof branchSchema>;
