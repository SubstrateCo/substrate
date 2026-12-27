import { isUuid } from "../../core/ids";
import { ValidationError } from "../../errors";
import { z } from "zod";

const archivedCursor = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z)\|(.+)$/;
const archivedTime = z.iso.datetime({ precision: 6 }).refine((value) => !value.startsWith("0000-"));

export function parseArchivedTaskCursor(cursor: string) {
  const match = archivedCursor.exec(cursor);
  if (!match || !archivedTime.safeParse(match[1]).success || !isUuid(match[2]!))
    throw new ValidationError("Invalid cursor.");
  return { archivedAt: match[1]!, id: match[2]! };
}
