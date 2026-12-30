import { Link } from "@tanstack/react-router";

import { useState } from "react";

import { LabelBadge, LabelBadges } from "./label-badge";
import { LabelForm } from "./label-form";
import { ErrorState } from "@/components/feedback/states/error-state";
import { useAfterClose } from "@/components/messaging/use-after-close";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Spinner } from "@/components/ui/spinner";
import { useLabelMutation, useLabels } from "@/queries/labels";
import { Check, Plus, Settings } from "lucide-react";

export function LabelPicker({
  organizationId,
  value,
  onChange,
  disabled,
}: {
  organizationId: string;
  value: string[];
  onChange?: (ids: string[]) => void;
  disabled?: boolean;
}) {
  const query = useLabels(organizationId);
  const create = useLabelMutation(organizationId);
  const [creating, setCreating] = useState(false);
  const { later, onCloseAutoFocus } = useAfterClose();
  const labels = query.data;
  if (!labels)
    return query.isError ? (
      <ErrorState
        title="Could not load labels"
        variant="inline"
        onRetry={() => void query.refetch()}
      />
    ) : (
      <Spinner aria-label="Loading labels" />
    );
  const badges = <LabelBadges labels={labels} value={value} />;
  if (!onChange) return badges;
  const selected = new Set(value);
  const options = labels.filter((label) => !label.archived || selected.has(label.id));
  const close = () => {
    setCreating(false);
    create.reset();
  };
  return (
    <>
      <DropdownMenu>
        <span className="-ml-2.5 inline-grid max-w-full min-w-0 grid-cols-1">
          <DropdownMenuTrigger asChild>
            <Button type="button" variant="property" disabled={disabled} aria-label="Edit labels">
              {value.length ? (
                badges
              ) : (
                <>
                  <Plus aria-hidden="true" />
                  Add labels
                </>
              )}
            </Button>
          </DropdownMenuTrigger>
        </span>
        <DropdownMenuContent onCloseAutoFocus={onCloseAutoFocus}>
          <DropdownMenuItem onSelect={() => later(() => setCreating(true))} disabled={disabled}>
            <Plus aria-hidden="true" />
            New label
          </DropdownMenuItem>
          <DropdownMenuItem asChild>
            <Link to="/settings/organization/labels">
              <Settings aria-hidden="true" />
              Manage labels
            </Link>
          </DropdownMenuItem>
          {!!options.length && <DropdownMenuSeparator />}
          {options.map((label) => {
            const checked = selected.has(label.id);
            return (
              <DropdownMenuItem
                key={label.id}
                role="menuitemcheckbox"
                aria-checked={checked}
                disabled={disabled}
                onSelect={(event) => {
                  event.preventDefault();
                  onChange(checked ? value.filter((id) => id !== label.id) : [...value, label.id]);
                }}
              >
                <LabelBadge label={label} />
                {label.archived && "Archived"}
                {checked && <Check aria-hidden="true" />}
              </DropdownMenuItem>
            );
          })}
        </DropdownMenuContent>
      </DropdownMenu>
      {creating && (
        <div
          onSubmit={(event) => event.stopPropagation()}
          onKeyDown={(event) => event.stopPropagation()}
        >
          <LabelForm
            labels={labels}
            pending={create.isPending}
            error={create.error}
            onClose={close}
            onSave={(fields) =>
              create.mutate(
                { action: "create", ...fields },
                {
                  onSuccess: ({ id }) => {
                    close();
                    onChange([...value, id]);
                  },
                },
              )
            }
          />
        </div>
      )}
    </>
  );
}
