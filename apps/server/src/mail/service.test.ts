import type { MailMessage } from "./messages";
import { createSmtpMail } from "./service";
import { expect, test } from "bun:test";
import { Effect, Exit, Fiber, Scope } from "effect";

const origins = { webURL: "https://app.example.test", apiURL: "https://api.example.test" };

test("mail is lazy and sends once, with the configured sender and recipient", async () => {
  const sent: ({ from: string; to: string } & MailMessage)[] = [];
  let closed = 0;
  await Effect.runPromise(
    Effect.gen(function* () {
      const { mail } = yield* createSmtpMail({
        origins,
        from: "Substrate <mail@example.test>",
        createTransport: () => ({
          sendMail: async (message) => {
            sent.push(message);
          },
          close: () => {
            closed++;
          },
        }),
      });
      const send = mail.verifyEmail("alice@example.test", `${origins.apiURL}/verify?token=secret`);
      expect(sent).toHaveLength(0);
      yield* send;
      expect(sent).toHaveLength(1);
      expect(sent[0]).toMatchObject({
        from: "Substrate <mail@example.test>",
        to: "alice@example.test",
        subject: "Verify your Substrate email",
      });
      expect(sent[0]!.text).toContain("secret");
      expect(closed).toBe(0);
    }).pipe(Effect.scoped),
  );
  expect(closed).toBe(1);
});

test("an uncertain SMTP failure is typed and is not retried", async () => {
  let attempts = 0;
  const cause = new Error("SMTP connection lost after DATA");
  await Effect.runPromise(
    Effect.gen(function* () {
      const { billingMail } = yield* createSmtpMail({
        origins,
        createTransport: () => ({
          sendMail: async () => {
            attempts++;
            throw cause;
          },
          close: () => {},
        }),
      });
      const error = yield* billingMail
        .workspaceDeleted("owner@example.test", {
          organizationName: "Workspace",
        })
        .pipe(Effect.flip);
      expect(error).toMatchObject({ _tag: "MailDeliveryError", cause });
      expect(attempts).toBe(1);
    }).pipe(Effect.scoped),
  );
});

test("scope shutdown drains an active send before closing SMTP and rejects later sends", async () => {
  await Effect.runPromise(
    Effect.gen(function* () {
      const scope = yield* Scope.make();
      const started = Promise.withResolvers<void>();
      const release = Promise.withResolvers<void>();
      let closed = false;
      let delivered = false;
      const { mail } = yield* createSmtpMail({
        origins,
        createTransport: () => ({
          sendMail: async () => {
            started.resolve();
            await release.promise;
            expect(closed).toBe(false);
            delivered = true;
          },
          close: () => {
            closed = true;
          },
        }),
      }).pipe(Effect.provideService(Scope.Scope, scope));
      const sending = yield* mail
        .resetPassword("alice@example.test", `${origins.apiURL}/reset`)
        .pipe(Effect.forkChild);
      yield* Effect.promise(() => started.promise);
      const closing = yield* Scope.close(scope, Exit.void).pipe(Effect.forkChild);
      yield* Effect.yieldNow;
      expect(closed).toBe(false);
      release.resolve();
      yield* Fiber.await(sending);
      yield* Fiber.join(closing);
      expect(delivered).toBe(true);
      expect(closed).toBe(true);
      const error = yield* mail
        .resetPassword("alice@example.test", `${origins.apiURL}/reset`)
        .pipe(Effect.flip);
      expect(error._tag).toBe("MailDeliveryError");
    }),
  );
});
