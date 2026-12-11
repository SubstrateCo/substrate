export interface WorkspaceIdentity {
  userId: string;
  organizationId: string;
}

export interface SessionIdentity extends WorkspaceIdentity {
  actorEntityId?: string;
}

export interface WorkspaceScope extends WorkspaceIdentity {
  actorEntityId: string;
  admin: boolean;
}

export interface OwnerSessionIdentity {
  userId: string;
  installationId?: string;
  /** The session's active organization, when it has one. */
  organizationId?: string | null;
}
