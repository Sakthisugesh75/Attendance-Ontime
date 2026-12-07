/** @jsxRuntime automatic */
import "server-only";
import { Document, Font, Image, Page, StyleSheet, Text, View, renderToBuffer } from "@react-pdf/renderer";
import { formatValue, isNumeric } from "./definitions";
import type { ReportColumn, ReportRow } from "./types";
import type { ExportHeader } from "./xlsx";

// Same house style as the payslip PDF: a ruled letterhead box with a shaded title band, then a
// grid with a shaded, ink-ruled header and a shaded totals row. Black ink on white for printing.
const INK = "#17171a";
const MUTED = "#6b685f";
const LINE = "#c9c4b6";
const SUNKEN = "#f3f0e8";

const s = StyleSheet.create({
  page: { paddingTop: 26, paddingBottom: 40, paddingHorizontal: 26, fontSize: 8, fontFamily: "Helvetica", color: INK },
  box: { borderWidth: 1, borderColor: INK, marginBottom: 10 },
  brand: { flexDirection: "row", alignItems: "center", gap: 10, paddingVertical: 8, paddingHorizontal: 10 },
  logo: { height: 32, maxWidth: 110, objectFit: "contain" },
  company: { fontSize: 13, fontFamily: "Helvetica-Bold" },
  address: { fontSize: 7.5, color: MUTED, marginTop: 2 },
  titleBar: { backgroundColor: SUNKEN, borderTopWidth: 0.75, borderTopColor: INK, paddingVertical: 5, alignItems: "center" },
  title: { fontSize: 11, fontFamily: "Helvetica-Bold" },
  meta: { flexDirection: "row", justifyContent: "space-between", borderTopWidth: 0.75, borderTopColor: INK, paddingVertical: 3.5, paddingHorizontal: 10, fontSize: 7.5, color: MUTED },
  note: { fontSize: 8, fontFamily: "Helvetica-Oblique", marginBottom: 8 },
  table: { borderLeftWidth: 0.75, borderRightWidth: 0.75, borderColor: INK },
  head: { flexDirection: "row", backgroundColor: SUNKEN, borderTopWidth: 0.75, borderBottomWidth: 0.75, borderColor: INK },
  headCell: { fontFamily: "Helvetica-Bold", fontSize: 7.5, paddingVertical: 5, paddingHorizontal: 4 },
  row: { flexDirection: "row", borderBottomWidth: 0.5, borderBottomColor: LINE },
  cell: { paddingVertical: 3.5, paddingHorizontal: 4 },
  divider: { borderRightWidth: 0.5, borderRightColor: LINE },
  total: { flexDirection: "row", backgroundColor: SUNKEN, borderTopWidth: 0.75, borderTopColor: INK, borderBottomWidth: 1.5, borderBottomColor: INK, fontFamily: "Helvetica-Bold" },
  end: { borderTopWidth: 0.75, borderTopColor: INK },
  empty: { paddingVertical: 24, textAlign: "center", color: MUTED, borderBottomWidth: 0.75, borderBottomColor: INK },
  footer: { position: "absolute", bottom: 16, left: 26, right: 26, flexDirection: "row", justifyContent: "space-between", fontSize: 7, color: MUTED },
  signs: { flexDirection: "row", justifyContent: "space-between", gap: 24, marginTop: 44 },
  sign: { flex: 1, borderTopWidth: 0.75, borderTopColor: INK, paddingTop: 4, fontSize: 8, textAlign: "center", color: MUTED },
});

// Never split a word across lines ("Atten-dance"): wrap whole words only.
Font.registerHyphenationCallback((word) => [word]);

/** Relative column widths by kind (names and remarks get more room). */
function weight(c: ReportColumn): number {
  if (c.key === "name") return 2.4;
  if (c.key === "remarks" || c.key === "kind" || c.key === "type") return 2;
  if (c.key === "department") return 1.6;
  switch (c.kind) {
    case "date":
      return 1.4;
    case "clock":
    case "duration":
    case "pct":
      return 1.15;
    case "code":
      return 0.95;
    case "text":
      return 1.3;
    default:
      return 0.85;
  }
}

function ReportPdf({ h, columns, rows, totals }: { h: ExportHeader; columns: ReportColumn[]; rows: ReportRow[]; totals: ReportRow | null }) {
  const sum = columns.reduce((t, c) => t + weight(c), 0);
  const width = (c: ReportColumn) => `${((weight(c) / sum) * 100).toFixed(3)}%`;
  const align = (c: ReportColumn) => (isNumeric(c.kind) ? ("right" as const) : ("left" as const));

  return (
    <Document title={`${h.title} · ${h.period}`} author={h.company} creator={h.company}>
      <Page size="A4" orientation={h.orientation ?? "landscape"} style={s.page}>
        <View style={s.box}>
          <View style={s.brand}>
            {/* eslint-disable-next-line jsx-a11y/alt-text -- react-pdf Image, not an HTML img */}
            {h.logo && <Image style={s.logo} src={{ data: h.logo.data, format: h.logo.format === "jpeg" ? "jpg" : "png" }} />}
            <View style={{ flex: 1 }}>
              <Text style={s.company}>{h.company}</Text>
              {h.address && <Text style={s.address}>{h.address.replace(/\s*\n\s*/g, ", ")}</Text>}
            </View>
          </View>
          <View style={s.titleBar}>
            <Text style={s.title}>{h.title}</Text>
          </View>
          <View style={s.meta}>
            <Text>Period: {h.period}</Text>
            <Text>Generated {h.generatedAt}</Text>
          </View>
        </View>

        {h.headerNote && <Text style={s.note}>{h.headerNote}</Text>}

        <View style={s.table}>
        <View style={s.head} fixed>
          {columns.map((c, i) => (
            <Text key={c.key} style={[s.headCell, i < columns.length - 1 ? s.divider : {}, { width: width(c), textAlign: align(c) }]}>
              {c.label}
            </Text>
          ))}
        </View>

        {rows.length === 0 && <Text style={s.empty}>Nothing to report for this period.</Text>}
        {rows.map((r, i) => (
          <View key={i} style={s.row} wrap={false}>
            {columns.map((c, j) => (
              <Text key={c.key} style={[s.cell, j < columns.length - 1 ? s.divider : {}, { width: width(c), textAlign: align(c) }]}>
                {formatValue(c.kind, r[c.key] ?? null, c.key)}
              </Text>
            ))}
          </View>
        ))}
        {totals && rows.length > 0 && (
          <View style={s.total} wrap={false}>
            {columns.map((c, i) => (
              <Text key={c.key} style={[s.cell, i < columns.length - 1 ? s.divider : {}, { width: width(c), textAlign: align(c) }]}>
                {i === 0 ? "Total" : totals[c.key] === undefined ? "" : formatValue(c.kind, totals[c.key] ?? null, c.key)}
              </Text>
            ))}
          </View>
        )}

        {!(totals && rows.length > 0) && rows.length > 0 && <View style={s.end} />}
        </View>

        {!!h.signatures?.length && (
          <View style={s.signs} wrap={false}>
            {h.signatures.map((label) => (
              <Text key={label} style={s.sign}>
                {label}
              </Text>
            ))}
          </View>
        )}

        <View style={s.footer} fixed>
          <Text>{h.footerNote ? `${h.footerNote} · ` : ""}{h.company} · {h.title} · {h.period}</Text>
          <Text render={({ pageNumber, totalPages }) => `Page ${pageNumber} of ${totalPages}`} />
        </View>
      </Page>
    </Document>
  );
}

/** A4 landscape PDF of a report table. */
export function reportPdf(h: ExportHeader, columns: ReportColumn[], rows: ReportRow[], totals: ReportRow | null): Promise<Buffer> {
  return renderToBuffer(<ReportPdf h={h} columns={columns} rows={rows} totals={totals} />);
}
