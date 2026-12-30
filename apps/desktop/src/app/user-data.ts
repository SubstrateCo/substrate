import { desktopIdentity } from "@substrate/contracts/desktop/identity";

import { app } from "electron";
import { join } from "node:path";

export function setDesktopUserData() {
  const testID = app.commandLine.hasSwitch("desktop-smoke-test")
    ? process.env.SUBSTRATE_TEST_ID
    : undefined;
  if (testID && !/^[a-zA-Z0-9-]+$/.test(testID)) throw new Error("Invalid desktop test ID.");
  const { directory } = desktopIdentity(app.isPackaged);
  app.setPath(
    "userData",
    join(app.getPath("appData"), directory, ...(testID ? ["tests", testID] : [])),
  );
}
