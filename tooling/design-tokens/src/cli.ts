import { checkBrowserStyles, readBrowserStyles } from "./browser-styles.ts";

checkBrowserStyles(readBrowserStyles("web"), readBrowserStyles("admin"));
console.log("Admin styles match the web source.");
