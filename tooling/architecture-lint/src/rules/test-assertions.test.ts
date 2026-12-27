import { ruleTester } from "../test-support.ts";
import { noTrivialAssertions, schemaOnlyTest } from "./test-assertions.ts";

ruleTester.run("no-trivial-assertions", noTrivialAssertions, {
  valid: [
    "expect(input.parse(raw)).toEqual(normalized)",
    "const parsed = input.parse(raw); expect(parsed).toEqual(normalized)",
    "expect(response.id).toBe(request.id)",
    "expect(next()).not.toEqual(next())",
    "expect(repositories.tasks).toBe(repositories.tasks)",
    "client.setQueryData(key, old); applyUpdate(client); expect(client.getQueryData(key)).toEqual(old)",
    "client.setQueryData(key, value); expect(client.getQueryData(other)).toEqual(value)",
  ],
  invalid: [
    {
      code: "expect(tool.input.parse(draft)).toMatchObject(draft)",
      errors: [{ messageId: "roundTrip" }],
    },
    {
      code: "const result = schema.parse(raw); expect(result).toStrictEqual(raw)",
      errors: [{ messageId: "roundTrip" }],
    },
    { code: "expect(true).toBe(true)", errors: [{ messageId: "self" }] },
    {
      code: "expect(JSON.parse(JSON.stringify(data))).toEqual(data)",
      errors: [{ messageId: "roundTrip" }],
    },
    { code: "expect(result).toBe(result)", errors: [{ messageId: "self" }] },
    {
      code: "client.setQueryData(key, data); expect(client.getQueryData(key)).toEqual(data)",
      errors: [{ messageId: "cache" }],
    },
  ],
});

ruleTester.run("schema-only-test", schemaOnlyTest, {
  valid: [
    'test("saves", () => { const input = schema.parse(raw); expect(save(input)).toEqual(saved) })',
    'test("mixed", () => { expect(schema.parse(raw).id).toBe(id); expect(repo.get(id)).toBeDefined() })',
    'test("payload", () => expect(JSON.parse(payload)).toEqual(data))',
    'test("response", async () => expect(schema.parse(await api.get())).toBeDefined())',
  ],
  invalid: [
    'test("metadata", () => { const parsed = update.parse(input); expect(parsed.name).toBeUndefined(); expect(() => create.parse(bad)).toThrow() })',
    'it.each(cases)("flags", value => expect(flags.safeParse(value).success).toBe(false))',
    'test("fields", () => { const accepts = x => schema.safeParse(x).success; for (const x of cases) expect(accepts(x)).toBe(true) })',
    'test("data", () => expect(schema.parse(data)).toEqual(data))',
    'test("invalid", () => expect(() => { schema.parse(input) }).toThrow())',
  ].map((code) => ({ code, errors: [{ messageId: "schemaOnly" }] })),
});
