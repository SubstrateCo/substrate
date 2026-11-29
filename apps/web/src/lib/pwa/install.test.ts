import { installOffer } from "./install";
import { expect, test } from "bun:test";

const browser = { desktop: false, standalone: false, appleMobile: false, promptAvailable: false };

test("the app offers the browser's install dialog when the browser provides one", () => {
  expect(installOffer({ ...browser, promptAvailable: true })).toBe("prompt");
  expect(installOffer(browser)).toBeNull();
});

test("iPhone and iPad get the Home Screen guide, because Safari has no install dialog", () => {
  expect(installOffer({ ...browser, appleMobile: true })).toBe("apple-guide");
});

test("the desktop app and an installed app offer nothing", () => {
  for (const installed of [{ desktop: true }, { standalone: true }])
    expect(
      installOffer({ ...browser, appleMobile: true, promptAvailable: true, ...installed }),
    ).toBeNull();
});
