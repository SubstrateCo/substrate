import type { BridgeAPI } from "./ipc.ts";
import { releaseHighlightSchema } from "./release-notes.ts";
import { z } from "zod";

export const channel = "substrate:desktop-updates";
/** Main sends every status change on this channel. */
export const statusChannel = "substrate:desktop-updates:status";
/** Every workspace window must consent before an update replaces its renderer. */
export const prepareChannel = "substrate:desktop-updates:prepare";
export const prepareReplyChannel = "substrate:desktop-updates:prepare-reply";
export const preparationReplySchema = z.object({ id: z.uuid(), ready: z.boolean() }).strict();

const version = z.string().min(1);
const updateStateSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("idle") }),
  z.object({ status: z.literal("checking") }),
  /** The last check found no newer version. */
  z.object({ status: z.literal("current") }),
  /** A newer version exists. Manual installations download it from the release page. */
  z.object({ status: z.literal("available"), version }),
  z.object({ status: z.literal("downloading"), version, percent: z.number().min(0).max(100) }),
  /** Downloaded; installation requires renderer preparation and an explicit restart. */
  z.object({ status: z.literal("ready"), version }),
  /** Background work is stopping before the installer restarts the app. */
  z.object({ status: z.literal("installing"), version }),
  z.object({ status: z.literal("error") }),
]);
export type DesktopUpdateState = z.infer<typeof updateStateSchema>;

const updateStatusSchema = z.object({
  /** The running app's version. */
  appVersion: version,
  /**
   * How this installation applies updates. `automatic` downloads and installs (Windows).
   * `manual` only checks and opens the release page (unsigned macOS). `unavailable` never checks
   * (development builds and other platforms).
   */
  install: z.enum(["automatic", "manual", "unavailable"]),
  state: updateStateSchema,
});
export type DesktopUpdateStatus = z.infer<typeof updateStatusSchema>;

export const releaseNotesSchema = z.array(releaseHighlightSchema.extend({ version })).max(5);
export type DesktopReleaseNotes = z.infer<typeof releaseNotesSchema>;

export const methods = {
  get: { input: z.undefined(), output: updateStatusSchema },
  getReleaseNotes: {
    input: z.object({ previous: z.string().max(64).nullable() }),
    output: releaseNotesSchema.nullable(),
  },
  checkForUpdates: { input: z.undefined(), output: updateStatusSchema },
  /** Restart now and install a downloaded update. Only for `automatic` installations. */
  installNow: { input: z.undefined() },
  /** Open the release page of the available version. Only for `manual` installations. */
  openDownloadPage: { input: z.undefined() },
};

export type DesktopUpdatesAPI = BridgeAPI<typeof methods> & {
  onChange(callback: (status: DesktopUpdateStatus) => void): () => void;
  onPrepare?(callback: () => boolean | Promise<boolean>): () => void;
};
