import type { RelationField, RelationValues } from "@substrate/contracts/objects/relations";

import { LookupValue } from "./lookup-value";
import { RelationPicker } from "./relation-picker";
import { IconAction } from "@/components/feedback/actions/icon-action";
import { Tag } from "@/components/feedback/badges/tag";
import { NotSet, Property, PropertyList } from "@/components/layout/record-section";
import { IntentLink } from "@/components/links/intent-link";
import { useOrganizationApps } from "@/components/workspace/apps/organization-apps-context";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { recordIntent, recordLink } from "@/lib/navigation/record-links";
import { X } from "lucide-react";

export function RelationFieldValue({
  field,
  value,
  disabled,
  onChange,
}: {
  field: RelationField;
  value: RelationValues["values"][string] | undefined;
  disabled: boolean;
  onChange?: (fieldId: string, ids: string[], reviewed: string[]) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const apps = useOrganizationApps();
  function control() {
    if (field.type === "lookup")
      return <LookupValue values={value && !Array.isArray(value) ? value.values : []} />;
    const target = field.type === "actor" ? "actor" : field.targetObjectKey;
    if (target !== "actor" && (!apps.ready || apps.error || !apps.entityEnabled(target)))
      return <span>Unavailable</span>;
    if (value && !Array.isArray(value)) return <span>Unavailable</span>;
    const selected = new Map<string, string>();
    for (const item of value ?? []) {
      if (item.entityType !== target) return <span>Unavailable</span>;
      selected.set(item.entityId, item.title);
    }
    const ids = [...selected.keys()];
    return (
      <div className="flex min-w-0 flex-wrap items-center gap-1">
        {ids.map((entityId) => {
          const title = selected.get(entityId) || "Untitled";
          const record = target === "actor" ? null : { entityType: target, entityId };
          return (
            <Tag key={entityId}>
              {record ? (
                <IntentLink
                  intent={recordIntent(organizationId, record)}
                  {...recordLink(organizationId, record)}
                  className="truncate underline-offset-4 hover:underline"
                >
                  {title}
                </IntentLink>
              ) : (
                <span className="truncate">{title}</span>
              )}
              {onChange && (
                <IconAction
                  type="button"
                  size="icon-xs"
                  label={`Remove ${title} from ${field.name}`}
                  disabled={disabled}
                  onClick={() =>
                    onChange(
                      field.id,
                      ids.filter((id) => id !== entityId),
                      ids,
                    )
                  }
                >
                  <X />
                </IconAction>
              )}
            </Tag>
          );
        })}
        {!ids.length && !onChange && <NotSet />}
        {onChange && (
          <RelationPicker
            key={target}
            target={target}
            name={field.name}
            selected={selected}
            multiple={field.multiple}
            disabled={disabled}
            onSelect={(id, reviewed) =>
              onChange(field.id, field.multiple ? [...reviewed, id] : [id], reviewed)
            }
          />
        )}
      </div>
    );
  }
  return (
    <PropertyList>
      <Property label={field.name}>{control()}</Property>
    </PropertyList>
  );
}
