import { tableFormSchema } from "@substrate/contracts/tables/forms";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { FlatList, RefreshControl, View } from "react-native";

import { NameForm } from "./name-form";
import { Button } from "@/components/ui/button";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { newRequestId } from "@/features/records/format";
import { ListToolbar } from "@/features/records/ui/layout";
import { Row } from "@/features/records/ui/rows";
import { EmptyState, ErrorState, LoadingRows } from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import { tableQueries, useTablesWrite } from "@/features/tables/queries";
import { openTable } from "@/features/tables/routes";
import type { QueryScope } from "@/queries/keys";
import { Plus, Table2 } from "lucide-react-native";

/** The Tables start: every table the viewer can open, with its row count, and New table. */
export function TablesList({ scope }: { scope: QueryScope }) {
  const tables = useQuery(tableQueries.list(scope));
  const pull = usePullRefresh(tables.refetch);
  const [creating, setCreating] = useState(false);
  const newTable = (
    <Button onPress={() => setCreating(true)}>
      <Icon as={Plus} />
      <Text>New table</Text>
    </Button>
  );
  return (
    <View className="flex-1 bg-surface" testID="tables-screen">
      <ListToolbar title="Tables">
        {tables.data?.length ? (
          <Button size="sm" onPress={() => setCreating(true)}>
            <Icon as={Plus} />
            <Text>New table</Text>
          </Button>
        ) : null}
      </ListToolbar>
      {tables.isPending ? <LoadingRows label="Loading tables" /> : null}
      {tables.isError ? (
        <ErrorState error={tables.error} noun="tables" onRetry={() => void tables.refetch()} />
      ) : null}
      {tables.isSuccess ? (
        <FlatList
          data={tables.data}
          keyExtractor={(table) => table.entityId}
          refreshControl={<RefreshControl {...pull} />}
          ListEmptyComponent={<EmptyState icon={Table2} title="No tables yet" action={newTable} />}
          renderItem={({ item }) => (
            <Row
              title={item.name}
              leading={<Icon as={Table2} className="text-muted-foreground" />}
              trailing={
                <Text className="text-sm tabular-nums text-muted-foreground">
                  {item.rowCount.toLocaleString()}
                </Text>
              }
              accessibilityLabel={`${item.name}, ${item.rowCount.toLocaleString()} rows`}
              chevron
              onPress={() => openTable(item.entityId)}
            />
          )}
        />
      ) : null}
      {creating ? <NewTableForm scope={scope} onClose={() => setCreating(false)} /> : null}
    </View>
  );
}

function NewTableForm({ scope, onClose }: { scope: QueryScope; onClose: () => void }) {
  const write = useTablesWrite(scope);
  // One create request per opened form, so a retry cannot create a second table.
  const [requestId] = useState(newRequestId);
  return (
    <NameForm
      title="New table"
      description="A row name or title column is never required."
      saveLabel="Create table"
      label="Table name"
      maxLength={200}
      schema={tableFormSchema}
      requireName
      pending={write.isPending}
      error={write.error}
      onClose={onClose}
      onSave={(name) =>
        write.mutate(
          {
            action: "createTable",
            organizationId: scope.organizationId,
            requestId,
            name,
            columns: [],
          },
          {
            onSuccess: (result) => {
              if (!("entityId" in result)) return;
              onClose();
              openTable(result.entityId);
            },
          },
        )
      }
    />
  );
}
