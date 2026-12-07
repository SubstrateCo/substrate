import {
  installMarketplaceAgentInput,
  marketplaceTemplates,
  marketplaceContentHash,
} from "@substrate/contracts/agents/marketplace";

import { actors } from "../../core/actors/schema";
import { userAgents } from "../../core/actors/user-agents.schema";
import { registerDevice } from "../../core/devices/repository";
import { AccessDeniedError, ConflictError, ValidationError } from "../../errors";
import { setupDatabase } from "../../testing/database/database";
import { rejection } from "../../testing/rejection";
import { agentRoutines } from "../agent-work/routines/routines.schema";
import { createAgentRepository } from "./repository";
import { expect, test } from "bun:test";
import { eq } from "drizzle-orm";

const f = setupDatabase();
const installation = crypto.randomUUID();
const contentHash = await marketplaceContentHash(marketplaceTemplates[0]!);
const repo = (user = "alice", org = f.orgA, device: string | undefined = installation) =>
  createAgentRepository(f.db, user, device, org);
const input = (changes = {}) =>
  installMarketplaceAgentInput.parse({
    requestId: crypto.randomUUID(),
    organizationId: f.orgA,
    templateId: "chief-bot",
    version: "1.0.0",
    name: "Chief Bot",
    harness: "opencode",
    model: "provider/model",
    ...changes,
  });
async function desktop() {
  return registerDevice(f.db, "alice", {
    installationId: installation,
    name: "Test desktop",
    platform: "darwin",
  });
}

test("install retry and concurrent default installs create exactly one disabled agent and actor", async () => {
  await desktop();
  const request = input();
  const results = await Promise.all([
    repo().installMarketplaceAgent(request),
    repo().installMarketplaceAgent(request),
    repo().installMarketplaceAgent(input({ name: "Another window" })),
  ]);
  expect(new Set(results.map((entry) => entry.id)).size).toBe(1);
  expect(results[0].enabled).toBe(false);
  expect(results[0].marketplace).toEqual({
    templateId: "chief-bot",
    version: "1.0.0",
    prepared: false,
    contentHash,
  });
  expect(await f.db.select().from(userAgents)).toHaveLength(1);
  expect(await f.db.select().from(actors).where(eq(actors.type, "agent"))).toHaveLength(1);
  expect(
    await rejection(repo().installMarketplaceAgent({ ...request, name: "Changed input" })),
  ).toBeInstanceOf(ConflictError);
});

test("all six install their actual prompts, with intentional copies isolated and no routines started", async () => {
  await desktop();
  for (const template of marketplaceTemplates) {
    const saved = await repo().installMarketplaceAgent(
      input({ templateId: template.id, name: template.name }),
    );
    expect(saved.instructions).toBe(template.instructions);
    expect(saved.avatar).toBe(template.avatar);
    expect(saved.enabled).toBe(false);
    const copy = await repo().installMarketplaceAgent(
      input({
        templateId: template.id,
        name: `${template.name} copy`,
        anotherCopy: true,
      }),
    );
    expect(copy.id).not.toBe(saved.id);
    expect(copy.avatar).toBe(template.avatar);
  }
  expect((await repo().list()).agents).toHaveLength(12);
  expect(await f.db.select().from(agentRoutines)).toEqual([]);
});

test("setup receipt is home-device and workspace scoped; unprepared agents cannot enable", async () => {
  await desktop();
  const saved = await repo().installMarketplaceAgent(input());
  expect(await rejection(repo().saveAgent({ ...saved, enabled: true }))).toBeInstanceOf(
    ValidationError,
  );
  expect(
    await rejection(repo("bob").prepareMarketplaceAgent(saved.id, "1.0.0", contentHash)),
  ).toBeInstanceOf(ValidationError);
  expect(
    await rejection(repo("alice", f.orgB).prepareMarketplaceAgent(saved.id, "1.0.0", contentHash)),
  ).toBeInstanceOf(AccessDeniedError);
  const otherInstallation = crypto.randomUUID();
  await registerDevice(f.db, "alice", {
    installationId: otherInstallation,
    name: "Other",
    platform: "darwin",
  });
  expect(
    await rejection(
      repo("alice", f.orgA, otherInstallation).prepareMarketplaceAgent(
        saved.id,
        "1.0.0",
        contentHash,
      ),
    ),
  ).toBeInstanceOf(AccessDeniedError);
  expect(
    await rejection(repo().prepareMarketplaceAgent(saved.id, "1.0.0", "0".repeat(64))),
  ).toBeInstanceOf(ValidationError);
  expect((await repo().list()).agents[0]!.marketplace?.prepared).toBe(false);
  const prepared = await repo().prepareMarketplaceAgent(saved.id, "1.0.0", contentHash);
  const enabled = await repo().saveAgent({ ...prepared, enabled: true });
  expect(enabled.enabled).toBe(true);
  expect(enabled.marketplace?.version).toBe("1.0.0");
  await repo().saveAgent({
    ...enabled,
    instructions: "My custom role",
    name: "My chief",
    enabled: false,
  });
  const reopened = await repo().installMarketplaceAgent(input());
  expect(reopened.instructions).toBe("My custom role");
  expect(reopened.name).toBe("My chief");
  await repo("alice", f.orgA, otherInstallation).setHomeDevice(saved.id);
  const moved = (await repo("alice", f.orgA, otherInstallation).list()).agents[0]!;
  expect(moved.enabled).toBe(false);
  expect(moved.marketplace?.prepared).toBe(false);
  expect(moved.instructions).toBe("My custom role");
  expect(
    await rejection(repo().prepareMarketplaceAgent(saved.id, "1.0.0", contentHash)),
  ).toBeInstanceOf(AccessDeniedError);
});

test("a stale workspace selection cannot install into the newly active workspace", async () => {
  await desktop();
  expect(
    await rejection(repo().installMarketplaceAgent(input({ organizationId: f.orgB }))),
  ).toBeInstanceOf(ValidationError);
  expect(await f.db.select().from(userAgents)).toEqual([]);
});
