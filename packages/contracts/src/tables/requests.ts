/** Table writes that a retry with the same request ID runs once. */
export const tableRequestOperations = [
  "create_table",
  "update_table",
  "mutate_table_rows",
  "table_access",
] as const;
