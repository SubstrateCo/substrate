import { useEffect } from "react";

import { RowDetails } from "./row-details";
import { TableScreen } from "./table-screen";
import { TablesList } from "./tables-list";
import { WorkspaceScreen } from "@/components/workspace/screen";
import { useRecordScope } from "@/features/records/queries";
import { openRow, openTable } from "@/features/tables/routes";
import { useWorkspace } from "@/features/workspace/context";
import { useWorkspaceNavigation } from "@/features/workspace/use-workspace-navigation";
import { firstParam } from "@/lib/navigation";
import { router, useLocalSearchParams } from "expo-router";

/**
 * The Tables tab's start: the table list. A link to a table or row (`?tableId=`, `?rowId=`) pushes
 * the table, then the row, on top, so Back walks back through them.
 */
export function TablesHomeRoute() {
  const { organizationId } = useWorkspace();
  const scope = useRecordScope(organizationId);
  const params = useLocalSearchParams<{ tableId?: string; rowId?: string; viewId?: string }>();
  const tableId = firstParam(params.tableId);
  const rowId = firstParam(params.rowId);
  const viewId = firstParam(params.viewId);
  useEffect(() => {
    if (!tableId && !rowId) return;
    router.setParams({ tableId: undefined, rowId: undefined, viewId: undefined });
    if (tableId) openTable(tableId, viewId);
    if (rowId) openRow(rowId);
  }, [tableId, rowId, viewId]);
  return (
    <WorkspaceScreen testID="tables-home">
      <TablesList scope={scope} />
    </WorkspaceScreen>
  );
}

export function TableRoute() {
  const { organizationId } = useWorkspace();
  const scope = useRecordScope(organizationId);
  const navigation = useWorkspaceNavigation();
  const params = useLocalSearchParams<{ tableId?: string; viewId?: string }>();
  const tableId = firstParam(params.tableId) ?? "";
  return (
    <WorkspaceScreen testID="table-screen">
      <TableScreen
        key={tableId}
        scope={scope}
        tableId={tableId}
        viewId={firstParam(params.viewId)}
        onBack={() => navigation.back()}
      />
    </WorkspaceScreen>
  );
}

export function RowRoute() {
  const { organizationId } = useWorkspace();
  const scope = useRecordScope(organizationId);
  const navigation = useWorkspaceNavigation();
  const params = useLocalSearchParams<{ rowId?: string }>();
  const rowId = firstParam(params.rowId) ?? "";
  return (
    <WorkspaceScreen testID="row-screen">
      <RowDetails
        key={rowId}
        scope={scope}
        rowId={rowId}
        onClose={() => navigation.back()}
        onOpenRecord={navigation.openRecord}
        onOpenConversation={navigation.openConversation}
      />
    </WorkspaceScreen>
  );
}
