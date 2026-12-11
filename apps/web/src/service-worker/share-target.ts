import { readShareRequest } from "../lib/sharing/payload";
import type { ShareDraft } from "../lib/sharing/store";

export const shareTargetPath = "/share/receive";

export async function receiveShare(
  request: Request,
  capture: (body: string) => Promise<Pick<ShareDraft, "id">>,
) {
  try {
    const draft = await capture(await readShareRequest(request));
    return Response.redirect(new URL(`/share/${draft.id}`, request.url), 303);
  } catch {
    // Never include private content or exception messages in the redirect or request logs.
    return Response.redirect(new URL("/share", request.url), 303);
  }
}
