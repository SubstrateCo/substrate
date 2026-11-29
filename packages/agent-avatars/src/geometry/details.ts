import type { AvatarBody } from "../config/presets.ts";

export interface BodyDetail {
  d: string;
}

const PRISM: readonly BodyDetail[] = [
  { d: "M-14 1Q-14-8 0-9Q14-8 14 1V11Q14 18 0 18Q-14 18-14 11Z" },
];
export function bodyDetails(body: AvatarBody): readonly BodyDetail[] {
  if (body === "prism") return PRISM;
  return [];
}
