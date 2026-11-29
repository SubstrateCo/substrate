import { installOffer, showsInstallNotice } from "./install";
import { expect, test } from "bun:test";

const browser = { desktop: false, standalone: false, appleMobile: false, promptAvailable: false };

test("the app offers the browser's install dialog when the browser provides one", () => {
  expect(installOffer({ ...browser, promptAvailable: true })).toBe("prompt");
  expect(installOffer(browser)).toBeNull();
});

test("iPhone and iPad get the Home Screen guide, because Safari has no install dialog", () => {
  expect(installOffer({ ...browser, appleMobile: true })).toBe("apple-guide");
});

test("phones get the install notice; computers keep only the menu item", () => {
  expect(showsInstallNotice("prompt", true)).toBe(true);
  expect(showsInstallNotice("apple-guide", true)).toBe(true);
  expect(showsInstallNotice("prompt", false)).toBe(false);
  expect(showsInstallNotice(null, true)).toBe(false);
});

test("the desktop app and an installed app offer nothing", () => {
  for (const installed of [{ desktop: true }, { standalone: true }])
    expect(
      installOffer({ ...browser, appleMobile: true, promptAvailable: true, ...installed }),
    ).toBeNull();
});
