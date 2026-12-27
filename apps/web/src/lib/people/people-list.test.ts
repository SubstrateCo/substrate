import { ownersFirst } from "./people-list";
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
