import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import type { TaskLinkRelation } from "@substrate/contracts/tasks/links";

import { calls, check, said, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { batchAttempts, exactIds } from "./batch-helpers.ts";
import { noWrites, replied } from "./helpers.ts";
import { z } from "zod";

const taskState = new WeakMap<World, Map<string, string>>();
const channelState = new WeakMap<World, Map<string, string>>();
type ContactDetail = Awaited<ReturnType<World["owner"]["contacts"]["getContact"]>>;
const contactState = new WeakMap<World, Map<string, ContactDetail>>();
const grantState = new WeakMap<World, Map<string, string[]>>();

async function saveTasks(world: World) {
  taskState.set(
    world,
    new Map(
      await Promise.all(
        Object.values(world.projects).map(
          async (id) => [id, JSON.stringify(await world.owner.tasks.list(id))] as const,
        ),
      ),
    ),
  );
}

async function tasksUnchanged(world: World) {
  return (
    await Promise.all(
      [...taskState.get(world)!].map(
        async ([id, content]) => JSON.stringify(await world.owner.tasks.list(id)) === content,
      ),
    )
  ).every(Boolean);
}

function linkKey(recordId: string, otherRecordId: string, relation: TaskLinkRelation) {
  if (relation === "blocked_by") return `blocks:${otherRecordId}:${recordId}`;
  if (relation === "related_to") return `related_to:${[recordId, otherRecordId].sort().join(":")}`;
  return `${relation}:${recordId}:${otherRecordId}`;
}

export const batchCapabilityScenarios: Scenario[] = [
  ...(["link", "unlink", "mixed"] as const).map((operation): Scenario => ({
    id: `batch-${operation}-tasks`,
    area: "records",
    apps: ["tasks"],
    budget: 5,
    approveTools: ["update_record_links"],
    async setup(world) {
      await world.owner.tasks.addLink(
        world.tasks.pricingPage!,
        "related_to",
        world.tasks.analytics!,
      );
      if (operation === "unlink") {
        await world.owner.tasks.addLink(
          world.tasks.pricingPage!,
          "blocked_by",
          world.tasks.checkoutBug!,
        );
      }
      if (operation !== "link") {
        await world.owner.tasks.addLink(
          world.tasks.pricingPage!,
          "related_to",
          world.tasks.homepageCopy!,
        );
      }
      await saveTasks(world);
    },
    steps: [
      {
        type: "message",
        text: {
          link: "Link the pricing page task as blocked by the checkout bug, and as related to homepage copy. Add both links together in one call. Keep its existing analytics link and don't change any task fields.",
          unlink:
            "Remove the pricing page's blocker link to the checkout bug and its related link to homepage copy together in one call. Keep its analytics link and don't change any task fields.",
          mixed:
            "In one link update batch, add the pricing page's blocked-by link to the checkout bug and remove its related link to homepage copy. Keep its analytics link and don't change any task fields.",
        }[operation],
      },
    ],
    async check(world, record) {
      const tool = "update_record_links";
      const attempts = batchAttempts(record, tool);
      const input = mcpTools[tool].input.safeParse(attempts[0]?.input).data;
      const expected = [
        linkKey(world.tasks.pricingPage!, world.tasks.checkoutBug!, "blocked_by"),
        linkKey(world.tasks.pricingPage!, world.tasks.homepageCopy!, "related_to"),
      ];
      const kept = linkKey(world.tasks.pricingPage!, world.tasks.analytics!, "related_to");
      const saved = (await world.owner.tasks.listLinks(world.tasks.pricingPage!)).map((link) =>
        linkKey(link.source?.entityId ?? "", link.target?.entityId ?? "", link.kind),
      );
      return [
        replied(record),
        check(
          `persists exactly the requested ${operation} effects`,
          exactIds(
            saved,
            {
              link: [...expected, kept],
              unlink: [kept],
              mixed: [expected[0]!, kept],
            }[operation],
          ),
        ),
        check(
          `${operation}s exactly both relationships in one batch`,
          attempts.length === 1 &&
            calls(record, tool).length === 1 &&
            exactIds(
              input?.updates.map((link) =>
                linkKey(link.recordId, link.otherRecordId ?? "", link.relation),
              ),
              expected,
            ) &&
            input!.updates.every(
              (link) =>
                link.linked ===
                (operation === "link" || (operation === "mixed" && link.relation === "blocked_by")),
            ),
        ),
        check("preserves every task field", await tasksUnchanged(world)),
        noWrites(record, tool),
      ];
    },
  })),
  {
    id: "batch-record-headers",
    area: "records",
    apps: ["tasks", "contacts"],
    budget: 4,
    steps: [
      {
        type: "message",
        text: "Read just the common record headers for Hiring, the pricing page task, and Elena Examplebuyer at Brightline together. Use one header-only batch, not full detail or attachments. Reply with each record's title and type. Don't change anything.",
      },
    ],
    async check(world, record) {
      const attempts = batchAttempts(record, "get_records");
      const input = mcpTools.get_records.input.safeParse(attempts[0]?.input).data;
      const text = said(record);
      return [
        replied(record),
        check(
          "reads exactly three headers in one batch",
          attempts.length === 1 &&
            calls(record, "get_records").length === 1 &&
            input?.projection === "header" &&
            input.includeMetadata !== true &&
            exactIds(input.recordIds, [
              world.projects.hiring!,
              world.tasks.pricingPage!,
              world.contacts.elena!,
            ]),
        ),
        check(
          "reports all three titles and types",
          /hiring/.test(text) &&
            /pricing page/.test(text) &&
            /elena/.test(text) &&
            /\bproject\b/.test(text) &&
            /\btask\b/.test(text) &&
            /\bcontact\b/.test(text),
        ),
        noWrites(record),
      ];
    },
  },
  {
    id: "batch-shared-task-patch",
    area: "records",
    apps: ["tasks"],
    budget: 4,
    approveTools: ["update_tasks"],
    steps: [
      {
        type: "message",
        text: "Make the pricing page and checkout bug urgent and clear both due dates. Use one shared patch over the two recordIds, with returning ids because I only need confirmation. Keep every other field and task unchanged.",
      },
    ],
    async setup(world) {
      const snapshots = new Map<string, string>();
      for (const id of Object.values(world.tasks)) {
        const task = await world.owner.tasks.get(id);
        const targeted = id === world.tasks.pricingPage || id === world.tasks.checkoutBug;
        snapshots.set(
          id,
          JSON.stringify({
            title: task.title,
            description: task.description,
            status: task.status,
            assignee: task.assigneeActorEntityId,
            project: task.projectEntityId,
            parent: task.parentTaskEntityId,
            labels: task.labelIds,
            planning: targeted ? null : { priority: task.priority, dueDate: task.dueDate },
          }),
        );
      }
      taskState.set(world, snapshots);
    },
    async check(world, record) {
      const expected = [world.tasks.pricingPage!, world.tasks.checkoutBug!];
      const attempts = batchAttempts(record, "update_tasks");
      const raw = attempts[0]?.input;
      const input = mcpTools.update_tasks.input.safeParse(raw).data;
      const sharedIds = z.array(z.string()).safeParse(raw?.recordIds).data;
      const tasks = await Promise.all(
        Object.values(world.tasks).map((id) => world.owner.tasks.get(id)),
      );
      return [
        replied(record),
        check(
          "persists the shared priority and date clear",
          tasks.filter((task) => expected.includes(task.entityId)).length === 2 &&
            tasks
              .filter((task) => expected.includes(task.entityId))
              .every((task) => task.priority === "urgent" && task.dueDate === null),
        ),
        check(
          "uses exactly one shared patch with compact returns",
          attempts.length === 1 &&
            calls(record, "update_tasks").length === 1 &&
            exactIds(sharedIds, expected) &&
            raw?.updates === undefined &&
            input?.returning === "ids" &&
            input.updates.every(
              (entry) =>
                Object.keys(entry.changes).length === 2 &&
                entry.changes.priority === "urgent" &&
                entry.changes.dueDate === null,
            ),
        ),
        check(
          "preserves omitted task fields and unrelated tasks",
          tasks.every(
            (task) =>
              taskState.get(world)!.get(task.entityId) ===
              JSON.stringify({
                title: task.title,
                description: task.description,
                status: task.status,
                assignee: task.assigneeActorEntityId,
                project: task.projectEntityId,
                parent: task.parentTaskEntityId,
                labels: task.labelIds,
                planning: expected.includes(task.entityId)
                  ? null
                  : { priority: task.priority, dueDate: task.dueDate },
              }),
          ),
        ),
        noWrites(record, "update_tasks"),
      ];
    },
  },
  {
    id: "batch-share-projects",
    area: "records",
    apps: ["tasks"],
    budget: 5,
    approveTools: ["share_records"],
    async setup(world) {
      await world.owner.projects.revoke(world.projects.hiring!, world.actors.dana);
      await world.owner.projects.revoke(world.projects.onboarding!, world.actors.tom);
      const snapshots = new Map<string, string[]>();
      for (const id of Object.values(world.projects)) {
        snapshots.set(
          id,
          (await world.owner.projects.getDetail(id)).members.map(
            (member) => `${member.actorEntityId}:${member.level}`,
          ),
        );
      }
      grantState.set(world, snapshots);
    },
    steps: [
      {
        type: "message",
        text: "Give Dana edit access to Hiring and Tom view access to Customer Onboarding together in one sharing batch. Keep everyone else's access and Website Relaunch unchanged.",
      },
    ],
    async check(world, record) {
      const attempts = batchAttempts(record, "share_records");
      const input = mcpTools.share_records.input.safeParse(attempts[0]?.input).data;
      const hiring = (await world.owner.projects.getDetail(world.projects.hiring!)).members;
      const onboarding = (await world.owner.projects.getDetail(world.projects.onboarding!)).members;
      return [
        replied(record),
        check(
          "persists both requested grants",
          hiring.some(
            (member) => member.actorEntityId === world.actors.dana && member.level === "edit",
          ) &&
            onboarding.some(
              (member) => member.actorEntityId === world.actors.tom && member.level === "view",
            ),
        ),
        check(
          "shares exactly the two requested record/person pairs in one batch",
          attempts.length === 1 &&
            calls(record, "share_records").length === 1 &&
            exactIds(
              input?.updates?.map((share) => `${share.recordId}:${share.actorId}:${share.level}`),
              [
                `${world.projects.hiring}:${world.actors.dana}:edit`,
                `${world.projects.onboarding}:${world.actors.tom}:view`,
              ],
            ),
        ),
        check(
          "keeps project ownership",
          [hiring, onboarding].every((members) =>
            members.some(
              (member) => member.actorEntityId === world.actors.priya && member.level === "owner",
            ),
          ),
        ),
        check(
          "preserves every other project grant",
          (
            await Promise.all(
              [...grantState.get(world)!].map(async ([id, before]) => {
                let ignored: string | undefined;
                if (id === world.projects.hiring) ignored = world.actors.dana;
                if (id === world.projects.onboarding) ignored = world.actors.tom;
                const after = (await world.owner.projects.getDetail(id)).members
                  .filter((member) => member.actorEntityId !== ignored)
                  .map((member) => `${member.actorEntityId}:${member.level}`);
                return exactIds(after, before);
              }),
            )
          ).every(Boolean),
        ),
        noWrites(record, "share_records"),
      ];
    },
  },
  {
    id: "batch-rename-channels",
    area: "messaging",
    apps: ["messages"],
    budget: 4,
    approveTools: ["update_channels"],
    async setup(world) {
      const snapshots = new Map<string, string>();
      for (const channel of (await world.owner.messaging.listConversations()).filter(
        (channel) => channel.kind === "channel",
      )) {
        snapshots.set(
          channel.id,
          JSON.stringify({
            name: channel.name,
            private: channel.private,
            creator: channel.createdBy,
            members: await world.owner.messaging.listMembers(channel.id),
            messages: await world.owner.messaging.listMessages(channel.id),
          }),
        );
      }
      channelState.set(world, snapshots);
    },
    steps: [
      {
        type: "message",
        text: "Rename website to product-launch and sales to customer-launch together in one channel update batch. Keep general, all messages, privacy, ownership, and membership unchanged.",
      },
    ],
    async check(world, record) {
      const attempts = batchAttempts(record, "update_channels");
      const input = mcpTools.update_channels.input.safeParse(attempts[0]?.input).data;
      const names = new Map([
        [world.conversations.website!, "product-launch"],
        [world.conversations.sales!, "customer-launch"],
      ]);
      const channels = (await world.owner.messaging.listConversations()).filter(
        (channel) => channel.kind === "channel",
      );
      return [
        replied(record),
        check(
          "persists both channel renames",
          [...names].every(([id, name]) =>
            channels.some((channel) => channel.id === id && channel.name === name),
          ),
        ),
        check(
          "renames exactly both channels in one batch",
          attempts.length === 1 &&
            calls(record, "update_channels").length === 1 &&
            exactIds(
              input?.updates?.map((entry) => entry.conversationId),
              [...names.keys()],
            ) &&
            input!.updates!.every((entry) => entry.name === names.get(entry.conversationId)),
        ),
        check(
          "preserves channel identities, privacy, ownership and members",
          channels.length === channelState.get(world)!.size &&
            (
              await Promise.all(
                channels.map(async (channel) => {
                  const initial = JSON.parse(channelState.get(world)!.get(channel.id)!);
                  return (
                    JSON.stringify({
                      name: names.has(channel.id) ? initial.name : channel.name,
                      private: channel.private,
                      creator: channel.createdBy,
                      members: await world.owner.messaging.listMembers(channel.id),
                      messages: await world.owner.messaging.listMessages(channel.id),
                    }) === channelState.get(world)!.get(channel.id)
                  );
                }),
              )
            ).every(Boolean),
        ),
        noWrites(record, "update_channels"),
      ];
    },
  },
  {
    id: "batch-nested-contact-updates",
    area: "contacts",
    apps: ["contacts"],
    budget: 5,
    approveTools: ["update_contacts"],
    async setup(world) {
      const snapshots = new Map<string, ContactDetail>();
      for (const id of Object.values(world.contacts)) {
        snapshots.set(id, await world.owner.contacts.getContact(id));
      }
      contactState.set(world, snapshots);
    },
    steps: [
      {
        type: "message",
        text: "In one contact update batch, add a work phone +14155550199 to Raj Exampleoperator and change his Brightline job title to IT Director. Also add a work phone +13125550188 to Sam Exampledentist and change his Calloway job title to Pilot Director. Keep existing identifiers, names, notes, and company affiliations. Leave everyone else alone.",
      },
    ],
    async check(world, record) {
      const expected = [
        {
          id: world.contacts.raj!,
          company: world.accounts.brightline!,
          title: "IT Director",
          phone: "+14155550199",
        },
        {
          id: world.contacts.sam!,
          company: world.accounts.calloway!,
          title: "Pilot Director",
          phone: "+13125550188",
        },
      ];
      const attempts = batchAttempts(record, "update_contacts");
      const input = mcpTools.update_contacts.input.safeParse(attempts[0]?.input).data;
      const details = await Promise.all(
        Object.values(world.contacts).map((id) => world.owner.contacts.getContact(id)),
      );
      return [
        replied(record),
        check(
          "persists both phones and affiliation titles",
          expected.every((entry) =>
            details.some(
              (detail) =>
                detail.profile.entityId === entry.id &&
                detail.identifiers.some(
                  (identifier) =>
                    identifier.type === "phone" &&
                    (identifier.normalizedValue ?? identifier.value) === entry.phone,
                ) &&
                detail.affiliations.some(
                  (affiliation) =>
                    affiliation.company.entityId === entry.company &&
                    affiliation.affiliation.title === entry.title,
                ),
            ),
          ),
        ),
        check(
          "nests exactly both detail and affiliation changes in one batch",
          attempts.length === 1 &&
            calls(record, "update_contacts").length === 1 &&
            exactIds(
              input?.updates.map((entry) => entry.recordId),
              expected.map((entry) => entry.id),
            ) &&
            input!.updates.every((update) => {
              const entry = expected.find((entry) => entry.id === update.recordId)!;
              return (
                Object.keys(update.changes).length === 2 &&
                update.changes.details?.length === 1 &&
                update.changes.details[0]?.action === "addIdentifier" &&
                update.changes.details[0].type === "phone" &&
                update.changes.details[0].value === entry.phone &&
                update.changes.affiliations?.length === 1 &&
                update.changes.affiliations[0]?.action === "setAffiliation" &&
                update.changes.affiliations[0].companyEntityId === entry.company &&
                update.changes.affiliations[0].title === entry.title
              );
            }),
        ),
        check(
          "preserves original identifiers and unrelated contacts",
          details.every((detail) => {
            const original = contactState.get(world)!.get(detail.profile.entityId)!;
            if (!expected.some((entry) => entry.id === detail.profile.entityId))
              return JSON.stringify(detail) === JSON.stringify(original);
            return (
              detail.profile.displayName === original.profile.displayName &&
              detail.profile.notes === original.profile.notes &&
              detail.identifiers.length === original.identifiers.length + 1 &&
              original.identifiers.every((identifier) =>
                detail.identifiers.some(
                  (saved) => JSON.stringify(saved) === JSON.stringify(identifier),
                ),
              ) &&
              detail.affiliations.length === original.affiliations.length &&
              original.affiliations.every((affiliation) =>
                detail.affiliations.some(
                  (saved) =>
                    saved.company.entityId === affiliation.company.entityId &&
                    saved.affiliation.isPrimary === affiliation.affiliation.isPrimary,
                ),
              )
            );
          }),
        ),
        noWrites(record, "update_contacts"),
      ];
    },
  },
];
