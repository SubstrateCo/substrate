import { contextTargetTypes } from "@substrate/contracts/context/input";

import { useQuery } from "@tanstack/react-query";

import { useEffect } from "react";

import { ScreenHeader, WorkspaceScreen } from "./screen";
import { RecordDetail } from "@/features/records";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { useWorkspace } from "@/features/workspace/context";
import { asHref, recordHref } from "@/features/workspace/routes";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import {
  firstParam,
  isScreenRecord,
  isScreenRecordKind,
  recordTargetFor,
  type ScreenRecordTarget,
} from "@/lib/navigation";
import { recordLabelsOptions } from "@/queries/workspace/options";
import { router, useLocalSearchParams } from "expo-router";
import { Unlink } from "lucide-react-native";

function RecordScreen({ target }: { target: ScreenRecordTarget }) {
  const { organizationId } = useWorkspace();
  const navigation = useWorkspaceNavigation();
  return (
    <WorkspaceScreen testID="record-screen">
      <RecordDetail
        organizationId={organizationId}
        target={target}
        onOpenRecord={navigation.openRecord}
        onClose={() => navigation.back()}
        onOpenConversation={navigation.openConversation}
      />
    </WorkspaceScreen>
  );
}

function Unavailable({ error, onRetry }: { error?: unknown; onRetry?: () => void }) {
  const navigation = useWorkspaceNavigation();
  return (
    <WorkspaceScreen testID="record-screen">
      <ScreenHeader title="Record" onBack={() => navigation.back()} />
      {error ? (
        <ErrorState error={error} noun="this record" onRetry={onRetry} />
      ) : (
        <EmptyState
          icon={Unlink}
          title="Record unavailable"
          description="It may have been deleted, or you may not have access."
        />
      )}
    </WorkspaceScreen>
  );
}

/**
 * A record that a web link names only by id. Its label gives the type; a type without a mobile
 * screen opens its app instead.
 */
function UnresolvedRecord({ id }: { id: string }) {
  const workspace = useWorkspace();
  const navigation = useWorkspaceNavigation();
  const labels = useQuery(recordLabelsOptions(workspace, [id]));
  const label = labels.data?.find((item) => item.id === id);
  const type = contextTargetTypes.find((item) => item === label?.type);
  const target = type ? recordTargetFor(type, id, label?.location) : undefined;
  const elsewhere = target && !isScreenRecord(target) ? recordHref(navigation.route, target) : null;
  useEffect(() => {
    if (elsewhere) router.replace(asHref(elsewhere));
  }, [elsewhere]);
  if (labels.isPending || elsewhere) return <LoadingRows label="Opening record" />;
  if (target && isScreenRecord(target)) return <RecordScreen target={target} />;
  return <Unavailable error={labels.error} onRetry={() => void labels.refetch()} />;
}

/** The pushed screen for one record. Its tab's stack gives it the drill-in and swipe-back. */
export function RecordRoute() {
  const params = useLocalSearchParams<{ kind?: string; id?: string; projectId?: string }>();
  const kind = firstParam(params.kind);
  const id = firstParam(params.id);
  if (!id) return <Unavailable />;
  if (kind === "any") return <UnresolvedRecord id={id} />;
  if (!isScreenRecordKind(kind)) return <Unavailable />;
  const projectId = firstParam(params.projectId);
  return (
    <RecordScreen target={kind === "task" && projectId ? { kind, id, projectId } : { kind, id }} />
  );
}
