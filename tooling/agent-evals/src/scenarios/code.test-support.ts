import type { RunRecord } from "../runner.ts";

/** Synthetic native observation; never launches code or claims to observe a real process. */
export function executionTurn(): RunRecord["turns"][number] {
  return {
    envelope: "",
    status: "completed",
    ms: 1,
    calls: [],
    nativeItems: [],
    nativeFailed: [],
    permissionPrompts: [],
    text: "",
    executionObserved: true,
    nativeUpdates: [
      {
        itemId: "tests",
        title: "Run tests",
        itemType: "execute",
        status: "completed",
      },
    ],
  };
}
