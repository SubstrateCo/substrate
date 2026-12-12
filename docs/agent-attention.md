# When agents run

**Activity** decides when an agent works. **Autonomy** limits what it may decide on its own. Neither grants access to a record, conversation, tool or device.

New and existing agents start at **Assigned work + Prepare**. This replaces the old DM, mention and thread switches. An agent keeps its enabled state and home computer.

## Activation table

| Input                                                      | On request  | Assigned work | Proactive   |
| ---------------------------------------------------------- | ----------- | ------------- | ----------- |
| Owner message, addressed reply, task assignment or answer  | Run         | Run           | Run         |
| Approved schedule, self-wake or automatic continuation     | Hold        | Run           | Run         |
| Responsible record or thread follow                        | Hold        | Run           | Run         |
| Subscription marked by its owner as a standing instruction | Hold        | Run           | Run         |
| Observation-only watch                                     | Skip        | Skip          | Run         |
| Memory reflection or weekly subscription review            | Run         | Run           | Run         |
| Passive thread context                                     | No start    | No start      | No start    |
| Cancellation, access change or receipt reconciliation      | Server only | Server only   | Server only |

**Run** means eligible, not necessarily a new turn. **Hold** keeps an obligation pending, subject to source expiry and replacement. **Skip** means no new work item. A skipped watch match can still count toward subscription review.

**Pause background activity** affects all your agents on the selected computer, including maintenance. You can still ask an agent to work. Pause does not stop a running turn. Disable the agent to stop its turns and prevent all starts. Pausing a single source only affects that source.

## One server pipeline

```mermaid
flowchart TD
  Event["Registered event"] --> Facts["Authenticate and load current facts"]
  Facts --> Check{"Control, replay or self-echo?"}
  Check -->|Yes| End["Apply control or skip"]
  Check -->|No| Address{"Ambiguous owner-only thread?"}
  Address -->|Yes| Model["One Vercel AI Gateway decision"]
  Model -->|Nobody| Quiet["No implicit wake"]
  Model -->|Unclear or unavailable| Ask["Ask the owner for an explicit mention"]
  Model -->|One recipient| Policy
  Address -->|No| Policy["Common admission and current settings"]
  Policy -->|Held or skipped| Wait["Wait or finish quietly"]
  Policy -->|Eligible| Queue["Steer, merge, or queue a new turn"]
  Queue --> Device["Recheck delivery, capacity and home lease"]
  Device --> Action["Home desktop: harness runtime via ACP"]
  Action --> Result["Record outcome and reconcile receipts"]
  Result -->|New event| Event
```

1. **Suppress unnecessary work.** Use source identities, not message similarity. Invalidate stale work before processing ordinary inputs. A reaction is not a request; a short answer like “Yes” can be one.
2. **Resolve known facts without a model.** Explicit mentions, direct messages, structured answers and due timers already have a target. Do not classify owner intent again.
3. **Reuse execution.** Only steer compatible live turns. Batch related pending updates without mixing unrelated sessions or including held work. The registry sets lane, mode and start eligibility. The server leases turns to the home computer and reserves device capacity for interactive work.
4. **Check effects separately.** The host executes work; it does not determine authorization. A finished turn is not proof that a task was completed.

## Replies without a mention

Use **Reply to this message** to target a specific post in a thread. The server checks the target belongs to the visible conversation and thread. An owner reply to an open text question can settle that question once, without Jev. It cannot approve a proposed action. An explicit mention takes precedence over inferring the recipient from a reply target. Quoted history and code examples do not count as explicit mentions.

Otherwise use actual authors in the channel or group thread, including its root. Channel membership alone does not count. An owner chatting with one of their agents can say "Make it shorter" without another `@mention`. Another human or another owner's agent returns the thread to normal routing. The root ID groups messages; it does not identify the intended recipient.

When several of the owner's agents have spoken, the server sends one bounded question to **Vercel AI Gateway**: which agent, if any, was addressed? Only participant names, recent speaker-labelled excerpts and the new reply are needed. The model returns a candidate index or no selection. The source message stores a pending marker; there is no executable work to claim or steer while deciding.

The server rechecks membership, visibility, billing and freshness after the call, then admits at most one owner message. A clear “nobody” stays quiet. For an unresolved decision, the owner sees an explicit-mention prompt under the latest reply. Editing, deleting or superseding the reply hides the prompt. Addressing an owner reply is interactive even when background activity is paused.

The [Effect worker](../apps/server/src/v1/agent-work/thread-decisions.ts) wakes after the message commits. It claims a 30-second lease, then calls the Vercel AI SDK outside the transaction. After eight seconds it aborts the model request and resolves without a recipient. A recovery scan picks up abandoned leases. Replies older than five minutes expire without inference.

The API server requires `AI_GATEWAY_API_KEY` and `AGENT_DECISION_MODEL` at startup. Railway preserves the API service secret and sets `AGENT_DECISION_MODEL=typesafe-ai/jev-1.14.0`. Jev answers one multiple-choice question through the AI SDK decision API. Decision models are separate from the agent's execution and memory models.

## Waiting and resuming

An owner assignment opens a task session with a private result destination. Responsible task updates join that session. Outstanding prerequisites hold the work. A blocker change tells the host to check again. Reassignment or completion invalidates pending inputs. A declined proposal settles without a new turn.

An automatic retry rechecks background controls even if the original request was direct. A timer-started turn can schedule one follow-up at least twice as far out. That follow-up cannot extend the chain. Stopping a turn cancels its pending timers. Newer routine ticks and weekly reviews replace older pending ones.

The server charges starts, tool calls, proposals, reported tokens and elapsed time to the first turn of each goal. A task update, retry or self-wake uses the remaining allowance, even if another request has started in the same conversation. A new owner request, assignment, scheduled occurrence or maintenance run starts a new allowance. [Goal limits](../packages/database/src/features/agent-work/admission/goal-budget.ts) and the [device burst limit](../packages/database/src/features/agent-work/admission/device-budget.ts) are engineering defaults. Usage checks limit subsequent starts and tool calls. They do not interrupt a native model mid-call.

## Autonomy and maintenance

| Autonomy | Independent work                                              |
| -------- | ------------------------------------------------------------- |
| Suggest  | Recommend from supplied evidence.                             |
| Prepare  | Investigate and draft privately. Propose unrequested changes. |
| Act      | Perform permitted operations within authorized scope.         |

An explicit instruction is separate from independent initiative. Approvals required by a Substrate tool still apply at Act. Direct requests can reuse the agent's session and configured workspace. For automatic work, retries, handoffs and assignments, the host starts a fresh session without passing the workspace or connected MCP servers. The harness controls its own native tools and permissions.

For a routine or standing instruction, **Allow one report** authorizes one text reply to the saved destination per run or batch. It defaults off, including for existing automations. Without permission, a scheduled report or shared subscription report goes to the owner as a proposal for that specific text and destination. Approval does not enable future sends. A new request ID does not grant a second automatic send. The server checks the current revision, destination and permission again in the publishing transaction. A private subscription suggestion can still go to the owner's agent DM.

Memory reflection keeps its isolated session, local store and cursor. Weekly subscription review keeps its eligibility, cadence and digest. Neither goes through the decision model. Maintaining a watch does not authorize it to start work at a lower Activity setting.

## Where to maintain this behavior

- [Trigger registry](../packages/contracts/src/agent-work/triggers/registry.ts): source, lane, mode, steering and turn eligibility.
- [Admission](../packages/database/src/features/agent-work/admission/admission.ts) and [delivery checks](../packages/database/src/features/agent-work/admission/activity.ts): server policy and handoff to the existing queue.
- [Thread decisions](../packages/database/src/features/agent-work/admission/messages/decision.ts) and [Gateway adapter](../apps/server/src/v1/agent-work/decision-gateway.ts): evidence, revalidation and model boundary.
- [Tool policy](../packages/database/src/features/mcp/execution/tool-policy.ts): product action decisions.

When adding a source, update the table and test what happens before and after a pause, including work already claimed. Check that one event produces at most one intended delivery and that maintenance still runs independently.
