import { setDesktopUserData } from "./app/user-data.ts";
import { app } from "electron";
import module from "node:module";
import { join } from "node:path";

// On Windows a shortcut starts another process even when the workspace is in the tray.
// Let Electron forward its arguments before loading the application bundle.
if (process.platform === "win32") setDesktopUserData();
if (process.platform === "win32" && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  // Enable the compile cache before importing the main bundle.
  module.enableCompileCache(join(app.getPath("temp"), "substrate-compile-cache"));
  await import(new URL("./app.js", import.meta.url).href);
}
