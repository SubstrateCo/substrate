import { externalKeyPrefix } from "@substrate/contracts/external-assistants";

/** The start of a key as the owner copied it: "sbx_PAgv9jd3…". The server stores it without the prefix. */
export const shownKeyStart = (keyPrefix: string) => `${externalKeyPrefix}${keyPrefix}…`;
