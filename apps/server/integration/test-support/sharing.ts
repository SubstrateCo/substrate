import { result } from "./api";
import { appOrigin } from "./environment";
import type { Actor } from "./fixtures";

const origin = appOrigin;

/** Connects the host's organization with the partner's, as the two admins do in settings. */
export async function connectOrganizations(host: Actor, partner: Actor) {
  const invitation = await result<{ id: string }>(
    await host.request.post("/api/v1/connections/invite", {
      headers: { origin },
      data: { organizationId: host.organizationId, email: partner.email },
    }),
  );
  await result(
    await partner.request.post("/api/v1/messaging/sharing/accept", {
      headers: { origin },
      data: { invitationId: invitation.id, organizationId: partner.organizationId },
    }),
  );
}

/** Shares a channel with the partner's organization and adds the partner as a member. */
export async function sharePartnerChannel(host: Actor, partner: Actor, conversationId: string) {
  await result(
    await host.request.post("/api/v1/messaging/sharing/organization", {
      headers: { origin },
      data: {
        organizationId: host.organizationId,
        conversationId,
        partnerOrganizationId: partner.organizationId,
      },
    }),
  );
  await result(
    await host.request.post("/api/v1/messaging/members", {
      headers: { origin },
      data: { organizationId: host.organizationId, conversationId, emails: [partner.email] },
    }),
  );
}
