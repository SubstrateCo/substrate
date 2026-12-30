import type { AudienceChange } from "@substrate/contracts/access/audience";
import { permissionLabels } from "@substrate/contracts/access/levels";
import type { RecordTypesWith } from "@substrate/contracts/records";

import { useState } from "react";

import type { useGeneralAccess } from "./use-general-access";
import { ConfirmDialog } from "@/components/feedback/dialogs/confirm-dialog";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { SelectField } from "@/components/forms/select-field";
import { FieldDescription } from "@/components/ui/field";

type Resource = RecordTypesWith<"share", true>;

const labels = { private: "Private", view: "Workspace can view", edit: "Workspace can edit" };
const options = (["private", "view", "edit"] as const).map((value) => ({
  value,
  label: labels[value],
}));

function impact(name: string, type: Resource, change: AudienceChange) {
  const { workspaceLevel: next, expectedWorkspaceLevel: previous } = change;
  const scope = {
    file: name,
    file_folder: `${name} and all its contents`,
    table: `${name} and all its rows`,
    project: `${name}, its tasks and discussions`,
    interface: name,
  }[type];
  const audience =
    next === null
      ? `Workspace members without direct access will lose access to ${scope}.`
      : `All current and future workspace members can ${next} ${scope}.`;
  const reduction =
    previous === "edit" && next !== "edit"
      ? " Only direct Editors and Owners will keep edit access."
      : "";
  let note = "";
  if (type === "interface") {
    note =
      " Source table permissions stay unchanged. Required sources must already be available to the workspace before sharing.";
  } else if (type === "project") {
    if (next === "edit") note = " Editors can delete tasks.";
    if (!next) note = " Give all assignees direct access or reassign their tasks first.";
  } else if (type === "table") {
    note = " Assignment alone never grants access.";
  }
  return `${audience}${reduction} Direct grants stay unchanged.${note}`;
}

const confirmLabels = {
  private: "Make private",
  view: "Allow workspace viewing",
  edit: "Allow workspace editing",
};

export function GeneralAccess({
  access: { query, mutation },
  name,
  recordType,
  canManage,
  pending,
}: {
  access: ReturnType<typeof useGeneralAccess>;
  name: string;
  recordType: Resource;
  canManage: boolean;
  pending: boolean;
}) {
  const [change, setChange] = useState<AudienceChange | null>(null);
  if (!query.data) {
    return query.error ? (
      <ErrorState
        title="Couldn’t load general access"
        variant="compact"
        onRetry={() => void query.refetch()}
      />
    ) : (
      <LoadingState label="Loading general access" variant="compact" rows={1} />
    );
  }
  const current = query.data.workspaceLevel;
  const next = change?.workspaceLevel;
  return (
    <div className="grid shrink-0 gap-1">
      {canManage ? (
        <SelectField<keyof typeof labels>
          label="General access"
          options={options}
          value={current ?? "private"}
          disabled={pending}
          onChange={(value) => {
            const workspaceLevel = value === "private" ? null : value;
            if (workspaceLevel === current) return;
            mutation.reset();
            setChange({ workspaceLevel, expectedWorkspaceLevel: current });
          }}
        />
      ) : (
        <p className="text-sm font-medium">General access · {labels[current ?? "private"]}</p>
      )}
      <FieldDescription>
        {current
          ? `Workspace members keep at least ${permissionLabels[current]} access even if you lower or remove a direct grant.`
          : "Only people with a grant and their agents have access."}
      </FieldDescription>
      {change && canManage && (
        <ConfirmDialog
          title={next ? `Change general access to ${name}?` : `Make ${name} private?`}
          description={impact(name, recordType, change)}
          destructive={!next || change.expectedWorkspaceLevel === "edit"}
          confirmLabel={confirmLabels[next ?? "private"]}
          pending={pending}
          error={mutation.error}
          errorDescription={
            recordType === "interface" && next
              ? "Couldn’t share this interface. Check that the workspace can view every required source table."
              : "Couldn’t update general access. Review the current permissions and try again."
          }
          onClose={() => setChange(null)}
          onConfirm={async () => {
            if (pending) return;
            try {
              await mutation.mutateAsync(change);
              setChange(null);
            } catch {
              // Keep the reviewed change open with the server error.
            }
          }}
        />
      )}
    </div>
  );
}
