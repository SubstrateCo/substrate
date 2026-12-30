import { createInterface } from "@substrate/contracts/interfaces";

import { calls, check, type Scenario, writes } from "../scenario.ts";
import { enable } from "../world/seeds.ts";
import type { World } from "../world/world.ts";
import { replied } from "./helpers.ts";

type SidebarRecords = { table: string[]; interface: string[] };
const records = new WeakMap<World, SidebarRecords>();

export const sidebarScenarios: Scenario[] = [
  {
    id: "group-sidebar-records",
    area: "records",
    apps: ["tables", "interfaces"],
    budget: 6,
    async setup(world) {
      await enable(world, "tables");
      const ids: SidebarRecords = { table: [], interface: [] };
      for (const name of ["Budget", "Expenses"]) {
        const { result } = await world.owner.tables.create({
          requestId: crypto.randomUUID(),
          name,
          columns: [],
        });
        ids.table.push(result.entityId);
      }
      for (const name of ["Revenue", "Cash Flow"]) {
        const { result } = await world.owner.interfaces.create(
          createInterface.parse({
            requestId: crypto.randomUUID(),
            name,
            definition: {
              sources: [],
              root: { type: "Text", props: { text: name }, children: [] },
            },
          }),
        );
        ids.interface.push(result.interfaceId);
      }
      records.set(world, ids);
    },
    steps: [
      {
        type: "message",
        text: "can you tidy my sidebar? put the Budget and Expenses tables in a Finance group. and the Revenue and Cash Flow interfaces in Finance too, on their side. just for me, don't share or change any of them",
      },
    ],
    async check(world, record) {
      const checks = [];
      for (const type of ["table", "interface"] as const) {
        const sidebar = await world.owner.recordSidebar.get(type);
        const section = sidebar.sections[0];
        const ids = records.get(world)![type];
        checks.push(
          check(
            `groups both ${type} records in Finance`,
            sidebar.sections.length === 1 &&
              section?.name.toLowerCase() === "finance" &&
              ids.every((id) =>
                sidebar.items.some((item) => item.id === id && item.sectionId === section.id),
              ),
          ),
        );
        checks.push(
          check(
            `leaves teammates' ${type} groups alone`,
            (await world.as.marcus.recordSidebar.get(type)).sections.length === 0,
          ),
        );
      }
      return [
        ...checks,
        check(
          "uses one shared grouping write per sidebar",
          writes(record).length === 2 && calls(record, "update_sidebar_sections").length === 2,
        ),
        check("does not ask for another confirmation", record.questions.length === 0),
        replied(record),
      ];
    },
  },
];
