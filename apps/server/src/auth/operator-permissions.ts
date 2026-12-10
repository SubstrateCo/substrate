import { createAccessControl } from "better-auth/plugins/access";

export const operatorAccess = createAccessControl({
  workspace: ["lookup"],
  billing: ["read", "comp", "uncomp"],
} as const);

// No Better Auth user or session management rights, including impersonation.
export const operatorRoles = {
  user: operatorAccess.newRole({ workspace: [], billing: [] }),
  operator: operatorAccess.newRole({
    workspace: ["lookup"],
    billing: ["read", "comp", "uncomp"],
  }),
};
