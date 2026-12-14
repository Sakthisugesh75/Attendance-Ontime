import RNDateTimePicker, {
  DateTimePickerAndroid,
} from "@react-native-community/datetimepicker";
import { CalendarDays, Clock, X } from "lucide-react-native";
import { useState } from "react";
import { Modal, Platform, Pressable, View } from "react-native";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import { dateLabel, hhmmLabel } from "@/lib/format";
import { radius, useTheme } from "@/lib/theme";

const pad = (n: number) => String(n).padStart(2, "0");
const toDate = (ymd: string) =>
  new Date(
    Number(ymd.slice(0, 4)),
    Number(ymd.slice(5, 7)) - 1,
    Number(ymd.slice(8, 10)),
    12,
  );
const toYmd = (d: Date) =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const timeDate = (hhmm: string) => {
  const d = new Date();
  d.setHours(
    Number(hhmm.slice(0, 2) || 9),
    Number(hhmm.slice(3, 5) || 0),
    0,
    0,
  );
  return d;
};

/** A pill that opens the phone's own date or time picker. Values: "2026-11-06" / "09:30". */
export function PickerField({
  label,
  mode,
  value,
  onChange,
  min,
  max,
  error,
  placeholder,
  onClear,
}: {
  label: string;
  mode: "date" | "time";
  value: string;
  onChange: (v: string) => void;
  min?: string;
  max?: string;
  error?: string | null;
  placeholder?: string;
  /** Optional values: shows a clear (x) button once something is picked */
  onClear?: () => void;
}) {
  const t = useTheme();
  const [iosOpen, setIosOpen] = useState(false);
  const [iosValue, setIosValue] = useState<Date>(new Date());
  const current =
    mode === "date"
      ? toDate(value || toYmd(new Date()))
      : timeDate(value || "09:00");
  const shown = value
    ? mode === "date"
      ? dateLabel(value)
      : hhmmLabel(value)
    : (placeholder ?? (mode === "date" ? "Pick a date" : "Pick a time"));
  const commit = (d: Date) =>
    onChange(
      mode === "date"
        ? toYmd(d)
        : `${pad(d.getHours())}:${pad(d.getMinutes())}`,
    );

  const open = () => {
    if (Platform.OS === "android") {
      DateTimePickerAndroid.open({
        value: current,
        mode,
        is24Hour: false,
        minimumDate: mode === "date" && min ? toDate(min) : undefined,
        maximumDate: mode === "date" && max ? toDate(max) : undefined,
        onChange: (e, d) => e.type === "set" && d && commit(d),
      });
    } else {
      setIosValue(current);
      setIosOpen(true);
    }
  };
  const Icon = mode === "date" ? CalendarDays : Clock;
  return (
    <View style={{ gap: 6, flex: 1 }}>
      <Text variant="meta" tone="ink2">
        {label}
      </Text>
      <Pressable
        onPress={open}
        accessibilityRole="button"
        accessibilityLabel={`${label}: ${value ? shown : "not set"}`}
        style={{
          minHeight: 48,
          borderRadius: radius.pill,
          backgroundColor: t.glass,
          borderWidth: 1,
          borderColor: error ? t.danger : t.border,
          paddingHorizontal: 16,
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Icon size={18} color={t.ink3} />
        <Text variant="body" tone={value ? "ink" : "ink3"} style={{ flex: 1 }}>
          {shown}
        </Text>
        {onClear && value ? (
          <Pressable
            onPress={onClear}
            hitSlop={12}
            accessibilityRole="button"
            accessibilityLabel={`Clear ${label}`}
            style={{
              width: 32,
              height: 32,
              borderRadius: 16,
              alignItems: "center",
              justifyContent: "center",
              marginRight: -8,
            }}
          >
            <X size={18} color={t.ink3} />
          </Pressable>
        ) : null}
      </Pressable>
      {error ? (
        <Text variant="caption" tone="danger">
          {error}
        </Text>
      ) : null}
      {Platform.OS === "ios" && (
        <Modal
          visible={iosOpen}
          transparent
          animationType="fade"
          onRequestClose={() => setIosOpen(false)}
        >
          <View
            style={{
              flex: 1,
              backgroundColor: t.overlay,
              justifyContent: "flex-end",
            }}
          >
            <View
              style={{
                backgroundColor: t.raised,
                borderTopLeftRadius: radius.card,
                borderTopRightRadius: radius.card,
                padding: 16,
                gap: 12,
              }}
            >
              <RNDateTimePicker
                value={iosValue}
                mode={mode}
                display={mode === "date" ? "inline" : "spinner"}
                minimumDate={mode === "date" && min ? toDate(min) : undefined}
                maximumDate={mode === "date" && max ? toDate(max) : undefined}
                onChange={(_, d) => d && setIosValue(d)}
              />
              <Button
                label="Done"
                onPress={() => {
                  commit(iosValue);
                  setIosOpen(false);
                }}
              />
            </View>
          </View>
        </Modal>
      )}
    </View>
  );
}

/** Pill segmented choice (types, half day). */
export function Segmented<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label?: string;
  value: T;
  options: { value: T; label: string }[];
  onChange: (v: T) => void;
}) {
  const t = useTheme();
  return (
    <View style={{ gap: 6 }}>
      {label ? (
        <Text variant="meta" tone="ink2">
          {label}
        </Text>
      ) : null}
      <View
        accessibilityRole="radiogroup"
        style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}
      >
        {options.map((o) => {
          const on = o.value === value;
          return (
            <Pressable
              key={o.value}
              onPress={() => onChange(o.value)}
              accessibilityRole="radio"
              accessibilityState={{ checked: on }}
              style={{
                minHeight: 44,
                paddingHorizontal: 16,
                borderRadius: radius.pill,
                justifyContent: "center",
                backgroundColor: on ? t.brand : t.glass,
                borderWidth: 1,
                borderColor: on ? t.brand : t.border,
              }}
            >
              <Text variant="meta" style={{ color: on ? t.brandFg : t.ink }}>
                {o.label}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  );
}
