import { conversationPlace } from "./place";
import { expect, test } from "bun:test";

test("a direct message is named by its kind, not by the agent's name again", () => {
  for (const kind of ["agent_dm", "dm"] as const)
    expect(conversationPlace(kind, "Research Muse")).toEqual({
      label: "Direct message",
      text: "Direct message",
    });
  expect(conversationPlace("channel", "launch")).toEqual({ label: "launch", text: "In launch" });
});
