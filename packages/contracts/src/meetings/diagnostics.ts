import { z } from "zod";

export const meetingDiagnosticPrefix = "[substrate-meeting] ";

export const meetingDiagnostic = z.object({
  event: z.enum([
    "banner-shown",
    "banner-state",
    "banner-pointer-down",
    "banner-answer-click",
    "answer-cancelled",
    "answer-ready",
    "answer-sent",
    "answer-received",
    "preview-state",
    "preview-ready",
    "join-blocked",
    "join-started",
    "join-succeeded",
    "join-failed",
    "window-open-requested",
    "window-open-blocked",
    "window-opened",
    "window-focus-requested",
  ]),
  callId: z.uuid().optional(),
  ringId: z.uuid().optional(),
  windowId: z.uuid().optional(),
  hasSelection: z.boolean().optional(),
  windowClosed: z.boolean().optional(),
  matchingScope: z.boolean().optional(),
  matchingCall: z.boolean().optional(),
  matchingUser: z.boolean().optional(),
  hasChannel: z.boolean().optional(),
  hasWorkspace: z.boolean().optional(),
  joinDisabled: z.boolean().optional(),
  ended: z.boolean().optional(),
  abandoned: z.boolean().optional(),
  joined: z.boolean().optional(),
  pending: z.boolean().optional(),
  snapshotError: z.boolean().optional(),
  focused: z.boolean().optional(),
  visibility: z.enum(["visible", "hidden"]).optional(),
  reason: z.enum(["unmounted", "replaced", "window-closed"]).optional(),
  failure: z.enum(["api", "network", "unknown"]).optional(),
  status: z.number().int().min(100).max(599).optional(),
});

export type MeetingDiagnostic = z.infer<typeof meetingDiagnostic>;
