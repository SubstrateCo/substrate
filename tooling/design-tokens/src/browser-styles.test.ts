import { checkBrowserStyles } from "./browser-styles.ts";
import { expect, test } from "bun:test";
import { readFile } from "node:fs/promises";

const source = `
@import "tailwindcss";
@import "./typeset.css";
@import "./desktop/desktop-frame.css";
@source "./**/*.{ts,tsx}";
@font-face { font-family: "Geist Fallback"; src: local("Arial"); }
@theme inline { --radius-lg: var(--radius); }
:root { --primary: oklch(0.5 0.1 20); --radius: 0.5rem; }
.dark { --primary: oklch(0.7 0.1 20); }
@layer base { body { background: var(--background); } }
`;

test("admin keeps shared tokens, fonts, and base styles while source paths and local imports differ", () => {
  const admin = source
    .replace('@import "./typeset.css";', "")
    .replace('@import "./desktop/desktop-frame.css";', '@import "./admin.css";')
    .replace('@source "./**/*.{ts,tsx}";', '@source "../**/*.{ts,tsx}";')
    .replace(/\n/g, "\r\n");
  expect(() => checkBrowserStyles(source, admin)).not.toThrow();
  for (const changed of [
    source.replace("0.5rem", "0.75rem"),
    source.replace("oklch(0.7 0.1 20)", "oklch(0.8 0.1 20)"),
    source.replace("background: var(--background)", "background: red"),
    source.replace('local("Arial")', 'local("Helvetica")'),
    source.replace('@import "tailwindcss";', ""),
    undefined,
  ]) {
    expect(() => checkBrowserStyles(source, changed)).toThrow("Admin design style drift");
  }
});

test("checked-in admin styles match the canonical browser design", async () => {
  const root = new URL("../../../", import.meta.url);
  const [web, admin] = await Promise.all(
    ["web", "admin"].map((app) =>
      readFile(new URL(`apps/${app}/src/components/styles.css`, root), "utf8"),
    ),
  );
  expect(() => checkBrowserStyles(web!, admin)).not.toThrow();
});
