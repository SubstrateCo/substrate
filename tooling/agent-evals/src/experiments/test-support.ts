import type { GradedRun } from "../report.ts";
import { trialGrade } from "./grade.ts";

export function fakeGrade(scenario: string, success = true) {
  return trialGrade.parse({
    scenario,
    model: "sonnet",
    harness: "claude",
    modelId: "sonnet",
    success,
    checks: [{ name: "fixture outcome", pass: success }],
    calls: 0,
    errors: 0,
    nativeCalls: 0,
    permissionPrompts: 0,
    questions: 0,
    efficiency: 1,
    inputTokens: 12,
    outputTokens: 3,
    seconds: 0.01,
    record: {
      scenario,
      model: "sonnet",
      harness: "claude",
      modelId: "sonnet",
      replies: [],
      questions: [],
      handoffs: [],
      memory: [],
      turns: [
        {
          envelope: "fixture input",
          status: "completed",
          text: "fixture reply",
          usage: { inputTokens: 12, outputTokens: 3 },
          ms: 10,
          calls: [],
          nativeItems: [],
          nativeFailed: [],
          permissionPrompts: [],
        },
      ],
    },
  } satisfies GradedRun);
}
