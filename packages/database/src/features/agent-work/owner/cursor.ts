import { isUuid } from "../../../core/ids";
import { ValidationError } from "../../../errors";

export function parseActivityCursor(cursor: string) {
  const split = cursor.indexOf(":");
  const timestamp = cursor.slice(0, split);
  const id = cursor.slice(split + 1);
  if (split < 1 || !/^-?\d+$/.test(timestamp) || !isUuid(id))
    throw new ValidationError("Invalid cursor.");
  const createdAt = new Date(Number(timestamp));
  if (!Number.isFinite(createdAt.getTime())) throw new ValidationError("Invalid cursor.");
  return { createdAt, id };
}
