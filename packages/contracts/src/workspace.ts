import { z } from "zod";

export interface WorkspaceIdentity {
  userId: string;
  organizationId: string;
}

/** The workspace a request acts in. The server checks it against the active session. */
export const organizationId = z.string().min(1).max(200);
/** A request that names only its workspace. */
export const workspaceInput = z.object({ organizationId });

/** Paging, search and archive filters for a list of workspace records, such as contacts. */
export const recordListFields = {
  limit: z.coerce.number().int().min(1).max(100).optional(),
  afterEntityId: z.uuid().optional(),
  search: z.string().trim().max(200).optional(),
  archived: z.enum(["active", "archived", "all"]).default("active"),
};
export type RecordArchiveState = z.output<typeof recordListFields.archived>;
export type RecordArchiveView = Exclude<RecordArchiveState, "all">;

/** The file format of a record export. */
export const exportFormat = z.enum(["csv", "json"]);
export type ExportFormat = z.infer<typeof exportFormat>;
