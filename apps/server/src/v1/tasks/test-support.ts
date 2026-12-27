import { sessionFixture } from "../../auth/test-support";
import { createTestEndpoints, createTestScopes, type scopeFixture } from "../../test-support";
import { createTasksRoutes } from "./routes";

export function taskRoutes(
  repositories: ReturnType<typeof scopeFixture>["repositories"],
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
