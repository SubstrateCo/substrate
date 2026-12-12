import { membersByOwner } from "./members-by-owner";
import { expect, test } from "bun:test";

const person = (name: string) => ({ type: "human" as const, userId: name.toLowerCase(), name });
const agent = (name: string, ownerUserId: string | null) => ({
  type: "agent" as const,
  userId: null,
  ownerUserId,
  name,
});

const members = [
  agent("Scout", "maya"),
  person("Maya"),
  agent("Bhakti", "maya"),
  person("Adit"),
  agent("Chief", "adit"),
  agent("Stray", "gone"),
];

const outline = (groups: ReturnType<typeof membersByOwner<(typeof members)[number]>>) =>
  groups.map((group) => [group.member.name, group.agents.map((member) => member.name)]);

test("grouping reads each agent's owner once across a large conversation", () => {
  let reads = 0;
  const people = Array.from({ length: 100 }, (_, i) => person(`person-${i}`));
  const agents = people.map(({ userId }) => ({
    ...agent(`agent-${userId}`, userId),
    get ownerUserId() {
      reads++;
      return userId;
    },
  }));
  const groups = membersByOwner([...people, ...agents], () => true);
  expect(outline(groups)).toEqual(
    people
      .map(({ name }) => name)
      .sort()
      .map((name) => [name, [`agent-${name}`]]),
  );
  expect(reads).toBeLessThanOrEqual(agents.length);
});

test("each person is followed by their own agents, and agents without a listed owner come last", () => {
  expect(outline(membersByOwner(members, () => true))).toEqual([
    ["Adit", ["Chief"]],
    ["Maya", ["Bhakti", "Scout"]],
    ["Stray", []],
  ]);
});

test("a filter that matches only an agent keeps its owner above it", () => {
  expect(outline(membersByOwner(members, (member) => member.name === "Scout"))).toEqual([
    ["Maya", ["Scout"]],
  ]);
});

test("a filter that matches only a person hides that person's agents", () => {
  expect(outline(membersByOwner(members, (member) => member.name === "Adit"))).toEqual([
    ["Adit", []],
  ]);
});
