import { desktopOrigin } from "@substrate/contracts/desktop/links";

import {
  organizationInvitationMessage,
  passwordChangedMessage,
  resetPasswordMessage,
  sharingInvitationMessage,
  verifyEmailMessage,
  workspaceDeletedMessage,
  workspaceDeletionWarningMessage,
  workspaceLockedMessage,
} from "./messages";
import { expect, test } from "bun:test";

const origins = { webURL: "https://app.example.com", apiURL: "https://api.example.com" };
const linkIn = (text: string) => new URL(text.match(/https:\/\/\S+/)![0]);

test("password-change notices explain recovery without including a reset credential", async () => {
  const message = await passwordChangedMessage(origins);
  expect(message.subject).toBe("Your Substrate password changed");
  expect(message.text).toContain("Your Substrate password was changed.");
  expect(message.text).toContain("If you didn’t make this change");
  const recovery = linkIn(message.text);
  expect(recovery.toString()).toBe("https://app.example.com/forgot-password");
  expect(message.html).toContain(recovery.toString());
});

test("verification and reset mails open Better Auth's link on the web app", async () => {
  const verify = await verifyEmailMessage(
    "https://api.example.com/api/auth/verify-email?token=verification-token",
    origins,
  );
  expect(verify.subject).toBe("Verify your Substrate email");
  expect(linkIn(verify.text).toString()).toBe(
    "https://app.example.com/api/auth/verify-email?token=verification-token",
  );
  const reset = await resetPasswordMessage(
    "https://api.example.com/api/auth/reset-password/reset-token",
    origins,
  );
  expect(reset.subject).toBe("Reset your Substrate password");
  expect(linkIn(reset.text).toString()).toBe(
    "https://app.example.com/api/auth/reset-password/reset-token",
  );
});

test("an organization invitation names the organization and links to its acceptance page", async () => {
  const message = await organizationInvitationMessage(
    { id: "invite-1", organizationName: "Acme" },
    origins,
  );
  expect(message.subject).toBe("Join Acme on Substrate");
  expect(message.text).toContain("Acme");
  expect(linkIn(message.text).toString()).toBe(
    "https://app.example.com/accept-invitation/invite-1",
  );
});

test("a connection invitation sends the recipient through the desktop handoff on the API", async () => {
  const id = crypto.randomUUID();
  const message = await sharingInvitationMessage({ id, organizationName: "Acme" }, origins);
  expect(message.subject).toBe("Collaborate with Acme on Substrate");
  expect(message.text).toContain("accept or decline");
  const link = linkIn(message.text);
  expect(link.origin).toBe(origins.apiURL);
  expect(link.pathname).toBe("/desktop/open");
  expect(link.searchParams.get("path")).toBe(`/accept-sharing/${id}`);
});

test("lock mails say why, name the exact deletion date, and open the billing screen through the desktop handoff", async () => {
  const deletionAt = new Date("2026-12-09T14:05:00.000Z");
  const locked = await workspaceLockedMessage(
    { organizationName: "Acme", reason: "trial_ended", deletionAt },
    origins,
  );
  const warning = await workspaceDeletionWarningMessage(
    { organizationName: "Acme", reason: "subscription_ended", deletionAt },
    origins,
  );
  expect(locked.subject).toBe("Acme is locked");
  expect(locked.text).toContain("The free trial of Acme has ended.");
  expect(warning.subject).toBe("Acme will be deleted on December 9, 2026 at 2:05 PM UTC");
  expect(warning.text).toContain("The subscription of Acme has ended.");
  for (const message of [locked, warning]) {
    expect(message.text).toContain("December 9, 2026 at 2:05 PM UTC");
    const link = linkIn(message.text);
    expect(link.origin).toBe(origins.apiURL);
    expect(link.pathname).toBe("/desktop/open");
    expect(link.searchParams.get("path")).toBe("/billing-locked");
  }
});

test("the deleted mail names the workspace and tells the owner their account remains", async () => {
  const message = await workspaceDeletedMessage({ organizationName: "Acme" }, origins);
  expect(message.subject).toBe("Acme has been deleted");
  expect(message.text).toContain("Your Substrate account still exists");
  expect(linkIn(message.text).searchParams.get("path")).toBe("/organizations");
});

test("desktop workspace invitations keep the public handoff in the rendered message", async () => {
  const message = await organizationInvitationMessage(
    { id: "invite-1", organizationName: "Acme" },
    origins,
    new Request(origins.apiURL, { headers: { origin: desktopOrigin } }),
  );
  const link = linkIn(message.text);
  expect(link.origin).toBe(origins.apiURL);
  expect(link.pathname).toBe("/desktop/open");
  expect(link.searchParams.get("path")).toBe("/accept-invitation/invite-1");
});
