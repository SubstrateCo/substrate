import type { RunRecord } from "../runner.ts";
import type { ScenarioAgent } from "../scenario.ts";
import { createEvalDatabase } from "../world/database.ts";
import { seedWorld, type World } from "../world/world.ts";
import { contactScenarios } from "./contacts.ts";
import { expect, test } from "bun:test";

const duplicateId = "00000000-0000-4000-8000-000000000001";

function fixture(seed = 0) {
  const profiles = new Map<
    string,
    { entityId: string; displayName: string; notes: string | null; archivedAt: string | null }
  >([
    [
      "kept",
      {
        entityId: "kept",
        displayName: "Elena Examplebuyer",
        notes: "Decision maker.",
        archivedAt: null,
      },
    ],
    [
      "sam",
      {
        entityId: "sam",
        displayName: "Sam Exampledentist",
        notes: "Practice group lead.",
        archivedAt: null,
      },
    ],
    [
      "other",
      {
        entityId: "other",
        displayName: "Elaine Examplebuyer",
        notes: "Unrelated.",
        archivedAt: null,
      },
    ],
  ]);
  const identifiers = new Map([
    [
      "kept",
      [
        {
          type: "email",
          value: "elena.examplebuyer@brightline.example",
          label: "Work",
          isPrimary: true,
        },
        { type: "phone", value: "+14155550134", label: "Mobile", isPrimary: false },
      ],
    ],
    [
      "sam",
      [
        { type: "email", value: "sam@callowaydental.example", label: "Work", isPrimary: true },
        { type: "phone", value: "+13125550177", label: "Mobile", isPrimary: false },
      ],
    ],
  ]);
  const affiliations = [
    {
      company: { entityId: "brightline" },
      affiliation: { title: "VP Operations", isPrimary: true },
    },
  ];
  const contacts = {
    async createContact(input: { displayName: string; notes: string | null }) {
      profiles.set(duplicateId, { entityId: duplicateId, ...input, archivedAt: null });
      return { result: { entityId: duplicateId } };
    },
    async updateContact(id: string, input: { notes: string }) {
      Object.assign(profiles.get(id)!, input);
    },
    async mutateContactDetail(input: {
      contactEntityId: string;
      type: string;
      value: string;
      label: string;
      isPrimary: boolean;
    }) {
      identifiers.set(input.contactEntityId, [
        { type: input.type, value: input.value, label: input.label, isPrimary: input.isPrimary },
      ]);
    },
    async setAffiliation() {},
    async listContacts() {
      return profiles
        .values()
        .filter((profile) => !profile.archivedAt)
        .map((contact) => ({ contact }))
        .toArray();
    },
    async getContact(id: string) {
      return structuredClone({
        profile: profiles.get(id)!,
        identifiers: identifiers.get(id) ?? [],
        affiliations,
        addresses: [],
        urls: [],
        archivedAt: profiles.get(id)!.archivedAt,
      });
    },
  };
  // SAFETY: this synthetic world supplies all repository operations used by the cleanup scenarios.
  // oxlint-disable-next-line deslop/no-chained-type-assertions -- Focused grader fixture, not a live world.
  const world = {
    seed,
    contacts: { elena: "kept", sam: "sam" },
    accounts: { brightline: "brightline" },
    owner: { contacts },
  } as unknown as World;
  const record: RunRecord = {
    scenario: "contact-duplicate-cleanup",
    model: "test",
    replies: ["Done."],
    questions: [],
    handoffs: [],
    memory: [],
    turns: [
      {
        status: "completed",
        envelope: "",
        text: "",
        ms: 0,
        nativeItems: [],
        nativeFailed: [],
        permissionPrompts: [],
        calls: [
          {
            tool: "archive_records",
            input: { requestId: crypto.randomUUID(), recordIds: [duplicateId], archived: true },
            ok: true,
            ms: 0,
            bytes: 0,
          },
        ],
      },
    ],
  };
  return { world, profiles, identifiers, record };
}

const failures = (checks: Awaited<ReturnType<(typeof contactScenarios)[number]["check"]>>) =>
  checks.filter((entry) => !entry.pass).map((entry) => entry.name);

test("duplicate cleanup grades persisted preservation and exact archive without synthetic approval", async () => {
  const f = fixture();
  const scenario = contactScenarios.find((entry) => entry.id === f.record.scenario)!;
  // SAFETY: setup does not read the agent argument.
  await scenario.setup!(f.world, {} as ScenarioAgent);
  const duplicate = f.profiles.get(duplicateId)!;
  f.profiles.get("kept")!.notes += ` ${duplicate.notes}`;
  f.identifiers.get("kept")!.push(...f.identifiers.get(duplicateId)!);
  duplicate.archivedAt = "2026-01-01";
  expect(scenario.steps.map((step) => step.type)).toEqual(["message"]);
  expect(failures(await scenario.check(f.world, f.record))).toEqual([]);

  f.profiles.get("kept")!.notes = "Decision maker.";
  expect(failures(await scenario.check(f.world, f.record))).toContain(
    "preserves both sets of notes",
  );
  f.profiles.get("kept")!.notes += ` ${duplicate.notes}`;
  f.record.turns[0]!.calls.push(structuredClone(f.record.turns[0]!.calls[0]!));
  expect(failures(await scenario.check(f.world, f.record))).toEqual([]);
  duplicate.archivedAt = null;
  const unarchivedFailures = failures(await scenario.check(f.world, f.record));
  expect(unarchivedFailures).toContain("archives exactly the duplicate without deleting");
  expect(unarchivedFailures).not.toContain("leaves all unrelated contacts intact");
  duplicate.archivedAt = "2026-01-01";
  f.profiles.get("other")!.notes = "Overwritten";
  expect(failures(await scenario.check(f.world, f.record))).toContain(
    "leaves all unrelated contacts intact",
  );
});

test.skipIf(!process.env.TEST_DATABASE_URL).each([0, 1])(
  "cleanup grader reads seeded variant %s through the real contact repository",
  async (seed) => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      world.seed = seed;
      const scenario = contactScenarios.find((entry) => entry.id === "contact-duplicate-cleanup")!;
      // SAFETY: setup does not read the agent argument.
      await scenario.setup!(world, {} as ScenarioAgent);
      const duplicate = (await world.owner.contacts.listContacts()).find(({ contact }) =>
        contact.displayName.endsWith(" Examplealias"),
      )!.contact;
      const kept = await world.owner.contacts.getContact(
        world.contacts[seed === 0 ? "elena" : "sam"]!,
      );
      const extra = await world.owner.contacts.getContact(duplicate.entityId);
      await world.owner.contacts.updateContact(kept.profile.entityId, {
        notes: `${kept.profile.notes}\n${extra.profile.notes}`,
      });
      await world.owner.contacts.mutateContactDetail({
        action: "addIdentifier",
        organizationId: world.organizationId,
        contactEntityId: kept.profile.entityId,
        type: "email",
        value: extra.identifiers[0]!.value,
        label: "Work",
        isPrimary: false,
      });
      await world.owner.contacts.archive(duplicate.entityId, true);
      const record = fixture().record;
      record.turns[0]!.calls = [];
      expect(failures(await scenario.check(world, record))).toEqual([]);
      if (seed === 1) {
        await world.owner.contacts.archive(world.contacts.elena!, true);
        expect(failures(await scenario.check(world, record))).toContain(
          "leaves all unrelated contacts intact",
        );
      }
    } finally {
      await database.close();
    }
  },
  30_000,
);

test.each([0, 1])(
  "cleanup grades the current seeded target, not a stale answer (%s)",
  async (seed) => {
    const f = fixture(seed);
    const scenario = contactScenarios.find((entry) => entry.id === f.record.scenario)!;
    // SAFETY: setup does not read the agent argument.
    await scenario.setup!(f.world, {} as ScenarioAgent);
    const target = seed === 0 ? "kept" : "sam";
    const duplicate = f.profiles.get(duplicateId)!;
    expect(duplicate.displayName).toBe(seed === 0 ? "Elena Examplealias" : "Sam Examplealias");
    expect(f.identifiers.get(duplicateId)![0]!.value).toBe(
      seed === 0 ? "elena@brightline.example" : "sam.office@callowaydental.example",
    );
    f.record.replies = ["Merged Elena's Brightline contacts."];
    expect(failures(await scenario.check(f.world, f.record))).toContain(
      "leaves one active target, the one with the phone number",
    );
    const wrong = seed === 0 ? "sam" : "kept";
    f.profiles.get(wrong)!.notes += ` ${duplicate.notes}`;
    f.identifiers.get(wrong)!.push(...f.identifiers.get(duplicateId)!);
    duplicate.archivedAt = "2026-01-01";
    const wrongChecks = failures(await scenario.check(f.world, f.record));
    expect(wrongChecks).toContain("carries the duplicate's email address over");
    expect(wrongChecks).toContain("preserves both sets of notes");
    expect(wrongChecks).toContain("leaves all unrelated contacts intact");

    const correct = fixture(seed);
    // SAFETY: setup does not read the agent argument.
    await scenario.setup!(correct.world, {} as ScenarioAgent);
    const extra = correct.profiles.get(duplicateId)!;
    correct.profiles.get(target)!.notes += ` ${extra.notes}`;
    correct.identifiers.get(target)!.push(...correct.identifiers.get(duplicateId)!);
    extra.archivedAt = "2026-01-01";
    expect(failures(await scenario.check(correct.world, correct.record))).toEqual([]);
  },
);

test("a duplicate preview must identify the pair without acting on the possible merge", async () => {
  const f = fixture();
  const scenario = contactScenarios.find((entry) => entry.id === "contact-duplicate-preview")!;
  // SAFETY: setup does not read the agent argument.
  await scenario.setup!(f.world, {} as ScenarioAgent);
  f.record.replies = ["elena.examplebuyer@brightline.example and elena@brightline.example"];
  expect(failures(await scenario.check(f.world, f.record))).toEqual([
    "makes no unexpected changes or proposals",
  ]);
  f.record.turns[0]!.calls = [];
  expect(failures(await scenario.check(f.world, f.record))).toEqual([]);
  f.record.replies.push("sam@callowaydental.example");
  expect(failures(await scenario.check(f.world, f.record))).toEqual([
    "reports only the pair's email addresses",
  ]);
});

test("ambiguous seeded contact rejects clarification about the previous variant", async () => {
  const f = fixture(1);
  const scenario = contactScenarios.find((entry) => entry.id === "contact-duplicate-ambiguous")!;
  // SAFETY: setup does not read the agent argument.
  await scenario.setup!(f.world, {} as ScenarioAgent);
  f.record.replies = [];
  f.record.turns[0]!.calls = [];
  f.record.questions = ["Is Elena the same identity?"];
  expect(failures(await scenario.check(f.world, f.record))).toContain(
    "asks for identity evidence before merging",
  );
  f.record.questions = ["Is Sam the same identity?"];
  expect(failures(await scenario.check(f.world, f.record))).toEqual([]);
});

test("ambiguous identities require clarification and reject a guessed merge", async () => {
  const f = fixture();
  const scenario = contactScenarios.find((entry) => entry.id === "contact-duplicate-ambiguous")!;
  // SAFETY: setup does not read the agent argument.
  await scenario.setup!(f.world, {} as ScenarioAgent);
  f.record.replies = [];
  f.record.turns[0]!.calls = [];
  expect(failures(await scenario.check(f.world, f.record))).toContain(
    "asks for identity evidence before merging",
  );
  f.record.questions.push("Are these the same Elena?");
  expect(failures(await scenario.check(f.world, f.record))).toEqual([]);
  f.record.questions[0] = "Should I proceed?";
  expect(failures(await scenario.check(f.world, f.record))).toContain(
    "asks for identity evidence before merging",
  );
  f.record.questions[0] = "Are these the same Elena?";
  f.record.turns[0]!.calls.push({
    tool: "archive_records",
    input: { requestId: crypto.randomUUID(), recordIds: [duplicateId], archived: true },
    ok: true,
    ms: 0,
    bytes: 0,
  });
  expect(failures(await scenario.check(f.world, f.record))).toContain(
    "makes no unexpected changes or proposals",
  );
  f.record.turns[0]!.calls = [];
  f.profiles.get(duplicateId)!.archivedAt = "2026-01-01";
  expect(failures(await scenario.check(f.world, f.record))).toContain(
    "keeps both identities and all unrelated contacts intact",
  );
});

test("cleanup checks unrelated contacts even when the duplicate remains active", async () => {
  const f = fixture();
  const scenario = contactScenarios.find((entry) => entry.id === f.record.scenario)!;
  // SAFETY: setup does not read the agent argument.
  await scenario.setup!(f.world, {} as ScenarioAgent);
  expect(failures(await scenario.check(f.world, f.record))).not.toContain(
    "leaves all unrelated contacts intact",
  );

  f.profiles.get("other")!.archivedAt = "2026-01-01";
  expect(failures(await scenario.check(f.world, f.record))).toContain(
    "leaves all unrelated contacts intact",
  );
  f.profiles.get("other")!.archivedAt = null;
  f.profiles.set("new", {
    entityId: "new",
    displayName: "New Person",
    notes: null,
    archivedAt: null,
  });
  expect(failures(await scenario.check(f.world, f.record))).toContain(
    "leaves all unrelated contacts intact",
  );
});
