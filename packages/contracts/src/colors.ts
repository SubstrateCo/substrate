import { z } from "zod";

export type { HexColor } from "@substrate/agent-avatars/config";

export const hexColor = z.templateLiteral(["#", z.string().regex(/^[0-9a-fA-F]{6}$/)], {
  error: "Use a six-digit hex color, such as #ef4444.",
});
