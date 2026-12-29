import {
  launchdTemplate,
  systemdTemplate,
  windowsTaskTemplate,
  windowsArgument,
} from "./templates.ts";
import { expect, test } from "bun:test";

test("OS templates preserve arguments with spaces and metacharacters without a shell", () => {
  const config = {
    executable: "/Applications/Substrate Device/device",
    dataDir: "/Users/a/A&B %x $HOME",
    apiUrl: "https://platform.example",
    localBootstrapFile: "/Users/a/A&B/bootstrap-token",
  };
  const launchd = launchdTemplate(config);
  expect(launchd).toContain("A&amp;B %x $HOME</string>");
  expect(launchd).toContain("<key>KeepAlive</key><true/>");
  expect(launchd).toContain(
    "<string>--local-bootstrap-file</string><string>/Users/a/A&amp;B/bootstrap-token</string>",
  );
  const systemd = systemdTemplate(config);
  expect(systemd).toContain('"/Users/a/A&B %%x $$HOME"');
  expect(systemd).toContain("UMask=0077");
  const windows = windowsTaskTemplate({
    executable: "C:\\Program Files\\Substrate\\device.exe",
    dataDir: "C:\\Users\\a\\data",
  });
  expect(windows).toContain("<LogonType>InteractiveToken</LogonType>");
  expect(windows).toContain("<RunLevel>LeastPrivilege</RunLevel>");
  expect(windows).toContain("&quot;--data-dir&quot;");
  expect(windowsArgument("C:\\path\\")).toBe('"C:\\path\\\\"');
});
