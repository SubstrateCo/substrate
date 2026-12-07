import { optionalAppIds } from "../apps/index.ts";
import { externalToolsFor } from "./tools.ts";
import { expect, test } from "bun:test";
import { z } from "zod";

const tools = externalToolsFor(["setup", "replying"]);

test("every tool input is one strict object with named fields", () => {
  const hidden = Object.entries(tools)
    .filter(([, tool]) => {
      const schema = z.toJSONSchema(tool.input, { io: "input" });
      return (
        schema.type !== "object" || !schema.properties || schema.additionalProperties !== false
      );
    })
    .map(([name]) => name);
  expect(hidden).toEqual([]);
});

test("reply takes a requestId, so a retry returns the first message", () => {
  const fields = z.toJSONSchema(tools.reply.input, { io: "input" });
  expect(fields.required).toContain("requestId");
});

test("get_skill lists the skills it serves", () => {
  expect(tools.get_skill.description).toContain("setup, replying");
  expect(externalToolsFor([]).get_skill.description).not.toContain("Skills:");
});

test("tool descriptions name no optional app", () => {
  const named = Object.entries(tools).flatMap(([name, tool]) =>
    optionalAppIds
      .filter((app) => new RegExp(`\\b${app}\\b`, "i").test(tool.description))
      .map((app) => `${name}: ${app}`),
  );
  expect(named).toEqual([]);
});
