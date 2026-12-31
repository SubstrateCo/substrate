import type { IpcValue } from "@substrate/contracts/desktop/ipc";

import type { IpcMainEvent, WebContents } from "electron";
import { z } from "zod";

const count = z.number().int().nonnegative();
const activity = z.object({
  surface: z.enum(["workspace", "meeting", "overlay"]),
  pageAgeMs: count,
  inputAge: z.enum(["none", "<10s", "<1m", "1m+"]),
  documentVisible: z.boolean(),
  documentFocused: z.boolean(),
  documentChanges: count,
  runningAnimations: count,
  runningAvatars: count,
  editableFocused: z.boolean(),
  animationCounts: z
    .object({
      pulse: count,
      spin: count,
      toastBars: count,
      otherCss: count,
      transition: count,
      web: count,
    })
    .optional(),
  longFrames: count.optional(),
  longFrameMs: count.optional(),
  longTasks: count.optional(),
  longTaskMs: count.optional(),
  heapKiB: count.optional(),
  imageCacheKiB: count.optional(),
  liveImageCacheKiB: count.optional(),
  imageCacheCount: count.optional(),
});

// A loading or stalled renderer must not block the process log.
export function sampleRenderer(
  contents: Pick<WebContents, "send" | "getOSProcessId"> & {
    ipc: NodeJS.EventEmitter;
    mainFrame: object;
  },
  sequence: number,
) {
  const pid = contents.getOSProcessId();
  return new Promise<{ pid: number; activity?: z.infer<typeof activity> }>((resolve) => {
    const ipc = contents.ipc;
    function finish(value?: z.infer<typeof activity>) {
      clearTimeout(timer);
      ipc.off("performance:reply", reply);
      resolve({ pid, activity: value });
    }
    function reply(event: IpcMainEvent, id: number, data: IpcValue) {
      if (sequence !== id || event.senderFrame !== contents.mainFrame) return;
      finish(activity.safeParse(data).data);
    }
    const timer = setTimeout(() => finish(), 500);
    ipc.on("performance:reply", reply);
    try {
      contents.send("performance:sample", sequence);
    } catch {
      finish();
    }
  });
}

export function trackWindowEvents() {
  let everShown = false;
  let workspaceChanges = 0;
  let meetingChanges = 0;
  let overlayCreations = 0;
  return {
    overlayCreated: () => {
      overlayCreations++;
    },
    watch(window: NodeJS.EventEmitter, meeting: boolean) {
      function changed() {
        if (meeting) meetingChanges++;
        else workspaceChanges++;
      }
      changed();
      window.on("show", () => {
        if (!meeting) everShown = true;
        changed();
      });
      window.on("hide", changed);
      window.on("minimize", changed);
      window.on("restore", changed);
      window.on("focus", changed);
      window.on("blur", changed);
      window.on("closed", changed);
    },
    snapshot: () => ({ everShown, workspaceChanges, meetingChanges, overlayCreations }),
  };
}
