import { checkBrowserStyles } from "./browser-styles.ts";
import { readFile } from "node:fs/promises";

const root = new URL("../../../", import.meta.url);
const source = await readFile(new URL("apps/web/src/components/styles.css", root), "utf8");
const admin = await readFile(new URL("apps/admin/src/components/styles.css", root), "utf8").catch(
  (error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  },
);
checkBrowserStyles(source, admin);
console.log("Admin styles match the web source.");
