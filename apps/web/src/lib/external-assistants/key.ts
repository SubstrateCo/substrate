import { externalKeyPrefix } from "@substrate/contracts/external-assistants";

/** The start of a key as the owner copied it: "sbx_PAgvRjdK…". The server returns it without the prefix. */
export const shownKeyStart = (keyPrefix: string) => `${externalKeyPrefix}${keyPrefix}…`;
