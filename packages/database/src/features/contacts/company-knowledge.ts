import { companyKnowledge, type CompanyKnowledge } from "@substrate/contracts/contacts/input";
import { recordHint } from "@substrate/contracts/realtime";

import { fieldActive, requireActiveFields } from "../../core/contacts/availability";
import { companies } from "../../core/contacts/companies.schema";
import { contactInteractions } from "../../core/contacts/interactions/interactions.schema";
import { companyObject } from "../../core/contacts/objects";
import { requireUnarchived } from "../../core/entities/archive";
import { entities } from "../../core/entities/schema";
import { relatedLink } from "../../core/links/repository";
import { entityLinks } from "../../core/links/schema";
import { prepareObjectPatch } from "../../core/objects";
import { objectChanges } from "../../core/objects/events";
import type { RepositoryContext } from "../../core/repository-context";
import { ConflictError, ValidationError } from "../../errors";
import { recordActivity } from "../activity/activity";
import { readAuthorizedCompany } from "./company-queries";
import { and, eq, exists, inArray, isNull, or } from "drizzle-orm";

const start = "<!-- substrate:company-knowledge -->";
const end = "<!-- /substrate:company-knowledge -->";

/** Uses existing company content and contextual interaction links, never a parallel memory store. */
export async function maintainCompanyKnowledge(
  context: RepositoryContext,
  entityId: string,
  input: CompanyKnowledge,
) {
  const value = companyKnowledge.parse(input);
  return context.transaction(async (ctx) => {
    const access = await ctx.requireAccess(entityId, "edit", { type: "company" });
    requireUnarchived(access.entity);
    await requireActiveFields(ctx, "company", { summary: value.expectedSummary });
    const company = await readAuthorizedCompany(ctx, access);
    if (company.summary !== value.expectedSummary)
      throw new ConflictError("Company summary changed. Read it again and preserve the edits.");
    const ids = [...new Set(value.sources.map((source) => source.interactionId))];
    if (
      ids.length !== value.sources.length ||
      value.findings.some((finding) => finding.sourceInteractionIds.some((id) => !ids.includes(id)))
    )
      throw new ValidationError("Use distinct sources and cite only the supplied interaction IDs.");
    for (const source of await ctx.requireAccessAll(ids, "view", { type: "contact_interaction" }))
      requireUnarchived(source.entity);
    const evidence = await ctx.db
      .select({
        id: contactInteractions.entityId,
        summary: contactInteractions.summary,
        occurredAt: contactInteractions.occurredAt,
      })
      .from(contactInteractions)
      .where(
        and(
          eq(contactInteractions.organizationId, ctx.scope.organizationId),
          inArray(contactInteractions.entityId, ids),
        ),
      );
    const links = await ctx.db
      .select({
        source: entityLinks.sourceEntityId,
        target: entityLinks.targetEntityId,
      })
      .from(entityLinks)
      .where(
        and(
          eq(entityLinks.organizationId, ctx.scope.organizationId),
          // This is contextual evidence, not a guessed company affiliation.
          or(
            and(eq(entityLinks.sourceEntityId, entityId), inArray(entityLinks.targetEntityId, ids)),
            and(eq(entityLinks.targetEntityId, entityId), inArray(entityLinks.sourceEntityId, ids)),
          ),
          eq(entityLinks.relationType, "related_to"),
        ),
      );
    for (const source of value.sources) {
      if (
        !links.some(
          (link) =>
            (link.source === entityId && link.target === source.interactionId) ||
            (link.target === entityId && link.source === source.interactionId),
        )
      )
        throw new ValidationError("Knowledge sources must already be linked to this company.");
      if (
        evidence.find((row) => row.id === source.interactionId)?.summary !== source.expectedSummary
      )
        throw new ConflictError(
          "An interaction changed. Read its evidence again before summarizing.",
        );
    }
    const first = company.summary.indexOf(start);
    const last = company.summary.indexOf(end);
    const missingSection = first < 0 && last < 0;
    const orderedPair = first >= 0 && last > first;
    const repeated =
      company.summary.lastIndexOf(start) !== first || company.summary.lastIndexOf(end) !== last;
    if (
      (!missingSection && !orderedPair) ||
      repeated ||
      value.findings.some(({ text }) => text.includes("<!--"))
    )
      throw new ValidationError(
        "The knowledge section markers are invalid. Preserve the summary and correct them first.",
      );
    const prefix = missingSection ? `${company.summary}\n\n` : company.summary.slice(0, first);
    const suffix = missingSection ? "" : company.summary.slice(last + end.length);
    const summary =
      prefix +
      start +
      "\n## Agent knowledge\n" +
      value.findings
        .map((finding) => {
          const sources = [...new Set(finding.sourceInteractionIds)].map((id) => {
            const source = evidence.find((row) => row.id === id)!;
            return `@[contact_interaction:${id}] (${source.occurredAt.toISOString().slice(0, 10)})`;
          });
          return `- [${finding.status}] ${finding.text} Sources: ${sources.join(", ")}`;
        })
        .join("\n") +
      "\n" +
      end +
      suffix;
    if (summary.length > 20000)
      throw new ValidationError(
        "Company summary is full. Shorten the knowledge findings and retry.",
      );
    if (summary === company.summary) return company;
    const [written] = await ctx.db
      .update(companies)
      .set({ summary })
      .where(
        and(
          eq(companies.organizationId, ctx.scope.organizationId),
          eq(companies.entityId, entityId),
          eq(companies.summary, value.expectedSummary),
          fieldActive(ctx.scope.organizationId, "company", "summary"),
          ...evidence.map((source) =>
            exists(
              ctx.db
                .select({ id: contactInteractions.entityId })
                .from(contactInteractions)
                .innerJoin(
                  entities,
                  and(
                    eq(entities.organizationId, contactInteractions.organizationId),
                    eq(entities.entityId, contactInteractions.entityId),
                  ),
                )
                .innerJoin(
                  entityLinks,
                  and(
                    eq(entityLinks.organizationId, contactInteractions.organizationId),
                    relatedLink(entityId, contactInteractions.entityId),
                  ),
                )
                .where(
                  and(
                    eq(contactInteractions.organizationId, ctx.scope.organizationId),
                    eq(contactInteractions.entityId, source.id),
                    eq(contactInteractions.summary, source.summary),
                    eq(contactInteractions.occurredAt, source.occurredAt),
                    isNull(entities.deletedAt),
                    isNull(entities.archivedAt),
                    ctx.readable(contactInteractions.entityId, "view", "contact_interaction"),
                  ),
                ),
            ),
          ),
        ),
      )
      .returning({ summary: companies.summary });
    if (!written)
      throw new ConflictError("Company summary or linked evidence changed. Read it again.");
    await ctx.updateHeader(entityId, {});
    const definition = companyObject(ctx.scope.organizationId);
    const before = { summary: company.summary };
    const plan = prepareObjectPatch(definition, before, { summary });
    await recordActivity(
      ctx,
      {
        entityId,
        action: "updated",
        changedFields: ["summary"],
        objectChanges: objectChanges(definition, before, plan.normalized),
      },
      access,
    );
    ctx.effects.hint(
      recordHint(ctx.scope.organizationId, access.entity, ["detail", "activity", "related"]),
    );
    return { ...company, ...written };
  });
}
