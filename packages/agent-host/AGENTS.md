# Agent host

- Keep the host portable. `apps/agent-device` injects ports into `createAgentWorkRuntime`; UI clients only observe committed state. Never import Electron or `apps/desktop`.
- Use `reconcile` for leased turns and inputs. Stop work when the agent moves away. Supply `TurnContext` from the live attempt on every tool call.
- Persist transcript and action events before acting. Keep usage totals on the attempt's finish event. Protect live turns, unfinished attempts and each agent's newest turn during retention.
- Apply reset generations before execution. Rotate epochs after required handoff turns. Let ACP manage compaction and exclude compacting sessions from claims.

## Recovery

- Report process death through `recover` with unfinished tool and replay evidence. The server decides whether to continue.
- Back off transient failures and resend unacknowledged turn ends. Mark definitive failures for attention. Report uncertain steering unless non-delivery is proven.
- Record the stop reason before closing a session so cancellation and interruption remain distinguishable from failure.

## Memory

- Deliver owner rules in the prefix and first turn. Advance memory cursors after start; retries use the recorded cursor.
- Require verified owner input for profile changes. Keeper consolidation must preserve wording and provenance. Keep private entries private across replacements. Scope background notes to the job. Hint the renderer after writes.
- Submit reflection through server admission. Use a fresh keeper session without profile memory in its prefix.

Use `src/runtime/test-support.ts` with its manual clock. Keep fake host rules and worker exits aligned with server and `apps/agent-device` behavior.
