import { z } from "zod";

export const mimeType = z
  .string()
  .max(127)
  .regex(/^[a-zA-Z0-9!#$&^_.+-]+\/[a-zA-Z0-9!#$&^_.+-]+$/)
  .pipe(z.templateLiteral([z.string(), "/", z.string()]));

export type MimeType = z.output<typeof mimeType>;
export type ImageMimeType = `image/${string}`;
