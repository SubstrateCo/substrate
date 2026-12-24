import type {
  InteractionProfileType,
  InteractionTimeline as TimelineInput,
} from "@substrate/contracts/context/interactions";

import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";

import type { ReactNode } from "react";

import { useInteractionSearch } from "../filters/interaction-filters";
import { RecordOverlayLink } from "../interaction-link";
import type { InteractionProfileTab } from "../interaction-types";
import { InteractionTimeline } from "../timeline/interaction-timeline";
import { RelationshipMap } from "./relationship-map";
import { ResourceBoundary } from "@/components/feedback/states/resource-boundary";
import { PageView, PageTabBar } from "@/components/layout/page-layout";
import { BackLink, PageHeader } from "@/components/layout/page-layout/page-header";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { companyLink } from "@/lib/navigation/record-links";
import { resourceState } from "@/lib/resource-state";
import { interactionProfileOptions } from "@/queries/context/interactions";
import { ArrowUpRight, List, Network } from "lucide-react";

const profileKinds = {
  person: {
    section: "people",
    back: "Back to people",
    renderOpen: (_organizationId: string, entityId: string) => (
      <RecordOverlayLink entityId={entityId}>
        Open contact
        <ArrowUpRight aria-hidden />
      </RecordOverlayLink>
    ),
    subject: (entityId: string) => ({ contactEntityId: entityId, companyEntityId: undefined }),
    scoped: false,
  },
  company: {
    section: "companies",
    back: "Back to companies",
    renderOpen: (organizationId: string, entityId: string) => (
      <Link {...companyLink(organizationId, entityId)}>
        Open company
        <ArrowUpRight aria-hidden />
      </Link>
    ),
    subject: (entityId: string) => ({ contactEntityId: undefined, companyEntityId: entityId }),
    scoped: true,
  },
} as const;

export function InteractionProfile({
  entityId,
  type,
  period,
  tab,
  createAction,
}: {
  entityId: string;
  type: InteractionProfileType;
  period: TimelineInput;
  tab: InteractionProfileTab;
  createAction?: ReactNode;
}) {
  const { organizationId } = useWorkspaceScope();
  const profile = useQuery(interactionProfileOptions(organizationId, entityId, type));
  const { params, push, fields } = useInteractionSearch();
  const scope = params.profileScope ?? "related";
  const kind = profileKinds[type];
  return (
    <ResourceBoundary
      state={resourceState(profile)}
      name="interaction profile"
      unavailableDescription="It may be unavailable or you may no longer have access."
      onRetry={() => void profile.refetch()}
    >
      {(data) => (
        <Tabs
          variant="line"
          contentLayout="column"
          value={tab}
          onValueChange={(value) => push({ tab: value === "map" ? "map" : "activity" })}
          layout="fill"
        >
          <PageView
            scroll="content"
            header={
              <PageHeader
                title={data.title}
                leading={
                  <BackLink>
                    <Link
                      to="/interactions"
                      search={(previous) => ({
                        ...previous,
                        section: kind.section,
                        profileId: undefined,
                        tab: undefined,
                        profileScope: undefined,
                        search: undefined,
                        kind: undefined,
                        origin: undefined,
                      })}
                    >
                      {kind.back}
                    </Link>
                  </BackLink>
                }
                actions={
                  <>
                    <Button variant="outline" size="sm" asChild>
                      {kind.renderOpen(organizationId, entityId)}
                    </Button>
                    {createAction}
                  </>
                }
              />
            }
            navigation={
              <PageTabBar>
                <TabsList aria-label="Profile sections">
                  <TabsTrigger value="activity">
                    <List aria-hidden />
                    Activity record
                  </TabsTrigger>
                  <TabsTrigger value="map">
                    <Network aria-hidden />
                    Relationship map
                  </TabsTrigger>
                </TabsList>
              </PageTabBar>
            }
          >
            <TabsContent value="activity">
              <InteractionTimeline
                key={scope}
                period={{ ...period, ...kind.subject(entityId), scope }}
                scope={kind.scoped ? scope : undefined}
              />
            </TabsContent>
            <TabsContent value="map">
              <RelationshipMap
                title={data.title}
                type={type}
                connections={
                  fields.summary
                    ? data.connections
                    : data.connections.map((connection) =>
                        connection.entityType === "contact_interaction"
                          ? { ...connection, title: "Interaction" }
                          : connection,
                      )
                }
              />
            </TabsContent>
          </PageView>
        </Tabs>
      )}
    </ResourceBoundary>
  );
}
