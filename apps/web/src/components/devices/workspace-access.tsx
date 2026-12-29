import { Checkbox } from "@/components/ui/checkbox";
import { Field, FieldContent, FieldLabel, FieldLegend, FieldSet } from "@/components/ui/field";

export function WorkspaceAccess({
  organizations,
  selected,
  onChange,
  disabled = false,
}: {
  organizations: readonly { id: string; name: string }[];
  selected: readonly string[];
  onChange: (organizationIds: string[]) => void;
  disabled?: boolean;
}) {
  return (
    <FieldSet disabled={disabled}>
      <FieldLegend>Authorized workspaces</FieldLegend>
      {organizations.map((organization) => (
        <Field key={organization.id} orientation="horizontal">
          <Checkbox
            id={`device-workspace-${organization.id}`}
            checked={selected.includes(organization.id)}
            onCheckedChange={(checked) =>
              onChange(
                checked
                  ? [...selected, organization.id]
                  : selected.filter((id) => id !== organization.id),
              )
            }
          />
          <FieldContent>
            <FieldLabel htmlFor={`device-workspace-${organization.id}`}>
              {organization.name}
            </FieldLabel>
          </FieldContent>
        </Field>
      ))}
      {!organizations.length && (
        <p className="text-sm text-muted-foreground">Join a workspace to authorize this device.</p>
      )}
    </FieldSet>
  );
}
