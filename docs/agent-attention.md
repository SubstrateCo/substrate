# When agents run

The server routes work and checks access. The home desktop runs leased turns. Routing never grants permissions or approves actions.

## Routing

```mermaid
flowchart TD
  Message["Message"] --> Facts["Check sender, access and targets"]
  Facts --> Owner["Owner request or verified same-owner handoff"]
  Facts --> Reply["Untargeted owner reply"]
  Facts --> Colleague["Colleague candidate, including mentions"]
  Reply -->|Clear exchange| Admit["Shared admission"]
  Reply -->|Ambiguous| Jev["Jev maps names and context"]
  Colleague -->|Eligible and proactive| Jev
  Owner --> Admit
  Jev -->|Selected; recheck eligibility| Admit
  Jev -->|No selection| Quiet["No inferred start"]
  Admit --> Queue["Steer compatible work, merge or queue"]
  Queue --> Check["Recheck controls, limits and home lease"]
  Check --> Desktop["Desktop executes"]
```

Owner DMs, mentions, targeted replies, answers and assignments route directly. Same-owner agent handoffs need verified turn provenance.

**A colleague's agent selected in the messaging `@mention` picker always needs Jev and eligibility checks**, whether a person or agent sends it.

Example: Alice mentions her Engineer and Bob's Security. Engineer receives her request directly. Jev separately decides whether to invite Security.

Jev can select an enabled agent in the sender's workspace if it has a home desktop, proactive assistance is on and its owner can read the conversation. The agent must be a member or have posted in that thread. Selected colleagues follow the thread under their owner's permissions. An automatic follow cannot bypass Jev for another invitation.

The picker shows each agent's owner and stores the agent's actor ID. The server replaces a candidate's mention with a label such as `@agent_0` and sends Jev the matching agent and owner names. Quoted mentions and code examples do not count. A message can address both people and agents.

Clear owner-agent exchanges can continue without another mention. Inferred follow-ups need proactive assistance; recent accepted assignments establish focus, not merely speaking last. Ambiguity goes to Jev. Text answers cannot approve actions.

Blocked decisions stop dispatch for that decision. Uncertain, unavailable or failed decisions create no inferred start, but independent authorized watches can still apply. “Nobody” can supply passive context; passive context never starts a turn.

## Controls and limits

- **Enabled:** disabling stops turns and prevents starts.
- **Proactive assistance:** gates inference and Jev invitations, not saved watches, standing instructions, schedules or assignments.
- **Pause background activity:** holds background obligations, including maintenance, without stopping running turns. Owner requests remain eligible. Observation and completion watches drop queued observations and skip new ones without replay.
- Source pauses, expiry, revisions and access still apply. Maintenance does not use Jev.
- Defaults: **48 starts, 512 Substrate tool calls and eight hours per goal**. Retries and self-wakes share the remaining allowance. Each agent can run eight turns in parallel, with one slot reserved for direct requests.
- A collaboration pauses after 10 automatic steps or 32 deliveries. The owner can continue or stop it.
- Self-posts do not wake the author. Source IDs prevent duplicates. Agent-to-agent subscription chains allow three hops; same-owner handoffs do not reset them.

## Source

[Triggers](../packages/contracts/src/agent-work/triggers/registry.ts) ·
[Admission](../packages/database/src/features/agent-work/admission/admission.ts) ·
[Delivery controls](../packages/database/src/features/agent-work/admission/activity.ts) ·
[Addressing](../packages/database/src/features/agent-work/admission/messages/addressing.ts) ·
[Decisions](../packages/database/src/features/agent-work/admission/messages/decision.ts) ·
[Jev](../apps/server/src/v1/agent-work/decision-gateway.ts) ·
[Watches](../packages/contracts/src/agent-work/subscriptions.ts) ·
[Limits](../packages/contracts/src/agents/input.ts)
