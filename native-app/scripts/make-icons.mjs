// Draws the app icon and splash mark: the website's white clock on the ink tile (DESIGN.md v4).
// Run from the project root, where sharp is installed: node native-app/scripts/make-icons.mjs
import sharp from "sharp";

const INK = "#151410";
const out = (f) => new URL(`../assets/${f}`, import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1");
const clock = (size, x, y, stroke) =>
  `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="${stroke}" stroke-width="2.25" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>`;
const svg = (w, h, body) => Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}">${body}</svg>`);

const S = 1024;
const tile = (size) => `<rect width="${size}" height="${size}" rx="${size * 0.22}" fill="${INK}"/>${clock(size * 0.58, size * 0.21, size * 0.21, "#FFFFFF")}`;
await Promise.all([
  // Store / legacy icon: full-bleed (the launcher masks it).
  sharp(svg(S, S, `<rect width="${S}" height="${S}" fill="${INK}"/>${clock(S * 0.58, S * 0.21, S * 0.21, "#FFFFFF")}`)).png().toFile(out("icon.png")),
  // Adaptive icon: the mark inside the 66% safe zone, on a flat ink layer.
  sharp(svg(S, S, clock(S * 0.4, S * 0.3, S * 0.3, "#FFFFFF"))).png().toFile(out("android-icon-foreground.png")),
  sharp(svg(S, S, `<rect width="${S}" height="${S}" fill="${INK}"/>`)).png().toFile(out("android-icon-background.png")),
  sharp(svg(S, S, clock(S * 0.4, S * 0.3, S * 0.3, "#000000"))).png().toFile(out("android-icon-monochrome.png")),
  // Splash: the rounded ink tile (centred on the canvas colour by the splash plugin).
  sharp(svg(512, 512, tile(512))).png().toFile(out("splash-icon.png")),
]);
console.log("Wrote native-app/assets icons");
