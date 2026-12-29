import { personSearchLimit, personSearchMatches } from "./search-items";
import { describe, expect, test } from "bun:test";

const person = (id: string, name: string, email: string) => ({ id, name, email, image: null });
const people = [
  person("1", "Avery Chen", "avery@example.test"),
  person("2", "Jordan Lee", "jordan@sample.test"),
  person("3", "Sam Rivera", "sam@example.test"),
];
const agents = [{ id: "a1", name: "Research", avatar: "100000" }];

const names = (query: string) =>
  personSearchMatches(query, people, agents).map((match) => match.item.name);

describe("personSearchMatches", () => {
  test("matches the start of any name word, ignoring case", () => {
    expect(names("riv")).toEqual(["Sam Rivera"]);
    expect(names("AVE")).toEqual(["Avery Chen"]);
  });

  test("matches a full-name prefix that spans words", () => {
    expect(names("sam r")).toEqual(["Sam Rivera"]);
  });

  test("does not match letters inside a word", () => {
    expect(names("ive")).toEqual([]);
  });

  test("lists name matches before email-only matches", () => {
    expect(names("sam")).toEqual(["Sam Rivera", "Jordan Lee"]);
  });

  test("keeps later person and agent names ahead of a full list of email matches", () => {
    const contacts = Array.from({ length: 6 }, (_, index) =>
      person(String(index), `Alex ${index}`, `res${index}@example.test`),
    );
    contacts.push(person("6", "Reshma West", "west@example.test"));
    const matches = personSearchMatches("res", contacts, agents);
    expect(matches.map((match) => match.item.name)).toEqual([
      "Reshma West",
      "Research",
      "Alex 0",
      "Alex 1",
      "Alex 2",
    ]);
  });

  test("includes agents by name with their avatar identity and no redundant detail", () => {
    expect(
      personSearchMatches("res", people, agents).map(({ kind, item }) => ({
        kind,
        actor: item.actor,
        detail: item.detail,
      })),
    ).toEqual([
      {
        kind: "agent",
        actor: { kind: "agent", name: "Research", avatar: "100000", provider: null },
        detail: undefined,
      },
    ]);
  });

  test("returns nothing for a blank query", () => {
    expect(names("   ")).toEqual([]);
  });

  test("stops reading profiles once name matches fill the list", () => {
    let imagesRead = 0;
    const many = Array.from({ length: 9 }, (_, index) => ({
      ...person(String(index), `Alex ${index}`, `alex${index}@example.test`),
      get image() {
        imagesRead++;
        return null;
      },
    }));
    const matches = personSearchMatches("alex", many, []);
    expect(matches.map((match) => match.item.name)).toEqual([
      "Alex 0",
      "Alex 1",
      "Alex 2",
      "Alex 3",
      "Alex 4",
    ]);
    expect(imagesRead).toBeLessThanOrEqual(personSearchLimit);
  });
});
