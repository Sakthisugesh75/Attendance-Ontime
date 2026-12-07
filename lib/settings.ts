import "server-only";
import type { z } from "zod";
import { approvalFlowsSchema, DEFAULT_APPROVAL_FLOWS } from "@/lib/approval-flow";
import { prisma } from "@/lib/prisma";
import { DEFAULT_PAYROLL_SETTINGS, payrollSettingsSchema } from "@/lib/validations/payroll";
import { DEFAULT_STATUTORY, statutorySchema } from "@/lib/validations/payroll-statutory";
import { capsSchema, companySchema, exportFormatSchema, geofenceSchema, punchSchema, wfhHoursSchema } from "@/lib/validations/settings";

/**
 * Every setting key with its schema and default. Stored as JSON rows in CompanySetting.
 * The schemas live in lib/validations/settings.ts so the settings forms can share them.
 */
export const settingSchemas = {
  company: companySchema,
  geofence: geofenceSchema,
  punch: punchSchema,
  caps: capsSchema,
  exportFormat: exportFormatSchema,
  /** Who approves each request type (Settings → Policies) */
  approvals: approvalFlowsSchema,
  /** Working hours on WFH days (Settings → Policies) */
  wfhHours: wfhHoursSchema,
  /** How pay is worked out (Payroll → Setup) */
  payroll: payrollSettingsSchema,
  /** Government payroll rules: PF, ESI, professional tax, LWF, TDS, bonus, gratuity (Payroll → Setup) */
  statutory: statutorySchema,
} as const;

export type SettingKey = keyof typeof settingSchemas;
export type SettingValue<K extends SettingKey> = z.output<(typeof settingSchemas)[K]>;

export const settingDefaults: { [K in SettingKey]: SettingValue<K> } = {
  company: { name: "My Company", address: "", logoPath: null },
  // Coimbatore city centre; off until an admin sets the office location.
  geofence: { enabled: false, lat: 11.0168, lng: 76.9558, radiusMeters: 200 },
  punch: { selfieRequired: false },
  caps: { wfhPerMonth: 4, permissionPerMonth: 2, permissionMaxMinutes: 120 },
  exportFormat: { showLogo: true, showAddress: true, headerNote: "", footerNote: "", signatures: [], pdfOrientation: "landscape", hiddenColumns: {} },
  approvals: DEFAULT_APPROVAL_FLOWS,
  wfhHours: { enabled: false, start: "10:00", end: "19:00", requirePunch: true },
  payroll: DEFAULT_PAYROLL_SETTINGS,
  statutory: DEFAULT_STATUTORY,
};

export async function getSetting<K extends SettingKey>(key: K): Promise<SettingValue<K>> {
  const row = await prisma.companySetting.findUnique({ where: { key } });
  const parsed = settingSchemas[key].safeParse(row?.value);
  return (parsed.success ? parsed.data : settingDefaults[key]) as SettingValue<K>;
}

/** Several settings in one query. */
export async function getSettings<K extends SettingKey>(...keys: K[]): Promise<{ [P in K]: SettingValue<P> }> {
  const rows = await prisma.companySetting.findMany({ where: { key: { in: keys } } });
  const out = {} as { [P in K]: SettingValue<P> };
  for (const key of keys) {
    const parsed = settingSchemas[key].safeParse(rows.find((r) => r.key === key)?.value);
    (out as Record<string, unknown>)[key] = parsed.success ? parsed.data : settingDefaults[key];
  }
  return out;
}

export async function setSetting<K extends SettingKey>(key: K, value: SettingValue<K>) {
  const data = settingSchemas[key].parse(value);
  await prisma.companySetting.upsert({ where: { key }, create: { key, value: data }, update: { value: data } });
}
