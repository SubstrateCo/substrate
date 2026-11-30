/** CRM writes that a retry with the same request ID runs once. */
export const crmRequestOperations = [
  "crm_deal",
  "deal_transition",
  "crm_from_message",
  "crm_follow_up",
] as const;
