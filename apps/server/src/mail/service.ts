import { environment } from "../environment";
import { MailDeliveryError } from "./errors";
import {
  organizationInvitationMessage,
  passwordChangedMessage,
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
import { Effect, Fiber } from "effect";
import nodemailer from "nodemailer";

export type SendMail = (
  to: string,
  message: () => Promise<MailMessage>,
) => Effect.Effect<void, MailDeliveryError>;

function createMailService(send: SendMail, origins: MailOrigins) {
  return {
    verifyEmail: (to: string, url: string) => send(to, () => verifyEmailMessage(url, origins)),
    resetPassword: (to: string, url: string) => send(to, () => resetPasswordMessage(url, origins)),
    passwordChanged: (to: string) => send(to, () => passwordChangedMessage(origins)),
    organizationInvitation: (
      to: string,
      invitation: { id: string; organizationName: string },
      request?: Request,
    ) => send(to, () => organizationInvitationMessage(invitation, origins, request)),
    sharingInvitation: (to: string, invitation: { id: string; organizationName: string }) =>
      send(to, () => sharingInvitationMessage(invitation, origins)),
  };
}

export type MailService = ReturnType<typeof createMailService>;

/** Mail to a workspace's owners about its lock and deletion. */
function createBillingMail(send: SendMail, origins: MailOrigins) {
  return {
    workspaceLocked: (to: string, notice: WorkspaceDeletionNotice) =>
      send(to, () => workspaceLockedMessage(notice, origins)),
    deletionWarning: (to: string, notice: WorkspaceDeletionNotice) =>
      send(to, () => workspaceDeletionWarningMessage(notice, origins)),
    workspaceDeleted: (to: string, workspace: { organizationName: string }) =>
      send(to, () => workspaceDeletedMessage(workspace, origins)),
  };
}

export type BillingMail = ReturnType<typeof createBillingMail>;

interface MailTransport {
  sendMail(message: MailMessage & { from: string; to: string }): Promise<void>;
  close(): void;
}

export const createSmtpMail = Effect.fn("createSmtpMail")(function* (
  options: {
    createTransport?: () => MailTransport;
    origins?: MailOrigins;
    from?: string;
  } = {},
) {
  const scope = yield* Effect.scope;
  const transport = yield* Effect.acquireRelease(
    Effect.sync(
      options.createTransport ??
        (() => {
          const transport = nodemailer.createTransport({ ...environment.smtp, pool: true });
          return {
            sendMail: async (message) => {
              await transport.sendMail(message);
            },
            close: () => transport.close(),
          };
        }),
    ),
    (transport) => Effect.sync(() => transport.close()),
  );
  const send: SendMail = (to, message) =>
    Effect.suspend(() => {
      if (scope.state._tag !== "Open")
        return Effect.fail(
          new MailDeliveryError({ cause: new Error("Mail transport is closed.") }),
        );
      // SMTP cannot undo an accepted message. Drain admitted sends before closing the pool.
      return Effect.tryPromise({
        try: async () => {
          const rendered = await message();
          await transport.sendMail({
            from: options.from ?? environment.emailFrom,
            to,
            ...rendered,
          });
        },
        catch: (cause) => new MailDeliveryError({ cause }),
      }).pipe(Effect.uninterruptible, Effect.forkIn(scope), Effect.flatMap(Fiber.join));
    });
  return {
    mail: createMailService(send, options.origins ?? environment),
    billingMail: createBillingMail(send, options.origins ?? environment),
  };
});
