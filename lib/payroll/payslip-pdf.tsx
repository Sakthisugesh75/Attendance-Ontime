/** @jsxRuntime automatic */
import { Document, Font, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import type { ExportHeader } from "@/lib/reports/xlsx";
import { formatDate, monthLabel } from "@/lib/time";
import { maskAccount } from "@/lib/validations/payroll";
import { amountInWords } from "./calculate";
import { payslipItems, registrationFacts, statutoryFacts, taxSummary, type Registrations, type SlipFact, type SlipItem } from "./payslip-parts";
import { days, type PayslipView } from "./types";

/**
 * The classic Indian statutory payslip: one ruled box per page, the company and its registrations
 * on top, the employee's details, the days paid, earnings and deductions side by side with their
 * totals on one line, net pay in figures and words, then what the company pays and income tax.
 * Black ink on white, so it prints and photocopies cleanly.
 */

const INK = "#17171a";
const MUTED = "#6b685f";
const LINE = "#c9c4b6";
const SUNKEN = "#f3f0e8";

const RULE = { borderColor: INK, borderWidth: 0.75 } as const;

const s = StyleSheet.create({
  page: {
    paddingTop: 28,
    paddingBottom: 40,
    paddingHorizontal: 30,
    fontSize: 8.5,
    fontFamily: "Helvetica",
    color: INK,
  },
  box: { ...RULE, borderWidth: 1 },

  // Company block
  head: {
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 10,
    paddingHorizontal: 12,
    gap: 12,
  },
  logo: { height: 40, maxWidth: 110, objectFit: "contain" },
  headText: { flex: 1 },
  company: { fontSize: 14, fontFamily: "Helvetica-Bold" },
  address: { fontSize: 8, color: MUTED, marginTop: 2 },
  regs: {
    flexDirection: "row",
    flexWrap: "wrap",
    borderTopWidth: 0.75,
    borderTopColor: INK,
    paddingVertical: 4,
    paddingHorizontal: 12,
    columnGap: 16,
    rowGap: 2,
  },
  reg: { fontSize: 7.5 },
  regLabel: { color: MUTED },

  // Title bar
  titleBar: {
    backgroundColor: SUNKEN,
    borderTopWidth: 0.75,
    borderBottomWidth: 0.75,
    borderColor: INK,
    paddingVertical: 6,
    alignItems: "center",
  },
  title: { fontSize: 11, fontFamily: "Helvetica-Bold" },
  draft: { fontSize: 7.5, color: MUTED, marginTop: 1 },

  // Employee details: label | value | label | value
  detailRow: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: LINE,
  },
  detailHalf: {
    width: "50%",
    flexDirection: "row",
    paddingVertical: 3.5,
    paddingHorizontal: 10,
  },
  detailLeft: { borderRightWidth: 0.75, borderRightColor: INK },
  detailLabel: { width: "40%", color: MUTED },
  detailValue: { width: "60%", fontFamily: "Helvetica-Bold" },

  // Days strip
  daysRow: {
    flexDirection: "row",
    borderTopWidth: 0.75,
    borderBottomWidth: 0.75,
    borderColor: INK,
  },
  dayCell: { flex: 1, paddingVertical: 5, paddingHorizontal: 10 },
  dayDivider: { borderLeftWidth: 0.75, borderLeftColor: INK },
  dayLabel: { fontSize: 7.5, color: MUTED },
  dayNum: { fontSize: 11, fontFamily: "Helvetica-Bold", marginTop: 1 },

  // Earnings | deductions
  tHead: {
    flexDirection: "row",
    backgroundColor: SUNKEN,
    borderBottomWidth: 0.75,
    borderBottomColor: INK,
    fontFamily: "Helvetica-Bold",
  },
  tRow: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: LINE,
    minHeight: 17,
  },
  tTotal: {
    flexDirection: "row",
    borderTopWidth: 0.75,
    borderTopColor: INK,
    backgroundColor: SUNKEN,
    fontFamily: "Helvetica-Bold",
  },
  earnSide: {
    width: "58%",
    flexDirection: "row",
    borderRightWidth: 0.75,
    borderRightColor: INK,
  },
  dedSide: { width: "42%", flexDirection: "row" },
  cName: { flex: 1, paddingVertical: 4, paddingHorizontal: 10 },
  cNum: {
    width: 70,
    paddingVertical: 4,
    paddingHorizontal: 8,
    textAlign: "right",
  },
  cNumWide: {
    width: 78,
    paddingVertical: 4,
    paddingHorizontal: 10,
    textAlign: "right",
  },
  note: { fontSize: 7, color: MUTED, fontFamily: "Helvetica" },

  // Net pay
  net: {
    flexDirection: "row",
    alignItems: "center",
    borderTopWidth: 1,
    borderTopColor: INK,
    paddingVertical: 8,
    paddingHorizontal: 10,
  },
  netLabel: { flex: 1, fontSize: 10, fontFamily: "Helvetica-Bold" },
  netSub: { fontSize: 7.5, color: MUTED, fontFamily: "Helvetica" },
  netValue: { fontSize: 15, fontFamily: "Helvetica-Bold" },
  words: {
    borderTopWidth: 0.5,
    borderTopColor: LINE,
    paddingVertical: 5,
    paddingHorizontal: 10,
  },
  wordsLabel: { color: MUTED },

  // Lower sections
  section: { marginTop: 10, ...RULE },
  sectionHead: {
    flexDirection: "row",
    backgroundColor: SUNKEN,
    borderBottomWidth: 0.75,
    borderBottomColor: INK,
    fontFamily: "Helvetica-Bold",
  },
  sectionNote: {
    fontSize: 7.5,
    color: MUTED,
    paddingVertical: 4,
    paddingHorizontal: 10,
    borderTopWidth: 0.5,
    borderTopColor: LINE,
  },
  ctcRow: {
    flexDirection: "row",
    borderTopWidth: 0.75,
    borderTopColor: INK,
    fontFamily: "Helvetica-Bold",
  },
  twoCol: { flexDirection: "row", gap: 10 },

  // Sign-off
  signs: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginTop: 34,
    paddingHorizontal: 4,
    gap: 24,
  },
  sign: {
    flex: 1,
    borderTopWidth: 0.75,
    borderTopColor: INK,
    paddingTop: 4,
    textAlign: "center",
    color: MUTED,
    fontSize: 8,
  },
  remark: { marginTop: 10, fontSize: 7.5, color: MUTED, textAlign: "center" },
  foot: {
    position: "absolute",
    bottom: 18,
    left: 30,
    right: 30,
    flexDirection: "row",
    justifyContent: "space-between",
    fontSize: 7,
    color: MUTED,
  },
  watermark: {
    position: "absolute",
    top: 360,
    left: 0,
    right: 0,
    textAlign: "center",
    fontSize: 96,
    fontFamily: "Helvetica-Bold",
    color: SUNKEN,
    transform: "rotate(-30deg)",
  },
});

Font.registerHyphenationCallback((word) => [word]);

/** Helvetica has no rupee sign, so the PDF writes "Rs." */
const amount = (n: number) =>
  n.toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const money = (n: number) => `Rs. ${amount(n)}`;
/** "November 2026" for the title (the short label elsewhere). */
const longMonth = (month: string) =>
  new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)) - 1, 1)).toLocaleString("en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  });
const factValue = (f: SlipFact) => (typeof f.value === "number" ? money(f.value) : f.value);

type Pair = [label: string, value: string | null | undefined];

/** Two label-value pairs per row, ruled down the middle. */
function Details({ pairs }: { pairs: Pair[] }) {
  const rows: Pair[][] = [];
  for (let i = 0; i < pairs.length; i += 2) rows.push(pairs.slice(i, i + 2));
  return (
    <View>
      {rows.map((row, i) => (
        <View key={i} style={[s.detailRow, i === rows.length - 1 ? { borderBottomWidth: 0 } : {}]}>
          {[0, 1].map((j) => (
            <View key={j} style={[s.detailHalf, j === 0 ? s.detailLeft : {}]}>
              <Text style={s.detailLabel}>{row[j]?.[0] ?? ""}</Text>
              <Text style={s.detailValue}>{row[j] ? row[j]![1] || "—" : ""}</Text>
            </View>
          ))}
        </View>
      ))}
    </View>
  );
}

function ItemName({ item }: { item?: SlipItem }) {
  if (!item) return <Text style={s.cName}> </Text>;
  return (
    <View style={s.cName}>
      <Text>{item.name}</Text>
      {item.note && <Text style={s.note}>{item.note}</Text>}
    </View>
  );
}

/** Earnings (full month and earned) beside deductions, padded to the same number of rows. */
function PayTable({ p, earnings, deductions }: { p: PayslipView; earnings: SlipItem[]; deductions: SlipItem[] }) {
  const rows = Math.max(earnings.length, deductions.length, 1);
  const fullTotal = earnings.reduce((t, e) => t + (e.full ?? 0), 0);
  return (
    <View>
      <View style={s.tHead}>
        <View style={s.earnSide}>
          <Text style={s.cName}>Earnings</Text>
          <Text style={s.cNum}>Full month</Text>
          <Text style={s.cNumWide}>Earned</Text>
        </View>
        <View style={s.dedSide}>
          <Text style={s.cName}>Deductions</Text>
          <Text style={s.cNumWide}>Amount</Text>
        </View>
      </View>
      {Array.from({ length: rows }, (_, i) => {
        const e = earnings[i];
        const d = deductions[i];
        return (
          <View key={i} style={s.tRow} wrap={false}>
            <View style={s.earnSide}>
              <ItemName item={e} />
              <Text style={s.cNum}>{e && e.full !== null ? amount(e.full) : ""}</Text>
              <Text style={s.cNumWide}>{e ? amount(e.amount) : ""}</Text>
            </View>
            <View style={s.dedSide}>
              <ItemName item={d} />
              <Text style={s.cNumWide}>{d ? amount(d.amount) : ""}</Text>
            </View>
          </View>
        );
      })}
      <View style={s.tTotal}>
        <View style={s.earnSide}>
          <Text style={s.cName}>Gross earnings</Text>
          <Text style={s.cNum}>{amount(fullTotal)}</Text>
          <Text style={s.cNumWide}>{amount(p.gross)}</Text>
        </View>
        <View style={s.dedSide}>
          <Text style={s.cName}>Total deductions</Text>
          <Text style={s.cNumWide}>{amount(p.deductions)}</Text>
        </View>
      </View>
    </View>
  );
}

/** A small ruled list of label and amount, with an optional bold last line. */
function Ledger({ title, rows, total, note, unit = "Amount" }: { title: string; rows: SlipFact[]; total?: SlipFact; note?: string; unit?: string }) {
  return (
    <View style={[s.section, { flex: 1 }]} wrap={false}>
      <View style={s.sectionHead}>
        <Text style={s.cName}>{title}</Text>
        <Text style={s.cNumWide}>{unit}</Text>
      </View>
      {rows.map((r, i) => (
        <View key={i} style={[s.tRow, i === rows.length - 1 && !total ? { borderBottomWidth: 0 } : {}]}>
          <Text style={s.cName}>{r.label}</Text>
          <Text style={[s.cNumWide, { width: 110 }]}>{typeof r.value === "number" ? amount(r.value) : r.value}</Text>
        </View>
      ))}
      {total && (
        <View style={s.ctcRow}>
          <Text style={s.cName}>{total.label}</Text>
          <Text style={[s.cNumWide, { width: 110 }]}>{typeof total.value === "number" ? amount(total.value) : total.value}</Text>
        </View>
      )}
      {note && <Text style={s.sectionNote}>{note}</Text>}
    </View>
  );
}

function Slip({ h, p, reg }: { h: ExportHeader; p: PayslipView; reg: SlipFact[] }) {
  const d = p.details;
  const { earnings, deductions, employer } = payslipItems(p);
  const tax = d.statutory?.tax ?? null;
  // PAN and UAN have their own places; ESI number and PF / ESI wages only when they exist.
  const extra = statutoryFacts(p).filter((f) => f.label !== "PAN" && f.label !== "UAN (PF)");
  const pairs: Pair[] = [
    ["Employee name", d.name],
    ["Employee code", d.code],
    ["Designation", d.designation],
    ["Department", d.department],
    ["Date of joining", d.joiningDate ? formatDate(d.joiningDate) : null],
    ["PAN", d.pan],
    ["UAN (PF)", d.uan],
    ["Bank", d.bankName],
    ["Account number", maskAccount(d.accountNumber)],
    ["IFSC", d.ifsc],
    ...extra.map((f): Pair => [f.label, factValue(f)]),
  ];
  const signs = (h.signatures ?? []).filter(Boolean).slice(0, 3);

  return (
    <Page size="A4" style={s.page}>
      {p.status === "DRAFT" && (
        <Text style={s.watermark} fixed>
          Draft
        </Text>
      )}

      <View style={s.box}>
        <View style={s.head}>
          {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image, not an HTML img */}
          {h.logo && <Image style={s.logo} src={{ data: h.logo.data, format: h.logo.format === "jpeg" ? "jpg" : "png" }} />}
          <View style={s.headText}>
            <Text style={s.company}>{h.company}</Text>
            {h.address && <Text style={s.address}>{h.address.replace(/\s*\n\s*/g, ", ")}</Text>}
          </View>
        </View>
        {reg.length > 0 && (
          <View style={s.regs}>
            {reg.map((f) => (
              <Text key={f.label} style={s.reg}>
                <Text style={s.regLabel}>{f.label} </Text>
                {f.value}
              </Text>
            ))}
          </View>
        )}

        <View style={s.titleBar}>
          <Text style={s.title}>Payslip for the month of {longMonth(p.month)}</Text>
          {p.status === "DRAFT" && <Text style={s.draft}>Draft: these figures may still change</Text>}
        </View>

        <Details pairs={pairs} />

        <View style={s.daysRow}>
          <View style={s.dayCell}>
            <Text style={s.dayLabel}>Days in month</Text>
            <Text style={s.dayNum}>{days(p.monthDays)}</Text>
          </View>
          <View style={[s.dayCell, s.dayDivider]}>
            <Text style={s.dayLabel}>Paid days</Text>
            <Text style={s.dayNum}>{days(p.payableDays)}</Text>
          </View>
          <View style={[s.dayCell, s.dayDivider]}>
            <Text style={s.dayLabel}>Loss-of-pay days</Text>
            <Text style={s.dayNum}>{days(p.lopDays)}</Text>
          </View>
          {p.overtimeHours > 0 && (
            <View style={[s.dayCell, s.dayDivider]}>
              <Text style={s.dayLabel}>Overtime hours</Text>
              <Text style={s.dayNum}>{p.overtimeHours.toFixed(2)}</Text>
            </View>
          )}
        </View>

        <PayTable p={p} earnings={earnings} deductions={deductions} />

        <View style={s.net} wrap={false}>
          <View style={s.netLabel}>
            <Text>Net pay</Text>
            <Text style={s.netSub}>Gross earnings minus total deductions</Text>
          </View>
          <Text style={s.netValue}>{money(p.net)}</Text>
        </View>
        <View style={s.words}>
          <Text>
            <Text style={s.wordsLabel}>In words: </Text>
            {amountInWords(p.net)}
          </Text>
        </View>
      </View>

      {(employer.length > 0 || tax) && (
        <View style={s.twoCol}>
          {employer.length > 0 && (
            <Ledger
              title="Paid by the company"
              rows={employer.map((e) => ({ label: e.name, value: e.amount }))}
              total={{ label: "Cost to company", value: p.ctc }}
              note="On top of the pay above, not taken from it. Cost to company = gross earnings + these."
            />
          )}
          {tax && (
            <Ledger
              title="Income tax"
              unit=""
              rows={taxSummary(tax).map((f) => ({
                label: f.label,
                value: f.value,
              }))}
            />
          )}
        </View>
      )}

      {signs.length > 0 ? (
        <View style={s.signs} wrap={false}>
          {signs.map((name) => (
            <Text key={name} style={s.sign}>
              {name}
            </Text>
          ))}
        </View>
      ) : (
        <Text style={s.remark}>This is a computer-generated payslip and needs no signature.</Text>
      )}
      {h.footerNote && <Text style={s.remark}>{h.footerNote}</Text>}

      <View style={s.foot} fixed>
        <Text>
          {h.company} · Payslip {monthLabel(p.month)} · {d.code}
        </Text>
        <Text>Generated {h.generatedAt}</Text>
      </View>
    </Page>
  );
}

/** The company's registrations from the government-rules settings, or none if they can't be read. */
async function savedRegistrations(): Promise<Registrations | null> {
  try {
    const { getSetting } = await import("@/lib/settings");
    return (await getSetting("statutory")).employer;
  } catch (err) {
    console.error("payslip registrations unavailable", err);
    return null;
  }
}

/**
 * One A4 page per payslip, in the given order. Uses only the payslip's own snapshot, plus the
 * company's PF / ESI codes, PAN, TAN and PT number for the header (read from the settings when not given).
 */
export async function payslipPdf(h: ExportHeader, slips: PayslipView[], registrations?: Registrations | null): Promise<Buffer> {
  const saved = registrations === undefined ? await savedRegistrations() : registrations;
  const reg = registrationFacts(saved);
  if (saved?.ptNumber) reg.push({ label: "PT number", value: saved.ptNumber });
  const title = slips.length === 1 ? `Payslip ${slips[0]!.details.name} ${monthLabel(slips[0]!.month)}` : `Payslips ${slips[0] ? monthLabel(slips[0].month) : ""}`;
  return renderToBuffer(
    <Document title={title} author={h.company} creator={h.company}>
      {slips.map((p) => (
        <Slip key={p.id} h={h} p={p} reg={reg} />
      ))}
    </Document>,
  );
}
