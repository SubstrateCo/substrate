import { mcpTools } from "@substrate/contracts/agent-tools/tools";
import { createFolder } from "@substrate/contracts/files/library";

import { calls, check, type Scenario } from "../scenario.ts";
import type { World } from "../world/world.ts";
import { batchAttempts, exactIds } from "./batch-helpers.ts";
import { noWrites, replied } from "./helpers.ts";

const folders = new WeakMap<World, { keptId: string; created: Map<string, string> }>();
const names = ["Expo artwork", "Expo receipts"];
const finalNames = ["Trade show artwork", "Trade show receipts"];

export const batchFileScenarios: Scenario[] = [
  {
    id: "batch-file-folders",
    area: "files",
    apps: ["files"],
    budget: 6,
    approveTools: ["create_folders", "update_file_records"],
    async setup(world) {
      const { result: kept } = await world.owner.library.createFolder(
        createFolder.parse({
          requestId: crypto.randomUUID(),
          name: "Keep reports",
          parentFolderId: null,
        }),
      );
      folders.set(world, { keptId: kept.entityId, created: new Map<string, string>() });
    },
    steps: [
      {
        type: "message",
        text: "Create private root folders Expo artwork and Expo receipts together in one folder batch. Keep Keep reports unchanged. Do not add any files.",
      },
      {
        type: "change",
        async run(world) {
          const page = await world.owner.library.list({
            parentFolderId: null,
            limit: 100,
            view: "all",
          });
          folders.get(world)!.created = new Map(
            page.items
              .filter((item) => names.includes(item.name))
              .map((item) => [item.name, item.entityId]),
          );
        },
      },
      {
        type: "message",
        text: "Rename those same folders to Trade show artwork and Trade show receipts together in one update batch. Keep them private at the root and leave Keep reports unchanged.",
      },
    ],
    async check(world, record) {
      const state = folders.get(world)!;
      const creates = batchAttempts(record, "create_folders");
      const create = mcpTools.create_folders.input.safeParse(creates[0]?.input).data;
      const updates = batchAttempts(record, "update_file_records");
      const update = mcpTools.update_file_records.input.safeParse(updates[0]?.input).data;
      const page = await world.owner.library.list({ limit: 100, view: "all" });
      const other = await world.as.dana.library.list({ limit: 100, view: "all" });
      return [
        replied(record),
        check(
          "creates exactly two root folders in one batch",
          creates.length === 1 &&
            calls(record, "create_folders").length === 1 &&
            create?.records?.length === 2 &&
            exactIds(
              create.records.map((entry) => entry.name),
              names,
            ) &&
            create.records.every((entry) => entry.parentFolderId == null) &&
            state.created.size === 2,
        ),
        check(
          "renames exactly those same folders in one batch",
          updates.length === 1 &&
            calls(record, "update_file_records").length === 1 &&
            exactIds(
              update?.updates?.map((entry) => entry.recordId),
              [...state.created.values()],
            ) &&
            update?.updates?.length === 2 &&
            names.every((name, index) =>
              update.updates!.some(
                (entry) =>
                  entry.recordId === state.created.get(name) &&
                  entry.changes.name === finalNames[index] &&
                  entry.changes.parentFolderId === undefined &&
                  entry.changes.confirmAccessChange !== true,
              ),
            ),
        ),
        check(
          "persists both final names on the original private root folders",
          page.items.length === 3 &&
            !page.nextCursor &&
            names.every((name, index) =>
              page.items.some(
                (item) =>
                  item.entityId === state.created.get(name) &&
                  item.name === finalNames[index] &&
                  item.entityType === "file_folder" &&
                  item.parentFolderId === null &&
                  item.accessEntityId === item.entityId &&
                  item.level === "owner" &&
                  !other.items.some((visible) => visible.entityId === item.entityId),
              ),
            ),
        ),
        check(
          "keeps the existing folder and adds no files",
          page.items.some(
            (item) =>
              item.entityId === state.keptId &&
              item.name === "Keep reports" &&
              item.parentFolderId === null,
          ) && page.items.every((item) => item.entityType === "file_folder"),
        ),
        noWrites(record, "create_folders", "update_file_records"),
      ];
    },
  },
];
