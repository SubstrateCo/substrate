import { readdirSync, readFileSync } from "node:fs";

export function readBrowserStyles(app: "web" | "admin") {
  const directory = new URL(`../../../apps/${app}/src/styles/`, import.meta.url);
  const styles = new Map<string, string>();
  for (const file of readdirSync(directory)) {
    if (file.endsWith(".css")) styles.set(file, readFileSync(new URL(file, directory), "utf8"));
  }
  return styles;
}

function sharedStyles(css: string): string {
  return css
    .replace(/\r\n/g, "\n")
    .replace(/^\s*@source\s+[^;]+;/gm, "")
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function checkBrowserStyles(web: Map<string, string>, admin: Map<string, string>): void {
  for (const file of new Set(["index.css", ...web.keys(), ...admin.keys()])) {
    const source = web.get(file);
    const copy = admin.get(file);
    // Each app has its own Markdown typography.
    if (
      source === undefined ||
      copy === undefined ||
      (file !== "typeset.css" && sharedStyles(source) !== sharedStyles(copy))
    ) {
      throw new Error(
        `Admin design style drift: compare apps/admin/src/styles/${file} with apps/web/src/styles/${file}.`,
      );
    }
  }
}
