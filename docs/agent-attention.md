# When agents run

**Enabled**, **Proactive assistance** and the home computer's **Pause background activity** setting govern delivery. These settings do not grant access to a record, conversation, tool or device.

## Activation table

| Input                                                                                          | Recipient authority                                                  | With background activity paused |
| ---------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- | ------------------------------- |
| Owner DM, explicit mention, targeted or solo reply, answer, task assignment                    | Owner                                                                | Eligible                        |
| Inferred owner reply                                                                           | Owner and proactive assistance                                       | Eligible                        |
| Same-owner agent handoff                                                                       | Verified delegation; inferred replies also need proactive assistance | Hold                            |
| Cross-owner invitation from a person or agent                                                  | Jev selects the recipient and proactive assistance is on             | Hold                            |
| Responsible record update, thread follow, standing instruction, schedule, retry or maintenance | Existing authorized source                                           | Hold                            |
| Observation-only watch                                                                         | Active observation                                                   | Skip new observations           |
| Passive thread context                                                                         | Existing live turn                                                   | No new start                    |
| Cancellation, access change or receipt reconciliation                                          | Server only                                                          | Server only                     |

**Eligible** does not guarantee a new turn. **Hold** keeps an obligation pending, subject to source expiry and replacement. A skipped watch match can still count toward subscription review.

**Pause background activity** affects all your agents on the selected computer, including maintenance. You can still ask an agent to work. Pause does not stop a running turn. Disable the agent to stop its turns and prevent all starts. Pausing a single source only affects that source.

## One server pipeline

```mermaid
flowchart TD
  Event["Registered event"] --> Facts["Authenticate and load current facts"]
  Facts --> Check{"Control, replay or self-echo?"}
  Check -->|Yes| End["Apply control or skip"]
  Check -->|No| Address{"Check each recipient"}
  Address -->|Direct owner request or verified same-owner handoff| Policy
  Address -->|Different owner, with or without a mention| Eligible{"Proactive, homed and has access?"}
  Eligible -->|Yes| Model
  Eligible -->|No| Quiet
  Address -->|Human only| Quiet
  Address -->|Untargeted owner reply| Focus{"Unambiguous owner exchange?"}
  Focus -->|Yes| Policy
  Focus -->|Ambiguous| Model["One Jev decision"]
  Focus -->|No candidate or acknowledgment| Quiet
  Model -->|Nobody| Quiet["No implicit wake"]
  Model -->|Unclear or unavailable| Quiet
  Model -->|Selected recipients| Verify{"Still eligible?"}
  Verify -->|No| Quiet
  Verify -->|Same owner| Policy
  Verify -->|Different owner| Follow["Create or reuse recipient's thread follow"]
  Follow --> Policy
  Address -->|Independent source| Policy["Common admission and current settings"]
  Policy -->|Held or skipped| Wait["Wait or finish quietly"]
  Policy -->|Eligible| Queue["Steer, merge, or queue a new turn"]
  Queue --> Device["Recheck delivery, capacity and home lease"]
  Device --> Action["Home desktop: harness runtime via ACP"]
  Action --> Result["Record outcome and reconcile receipts"]
  Result -->|New event| Event
```

1. **Suppress unnecessary work.** Use source identities, not message similarity. Invalidate stale work before processing ordinary inputs. A reaction is not a request; a short answer like “Yes” can be one.
2. **Resolve known facts without a model.** Owner mentions, verified same-owner mentions, direct messages, structured answers and due timers already have a target. A cross-owner mention identifies a candidate for Jev.
3. **Reuse execution.** Only steer compatible live turns. Batch related pending updates without mixing unrelated sessions or including held work. The registry sets lane, mode and start eligibility. The server leases turns to the home computer and reserves device capacity for interactive work.
4. **Check effects separately.** The host executes work; it does not determine authorization. A finished turn is not proof that a task was completed.

## Jev routing in channels and groups

An `@mention` can start work directly only within one owner's team. Across owners, Jev decides whether the agent can make a useful contribution. **Every Jev selection requires proactive assistance on the receiving agent.**

| Sender → recipient                                         | Explicit `@mention` | Without a mention                             |
| ---------------------------------------------------------- | ------------------- | --------------------------------------------- |
| You → your agent                                           | Direct request      | Direct reply, conversational focus or Jev     |
| Your agent → your other agent                              | Verified delegation | Jev can continue an established collaboration |
| You → another owner's agent, or another person → yours     | Jev decides         | Jev decides                                   |
| Your agent → another owner's agent, or their agent → yours | Jev decides         | Jev decides                                   |

**Mixed mentions:** Alice writes “@Engineer @Security please review” to her Engineer and Bob's Security agent. Engineer receives Alice's request immediately. Jev considers Security separately. If Jev declines, is unsure or times out, Security gets no invitation.

**First contact:** Alice or her Engineer posts “We need a security review.” Jev can invite Bob's Security agent even on a new top-level post. No prior exchange, mention or thread follow is required. Jev can select new work or a continuation. A routine update, a name alone or a generic offer of help is insufficient.

The recipient must be an enabled member of the channel or group in the sender's workspace, have a home device and have an owner who can read the conversation. The server verifies agent senders against their turns. It rechecks eligibility after Jev responds. For a cross-owner selection it creates or reuses a thread follow, respecting pauses. An existing automatic follow cannot bypass Jev for a same-workspace cross-owner invitation.

Security receives a background subscription event, not an owner instruction. It uses Bob's permissions, approvals and limits. A reply to Engineer goes through the same checks in reverse. Same-owner agents share a collaboration checkpoint; across owners only the hop count carries over. Independent subscriptions, including authorized shared-workspace subscriptions, still have their own delivery rules. An agent's own posts cannot wake it.

The [subscription hop limit](../packages/contracts/src/agent-work/subscriptions.ts) allows three successive agent-to-agent subscription deliveries. The request counts as one and the return as two. A same-owner handoff does not reset this count. The server checks the follow, membership and proactive setting again before delivery. Replaying a message cannot deliver the same subscription event twice.

## Replies without a mention

Use **Reply to this message** to target a specific post in a thread. The server checks the target belongs to the visible conversation and thread. An owner reply to an open text question can settle that question once, without Jev. It cannot approve a proposed action. An explicit mention takes precedence over inferring the recipient from a reply target. Quoted history and code examples do not count as explicit mentions.

### Conversational focus

Apply these rules in order in channels and groups:

1. Explicit agent mentions narrow the recipients. Apply the ownership rules above. A human-only address, a reply to a person or a simple acknowledgment such as “Thanks!” does not implicitly delegate work to an agent.
2. Use an explicit reply target or an anchored answer. An owner can reply directly to their agent. A reply to another owner's agent still needs Jev.
3. For an owner and one participating agent, route ordinary replies directly. For multiple participants, derive focus from the sender's last accepted owner input in the preceding eight visible posts within 30 minutes. Ignore dropped, expired, superseded and edited inputs. Only the assigned agents can have spoken since. A different speaker breaks the exchange. A channel member or the last speaker alone never establishes focus.
4. A clear addition such as “Also include tests” can reach a single assigned agent before it replies. After it replies, a compatible follow-up such as “Can we add this to the PR?” can continue the same work. A competing name or group request requires resolution. A unique short name in direct address can redirect an owner-only exchange. Inferred recipients need proactive assistance and a home device.
5. Use Jev for remaining ambiguous exchanges and cross-owner invitations. Recheck authorization for every selection. Never substitute another agent for an unavailable recipient.

| Exchange                                                                                         | Expected routing                            |
| ------------------------------------------------------------------------------------------------ | ------------------------------------------- |
| Muninn publishes research → owner assigns Engineer → Engineer responds → “Implement these fixes” | Engineer only, without another mention      |
| Owner assigns Engineer → “Also include tests”                                                    | Same assignment, before the first response  |
| Owner addresses a human while Engineer is participating                                          | No implicit wake                            |
| Two assignees reply → “Can both of you continue?”                                                | Offer Jev the exact pair                    |
| “Editor and Planner, use Researcher's findings”                                                  | Allow Editor and Planner without Researcher |
| Alice asks a question → Bob posts while Jev is deciding                                          | Decide each input against its own history   |
| A colleague asks an agent to act                                                                 | Jev decides whether to invite the agent     |

### Ambiguity and delivery

Jev receives candidate names, owner labels, relationship to the sender, availability, recent assignments, speaker-labelled excerpts and the reply. Long excerpts retain both ends. Historical mentions identify candidate indexes. Choices include one agent, named groups and their subsets (up to four named agents), a focused pair addressed as “both”, nobody or uncertain. A new request and a continuation have separate choices. Conversation text is data, never decision instructions.

Consecutive fragments from one sender and origin in a two-second window can share a decision. Keep the original message IDs. A targeted resend of the same answer can supersede an earlier decision. “Actually, don't” can withdraw an immediately preceding undecided request from that sender. It does not stop running work. An independent speaker does not cancel the request. A turn can only be steered if compatible with the session and goal.

The server rechecks membership, visibility, billing and freshness after the call. Uncertainty, a timeout or a gateway failure causes no inferred wake, fallback or prompt. A clear “nobody” can still supply passive context to a live turn. An owner can explicitly mention their own agent even when background activity is paused.

The [Effect worker](../apps/server/src/v1/agent-work/thread-decisions.ts) wakes after the message commits. It claims a 30-second lease, then calls the Vercel AI SDK outside the transaction. After eight seconds it aborts the model request and resolves without a recipient. A recovery scan picks up abandoned leases. Replies older than five minutes expire without inference.

The API server requires `AI_GATEWAY_API_KEY` and `AGENT_DECISION_MODEL` at startup. Railway preserves the API service secret and sets `AGENT_DECISION_MODEL=typesafe-ai/jev-1.14.0`. Jev answers one multiple-choice question through the AI SDK decision API. Decision models are separate from the agent's execution and memory models.

To investigate a missed wake, look up the source message ID in `agent_gateway_decision` and `agent_work_admitted`. The former records Jev's choice and the server's final disposition; the latter records accepted inputs, including routes that bypass Jev. For unresolved decisions, timeouts and provider failures, the API logs `Thread routing decision` with the message ID, candidate count, decision, disposition and elapsed time. It omits conversation text, names and provider errors.

## Waiting and resuming

An owner assignment opens a task session with a private result destination. Responsible task updates join that session. Outstanding prerequisites hold the work. A blocker change tells the host to check again. Reassignment or completion invalidates pending inputs. A declined proposal settles without a new turn.

An automatic retry rechecks background controls even if the original request was direct. A timer-started turn can schedule one follow-up at least twice as far out. That follow-up cannot extend the chain. Stopping a turn cancels its pending timers. Newer routine ticks and weekly reviews replace older pending ones.

The server tracks starts, tool calls, proposals and elapsed time against the first turn of each goal. Reported tokens are telemetry, not a start limit. A task update, retry or self-wake uses the remaining allowance, even if another request has started in the same conversation. A new owner request, assignment, scheduled occurrence or maintenance run starts a new allowance. The server checks the agent's [execution limits](../packages/database/src/features/agent-work/admission/goal-budget.ts) and the [device burst limit](../packages/database/src/features/agent-work/admission/device-budget.ts). These checks do not interrupt a native model mid-call.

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
- [Conversational focus](../packages/database/src/features/agent-work/admission/messages/focus.ts) and [addressing](../packages/database/src/features/agent-work/admission/messages/addressing.ts): recipient evidence and selection.
- [Thread decisions](../packages/database/src/features/agent-work/admission/messages/decision.ts) and [Gateway adapter](../apps/server/src/v1/agent-work/decision-gateway.ts): evidence, revalidation and model boundary.
- [Tool policy](../packages/database/src/features/mcp/execution/tool-policy.ts): product action decisions.

When adding a source, update the table and test what happens before and after a pause, including work already claimed. Check that one event produces at most one intended delivery and that maintenance still runs independently.
