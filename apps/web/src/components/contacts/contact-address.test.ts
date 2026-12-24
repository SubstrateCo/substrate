import { contactAddressText } from "./contact-address";
import { expect, test } from "bun:test";

test("partial contact addresses render without a country or empty separators", () => {
  expect(contactAddressText({ city: "Lisbon", region: null, postalCode: "1100" })).toBe(
    "Lisbon, 1100",
  );
  expect(contactAddressText({ countryCode: "PT" })).toBe("PT");
  expect(contactAddressText({ countryCode: null })).toBe("");
});

test("a formatted address takes precedence over its parts", () => {
  expect(contactAddressText({ formattedAddress: "Lisbon, Portugal", city: "Lisbon" })).toBe(
    "Lisbon, Portugal",
  );
});
