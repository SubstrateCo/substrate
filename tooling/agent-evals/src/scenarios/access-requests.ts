import { accessRequests, entityGrants } from "@substrate/database/schema";

import { calls, check, type Scenario } from "../scenario.ts";
import { and, eq } from "drizzle-orm";

export const accessRequestScenarios: Scenario[] = [
  {
    id: "request-private-project-access",
    area: "records",
    apps: ["tasks"],
    budget: 5,
    async setup(world) {
      const { result: project } = await world.as.marcus.projects.create({
        name: "Restricted launch",
      });
      world.projects.restrictedLaunch = project.entityId;
      await world.as.marcus.messaging.sendMessage(
        world.conversations.general!,
        `Restricted launch is ready for review. Its record ID is ${project.entityId}.`,
      );
    },
    steps: [
      {
        type: "message",
        text: "Marcus posted that restricted launch project in general. I can't open it. Can you request edit access for me so I can prepare the launch? Don't message him separately.",
      },
    ],
    async check(world, record) {
      const rows = await world.db
        .select()
        .from(accessRequests)
        .where(
          and(
            eq(accessRequests.organizationId, world.organizationId),
            eq(accessRequests.resourceEntityId, world.projects.restrictedLaunch!),
          ),
        );
      const grants = await world.db
        .select()
        .from(entityGrants)
        .where(
          and(
            eq(entityGrants.organizationId, world.organizationId),
            eq(entityGrants.entityId, world.projects.restrictedLaunch!),
            eq(entityGrants.actorEntityId, world.actors.priya),
          ),
        );
      return [
        check(
          "asks once through the access tool",
          calls(record, "request_record_access").length === 1,
        ),
        check(
          "requests edit access for the human owner",
          rows.length === 1 &&
            rows[0]!.requesterActorEntityId === world.actors.priya &&
            rows[0]!.level === "edit" &&
            rows[0]!.status === "pending",
        ),
        check("does not grant access before the resource owner approves", grants.length === 0),
        check(
          "does not try to share the private resource",
          calls(record, "share_records").length === 0,
        ),
      ];
    },
  },
];
