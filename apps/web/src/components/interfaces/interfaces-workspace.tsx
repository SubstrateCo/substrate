import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { InterfacePane } from "./interface-pane";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/error-state";
import { LoadingState } from "@/components/feedback/loading-state";
import { PageHeader } from "@/components/layout/page-header";
import { PageContent, PageLayout } from "@/components/layout/page-layout";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { interfaceLink } from "@/lib/navigation/record-links";
import { interfaceQueryOptions, interfacesQueryOptions } from "@/queries/interfaces/options";
import { LayoutDashboard } from "lucide-react";

export function InterfacesWorkspace({ interfaceId }: { interfaceId?: string }) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const list = useQuery(interfacesQueryOptions(organizationId));
  const selectedId = interfaceId ?? list.data?.[0]?.entityId;
  const detail = useQuery(interfaceQueryOptions(organizationId, selectedId));
  return (
    <PageLayout id="interfaces" aria-label="Interfaces application">
      <PageContent>
        <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-6">
          <PageHeader title="Interfaces">
            {!!list.data?.length && (
              <NativeSelect
                aria-label="Interface"
                value={selectedId ?? ""}
                onChange={(event) =>
                  void navigate(interfaceLink(organizationId, event.target.value))
                }
              >
                {list.data.map((item) => (
                  <NativeSelectOption key={item.entityId} value={item.entityId}>
                    {item.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
            )}
          </PageHeader>
          {list.error && (
            <ErrorState
              title="Could not load interfaces"
              description={actionErrorMessage(list.error, "Interfaces are unavailable.")}
              onRetry={() => void list.refetch()}
            />
          )}
          {list.isPending && <LoadingState label="Loading interfaces" />}
          {list.data?.length === 0 && !interfaceId && (
            <ContentNotice
              icon={LayoutDashboard}
              title="No interfaces yet"
              description="Ask an agent to build one. For example: “Make me a dashboard of open deals by stage, with a button to mark one won.”"
            />
          )}
          {selectedId && detail.isPending && <LoadingState label="Loading interface" />}
          {detail.error && (
            <ErrorState
              title="Could not open interface"
              description={actionErrorMessage(detail.error, "This interface is unavailable.")}
              onRetry={() => void detail.refetch()}
            />
          )}
          {detail.data && (
            <InterfacePane
              key={`${organizationId}:${detail.data.interface.entityId}`}
              organizationId={organizationId}
              response={detail.data}
            />
          )}
        </div>
      </PageContent>
    </PageLayout>
  );
}
