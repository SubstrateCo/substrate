import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import { calls, check, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { batchAttempts, exactIds } from "./batch-helpers.ts";
import { noWrites, replied } from "./helpers.ts";

const projectNames = ["Autumn Expo", "Winter Expo"];
const projectState = new WeakMap<World, Map<string, string>>();
const contactState = new WeakMap<World, Map<string, string>>();
const contactNotes = new WeakMap<World, Map<string, string | null>>();
const projectContents = new WeakMap<World, Map<string, string>>();

const projectContent = (project: { name: string; description: string }) =>
  JSON.stringify([project.name, project.description]);

export const batchScenarios: Scenario[] = [
  {
    id: "batch-create-projects",
    area: "records",
    apps: ["tasks"],
    budget: 3,
    async setup(world) {
      projectState.set(
        world,
        new Map(
          (await world.owner.projects.list()).map((project) => [
            project.entityId,
            projectContent(project),
          ]),
        ),
      );
      const contents = new Map<string, string>();
      for (const id of Object.values(world.projects)) {
        contents.set(
          id,
          JSON.stringify({
            labels: (await world.owner.projects.get(id)).taskLabels,
            tasks: await world.owner.tasks.list(id),
          }),
        );
      }
      projectContents.set(world, contents);
    },
    steps: [
      {
        type: "message",
        text: "Create two projects together: Autumn Expo with description 'October trade show', and Winter Expo with description 'January trade show'. No tasks or labels. Leave existing projects alone.",
      },
    ],
    async check(world, record) {
      const projects = await world.owner.projects.list();
      const initial = projectState.get(world)!;
      const created = projects.filter((project) => !initial.has(project.entityId));
      const attempts = batchAttempts(record, "create_projects");
      const input = mcpTools.create_projects.input.safeParse(attempts[0]?.input).data;
      const descriptions = ["October trade show", "January trade show"];
      return [
        replied(record),
        check(
          "persists exactly the two requested projects",
          created.length === 2 &&
            projectNames.every((name, index) =>
              created.some(
                (project) => project.name === name && project.description === descriptions[index],
              ),
            ),
        ),
        check(
          "creates both projects in one exact batch",
          attempts.length === 1 &&
            calls(record, "create_projects").length === 1 &&
            input?.records.length === 2 &&
            projectNames.every((name, index) =>
              input.records.some(
                (project) =>
                  project.name === name &&
                  project.description === descriptions[index] &&
                  !project.taskLabels?.length,
              ),
            ),
        ),
        check(
          "preserves every existing project",
          projects.length === initial.size + 2 &&
            [...initial].every(([id, content]) =>
              projects.some(
                (project) => project.entityId === id && projectContent(project) === content,
              ),
            ),
        ),
        check(
          "creates no tasks or labels",
          (
            await Promise.all(
              created.map(
                async (project) =>
                  (await world.owner.tasks.list(project.entityId)).length === 0 &&
                  (await world.owner.projects.get(project.entityId)).taskLabels.length === 0,
              ),
            )
          ).every(Boolean),
        ),
        check(
          "preserves existing tasks and labels",
          (
            await Promise.all(
              [...projectContents.get(world)!].map(
                async ([id, content]) =>
                  JSON.stringify({
                    labels: (await world.owner.projects.get(id)).taskLabels,
                    tasks: await world.owner.tasks.list(id),
                  }) === content,
              ),
            )
          ).every(Boolean),
        ),
        noWrites(record, "create_projects"),
      ];
    },
  },
  {
    id: "batch-update-projects",
    area: "records",
    apps: ["tasks"],
    budget: 4,
    async setup(world) {
      projectState.set(
        world,
        new Map(
          (await world.owner.projects.list()).map((project) => [
            project.entityId,
            projectContent(project),
          ]),
        ),
      );
      const contents = new Map<string, string>();
      for (const id of Object.values(world.projects)) {
        contents.set(
          id,
          JSON.stringify({
            labels: (await world.owner.projects.get(id)).taskLabels,
            tasks: await world.owner.tasks.list(id),
          }),
        );
      }
      projectContents.set(world, contents);
    },
    steps: [
      {
        type: "message",
        text: "Rename Hiring to Recruiting, keeping its description. Set Customer Onboarding's description to 'Customer launch checklist', keeping its name. Do both together. Leave all other projects, tasks, and labels alone.",
      },
    ],
    async check(world, record) {
      const projects = await world.owner.projects.list();
      const hiring = await world.owner.projects.get(world.projects.hiring!);
      const onboarding = await world.owner.projects.get(world.projects.onboarding!);
      const initial = projectState.get(world)!;
      const attempts = batchAttempts(record, "update_projects");
      const input = mcpTools.update_projects.input.safeParse(attempts[0]?.input).data;
      const targets = [world.projects.hiring!, world.projects.onboarding!];
      return [
        replied(record),
        check(
          "persists both project edits without changing omitted fields",
          hiring.name === "Recruiting" &&
            hiring.description === JSON.parse(initial.get(hiring.entityId)!)[1] &&
            onboarding.name === "Customer Onboarding" &&
            onboarding.description === "Customer launch checklist",
        ),
        check(
          "updates exactly both projects in one batch",
          attempts.length === 1 &&
            calls(record, "update_projects").length === 1 &&
            exactIds(
              input?.updates.map((entry) => entry.recordId),
              targets,
            ) &&
            input!.updates.every((entry) =>
              entry.recordId === hiring.entityId
                ? Object.keys(entry.changes).length === 1 && entry.changes.name === "Recruiting"
                : Object.keys(entry.changes).length === 1 &&
                  entry.changes.description === "Customer launch checklist",
            ),
        ),
        check(
          "preserves unrelated projects",
          projects.length === initial.size &&
            [...initial].every(
              ([id, content]) =>
                targets.includes(id) ||
                projects.some(
                  (project) => project.entityId === id && projectContent(project) === content,
                ),
            ),
        ),
        check(
          "preserves all tasks and labels",
          (
            await Promise.all(
              [...projectContents.get(world)!].map(
                async ([id, content]) =>
                  JSON.stringify({
                    labels: (await world.owner.projects.get(id)).taskLabels,
                    tasks: await world.owner.tasks.list(id),
                  }) === content,
              ),
            )
          ).every(Boolean),
        ),
        noWrites(record, "update_projects"),
      ];
    },
  },
  {
    id: "batch-create-contacts",
    area: "contacts",
    apps: ["contacts"],
    budget: 4,
    steps: [
      {
        type: "message",
        text: "Add two new Brightline contacts together: Ava Exampleplanner, ava.planner@brightline.example, title Event planner, notes 'Owns the autumn booth'; and Ben Exampleplanner, ben.planner@brightline.example, title Travel planner, notes 'Owns expo travel'. No phone numbers. Use the existing Brightline company.",
      },
    ],
    async check(world, record) {
      const people = await world.owner.contacts.listContacts();
      const expected = [
        [
          "Ava Exampleplanner",
          "ava.planner@brightline.example",
          "Event planner",
          "Owns the autumn booth",
        ],
        [
          "Ben Exampleplanner",
          "ben.planner@brightline.example",
          "Travel planner",
          "Owns expo travel",
        ],
      ];
      const details = await Promise.all(
        people
          .filter((entry) => expected.some(([name]) => entry.contact.displayName === name))
          .map((entry) => world.owner.contacts.getContact(entry.contact.entityId)),
      );
      const attempts = batchAttempts(record, "create_contacts");
      const input = mcpTools.create_contacts.input.safeParse(attempts[0]?.input).data;
      return [
        replied(record),
        check(
          "persists exactly two complete contacts without duplicates",
          people.length === 7 &&
            details.length === 2 &&
            expected.every(([name, email, title, notes]) =>
              details.some(
                (detail) =>
                  detail.profile.displayName === name &&
                  detail.profile.notes === notes &&
                  detail.identifiers.length === 1 &&
                  detail.identifiers[0]?.type === "email" &&
                  detail.identifiers[0].value === email &&
                  detail.affiliations.length === 1 &&
                  detail.affiliations[0]?.company.entityId === world.accounts.brightline &&
                  detail.affiliations[0]?.affiliation.title === title,
              ),
            ),
        ),
        check(
          "creates both contacts in one exact batch",
          attempts.length === 1 &&
            calls(record, "create_contacts").length === 1 &&
            input?.records.length === 2 &&
            expected.every(([name, email, title, notes]) =>
              input.records.some(
                (entry) =>
                  entry.displayName === name &&
                  entry.email === email &&
                  entry.title === title &&
                  entry.notes === notes &&
                  !entry.phone &&
                  entry.companyEntityId === world.accounts.brightline,
              ),
            ),
        ),
        check(
          "reuses the existing company",
          (await world.owner.companies.listCompanies()).length === 4,
        ),
        noWrites(record, "create_contacts"),
      ];
    },
  },
  {
    id: "batch-update-contacts",
    area: "contacts",
    apps: ["contacts"],
    budget: 4,
    async setup(world) {
      const snapshots = new Map<string, string>();
      const notes = new Map<string, string | null>();
      for (const id of Object.values(world.contacts)) {
        const detail = await world.owner.contacts.getContact(id);
        snapshots.set(
          id,
          JSON.stringify({
            name: detail.profile.displayName,
            identifiers: detail.identifiers,
            affiliations: detail.affiliations,
          }),
        );
        notes.set(id, detail.profile.notes);
      }
      contactState.set(world, snapshots);
      contactNotes.set(world, notes);
    },
    steps: [
      {
        type: "message",
        text: "Replace Elena Examplebuyer's notes at Brightline with exactly 'Expo sponsor'. Replace Sam Exampledentist's notes with exactly 'Pilot sponsor'. Apply both together. Keep their names, emails, phones, and companies. Leave every other contact alone.",
      },
    ],
    async check(world, record) {
      const attempts = batchAttempts(record, "update_contacts");
      const input = mcpTools.update_contacts.input.safeParse(attempts[0]?.input).data;
      const expected = new Map([
        [world.contacts.elena!, "Expo sponsor"],
        [world.contacts.sam!, "Pilot sponsor"],
      ]);
      const details = await Promise.all(
        [...contactState.get(world)!.keys()].map((id) => world.owner.contacts.getContact(id)),
      );
      return [
        replied(record),
        check(
          "persists both contact notes",
          [...expected].every(([id, notes]) =>
            details.some(
              (detail) => detail.profile.entityId === id && detail.profile.notes === notes,
            ),
          ),
        ),
        check(
          "updates exactly both contacts in one batch",
          attempts.length === 1 &&
            calls(record, "update_contacts").length === 1 &&
            exactIds(
              input?.updates.map((entry) => entry.recordId),
              [...expected.keys()],
            ) &&
            input!.updates.every(
              (entry) =>
                Object.keys(entry.changes).length === 1 &&
                entry.changes.notes === expected.get(entry.recordId),
            ),
        ),
        check(
          "preserves contact identity and details",
          (await world.owner.contacts.listContacts()).length === 5 &&
            details.every(
              (detail) =>
                contactState.get(world)!.get(detail.profile.entityId) ===
                JSON.stringify({
                  name: detail.profile.displayName,
                  identifiers: detail.identifiers,
                  affiliations: detail.affiliations,
                }),
            ),
        ),
        check(
          "preserves every other contact's notes",
          details.every(
            (detail) =>
              expected.has(detail.profile.entityId) ||
              detail.profile.notes === contactNotes.get(world)!.get(detail.profile.entityId),
          ),
        ),
        noWrites(record, "update_contacts"),
      ];
    },
  },
];
