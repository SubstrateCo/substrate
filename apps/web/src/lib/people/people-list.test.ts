import { matchesPerson, ownersFirst } from "./people-list";
import { expect, test } from "bun:test";

test("owners come first, then everyone by name regardless of when they joined", () => {
  const members = [
    { name: "Zoe", owner: false },
    { name: "Bea", owner: true },
    { name: "Ana", owner: false },
    { name: "Ada", owner: true },
  ];
  expect(
    ownersFirst(
      members,
      (member) => member.owner,
      (member) => member.name,
    ).map((member) => member.name),
  ).toEqual(["Ada", "Bea", "Ana", "Zoe"]);
});

test("a filter matches a name or an email, and a person without an email only by name", () => {
  const ada = { name: "Ada Lovelace", email: "ada@northstar.test" };
  expect(matchesPerson(ada, " LOVE ")).toBe(true);
  expect(matchesPerson(ada, "northstar")).toBe(true);
  expect(matchesPerson(ada, "grace")).toBe(false);
  expect(matchesPerson({ name: "Research assistant" }, "northstar")).toBe(false);
  expect(matchesPerson({ name: "Research assistant" }, "  ")).toBe(true);
});
