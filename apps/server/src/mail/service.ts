import { environment } from "../environment";
import {
  organizationInvitationMessage,
  resetPasswordMessage,
  sharingInvitationMessage,
  verifyEmailMessage,
  workspaceDeletedMessage,
  workspaceDeletionWarningMessage,
  workspaceLockedMessage,
  type MailMessage,
  type MailOrigins,
  type WorkspaceDeletionNotice,
} from "./messages";
import nodemailer from "nodemailer";

export type SendMail = (to: string, message: MailMessage) => Promise<void>;

function createMailService(send: SendMail, origins: MailOrigins) {
  return {
    verifyEmail: async (to: string, url: string) =>
      send(to, await verifyEmailMessage(url, origins)),
    resetPassword: async (to: string, url: string) =>
      send(to, await resetPasswordMessage(url, origins)),
    organizationInvitation: async (
      to: string,
      invitation: { id: string; organizationName: string },
      request?: Request,
    ) => send(to, await organizationInvitationMessage(invitation, origins, request)),
    sharingInvitation: async (to: string, invitation: { id: string; organizationName: string }) =>
      send(to, await sharingInvitationMessage(invitation, origins)),
  };
}

export type MailService = ReturnType<typeof createMailService>;

/** Mail to a workspace's owners about its lock and deletion. */
function createBillingMail(send: SendMail, origins: MailOrigins) {
  return {
    workspaceLocked: async (to: string, notice: WorkspaceDeletionNotice) =>
      send(to, await workspaceLockedMessage(notice, origins)),
    deletionWarning: async (to: string, notice: WorkspaceDeletionNotice) =>
      send(to, await workspaceDeletionWarningMessage(notice, origins)),
    workspaceDeleted: async (to: string, workspace: { organizationName: string }) =>
      send(to, await workspaceDeletedMessage(workspace, origins)),
  };
}

export type BillingMail = ReturnType<typeof createBillingMail>;

export function createSmtpMail() {
  const transport = nodemailer.createTransport({ ...environment.smtp, pool: true });
  const send: SendMail = async (to, message) => {
    await transport.sendMail({ from: environment.emailFrom, to, ...message });
  };
  return {
    mail: createMailService(send, environment),
    billingMail: createBillingMail(send, environment),
    close: () => transport.close(),
  };
}
