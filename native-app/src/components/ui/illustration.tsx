import { Image } from "expo-image";

/**
 * Fluent 3D art (MIT, assets/illustrations). Decorative only: the words beside it carry the
 * meaning. One meaning per picture (DESIGN.md §0). Never in buttons, the dock, lists or chips.
 */
const ART = {
  alarm: require("../../../assets/illustrations/alarm.png"),
  bell: require("../../../assets/illustrations/bell.png"),
  briefcase: require("../../../assets/illustrations/briefcase.png"),
  calendar: require("../../../assets/illustrations/calendar.png"),
  check: require("../../../assets/illustrations/check.png"),
  clipboard: require("../../../assets/illustrations/clipboard.png"),
  hourglass: require("../../../assets/illustrations/hourglass.png"),
  house: require("../../../assets/illustrations/house.png"),
  mailbox: require("../../../assets/illustrations/mailbox.png"),
  memo: require("../../../assets/illustrations/memo.png"),
  moon: require("../../../assets/illustrations/moon.png"),
  palm: require("../../../assets/illustrations/palm.png"),
  party: require("../../../assets/illustrations/party.png"),
  snail: require("../../../assets/illustrations/snail.png"),
  stopwatch: require("../../../assets/illustrations/stopwatch.png"),
  thumbs: require("../../../assets/illustrations/thumbs.png"),
  wave: require("../../../assets/illustrations/wave.png"),
  zzz: require("../../../assets/illustrations/zzz.png"),
} as const;

export type ArtName = keyof typeof ART;

export function Illustration({ name, size = 56 }: { name: ArtName; size?: number }) {
  return <Image source={ART[name]} style={{ width: size, height: size }} contentFit="contain" accessible={false} accessibilityElementsHidden importantForAccessibility="no-hide-descendants" />;
}
