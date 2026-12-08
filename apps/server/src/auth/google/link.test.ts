import { googleProductScopes } from "@substrate/contracts/integrations/google";

import { calendarSocialProviders } from "./calendar-accounts";
import { createGoogleLinkTickets, googleLinkTicketTTL } from "./link";
import { betterAuth, getAuthStateVerificationIdentifier } from "better-auth";
import { memoryAdapter } from "better-auth/adapters/memory";
import { afterEach, expect, setSystemTime, test } from "bun:test";

const apiURL = "https://api.example.test";
const webURL = "https://app.example.test";
const handoff = (outcome: string) =>
  `${apiURL}/desktop/open?path=%2Fcalendar%3Fsection%3Dsettings%26link%3D${outcome}`;

afterEach(() => setSystemTime());

async function fixture() {
  const db = { user: [], session: [], account: [], verification: [] };
  const auth = betterAuth({
    baseURL: apiURL,
    trustedOrigins: [webURL],
    secret: "google-link-test-secret-with-32-characters",
    database: memoryAdapter(db),
    emailAndPassword: { enabled: true },
    socialProviders: calendarSocialProviders({
      google: { clientId: "client-id", clientSecret: "client-secret" },
      microsoft: undefined,
    }),
    logger: { disabled: true },
  });
  const context = await auth.$context;
  const user = await context.internalAdapter.createUser(
    { name: "Alice", email: "alice@example.test", emailVerified: true },
    { method: "email-password" },
  );
  const session = await context.internalAdapter.createSession(user.id);
  const tickets = createGoogleLinkTickets(auth, { apiURL, webURL });
  return { auth, db, context, user, session, tickets };
}

test("a PWA link starts on the API host and returns to web settings without a desktop handoff", async () => {
  const { auth, context, session, tickets } = await fixture();
  const created = await tickets.create(session, "calendar", "web");
  const startURL = new URL(created.url);
  expect(startURL.origin).toBe(apiURL);
  expect(startURL.searchParams.get("ticket")).toBe(created.ticket);
  const started = await tickets.start(created.ticket);
  if (!started) throw new Error("The ticket did not start a link.");
  const consent = new URL(started.url);
  const callback = new URL(consent.searchParams.get("redirect_uri") ?? "");
  expect(callback.origin).toBe(startURL.origin);
  const state = consent.searchParams.get("state") ?? "";
  const stored = await context.internalAdapter.findVerificationValue(
    getAuthStateVerificationIdentifier(state),
  );
  expect(JSON.parse(stored?.value ?? "{}")).toMatchObject({
    callbackURL: `${webURL}/calendar?section=settings&link=connected`,
    errorURL: `${webURL}/calendar?section=settings&link=failed`,
    link: { userId: session.userId },
  });
  // A Google cancellation still validates the API-host cookie before returning to the PWA.
  callback.searchParams.set("state", state);
  callback.searchParams.set("error", "access_denied");
  const response = await auth.handler(
    new Request(callback, {
      headers: { cookie: started.cookies.map((cookie) => cookie.split(";")[0]).join("; ") },
    }),
  );
  const returned = new URL(response.headers.get("location") ?? "");
  expect(returned.origin).toBe(webURL);
  expect(returned.searchParams.get("link")).toBe("failed");
  expect(returned.searchParams.get("error")).toBe("access_denied");
  expect(await tickets.start(created.ticket)).toBeNull();
});

test("a ticket starts one Google link as its session and sends the browser only the state cookie", async () => {
  const { context, user, session, tickets } = await fixture();
  const { ticket } = await tickets.create(session, "calendar", "desktop");

  const started = await tickets.start(ticket);
  if (!started) throw new Error("The ticket did not start a link.");
  const consent = new URL(started.url);
  expect(consent.origin).toBe("https://accounts.google.com");
  expect(consent.searchParams.get("redirect_uri")).toBe(`${apiURL}/api/auth/callback/google`);
  expect(consent.searchParams.get("scope")?.split(" ")).toContain(googleProductScopes.calendar[0]);

  const names = started.cookies.map((cookie) => cookie.slice(0, cookie.indexOf("=")));
  expect(names).toEqual([context.createAuthCookie("state").name]);
  expect(started.cookies.join("\n")).not.toContain(session.token);

  const state = consent.searchParams.get("state") ?? "";
  const stored = await context.internalAdapter.findVerificationValue(
    getAuthStateVerificationIdentifier(state),
  );
  // Success and failure return to different pages, so the app can tell the owner which happened.
  expect(JSON.parse(stored?.value ?? "{}")).toMatchObject({
    callbackURL: handoff("connected"),
    errorURL: handoff("failed"),
    link: { userId: user.id },
  });

  expect(await tickets.start(ticket)).toBeNull();
});

test("tickets are stored as digests, not as the ticket or the session token", async () => {
  const { db, session, tickets } = await fixture();
  const { ticket } = await tickets.create(session, "calendar", "desktop");
  const stored = JSON.stringify(db.verification);
  expect(stored).not.toContain(ticket);
  expect(stored).not.toContain(session.token);
});

test("an expired ticket cannot start a link", async () => {
  const { session, tickets } = await fixture();
  const { ticket } = await tickets.create(session, "calendar", "desktop");
  setSystemTime(new Date(Date.now() + googleLinkTicketTTL + 1_000));
  expect(await tickets.start(ticket)).toBeNull();
});

test("a ticket whose session was revoked cannot start a link", async () => {
  const { context, session, tickets } = await fixture();
  const { ticket } = await tickets.create(session, "calendar", "desktop");
  await context.internalAdapter.deleteSession(session.token);
  expect(await tickets.start(ticket)).toBeNull();
});

test("unknown and malformed tickets cannot start a link", async () => {
  const { session, tickets } = await fixture();
  const { ticket } = await tickets.create(session, "calendar", "desktop");
  const unknown = `${ticket.slice(0, -1)}${ticket.endsWith("A") ? "B" : "A"}`;
  for (const value of [unknown, "", "short", `${ticket}x`, "https://accounts.google.com/"])
    expect(await tickets.start(value)).toBeNull();
  expect(await tickets.start(ticket)).not.toBeNull();
});
