import { View } from "react-native";

import { InteractionDashboard } from "./interaction-dashboard";
import { InteractionDirectory } from "./interaction-directory";
import { InteractionFeed } from "./interaction-feed";
import { InteractionForm } from "./interaction-form";
import {
  interactionView,
  type InteractionView,
} from "@/features/records/crm/navigation/crm-navigation";
import { useCreateInteraction } from "@/features/records/queries";
import type { OnOpenRecord } from "@/features/records/types";
import { Segments } from "@/features/records/ui/rows";
import { firstParam } from "@/lib/navigation";
import type { QueryScope } from "@/queries/keys";
import { router, useLocalSearchParams } from "expo-router";

export function InteractionsScreen({
  scope,
  onOpenRecord,
  logging,
  onLogClose,
}: {
  scope: QueryScope;
  onOpenRecord: OnOpenRecord;
  logging: boolean;
  onLogClose: () => void;
}) {
  const params = useLocalSearchParams<{ section?: string }>();
  const view = interactionView(firstParam(params.section));
  const setView = (next: InteractionView) => router.setParams({ section: next });
  const write = useCreateInteraction(scope);
  const current = view;
  return (
    <View className="flex-1">
      <Segments
        label="Interaction view"
        value={current}
        onChange={setView}
        options={[
          { value: "dashboard", label: "Dashboard" },
          { value: "timeline", label: "Timeline" },
          { value: "people", label: "People" },
          { value: "companies", label: "Companies" },
        ]}
      />
      {current === "timeline" ? (
        <InteractionFeed scope={scope} onOpenRecord={onOpenRecord} />
      ) : null}
      {current === "dashboard" ? (
        <InteractionDashboard
          scope={scope}
          onOpenRecord={onOpenRecord}
          onViewTimeline={() => setView("timeline")}
        />
      ) : null}
      {current === "people" || current === "companies" ? (
        <InteractionDirectory key={current} scope={scope} type={current} />
      ) : null}
      {logging ? (
        <InteractionForm
          scope={scope}
          pending={write.isPending}
          error={write.error}
          onClose={() => {
            write.reset();
            onLogClose();
          }}
          onSubmit={(draft) =>
            write.mutate(draft, {
              onSuccess: (id) => {
                onLogClose();
                onOpenRecord({ kind: "interaction", id });
              },
            })
          }
        />
      ) : null}
    </View>
  );
}
