import { View } from "react-native";
import { Card } from "@/components/ui/card";
import { Chip } from "@/components/ui/chip";
import { Illustration } from "@/components/ui/illustration";
import { Text } from "@/components/ui/text";
import { dateRange, hhmmLabel } from "@/lib/format";
import { REQUEST_STATUS_META, REQUEST_TYPE_META } from "@/lib/status";
import type { RequestRow } from "@/lib/types";

/** "14 – 16 Jan 2027 · 3 days", "06 Nov 2026 · 10:00 AM – 12:00 PM" */
export function requestWhen(r: RequestRow): string {
  const dates = dateRange(r.fromDate, r.toDate);
  if (r.startTime || r.endTime) return `${dates} · ${[hhmmLabel(r.startTime), hhmmLabel(r.endTime)].filter(Boolean).join(" – ")}`;
  if (r.halfDay) return `${dates} · ${r.halfDay === "FIRST" ? "First half" : "Second half"}`;
  return r.days != null ? `${dates} · ${r.days} ${r.days === 1 ? "day" : "days"}` : dates;
}

export const requestTitle = (r: RequestRow) => (r.type === "LEAVE" && r.leaveType ? r.leaveType.name : REQUEST_TYPE_META[r.type].label);

export function RequestCard({ r, onPress, showName = false }: { r: RequestRow; onPress: () => void; showName?: boolean }) {
  const s = REQUEST_STATUS_META[r.status];
  const title = requestTitle(r);
  return (
    <Card onPress={onPress} accessibilityLabel={`${showName ? `${r.employee.name}, ` : ""}${title}, ${requestWhen(r)}, ${s.label}`} style={{ padding: 16 }}>
      <View style={{ flexDirection: "row", gap: 12, alignItems: "center" }}>
        <Illustration name={REQUEST_TYPE_META[r.type].art} size={40} />
        <View style={{ flex: 1, gap: 2 }}>
          {showName && (
            <Text variant="caption" tone="ink3">
              {r.employee.name} · {r.employee.code}
            </Text>
          )}
          <Text variant="strong">{title}</Text>
          <Text variant="meta" tone="ink2">
            {requestWhen(r)}
          </Text>
        </View>
      </View>
      <Chip label={s.label} icon={s.icon} tone={s.tone} dashed={s.dashed} />
    </Card>
  );
}
