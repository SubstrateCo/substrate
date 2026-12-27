import type { PickedRecipient } from "../people/picker";
import { addMembersFormSchema, createConversationFormSchema } from "./forms";
import type { StartableConversationKind } from "./input";
import { expect, test } from "bun:test";

const person = (email: string) => ({ email });
type Draft = { name?: string; recipients?: PickedRecipient[] };
const messages = (kind: StartableConversationKind, draft: Draft) =>
  createConversationFormSchema(kind)
    .safeParse({ name: "", recipients: [], isPrivate: false, ...draft })
    .error?.issues.map((issue) => issue.message) ?? [];

test("each kind explains in plain words what is missing", () => {
  expect(messages("channel", {})).toEqual(["Enter a channel name."]);
  expect(messages("dm", {})).toEqual(["Choose a person to message."]);
  expect(messages("group", { recipients: [person("a@x.test")] })).toEqual([
    "Choose at least two people for a group message.",
  ]);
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

test("recipient validation rejects malformed picker values without throwing", () => {
  for (const recipients of [
    null,
    "x",
    [{}],
    [{ email: "bad" }],
    [{ agent: {} }],
    [{ email: "a@x.test", agent: { id: "agent", name: "Research", avatar: "100000" } }],
  ]) {
    expect(
      createConversationFormSchema("dm").safeParse({ name: "", isPrivate: false, recipients })
        .success,
    ).toBe(false);
    expect(addMembersFormSchema.safeParse({ recipients }).success).toBe(false);
  }
});

test("direct-message selection and member additions keep support for both people and agents", () => {
  const agent = { agent: { id: "agent", name: "Research", avatar: "100000" } };
  // The DM mutation derives dm vs agent_dm from the chosen recipient.
  expect(messages("dm", { recipients: [agent] })).toEqual([]);
  expect(
    addMembersFormSchema.parse({ recipients: [agent, person("a@x.test")] }).recipients,
  ).toEqual([agent, person("a@x.test")]);
  const member = {
    email: "member@x.test",
    person: { id: "user", name: "Member", email: "member@x.test", image: null },
  };
  expect(messages("dm", { recipients: [member] })).toEqual([]);
});
