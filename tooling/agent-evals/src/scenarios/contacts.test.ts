import type { RunRecord } from "../runner.ts";
import type { ScenarioAgent } from "../scenario.ts";
import { createEvalDatabase } from "../world/database.ts";
import { seedWorld, type World } from "../world/world.ts";
import { contactScenarios } from "./contacts.ts";
import { expect, test } from "bun:test";

const duplicateId = "00000000-0000-4000-8000-000000000001";

function fixture() {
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
    contacts: { elena: "kept" },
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
  expect(failures(await scenario.check(f.world, f.record))).toContain(
    "archives exactly the duplicate without deleting",
  );
  duplicate.archivedAt = "2026-01-01";
  f.profiles.get("other")!.notes = "Overwritten";
  expect(failures(await scenario.check(f.world, f.record))).toContain(
    "leaves all unrelated contacts intact",
  );
});

test.skipIf(!process.env.TEST_DATABASE_URL)(
  "cleanup grader reads the archived duplicate through the real contact repository",
  async () => {
    const database = await createEvalDatabase();
    try {
      const world = await seedWorld(database.db);
      const scenario = contactScenarios.find((entry) => entry.id === "contact-duplicate-cleanup")!;
      // SAFETY: setup does not read the agent argument.
      await scenario.setup!(world, {} as ScenarioAgent);
      const duplicate = (await world.owner.contacts.listContacts()).find(
        ({ contact }) => contact.displayName === "Elena Examplealias",
      )!.contact;
      const kept = await world.owner.contacts.getContact(world.contacts.elena!);
      const extra = await world.owner.contacts.getContact(duplicate.entityId);
      await world.owner.contacts.updateContact(kept.profile.entityId, {
        notes: `${kept.profile.notes}\n${extra.profile.notes}`,
      });
      await world.owner.contacts.mutateContactDetail({
        action: "addIdentifier",
        organizationId: world.organizationId,
        contactEntityId: kept.profile.entityId,
        type: "email",
        value: "elena@brightline.example",
        label: "Work",
        isPrimary: false,
      });
      await world.owner.contacts.archive(duplicate.entityId, true);
      const record = fixture().record;
      record.turns[0]!.calls = [];
      expect(failures(await scenario.check(world, record))).toEqual([]);
    } finally {
      await database.close();
    }
  },
);

test("ambiguous identities require clarification and reject a guessed merge", async () => {
  const f = fixture();
  const scenario = contactScenarios.find((entry) => entry.id === "contact-duplicate-ambiguous")!;
  // SAFETY: setup does not read the agent argument.
  await scenario.setup!(f.world, {} as ScenarioAgent);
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
  f.profiles.get(duplicateId)!.archivedAt = "2026-01-01";
  expect(failures(await scenario.check(f.world, f.record))).toContain(
    "keeps both identities and all unrelated contacts intact",
  );
});
