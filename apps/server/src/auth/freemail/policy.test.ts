import { createFreemailPolicy } from "./policy";
import { expect, test } from "bun:test";

test("blocks listed domains and subdomains, not suffix lookalikes", () => {
  const policy = createFreemailPolicy();
  policy.replace(["gmail.com", "throwaway.test", "xn--bcher-kva.test"]);
  for (const email of [
    "alice@gmail.com",
    "Alice@MAIL.Throwaway.Test",
    "alice@throwaway.test.",
    "alice@bücher.test",
  ]) {
    expect(() => policy.check(email)).toThrow("Use an email address from an allowed domain.");
  }
  for (const email of [
    "alice@company.test",
    "alice@notthrowaway.test",
    "alice@throwaway.test.evil",
  ]) {
    expect(() => policy.check(email)).not.toThrow();
  }
});

test("starts open and atomically replaces the previous list", () => {
  const policy = createFreemailPolicy();
  expect(() => policy.check("alice@old.test")).not.toThrow();
  policy.replace(["old.test"]);
  expect(() => policy.check("alice@old.test")).toThrow();
  policy.replace(["new.test"]);
  expect(() => policy.check("alice@old.test")).not.toThrow();
  expect(() => policy.check("alice@new.test")).toThrow();
});
