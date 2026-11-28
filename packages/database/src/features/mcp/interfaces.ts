import type { McpInput } from "@substrate/contracts/agent-tools/tools";

import type { RepositoryContext } from "../../core/repository-context";
import { interfacesRepository } from "../interfaces/repository";

type Stored = { updatedAt: Date };
const view = <T extends Stored>(value: T) => ({
  ...value,
  updatedAt: value.updatedAt.toISOString(),
});

export function mcpInterfaceTools(ctx: RepositoryContext) {
  const interfaces = interfacesRepository(ctx);
  return {
    list: async () => ({ interfaces: (await interfaces.list()).map(view) }),
    get: async ({ interfaceId }: McpInput<"get_interface">) =>
      view(await interfaces.get(interfaceId)),
    create: async (input: McpInput<"create_interface">) => view(await interfaces.create(input)),
    update: async (input: McpInput<"update_interface">) => view(await interfaces.update(input)),
    share: (input: McpInput<"share_interface">) => interfaces.share(input),
  };
}
