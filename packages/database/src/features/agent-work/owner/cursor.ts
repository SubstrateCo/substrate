import { isUuid } from "../../../core/ids";
import { ValidationError } from "../../../errors";

export function parseActivityCursor(cursor: string) {
  const split = cursor.indexOf(":");
  const createdAt = Number(cursor.slice(0, split));
  const id = cursor.slice(split + 1);
  const validTime =
    Number.isSafeInteger(createdAt) && Number.isFinite(new Date(createdAt).getTime());
  if (split < 1 || !validTime || !isUuid(id)) throw new ValidationError("Invalid cursor.");
  return { createdAt: new Date(createdAt), id };
}
