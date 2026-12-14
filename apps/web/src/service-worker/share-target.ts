import { readShareRequest } from "../lib/sharing/payload";
import type { ShareDraft } from "../lib/sharing/store";

export const shareTargetPath = "/share/receive";

export async function receiveShare(
  request: Request,
  capture: (body: string, files: File[]) => Promise<Pick<ShareDraft, "id">>,
) {
  try {
    const { body, files } = await readShareRequest(request);
    const draft = await capture(body, files);
    return Response.redirect(new URL(`/share/${draft.id}`, request.url), 303);
  } catch {
    // Never include private content or exception messages in the redirect or request logs.
    return Response.redirect(new URL("/share", request.url), 303);
  }
}
