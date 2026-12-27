# Shared contracts

## Tests

- Skip `parse(input)` equals `input` when the fixture only repeats the schema. Avoid tables of invalid UUIDs, dates, and primitive types that exercise built-in Zod validators.
- Apply this rule to individual assertions in mixed tests, including `toMatchObject`, optional-field checks, and `safeParse(...).success`. Keep a valid control when it proves a rejection is caused by the field under test.
- Review the whole test. If every assertion restates `.optional()`, `.nullable()`, `.default()`, `.min()`, `.max()`, or an enum, omit the test. A product field name or numeric limit alone does not justify it.
- Test custom cross-field rules, normalization, and trust boundaries. Verify omission and clearing through the writer that persists the update.
- Keep round trips that check compatibility between independent producers and consumers, such as a generated default layout and its input schema.
