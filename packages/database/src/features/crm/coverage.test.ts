import type { RealtimeHint } from "@substrate/contracts/realtime";
import { realtimeKeys } from "@substrate/contracts/realtime";

import { organizationApps } from "../../core/apps/schema";
import { setupDatabase } from "../../testing/database/database";
import { beforeEach, expect, test } from "bun:test";

/**
 * The web keeps CRM reads fresh while realtime is live, except the deal and company timelines
 * (`queries/realtime/stale-time.ts`): interaction writes hint their contacts, not the deals and
 * companies whose timelines list them. Every write below hints the readers of what it changes. A
 * new write method fails the first test until its hints are checked here.
 */
const reads = [
  "boardDeals",
  "dealListPage",
  "followUps",
  "getDeal",
  "grants",
  "listDeals",
  "ownedDeals",
  "people",
  "pipeline",
  "report",
  "reportDeals",
  "requireExportAccess",
  "settings",
  "timeline",
];
const hintedWrites = [
  "archive",
  "assignOwner",
  "configureStages",
  "createDeal",
  "createFollowUp",
  "ensurePipeline",
  "revoke",
  "share",
  "transitionDeal",
  "updateDeal",
  "updateSettings",
];

const f = setupDatabase();

beforeEach(async () => {
  await f.db
    .insert(organizationApps)
    .values(
      (["crm", "tasks"] as const).map((appId) => ({
        organizationId: f.orgA,
        appId,
        enabled: true,
      })),
    )
    .onConflictDoUpdate({
      target: [organizationApps.organizationId, organizationApps.appId],
      set: { enabled: true },
    });
  await f.verifyEmails();
});

/** The aspects the hints name for one record. */
const aspectsOf = (hints: RealtimeHint[], entityId: string) =>
  new Set(
    hints.flatMap((hint) =>
      hint.domain === "records" && hint.entityId === entityId ? hint.aspects : [],
    ),
  );
/** Settings and stages refresh every CRM view of the workspace. */
const workspaceContext = (): RealtimeHint => ({
  audience: realtimeKeys.organization(f.orgA),
  domain: "context",
});

test("every CRM write is one whose hints are checked", async () => {
  const crm = (await f.forSession("alice")).crm;
  const writes = Object.keys(crm).filter((name) => !reads.includes(name));
  expect(writes.sort()).toEqual(hintedWrites);
});

test("each CRM write hints the readers of what it changes", async () => {
  const crm = (await f.forSession("alice")).crm;
  const pipeline = await crm.ensurePipeline();
  // The default pipeline, made on the first read, changes nothing any reader holds: every pipeline
  // read makes it first, no deal exists yet, and the settings read the same. Before: one workspace
  // hint, so the reader re-read its CRM views (4 requests, once per workspace).
  expect(pipeline.hints).toEqual([]);
  expect(await crm.settings()).toEqual({ organizationId: f.orgA, defaultCurrency: null });
  const [stage] = pipeline.result;
  const company = await f.forActor(f.alice).companies.createCompany({ name: "Customer" });
  const created = await crm.createDeal({
    title: "Sale",
    companyEntityId: company.entityId,
    stageId: stage!.id,
  });
  const deal = created.result;
  expect(aspectsOf(created.hints, deal.entityId)).toContain("detail");
  const updated = await crm.updateDeal(deal.entityId, deal.version, {
    title: "Bigger sale",
    companyEntityId: company.entityId,
    stageId: stage!.id,
  });
  expect(aspectsOf(updated.hints, deal.entityId)).toContain("detail");
  const moved = await crm.transitionDeal(deal.entityId, {
    requestId: crypto.randomUUID(),
    expectedVersion: updated.result.version,
    stageId: stage!.id,
    outcome: "won",
    lostReason: null,
  });
  expect(aspectsOf(moved.hints, deal.entityId)).toContain("detail");
  const owned = await crm.assignOwner(deal.entityId, {
    ownerActorEntityId: f.bob,
    expectedOwnerActorEntityId: f.alice,
    expectedVersion: moved.result.version,
    accessDecision: "keep_restricted",
  });
  expect(aspectsOf(owned.hints, deal.entityId)).toContain("detail");
  const shared = await crm.share(deal.entityId, f.bob, "view");
  expect(shared.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.bob),
    domain: "access",
  });
  const revoked = await crm.revoke(deal.entityId, f.bob);
  expect(revoked.hints).toContainEqual({
    audience: realtimeKeys.actor(f.orgA, f.bob),
    domain: "access",
  });
  const project = await f.forActor(f.alice).projects.create({ name: "Accounts" });
  const followUp = await crm.createFollowUp({
    requestId: crypto.randomUUID(),
    entityId: company.entityId,
    projectEntityId: project.entityId,
    title: "Call back",
    consentToTaskAudience: true,
  });
  expect(aspectsOf(followUp.hints, company.entityId)).toContain("activity");
  expect(followUp.hints.some((hint) => hint.domain === "tasks")).toBe(true);
  const archived = await crm.archive(deal.entityId, true);
  expect(aspectsOf(archived.hints, deal.entityId)).toContain("detail");
  const settings = await crm.updateSettings({ defaultCurrency: "EUR" });
  expect(settings.hints).toContainEqual(workspaceContext());
  const stages = await crm.configureStages([{ id: stage!.id, name: "Lead" }]);
  // Before: stage changes sent no hint, so other readers kept old stage names.
  expect(stages.hints).toContainEqual(workspaceContext());
});
