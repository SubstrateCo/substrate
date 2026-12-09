import type { PresenceCall } from "@substrate/contracts/presence";

import { conversationLabel } from "@/lib/messaging/conversations";

type CallPlace = Extract<PresenceCall, { inCall: true }>["call"];

/** Says where a person's call is, as far as the viewer may know: the channel, or who is in it. */
export function callLabel(call: CallPlace) {
  if (!call) return "In a call";
  if (call.kind === "channel")
    return `In a call in ${conversationLabel({
      kind: "channel",
      private: call.private,
      name: call.name || "Untitled channel",
    })}`;
  const [first, second, ...rest] = call.participants;
  if (!first) return "In a call";
  if (!second) return `In a call with ${first}`;
  if (!rest.length) return `In a call with ${first} and ${second}`;
  return `In a call with ${first}, ${second} and ${rest.length} more`;
}
