import { AccessDeniedError } from "../../../errors";
import { measureDatabaseWork } from "../../../measurement";
import { mcpFixture } from "../../../testing/agent-work/mcp";
import { dmTurn } from "../../../testing/agent-work/turns";
import { connectCalendar } from "../../../testing/calendar";
import { setupDatabase } from "../../../testing/database/database";
import { rejection } from "../../../testing/rejection";
import { executeExternalTool } from "../../external-assistants/execution/execution";
import { externalAssistant } from "../../external-assistants/inbox/test-support";
import { expect, test } from "bun:test";

const f = setupDatabase();

type Input = { recordIds: string[]; projection?: "header" | "full" };

async function calendarReader(caller: string) {
  if (caller === "internal") {
    const fixture = await mcpFixture(f);
    const turn = dmTurn(fixture.dm.id);
    await fixture.turn(turn);
    return (input: Input) => fixture.call("get_records", input, turn);
  }
  const assistant = await externalAssistant(f);
  return async (input: Input) => {
    const { result } = await executeExternalTool(
      f.db,
      assistant.identity,
      { name: "get_records", input },
      { serverUrl: "https://api.example.test" },
    );
    return result;
  };
}

for (const caller of ["internal", "external"]) {
  test(`${caller} get_records reads calendar details once per batch in request order`, async () => {
    const read = await calendarReader(caller);
    const records = [];
    for (const name of ["Work", "Travel", "Personal", "Birthdays"]) {
      const { calendar } = await connectCalendar(f.db, {
        organizationId: f.orgA,
        userId: "alice",
        calendar: { providerCalendarId: name, name },
      });
      records.push({ recordId: calendar.entityId, detail: { entityId: calendar.entityId, name } });
    }
    const ids = records.map((record) => record.recordId);
    const headers = await measureDatabaseWork(() => read({ recordIds: ids, projection: "header" }));
    expect(headers.result).toMatchObject({ records: ids.map((recordId) => ({ recordId })) });
    expect(JSON.stringify(headers.result)).not.toContain('"detail"');
    const one = await measureDatabaseWork(() => read({ recordIds: ids.slice(0, 1) }));
    expect(one.result).toMatchObject({ records: records.slice(0, 1) });
    const batch = await measureDatabaseWork(() => read({ recordIds: ids, projection: "full" }));
    expect(batch.result).toMatchObject({ records });
    expect(JSON.stringify(batch.result)).not.toContain("credentialAccountId");
    console.info(caller, {
      headers: headers.statements,
      one: one.statements,
      four: batch.statements,
    });

    const privateCalendar = await connectCalendar(f.db, { organizationId: f.orgA, userId: "bob" });
    await (await f.forSession("alice")).calendar.disconnect({ calendarEntityId: ids[1]! });
    for (const denied of [privateCalendar.calendar.entityId, crypto.randomUUID(), ids[1]!]) {
      expect(await rejection(read({ recordIds: [ids[0]!, denied] }))).toBeInstanceOf(
        AccessDeniedError,
      );
    }
    expect(batch.statements).toBeLessThanOrEqual(one.statements);
    expect(batch.statements).toBe(headers.statements + 1);
  });
}
