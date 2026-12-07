import {
  googleLinkMobileOutcome,
  googleLinkMobileReturnURL,
  googleLinkStartURL,
  googleLinkTicketInput,
  isGoogleConsentURL,
} from "./google-link.ts";
import { expect, test } from "bun:test";

test("a ticket returns to the desktop unless it names the mobile app, and names no URL", () => {
  expect(googleLinkTicketInput.parse({ product: "calendar" }).target).toBe("desktop");
  expect(googleLinkTicketInput.parse({ product: "calendar", target: "mobile" }).target).toBe(
    "mobile",
  );
  for (const target of ["https://evil.test", "substrate-mobile://evil", "web", ""])
    expect(googleLinkTicketInput.safeParse({ product: "calendar", target }).success).toBe(false);
});

test("the mobile return opens calendar settings with the outcome, and only that link reads as one", () => {
  expect(googleLinkMobileReturnURL("calendar", "connected")).toBe(
    "substrate-mobile://calendar?section=settings&link=connected",
  );
  expect(
    googleLinkMobileOutcome("calendar", "substrate-mobile://calendar?section=settings&link=failed"),
  ).toBe("failed");
  for (const value of [
    "substrate-mobile://calendar?section=settings&link=other",
    "substrate-mobile://evil?section=settings&link=connected",
    "https://evil.test/calendar?section=settings&link=connected",
  ])
    expect(googleLinkMobileOutcome("calendar", value)).toBeUndefined();
});

const ticket = "A".repeat(43);

test("the start page is always on the API origin and carries only the ticket", () => {
  expect(googleLinkStartURL(ticket, "https://api.example.test/other?x=1")).toBe(
    `https://api.example.test/api/v1/integrations/google/link/start?ticket=${ticket}`,
  );
  for (const value of [
    "",
    "A".repeat(42),
    "A".repeat(44),
    `${"A".repeat(42)}/`,
    "https://evil.test",
  ])
    expect(() => googleLinkStartURL(value, "https://api.example.test")).toThrow();
});

test("only Google's HTTPS consent host is a consent URL", () => {
  expect(isGoogleConsentURL("https://accounts.google.com/o/oauth2/v2/auth?state=s")).toBe(true);
  for (const value of [
    "http://accounts.google.com/o/oauth2/v2/auth",
    "https://accounts.google.com.evil.test/",
    "https://evil.test/?u=https://accounts.google.com/",
    "https://user@accounts.google.com/",
    "https://accounts.google.com:8443/",
    "javascript:alert(1)",
    "/settings",
    undefined,
  ])
    expect(isGoogleConsentURL(value)).toBe(false);
});
