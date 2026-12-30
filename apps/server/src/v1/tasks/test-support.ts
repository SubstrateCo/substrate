import { sessionFixture } from "../../auth/test-support";
import type { WorkspaceScope } from "../../shared/scope/types";
import { createTestEndpoints, createTestScopes } from "../../test-support";
import { createTasksRoutes } from "./routes";

export function taskRoutes(
  repositories: WorkspaceScope["repositories"],
  organizationId: string,
  userId = "alice",
) {
  const base = sessionFixture({ organizationId });
  const session = {
    ...base,
    user: { ...base.user, id: userId },
    session: { ...base.session, userId },
  };
  return createTasksRoutes(
    createTestEndpoints(
      createTestScopes({
        api: {
          getSession: async () => session,
          getActiveMemberRole: async () => ({ role: "owner" }),
        },
        repositories: { forSession: async () => repositories },
      }),
    ),
  );
}
