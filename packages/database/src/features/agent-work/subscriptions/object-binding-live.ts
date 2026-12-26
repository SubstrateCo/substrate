import { appIds } from "@substrate/contracts/apps";
import { variantObjectKeys } from "@substrate/contracts/records";

import { userAgents } from "../../../core/actors/user-agents.schema";
import { entities } from "../../../core/entities/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { canonicalUuid } from "../../../core/ids";
import { nativeScalarField } from "../../../core/objects/events";
import {
  objectExtensionFields,
  objectExtensionSchemas,
} from "../../../core/objects/extensions/schema";
import { entityAppsEnabled } from "../../../core/permissions/app-visibility";
import {
  activeScopeActorCondition,
  actorCanReadEntity,
} from "../../../core/permissions/visibility";
import type { ResolvedDeviceIdentity } from "../../../core/session/device";
import { entityActivity } from "../../activity/schema";
import { nativeObjectDefinitions } from "../../objects/native";
import { objectVariantCatalogs } from "../../objects/variants/schema";
import { tableColumns, tableRows } from "../../tables/schema";
import { agentWorkItems } from "../queue/work-items.schema";
import { agentObjectBindings } from "./object-bindings.schema";
import { variantWatchId } from "./object-conditions";
import { workflowDefinition } from "./object-definitions";
import { agentSubscriptions } from "./subscriptions.schema";
import { and, eq, isNull, sql, type SQLWrapper } from "drizzle-orm";

/** Shared by claim and start. A binding grants neither source access nor execution authority. */
export function objectBindingLive(
  organizationId: SQLWrapper,
  actorEntityId: SQLWrapper,
  sourceRef: SQLWrapper,
) {
  // Keep caller columns qualified when this predicate is selected directly.
  return objectBindingPredicate(
    sql`${organizationId}`,
    sql`${actorEntityId}`,
    sql`${sourceRef}`,
    true,
  );
}

function objectBindingPredicate(
  organizationId: SQLWrapper,
  actorEntityId: SQLWrapper,
  sourceRef: SQLWrapper,
  requireTypeSource: boolean,
) {
  const scope = { organizationId, actorEntityId };
  const nativeFields = nativeObjectDefinitions("code-owned-definition", appIds).flatMap((object) =>
    workflowDefinition(object).fields.map((field) => ({
      ...field,
      definitionId: object.identity.key,
      valueConditions: nativeScalarField(object, field.id),
    })),
  );
  const readable = (entityId: SQLWrapper) => actorCanReadEntity(scope, entityId);
  return sql<boolean>`not exists (
    with native_fields as (
      select jsonb_array_elements(${JSON.stringify(nativeFields)}::jsonb) as n
    )
    select 1 from ${agentObjectBindings} b
    join ${agentSubscriptions} bound_watch on bound_watch.organization_id=b.organization_id
      and bound_watch.id=b.subscription_id
    where b.organization_id=${organizationId}
      and b.subscription_id=${canonicalUuid(sql`${sourceRef}->>'subscriptionId'`)}
      and (
        b.disabled_reason is not null
        or b.subscription_revision <> (${sourceRef}->>'revision')::integer
        or exists (
          select 1 from ${objectExtensionSchemas} s
          where s.organization_id=b.organization_id and s.object_key::text=b.definition_id
            and s.retired_field_ids && array(
              select f->>'id' from jsonb_array_elements(b.fields) f
              union all
              select c->>'fieldId' from jsonb_array_elements(b.conditions) c
            )
        )
        or not (${activeScopeActorCondition(scope)})
        or exists (
          select 1 from jsonb_array_elements(b.fields) vf
          where vf->>'type'='variant' and (
            vf->>'id' is distinct from ${variantWatchId}
            or not exists (
              select 1 from ${objectVariantCatalogs} vc
              cross join lateral jsonb_array_elements(vc.catalog->'variants') v
              where vc.organization_id=b.organization_id
                and ${JSON.stringify(variantObjectKeys)}::jsonb ? vc.object_key::text
                and vc.object_key::text=case when b.definition_entity_id is null
                  then b.definition_id else 'table_row' end
                and vc.scope_id=${canonicalUuid(sql`vf->>'scopeId'`)}
                and v->>'id'=vf->>'variantId'
                and v->>'lifecycleId' is not distinct from vf->>'lifecycleId'
                and (v->>'lifecycleId' is null or exists (
                  select 1 from jsonb_array_elements(vc.catalog->'lifecycles') lc
                  where lc->>'id'=v->>'lifecycleId'
                ))
                and coalesce(v->>'retired','false')='false'
                and ${readable(sql`vc.scope_id`)}
                and not exists (
                  select 1 from (values (vf->>'fromStateId'), (vf->>'toStateId')) requested(id)
                  where requested.id is not null and not exists (
                    select 1 from jsonb_array_elements(vc.catalog->'lifecycles') lc
                    cross join lateral jsonb_array_elements(lc->'states') state
                    where lc->>'id'=v->>'lifecycleId' and state->>'id'=requested.id
                      and coalesce(state->>'retired','false')='false'
                  )
                )
            )
          )
        )
        or (b.definition_entity_id is not null and not (${readable(sql`b.definition_entity_id`)}))
        or (b.definition_entity_id is not null and exists (
          select 1 from jsonb_array_elements(b.fields) f
          left join ${tableColumns} c on c.organization_id=b.organization_id
            and c.table_entity_id=b.definition_entity_id and c.id=${canonicalUuid(sql`f->>'id'`)}
          where f->>'type'<>'variant' and (c.id is null or c.definition->>'type' is distinct from f->>'type'
            or coalesce(c.definition->>'retired','false')='true'
            or c.definition->'multiple' is distinct from f->'multiple'
            or b.organization_id is distinct from f->>'owner')
        ))
        or (b.definition_entity_id is null and exists (
           select 1 from jsonb_array_elements(b.fields) f where f->>'type'<>'variant' and
             not exists (select 1 from native_fields
              where n->>'definitionId'=b.definition_id and n->>'id'=f->>'id' and n->>'type'=f->>'type'
                 and n->>'owner'=f->>'owner'
                and n->>'multiple' is not distinct from f->>'multiple')
            and not exists (select 1 from ${objectExtensionFields} e
              where e.organization_id=b.organization_id and e.object_key::text=b.definition_id
                and e.field_id::text=f->>'id' and e.definition->>'type'=f->>'type'
                 and e.owner=f->>'owner'
                and e.definition->'multiple' is not distinct from f->'multiple')
        ))
        or (b.definition_entity_id is not null and exists (
          select 1 from jsonb_array_elements(b.conditions) cond
          join ${tableColumns} c on c.organization_id=b.organization_id
            and c.table_entity_id=b.definition_entity_id and c.id=${canonicalUuid(sql`cond->>'fieldId'`)}
          where c.definition->>'type'='select' and cond->'value'<>'null'::jsonb
            and not exists (select 1 from jsonb_array_elements(c.definition->'options') opt
              where opt->>'id'=cond->>'value')
        ))
        or jsonb_array_length(coalesce(${sourceRef}->'activityIds','[]'::jsonb))=0
        or (b.definition_entity_id is null and exists (
          select 1 from jsonb_array_elements(b.conditions) cond
          where not exists (
            select 1 from native_fields
            where n->>'definitionId'=b.definition_id and n->>'id'=cond->>'fieldId'
              and n->'valueConditions'='true'::jsonb
          ) and not exists (
            select 1 from ${objectExtensionFields} e
            where e.organization_id=b.organization_id and e.object_key::text=b.definition_id
              and e.field_id::text=cond->>'fieldId'
              and e.definition->>'type' in ('text','url','number','checkbox','date','datetime','select')
          )
        ))
        or (b.definition_entity_id is null and exists (
          select 1 from jsonb_array_elements(b.conditions) cond
          join ${objectExtensionFields} e on e.organization_id=b.organization_id
            and e.object_key::text=b.definition_id and e.field_id::text=cond->>'fieldId'
          where e.definition->>'type'='select' and cond->'value'<>'null'::jsonb
            and not exists (select 1 from jsonb_array_elements(e.definition->'options') opt
              where opt->>'id'=cond->>'value')
        ))
        or exists (
          select 1 from jsonb_array_elements_text(${sourceRef}->'activityIds') ids
          left join ${entityActivity} a on a.organization_id=b.organization_id and a.id=${canonicalUuid(sql`ids.value`)}
           where a.id is null or a.created_at < b.activated_at
             or exists (
               select 1 from jsonb_array_elements(b.fields) vf
               where vf->>'type'='variant' and b.definition_id='task' and not exists (
                  select 1 from ${entities} variant_subject
                 where variant_subject.organization_id=b.organization_id
                   and variant_subject.entity_id=a.entity_id
                   and variant_subject.access_entity_id=${canonicalUuid(sql`vf->>'scopeId'`)}
               )
             )
            or not (${entityAppsEnabled(organizationId, sql`a.entity_type`)})
            or not coalesce((
            (b.definition_entity_id is null and b.definition_id=a.entity_type::text
              and (bound_watch.scope='type' or ${readable(sql`a.entity_id`)}))
            or (b.definition_entity_id=a.entity_id and a.action in ('row_created','row_updated')
              and (bound_watch.scope='type' or ${readable(sql`a.related_entity_id`)} )
              and exists (select 1 from ${tableRows} r where r.organization_id=b.organization_id
                and r.table_entity_id=b.definition_entity_id and r.entity_id=a.related_entity_id))
          ), false)
        )
        ${
          requireTypeSource
            ? sql`or (bound_watch.scope='type' and not exists (
                select 1 from ${entityActivity} visible_activity
                where visible_activity.organization_id=b.organization_id
                  and visible_activity.id = any(array(
                    select ${canonicalUuid(sql`visible_ids.value`)}
                    from jsonb_array_elements_text(${sourceRef}->'activityIds') visible_ids
                  ))
                  and ${readable(sql`case when b.definition_entity_id is null
                    then visible_activity.entity_id else visible_activity.related_entity_id end`)}
              ))`
            : sql``
        }
      )
  )`;
}

/** Source loss blocks type-wide work, not the rule. Exact-scope and global losses still retire it. */
export async function retireInvalidObjectWorkBindings(
  db: DatabaseExecutor,
  identity: ResolvedDeviceIdentity,
) {
  await db
    .update(agentObjectBindings)
    .set({ disabledReason: "authorization_lost" })
    .where(
      and(
        eq(agentObjectBindings.organizationId, identity.organizationId),
        isNull(agentObjectBindings.disabledReason),
        sql`exists (
      select 1 from ${agentSubscriptions} sub join ${userAgents} ua on ua.id=sub.user_agent_id
      where sub.organization_id=${agentObjectBindings.organizationId}
        and sub.id=${agentObjectBindings.subscriptionId}
        and sub.owner_user_id=${identity.userId} and ua.home_device_id=${identity.deviceId}
        and exists (
          select 1 from ${agentWorkItems}
          where ${agentWorkItems.organizationId}=sub.organization_id
            and ${agentWorkItems.userAgentId}=sub.user_agent_id
            and ${agentWorkItems.source}='subscription_event'
            and ${agentWorkItems.status} in ('pending','submitted','confirmed_unconsumed')
            and ${agentWorkItems.subscriptionId}=sub.id
            and ${agentWorkItems.subscriptionRevision}=${agentObjectBindings.subscriptionRevision}
            and not (${objectBindingPredicate(agentWorkItems.organizationId, agentWorkItems.agentActorEntityId, agentWorkItems.sourceRef, false)})
        )
    )`,
      ),
    );
}
