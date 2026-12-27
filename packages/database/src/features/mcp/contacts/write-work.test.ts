import { mcpTools } from "@substrate/contracts/agent-tools/tools";

import { RepositoryContext } from "../../../core/repository-context";
import { setupDatabase } from "../../../testing/database/database";
import { recordQueries } from "../../../testing/queries";
import { contactApplicationRepository } from "../../contacts/repository";
import { mcpCompanyTools } from "./companies";
import { mcpContactTools } from "./contacts";
import { expect, test } from "bun:test";

const f = setupDatabase();

for (const size of [1, 4]) {
  test(`compact contact writes skip final detail statements for ${size} nested records`, async () => {
    const recorded = recordQueries();
    const ctx = new RepositoryContext(recorded.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
    });
    const writes = mcpContactTools(ctx, { userId: "alice", organizationId: f.orgA });
    const contacts = contactApplicationRepository(ctx);
    const measure = async <T>(run: () => Promise<T>) => {
      const before = recorded.queries.length;
      const result = await run();
      return { result, statements: recorded.queries.length - before };
    };
    const records = Array.from({ length: size }, (_, index) => ({
      displayName: `Contact ${index}`,
      email: `contact${index}@example.test`,
      notes: "N".repeat(20_000),
    }));
    const full = await measure(() =>
      writes.create(
        mcpTools.create_contacts.input.parse({ requestId: crypto.randomUUID(), records }),
      ),
    );
    const compact = await measure(() =>
      writes.create(
        mcpTools.create_contacts.input.parse({
          requestId: crypto.randomUUID(),
          records,
          returning: "ids",
        }),
      ),
    );
    const ids = compact.result.recordIds!;
    expect(compact.result).toEqual({ records: [], recordIds: ids });
    expect(ids).toHaveLength(size);
    const detail = await measure(async () => {
      for (const [index, id] of ids.entries())
        expect(await contacts.getContact(id)).toMatchObject({
          profile: { displayName: records[index]!.displayName, notes: records[index]!.notes },
          identifiers: [{ value: records[index]!.email }],
        });
    });
    expect(detail.statements).toBeGreaterThan(0);
    expect(full.statements - compact.statements).toBe(detail.statements);
    expect(JSON.stringify(compact.result).length).toBeLessThan(100 + size * 40);
    expect(JSON.stringify(full.result).length).toBeGreaterThan(size * 20_000);
    const updates = ids.map((recordId) => ({
      recordId,
      changes: { details: [{ action: "addUrl", url: "https://example.test" }] },
    }));
    const fullUpdate = await measure(() =>
      writes.update(
        mcpTools.update_contacts.input.parse({ requestId: crypto.randomUUID(), updates }),
      ),
    );
    const compactUpdate = await measure(() =>
      writes.update(
        mcpTools.update_contacts.input.parse({
          requestId: crypto.randomUUID(),
          updates: updates.map(({ recordId }) => ({
            recordId,
            changes: { details: [{ action: "addUrl", url: "https://second.test" }] },
          })),
          returning: "ids",
        }),
      ),
    );
    expect(compactUpdate.result).toEqual({ records: [], recordIds: ids });
    const final = await measure(async () => {
      for (const id of ids)
        expect(await contacts.getContact(id)).toMatchObject({
          urls: expect.arrayContaining([
            expect.objectContaining({ url: "https://example.test" }),
            expect.objectContaining({ url: "https://second.test" }),
          ]),
        });
    });
    expect(fullUpdate.statements - compactUpdate.statements).toBe(final.statements);
  });

  test(`compact company writes bound response size for ${size} records without extra statements`, async () => {
    const recorded = recordQueries();
    const requestId = crypto.randomUUID();
    const ctx = new RepositoryContext(recorded.db, {
      organizationId: f.orgA,
      actorEntityId: f.alice,
      toolCall: { tool: "create_companies", requestId },
    });
    const writes = mcpCompanyTools(ctx, { userId: "alice", organizationId: f.orgA });
    const records = Array.from({ length: size }, (_, index) => ({
      name: `Company ${index}`,
      summary: "S".repeat(20_000),
    }));
    const before = recorded.queries.length;
    const full = await writes.create(mcpTools.create_companies.input.parse({ requestId, records }));
    const fullStatements = recorded.queries.length - before;
    const midpoint = recorded.queries.length;
    const compact = await writes.create(
      mcpTools.create_companies.input.parse({
        requestId,
        records,
        returning: "ids",
      }),
    );
    expect(compact.records).toEqual([]);
    expect(compact.recordIds).toHaveLength(size);
    expect(recorded.queries.length - midpoint).toBe(fullStatements);
    expect(JSON.stringify(full).length).toBeGreaterThan(size * 20_000);
    expect(JSON.stringify(compact).length).toBeLessThan(100 + size * 40);
    const updated = await writes.update(
      mcpTools.update_companies.input.parse({
        requestId: crypto.randomUUID(),
        returning: "ids",
        recordIds: compact.recordIds!,
        changes: { summary: "Changed" },
      }),
    );
    expect(updated).toEqual({ records: [], recordIds: compact.recordIds! });
    for (const entityId of compact.recordIds!)
      expect((await writes.get({ entityId })).record.company.summary).toBe("Changed");
  });
}
