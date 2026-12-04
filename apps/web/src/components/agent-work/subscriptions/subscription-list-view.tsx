import type { SubscriptionView } from "@substrate/contracts/agent-work";

import { WorkRowLoading } from "../work-row-loading";
import { SubscriptionRow, type SubscriptionRowActions } from "./subscription-row";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ListBody } from "@/components/feedback/list-body";
import { ErrorState } from "@/components/feedback/states/error-state";
import { StaleNotice } from "@/components/feedback/states/stale-notice";
import { RecordSection, recordRows } from "@/components/layout/record-section";
import { SettingsList } from "@/components/layout/settings-section";
import { Button } from "@/components/ui/button";
import {
  groupSubscriptions,
  type SubscriptionGroup,
} from "@/lib/agent-work/subscriptions/subscriptions";
import { listPhase } from "@/lib/resource-state";
import { BellRing, Plus } from "lucide-react";

const groupTitles: Record<SubscriptionGroup, string> = {
  active: "Active",
  paused: "Paused",
};

export function SubscriptionListView({
  agentName,
  organizationId,
  subscriptions,
  loading,
  error,
  onRetry,
  onAdd,
  onSetUp,
  settingUp,
  ...actions
}: {
  agentName: string;
  organizationId: string;
  subscriptions: SubscriptionView[];
  loading: boolean;
  error: Error | null;
  onRetry: () => void;
  onAdd: () => void;
  onSetUp: () => void;
  settingUp: boolean;
} & SubscriptionRowActions) {
  const groups = groupSubscriptions(subscriptions);
  return (
    <div className="grid min-w-0 gap-6">
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" size="sm" onClick={onAdd}>
          <Plus aria-hidden="true" />
          New subscription
        </Button>
        <PendingButton
          type="button"
          size="sm"
          variant="outline"
          pending={settingUp}
          onClick={onSetUp}
        >
          Set up subscriptions
        </PendingButton>
      </div>
      <ListBody
        phase={listPhase({ items: subscriptions, loading, error })}
        loading={
          <div role="status" aria-label="Loading subscriptions">
            <SettingsList hidden>
              <WorkRowLoading />
              <WorkRowLoading />
            </SettingsList>
          </div>
        }
        error={
          <ErrorState variant="compact" title="Couldn’t load subscriptions" onRetry={onRetry} />
        }
        empty={
          <ContentNotice
            variant="compact"
            icon={BellRing}
            title="No subscriptions yet"
            description={`A subscription tells ${agentName} when records change, so it can keep you posted or act in the background. Add one, or ask ${agentName} to set up its own.`}
          />
        }
        stale={<StaleNotice title="Couldn’t refresh subscriptions" onRetry={onRetry} />}
      >
        {() => (
          <div className="grid min-w-0 gap-6" role="list" aria-label="Subscriptions">
            {groups.map(({ group, subscriptions: items }) => (
              <div role="listitem" key={group}>
                <RecordSection title={groupTitles[group]} count={items.length}>
                  <ul aria-label={groupTitles[group]} className={recordRows}>
                    {items.map((subscription) => (
                      <SubscriptionRow
                        key={subscription.id}
                        subscription={subscription}
                        agentName={agentName}
                        organizationId={organizationId}
                        {...actions}
                      />
                    ))}
                  </ul>
                </RecordSection>
              </div>
            ))}
          </div>
        )}
      </ListBody>
    </div>
  );
}
