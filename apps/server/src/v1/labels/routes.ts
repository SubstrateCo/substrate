import { labelMutation } from "@substrate/contracts/labels";
import { workspaceInput } from "@substrate/contracts/workspace";

import type { Endpoints } from "../../shared/endpoint";
import { Hono } from "hono";

export function createLabelRoutes(ep: Endpoints) {
  return new Hono()
    .get("/", ...ep.workspace("query", workspaceInput, (s) => s.repositories.labels.list()))
    .post(
      "/",
      ...ep.workspaceWrite("json", labelMutation, (s, input) => {
        const { labels } = s.repositories;
        switch (input.action) {
          case "create":
            return labels.create({ name: input.name, color: input.color });
          case "update":
            return labels.update(input.id, {
              name: input.name,
              color: input.color,
              archived: input.archived,
            });
          case "delete":
            return labels.delete(input.id);
          case "assign":
            return labels.assign(input.recordId, { add: input.add, remove: input.remove });
        }
      }),
    );
}
