import type { createRepositories } from "@substrate/database";

import type { Session, User } from "better-auth";

export interface AuthSession {
  user: Pick<User, "id" | "name" | "email" | "emailVerified" | "image" | "createdAt" | "updatedAt">;
  session: Pick<Session, "id" | "token" | "userId" | "expiresAt" | "createdAt" | "updatedAt"> & {
    activeOrganizationId?: string | null;
  };
}

export interface SettingsScope {
  session: AuthSession | null;
  role: string | null;
}

type Repositories = ReturnType<typeof createRepositories>;

export interface IdentityScope {
  session: AuthSession;
  userId: string;
  organizationId: string | null;
  installationId?: string;
}

export interface UserScope extends IdentityScope {
  owner: ReturnType<Repositories["forVerifiedOwner"]>;
}

export interface InstallationScope extends Omit<IdentityScope, "session"> {
  session?: AuthSession;
  installationId: string;
  devices: ReturnType<Repositories["forOwnerDevices"]>;
}

export interface WorkspaceScope extends IdentityScope {
  organizationId: string;
  repositories: Awaited<ReturnType<Repositories["forSession"]>>;
}

export interface DeviceScope extends Omit<IdentityScope, "session"> {
  session?: AuthSession;
  organizationId: string;
  installationId: string;
  device: Awaited<ReturnType<Repositories["forDeviceSession"]>>;
}

export type MachineWorkspaceScope = Pick<
  WorkspaceScope,
  "userId" | "organizationId" | "installationId" | "repositories"
>;
