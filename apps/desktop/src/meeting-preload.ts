import { exposeMediaBridge } from "./media-preload.ts";
import { isTrustedFrame } from "./trusted-frame.ts";

// The meeting window needs only the screen-capture bridge. The workspace window keeps the rest.
if (isTrustedFrame()) exposeMediaBridge();
