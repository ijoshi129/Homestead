export type ThemeId = "sage" | "dusk" | "butter" | "sky";

export const THEME_IDS: readonly ThemeId[] = ["sage", "dusk", "butter", "sky"] as const;

// Preview swatches let the theme picker render a faithful miniature of each
// palette without switching the whole page. Values mirror globals.css.
export const THEMES: ReadonlyArray<{
  id: ThemeId;
  name: string;
  tagline: string;
  preview: { canvas: string; paper: string; hero: string; primary: string; accent: string };
}> = [
  {
    id: "sage",
    name: "Sage",
    tagline: "Pale sage and pastel pods",
    preview: { canvas: "#EFF2E9", paper: "#FFFFFF", hero: "linear-gradient(135deg, #A9BC8A, #7E9662)", primary: "#5D7A43", accent: "#C96A4F" },
  },
  {
    id: "dusk",
    name: "Dusk",
    tagline: "The same house after dark",
    preview: { canvas: "#1E221B", paper: "#2A2F26", hero: "linear-gradient(135deg, #33402A, #1E221B)", primary: "#AEC993", accent: "#E09578" },
  },
  {
    id: "butter",
    name: "Butter",
    tagline: "Warm parchment and honey",
    preview: { canvas: "#F5EEDC", paper: "#FFFDF4", hero: "linear-gradient(135deg, #E9E4C8, #C99A3F)", primary: "#8A6D2A", accent: "#C96A4F" },
  },
  {
    id: "sky",
    name: "Sky",
    tagline: "Cool porcelain blue",
    preview: { canvas: "#E9EEF2", paper: "#FFFFFF", hero: "linear-gradient(135deg, #DCE6EE, #5F7E9C)", primary: "#44637F", accent: "#C96A4F" },
  },
];

export function isThemeId(value: unknown): value is ThemeId {
  return typeof value === "string" && (THEME_IDS as readonly string[]).includes(value);
}
