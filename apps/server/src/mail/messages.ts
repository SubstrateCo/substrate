import { billingReturnPath } from "@substrate/contracts/billing";
import { desktopHandoffURL } from "@substrate/contracts/desktop/links";

import { frontendAuthLink, invitationLink } from "./links";
import { renderTransactionalEmail } from "./transactional-email";

export interface MailOrigins {
  webURL: string;
  apiURL: string;
}

export interface MailMessage {
  subject: string;
  text: string;
  html: string;
}

// Better Auth builds its URLs on the API; the browser flow opens them on the web app.
export async function verifyEmailMessage(url: string, origins: MailOrigins): Promise<MailMessage> {
  return {
    subject: "Verify your Substrate email",
    ...(await renderTransactionalEmail({
      preview: "Confirm your email address to get started with Substrate.",
      category: "Your account",
      title: "Verify your email.",
      description:
        "Verify your email address to finish setting up your Substrate account. Your workspace is one step away.",
      action: "Verify email address",
      url: frontendAuthLink(url, origins.webURL),
      notice: "If you didn’t create a Substrate account, you can safely ignore this email.",
    })),
  };
}

export async function resetPasswordMessage(
  url: string,
  origins: MailOrigins,
): Promise<MailMessage> {
  return {
    subject: "Reset your Substrate password",
    ...(await renderTransactionalEmail({
      preview: "Choose a new password for your Substrate account.",
      category: "Account security",
      title: "Reset your password.",
      description:
        "We received a request to reset your Substrate password. Use the button below to choose a new one.",
      action: "Reset password",
      url: frontendAuthLink(url, origins.webURL),
      notice:
        "Didn’t request this? You can ignore this email. Your password won’t change unless you set a new one.",
    })),
  };
}

export async function passwordChangedMessage(origins: MailOrigins): Promise<MailMessage> {
  return {
    subject: "Your Substrate password changed",
    ...(await renderTransactionalEmail({
      preview: "Your account password was changed.",
      category: "Account security",
      title: "Your password changed.",
      description: "Your Substrate password was changed. Your other devices have been signed out.",
      action: "Reset your password",
      url: new URL("/forgot-password", origins.webURL).href,
      notice:
        "If you didn’t make this change, reset your password now to secure your account. If you made this change, no action is needed.",
    })),
  };
}

export async function organizationInvitationMessage(
  invitation: { id: string; organizationName: string },
  origins: MailOrigins,
  request?: Request,
): Promise<MailMessage> {
  const url = invitationLink(invitation.id, origins.webURL, { baseURL: origins.apiURL, request });
  return {
    subject: `Join ${invitation.organizationName} on Substrate`,
    ...(await renderTransactionalEmail({
      preview: "Your team has invited you to join their workspace on Substrate.",
      category: "Workspace invitation",
      title: "Good work starts together.",
      description:
        "You’ve been invited to a workspace on Substrate. Join your team and keep your conversations, projects, and work in one place.",
      context: { label: "Your new workspace", name: invitation.organizationName },
      action: "Accept invitation",
      url,
      notice:
        "Not expecting this invitation? You can ignore this email. You won’t join the workspace unless you accept.",
    })),
  };
}

export async function sharingInvitationMessage(
  invitation: { id: string; organizationName: string },
  origins: MailOrigins,
): Promise<MailMessage> {
  const link = desktopHandoffURL(`/accept-sharing/${invitation.id}`, origins.apiURL);
  return {
    subject: `Collaborate with ${invitation.organizationName} on Substrate`,
    ...(await renderTransactionalEmail({
      preview: "Connect your organizations on Substrate.",
      category: "Organization connection",
      title: "Bring your teams together.",
      description: `${invitation.organizationName} has invited your organization to connect on Substrate.`,
      context: {
        label: "Partner organization",
        name: invitation.organizationName,
        detail: "Once connected, either organization can share channels with the other.",
      },
      action: "Review invitation",
      url: link,
      next: "You can accept or decline the invitation. New to Substrate? You can create an account and organization before installing the app.",
      notice:
        "If you weren’t expecting this invitation, you can ignore this email. Nothing is connected unless an admin accepts.",
    })),
  };
}

/** Why a workspace is locked: its trial ended without payment, or its paid subscription ended. */
export type LockReason = "trial_ended" | "subscription_ended";

export interface WorkspaceDeletionNotice {
  organizationName: string;
  reason: LockReason;
  /** The earliest time the workspace can be deleted. */
  deletionAt: Date;
}

const deletionDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "long",
  timeStyle: "short",
  timeZone: "UTC",
});
const formatDeletionDate = (date: Date) => `${deletionDate.format(date)} UTC`;
const ownerNotice = "You receive this email because you own this workspace.";

function lockedBecause(notice: WorkspaceDeletionNotice) {
  return notice.reason === "trial_ended"
    ? `The free trial of ${notice.organizationName} has ended.`
    : `The subscription of ${notice.organizationName} has ended.`;
}

/** Opens the app's billing screen through the public desktop handoff. */
const billingLink = (origins: MailOrigins) => desktopHandoffURL(billingReturnPath, origins.apiURL);

export async function workspaceLockedMessage(
  notice: WorkspaceDeletionNotice,
  origins: MailOrigins,
): Promise<MailMessage> {
  const date = formatDeletionDate(notice.deletionAt);
  return {
    subject: `${notice.organizationName} is locked`,
    ...(await renderTransactionalEmail({
      preview: `Your workspace is locked. Its data will be deleted on ${date}.`,
      category: "Billing",
      title: "Your workspace is locked.",
      description: `${lockedBecause(notice)} Members cannot use the workspace until you subscribe. If you do not subscribe, the workspace and all its data will be deleted on ${date}.`,
      context: { label: "Workspace", name: notice.organizationName, detail: `Deletion: ${date}` },
      action: "Restore access",
      url: billingLink(origins),
      next: "Subscribe before that date to restore access for every member. Nothing is lost.",
      notice: ownerNotice,
    })),
  };
}

export async function workspaceDeletionWarningMessage(
  notice: WorkspaceDeletionNotice,
  origins: MailOrigins,
): Promise<MailMessage> {
  const date = formatDeletionDate(notice.deletionAt);
  return {
    subject: `${notice.organizationName} will be deleted on ${date}`,
    ...(await renderTransactionalEmail({
      preview: `Final notice: your workspace will be deleted on ${date}.`,
      category: "Billing",
      title: "Your workspace will be deleted soon.",
      description: `${lockedBecause(notice)} The workspace is locked. On ${date}, the workspace and all its data will be deleted. This cannot be undone.`,
      context: { label: "Workspace", name: notice.organizationName, detail: `Deletion: ${date}` },
      action: "Restore access",
      url: billingLink(origins),
      next: "Subscribe before that date to keep the workspace and restore access for every member.",
      notice: `${ownerNotice} This is the last notice before deletion.`,
    })),
  };
}

export async function workspaceDeletedMessage(
  workspace: { organizationName: string },
  origins: MailOrigins,
): Promise<MailMessage> {
  return {
    subject: `${workspace.organizationName} has been deleted`,
    ...(await renderTransactionalEmail({
      preview: "Your workspace and its data have been deleted.",
      category: "Billing",
      title: "Your workspace has been deleted.",
      description: `${workspace.organizationName} was locked and was not restored before its deletion date. The workspace and all its data have been deleted.`,
      context: { label: "Workspace", name: workspace.organizationName },
      action: "Open Substrate",
      url: desktopHandoffURL("/organizations", origins.apiURL),
      notice:
        "Your Substrate account still exists, and so do the accounts of the other members. You can create a new workspace or join another one.",
    })),
  };
}
