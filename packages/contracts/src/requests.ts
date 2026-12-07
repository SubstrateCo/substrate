import { agentMarketplaceRequestOperations } from "./agents/marketplace.ts";
import { contactRequestOperations } from "./contacts/requests.ts";
import { crmRequestOperations } from "./crm/requests.ts";
import { interfaceRequestOperations } from "./interfaces/requests.ts";
import { meetingRingRequestOperations } from "./meetings/rings.ts";
import { tableRequestOperations } from "./tables/requests.ts";
import { taskRequestOperations } from "./tasks/requests.ts";

/**
 * The domain writes that record their request in the request ledger, so that a retry with the
 * same request ID runs once. Each domain declares its own. An agent tool call records under its
 * tool name instead.
 */
export const requestOperations = [
  "create_folder",
  "save_file",
  "update_file_record",
  ...contactRequestOperations,
  ...crmRequestOperations,
  ...taskRequestOperations,
  ...tableRequestOperations,
  ...interfaceRequestOperations,
  ...meetingRingRequestOperations,
  ...agentMarketplaceRequestOperations,
] as const;
export type RequestOperation = (typeof requestOperations)[number];
