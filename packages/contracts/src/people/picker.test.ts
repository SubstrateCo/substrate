import { matchPeople, personFilter } from "./picker";
import { expect, test } from "bun:test";

const ada = { id: "u1", name: "Ada Lovelace", email: "ada@northstar.test" };
const bob = { id: "u2", name: "Bob Chen", email: "Bob@Northstar.test" };

test("people without email match only by name or a blank filter", () => {
  const agent = { name: "Research assistant" };
  const people = [ada, agent];
  expect(people.filter(personFilter(" LOVE "))).toEqual([ada]);
  expect(people.filter(personFilter("northstar"))).toEqual([ada]);
  expect(people.filter(personFilter("assistant"))).toEqual([agent]);
  expect(people.filter(personFilter("  "))).toEqual(people);
});

test("people match by name or email and chosen people drop out", () => {
  expect(matchPeople([ada, bob], "chen", [])).toEqual([bob]);
  expect(matchPeople([ada, bob], "NORTHSTAR", [])).toEqual([ada, bob]);
  expect(matchPeople([ada, bob], "", [{ email: "bob@northstar.test", person: bob }])).toEqual([
    ada,
  ]);
});

test("a chosen agent does not hide a person", () => {
  const agent = { id: "u1", name: "Ada's assistant", avatar: "100000" };
  expect(matchPeople([ada, bob], "", [{ agent }])).toEqual([ada, bob]);
});

test("chosen emails exclude people regardless of case or surrounding whitespace", () => {
  for (const email of ["bob@northstar.test", "Bob@Northstar.test", " Bob@Northstar.test "]) {
    expect(matchPeople([ada, bob], "northstar", [{ email, person: bob }])).toEqual([ada]);
    expect(matchPeople([ada, bob], "", [{ email }])).toEqual([ada]);
  }
});
