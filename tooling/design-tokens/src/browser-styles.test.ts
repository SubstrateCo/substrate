import { checkBrowserStyles, readBrowserStyles } from "./browser-styles.ts";
import { expect, test } from "bun:test";

const index = `@import "tailwindcss";
@import "./typeset.css";
@import "./theme.css";
@source "../**/*.{ts,tsx}";`;
const web = new Map([
  ["index.css", index],
  ["typeset.css", ".typeset { font-size: 1em; }"],
  ["theme.css", ":root { --radius: 0.5rem; }"],
]);

test("admin keeps its source paths and Markdown typography", () => {
  const admin = new Map(web);
  admin.set("index.css", index.replace("../**", "../components/**").replaceAll("\n", "\r\n"));
  admin.set("typeset.css", ".typeset { font-size: 1.125em; }");
  expect(() => checkBrowserStyles(web, admin)).not.toThrow();
});

test("drift identifies changed, missing, or extra stylesheets and reordered imports", () => {
  const admin = new Map(web);
  admin.set("theme.css", ":root { --radius: 0.75rem; }");
  expect(() => checkBrowserStyles(web, admin)).toThrow("styles/theme.css");
  admin.delete("theme.css");
  expect(() => checkBrowserStyles(web, admin)).toThrow("styles/theme.css");
  expect(() => checkBrowserStyles(admin, web)).toThrow("styles/theme.css");

  const reordered = new Map(web);
  reordered.set(
    "index.css",
    index.replace(/typeset|theme/g, (name) => (name === "theme" ? "typeset" : "theme")),
  );
  expect(() => checkBrowserStyles(web, reordered)).toThrow("styles/index.css");
});

test("both entrypoints load all checked-in stylesheets and share the same design", () => {
  const source = readBrowserStyles("web");
  const admin = readBrowserStyles("admin");
  checkBrowserStyles(source, admin);
  for (const file of source.keys()) {
    if (file !== "index.css") expect(source.get("index.css")).toContain(`@import "./${file}";`);
  }
});
