export const numberFilterOperators = ["less than", "equal to", "greater than", "between"] as const;
export type NumberFilterOperator = (typeof numberFilterOperators)[number];
