import "server-only";
import { prisma } from "@/lib/prisma";
import { getSetting } from "@/lib/settings";
import { dbToYmd } from "@/lib/time";
import { DEFAULT_PERSON, esiPeriodStart, fyStart, ptHalfStart, readDeclarations, type StatutoryPerson, type StatutoryRules } from "@/lib/validations/payroll-statutory";
import { calculatePay, type CalcComponent, type CalcSettings } from "./calculate";
import { structuresOn } from "./queries";
import type { StatContext } from "./statutory";
import { readLines } from "./types";

/**
 * Everything the government rules need beyond one month's pay, for a set of people: their state,
 * age and PF / ESI / tax choices, ESI pay at the start of the contribution period, and the year's
 * and half-year's earlier payslips (for income tax and half-yearly professional tax).
 */

export const statutoryRules = () => getSetting("statutory");

const anyOn = (r: StatutoryRules) => r.pf.enabled || r.esi.enabled || r.pt.enabled || r.lwf.enabled || r.tds.enabled || r.bonus.enabled || r.gratuity.enabled;

export function personFrom(info: {
  pfEnabled: boolean;
  pfFullWage: boolean;
  vpfPercent: unknown;
  esiEnabled: boolean;
  ptEnabled: boolean;
  lwfEnabled: boolean;
  taxRegime: "NEW" | "OLD";
  tdsMonthly: unknown;
  declarations: unknown;
} | null): StatutoryPerson {
  if (!info) return DEFAULT_PERSON;
  return {
    pfEnabled: info.pfEnabled,
    pfFullWage: info.pfFullWage,
    vpfPercent: info.vpfPercent === null || info.vpfPercent === undefined ? null : Number(info.vpfPercent),
    esiEnabled: info.esiEnabled,
    ptEnabled: info.ptEnabled,
    lwfEnabled: info.lwfEnabled,
    taxRegime: info.taxRegime,
    tdsMonthly: info.tdsMonthly === null || info.tdsMonthly === undefined ? null : Number(info.tdsMonthly),
    declarations: readDeclarations(info.declarations),
  };
}

function ageOn(dob: Date | null, ymd: string): number | null {
  if (!dob) return null;
  const d = dbToYmd(dob);
  let age = Number(ymd.slice(0, 4)) - Number(d.slice(0, 4));
  if (ymd.slice(5) < d.slice(5)) age--;
  return age;
}

const sumCodes = (lines: ReturnType<typeof readLines>, codes: string[]) => lines.filter((l) => codes.includes(l.code.toUpperCase())).reduce((s, l) => s + l.amount, 0);

/** Full-month ESI pay from a salary (no loss of pay), as the rules judge coverage. */
function fullEsiPay(components: CalcComponent[], amounts: Record<number, number>, settings: CalcSettings): number {
  const r = calculatePay({ components, amounts, attendance: { calendarDays: 30, employedDays: 30, lopDays: 0, overtimeHours: 0 }, settings: { ...settings, overtimeMultiplier: 0 } });
  const esi = new Set(components.filter((c) => c.kind === "EARNING" && c.inEsiWages !== false).map((c) => c.id));
  return r.lines.filter((l) => l.componentId !== null && esi.has(l.componentId)).reduce((s, l) => s + l.full, 0);
}

export async function statutoryContexts(
  month: string,
  ids: number[],
  components: CalcComponent[],
  settings: CalcSettings,
): Promise<{ rules: StatutoryRules; contexts: Map<number, StatContext> } | null> {
  const rules = await statutoryRules();
  if (!anyOn(rules) || !ids.length) return null;

  const fy = fyStart(month);
  const half = ptHalfStart(month);
  const esiStart = esiPeriodStart(month);
  const [people, earlier] = await Promise.all([
    prisma.employee.findMany({
      where: { id: { in: ids } },
      select: { id: true, joiningDate: true, exitDate: true, dateOfBirth: true, branch: { select: { state: true } }, payInfo: true },
    }),
    // This financial year's earlier payslips (draft or locked), for the year so far.
    prisma.payslip.findMany({
      where: { employeeId: { in: ids }, run: { month: { gte: fy, lt: month } } },
      select: { employeeId: true, gross: true, lines: true, details: true, run: { select: { month: true } } },
    }),
  ]);

  // ESI coverage is judged on the pay at the start of the contribution period (or the joining date).
  const judgeOn = new Map<number, string>();
  for (const p of people) {
    const join = dbToYmd(p.joiningDate);
    const start = `${esiStart}-01`;
    // Also in the period's first month (April / October): a raise later that month mustn't decide it.
    judgeOn.set(p.id, join > start ? join : start);
  }
  const byDate = new Map<string, number[]>();
  for (const [id, d] of judgeOn) byDate.set(d, [...(byDate.get(d) ?? []), id]);
  const esiGross = new Map<number, number>();
  for (const [d, list] of byDate) {
    const structures = await structuresOn(list, d);
    for (const id of list) {
      const s = structures.get(id);
      if (s) esiGross.set(id, fullEsiPay(components, Object.fromEntries(s.lines.map((l) => [l.componentId, Number(l.amount)])), settings));
    }
  }

  const basicCodes = components.filter((c) => c.isBasic).map((c) => c.code.toUpperCase());
  const contexts = new Map<number, StatContext>();
  for (const p of people) {
    const mine = earlier.filter((e) => e.employeeId === p.id);
    const ytd = { taxableGross: 0, tds: 0, pf: 0, pt: 0, hra: 0, basic: 0, months: mine.length };
    let ptHalfGrossBefore = 0;
    let ptHalfPaidBefore = 0;
    for (const e of mine) {
      const lines = readLines(e.lines);
      const facts = (e.details as { statutory?: { taxableGross?: number; ptGross?: number } } | null)?.statutory;
      ytd.taxableGross += facts?.taxableGross ?? Number(e.gross);
      ytd.tds += sumCodes(lines, ["TDS"]);
      ytd.pf += sumCodes(lines, ["PF", "VPF"]);
      const pt = sumCodes(lines, ["PT"]);
      ytd.pt += pt;
      ytd.hra += sumCodes(lines, ["HRA"]);
      ytd.basic += sumCodes(lines, basicCodes.length ? basicCodes : ["BASIC"]);
      if (e.run.month >= half) {
        ptHalfGrossBefore += facts?.ptGross ?? Number(e.gross);
        ptHalfPaidBefore += pt;
      }
    }
    contexts.set(p.id, {
      month,
      state: p.branch?.state ?? null,
      age: ageOn(p.dateOfBirth, `${month}-01`),
      person: personFrom(p.payInfo),
      esiPeriodGross: esiGross.get(p.id) ?? null,
      ptHalfGrossBefore,
      ptHalfPaidBefore,
      exiting: !!p.exitDate && dbToYmd(p.exitDate).slice(0, 7) === month,
      ytd,
    });
  }
  return { rules, contexts };
}
