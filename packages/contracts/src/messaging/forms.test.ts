import type { PickedRecipient } from "../people/picker";
import { createConversationFormSchema, sharingInvitationFormSchema } from "./forms";
import type { StartableConversationKind } from "./input";
import { expect, test } from "bun:test";

const person = (email: string) => ({ email });
type Draft = { name?: string; recipients?: PickedRecipient[] };
const messages = (kind: StartableConversationKind, draft: Draft) =>
  createConversationFormSchema(kind)
    .safeParse({ name: "", recipients: [], isPrivate: false, shareHistory: false, ...draft })
    .error?.issues.map((issue) => issue.message) ?? [];

test("each kind explains in plain words what is missing", () => {
  expect(messages("channel", {})).toEqual(["Enter a channel name."]);
  expect(messages("dm", {})).toEqual(["Choose a person to message."]);
  expect(messages("group", { recipients: [person("a@x.test")] })).toEqual([
    "Choose at least two people for a group message.",
  ]);
});

test("a complete draft of each kind is valid", () => {
  expect(messages("channel", { name: "launch" })).toEqual([]);
  expect(messages("dm", { recipients: [person("a@x.test")] })).toEqual([]);
  expect(messages("group", { recipients: [person("a@x.test"), person("b@x.test")] })).toEqual([]);
});

test("a DM has exactly one person and recipients stay within the server limit", () => {
  expect(messages("dm", { recipients: [person("a@x.test"), person("b@x.test")] })).toEqual([
    "Choose a person to message.",
  ]);
  const many = Array.from({ length: 31 }, (_, index) => person(`p${index}@x.test`));
  expect(messages("channel", { name: "launch", recipients: many })).toEqual([
    "Add no more than 30 people.",
  ]);
});

test("an agent DM requires one agent and no people", () => {
  const agent = { agent: { id: "agent", name: "Research", avatar: "100000" } };
  expect(messages("agent_dm", { recipients: [agent] })).toEqual([]);
  for (const recipients of [[], [person("a@x.test")], [agent, person("a@x.test")], [agent, agent]])
    expect(messages("agent_dm", { recipients })).toEqual(["Choose one of your agents."]);
});

test("sharing requires an explicit history-access acknowledgement", () => {
  expect(
    sharingInvitationFormSchema.safeParse({ email: "person@partner.com", confirmed: false })
      .success,
  ).toBe(false);
  expect(sharingInvitationFormSchema.safeParse({ email: "person@partner.com" }).success).toBe(
    false,
  );
  expect(
    sharingInvitationFormSchema.safeParse({ email: "person@partner.com", confirmed: true }).success,
  ).toBe(true);
});

test("sharing normalizes the invitation address before submission", () => {
  expect(
    sharingInvitationFormSchema.parse({ email: " person@partner.com ", confirmed: true }),
  ).toEqual({ email: "person@partner.com", confirmed: true });
});
