import type { RemotePublication } from "./types";

/** Discovery changed before the server could allocate this subscription. */
export class PublicationChangedError extends Error {
  constructor(readonly publications: RemotePublication[]) {
    super("The publication changed before it could be subscribed.");
    this.name = "PublicationChangedError";
  }
}
