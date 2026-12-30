import { meetingDiagnostic, meetingDiagnosticPrefix } from "@substrate/contracts/meetings";

import type { DiagnosticLog } from "@substrate/agent-daemon-client/diagnostic-log";

export function observeMeetingDiagnostics(
  window: {
    webContents: {
      id: number;
      mainFrame: object;
      on(
        event: "console-message",
        listener: (details: { message: string; frame: object }) => void,
      ): void;
    };
    on(event: "focus" | "blur" | "closed", listener: () => void): void;
  },
  surface: "workspace" | "meeting",
  log: DiagnosticLog,
) {
  const contents = window.webContents;
  const source = { surface, rendererId: contents.id };
  contents.on("console-message", ({ message, frame }) => {
    if (frame !== contents.mainFrame || !message.startsWith(meetingDiagnosticPrefix)) return;
    if (message.length > 2_048) return;
    try {
      const parsed = meetingDiagnostic.safeParse(
        JSON.parse(message.slice(meetingDiagnosticPrefix.length)),
      );
      if (!parsed.success) return;
      const { event, ...fields } = parsed.data;
      log(event, { ...fields, ...source });
    } catch {
      // Unrelated or malformed renderer output must not reach the local log.
    }
  });
  for (const event of ["focus", "blur", "closed"] as const)
    window.on(event, () => log(`window-${event}`, source));
}
