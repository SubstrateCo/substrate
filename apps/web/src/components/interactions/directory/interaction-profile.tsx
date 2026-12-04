import type { InteractionTimeline as TimelineInput } from "@substrate/contracts/context/interactions";

import { useQuery } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import type { ReactNode } from "react";

import {
  useInteractionSearch,
  type InteractionDays,
  type InteractionScope,
  type SourceCalendarFilter,
} from "../filters/interaction-filters";
import { InteractionRecordLink, RecordOverlayLink } from "../interaction-link";
import { InteractionTimeline } from "../timeline/interaction-timeline";
import type { getInteractionProfile } from "@/api/context/interactions";
import { ContentNotice } from "@/components/feedback/content-notice";
import { ErrorState } from "@/components/feedback/states/error-state";
import { LoadingState } from "@/components/feedback/states/loading-state";
import { BackLink, PageHeader } from "@/components/layout/page-header";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Heading } from "@/components/ui/heading";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { eventDate } from "@/lib/calendar/events/days";
import { calendarLink, companyLink, recordLink } from "@/lib/navigation/record-links";
import { calendarEventOptions } from "@/queries/calendar/options";
import { interactionProfileOptions } from "@/queries/context/interactions";
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  CalendarDays,
  Link2,
  List,
  Network,
  UserRound,
} from "lucide-react";

type InteractionConnection = Awaited<
  ReturnType<typeof getInteractionProfile>
>["connections"][number];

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
  days,
  onDaysChange,
  createAction,
  onSourceCalendarChange,
}: {
  entityId: string;
  type: "person" | "company";
  period: TimelineInput;
  tab: "activity" | "map";
  days: InteractionDays;
  onDaysChange: (days: InteractionDays) => void;
  createAction?: ReactNode;
  onSourceCalendarChange: (value: SourceCalendarFilter) => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const profile = useQuery(interactionProfileOptions(organizationId, entityId, type));
  const navigate = useNavigate({ from: "/interactions/" });
  const [params, setParams] = useInteractionSearch();
  const scope: InteractionScope = params.profileScope ?? "related";
  if (profile.error)
    return (
      <ErrorState
        title="Couldn’t open this profile"
        description="It may be unavailable or you may no longer have access."
        onRetry={() => void profile.refetch()}
      />
    );
  if (!profile.data) return <LoadingState label="Loading interaction profile" />;
  const data = profile.data;
  const kind = profileKinds[type];
  const Icon = type === "person" ? UserRound : Building2;
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6">
      <div className="shrink-0 space-y-2">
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
        <PageHeader
          title={data.title}
          actions={
            <>
              <Button variant="outline" size="sm" asChild>
                {kind.renderOpen(organizationId, entityId)}
              </Button>
              {createAction}
            </>
          }
        />
      </div>
      <Tabs
        value={tab}
        onValueChange={(value) =>
          void navigate({
            to: "/interactions",
            search: (previous) => ({ ...previous, tab: value === "map" ? "map" : "activity" }),
          })
        }
        className="flex min-h-0 flex-1 flex-col"
      >
        <div className="min-w-0 shrink-0 overflow-x-auto border-b">
          <TabsList variant="line" aria-label="Profile sections">
            <TabsTrigger value="activity">
              <List aria-hidden />
              Activity record
            </TabsTrigger>
            <TabsTrigger value="map">
              <Network aria-hidden />
              Relationship map
            </TabsTrigger>
          </TabsList>
        </div>
        <TabsContent value="activity" className="flex min-h-0 flex-col">
          <InteractionTimeline
            key={scope}
            period={{
              ...period,
              ...kind.subject(entityId),
              scope,
            }}
            days={days}
            onDaysChange={onDaysChange}
            scope={kind.scoped ? scope : undefined}
            onScopeChange={(value) => setParams({ profileScope: value })}
            onSourceCalendarChange={onSourceCalendarChange}
          />
        </TabsContent>
        <TabsContent value="map" className="flex min-h-0 flex-col">
          <Card
            size="sm"
            role="region"
            aria-label="Relationship map"
            className="min-h-0 min-w-0 flex-1"
          >
            <CardHeader>
              <CardTitle>
                <Heading level={2} variant="inherit">
                  Relationship map
                </Heading>
              </CardTitle>
              <CardDescription>
                Saved affiliations and explicit record links. Names in summaries do not establish a
                relationship.
              </CardDescription>
            </CardHeader>
            <CardContent className="flex min-h-0 flex-col items-start gap-4 overflow-y-auto @2xl:flex-row">
              <div className="flex max-w-full items-center gap-2 rounded-lg border bg-card p-4 text-sm font-medium wrap-anywhere @2xl:max-w-1/2">
                <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                {data.title}
              </div>
              <ArrowRight
                aria-hidden
                className="size-4 shrink-0 rotate-90 self-center text-muted-foreground @2xl:mt-4 @2xl:rotate-0 @2xl:self-start"
              />
              <ul className="w-full min-w-0 space-y-2 @2xl:w-auto @2xl:flex-1">
                {data.connections.map((connection) => (
                  <li
                    key={connection.entityId}
                    className="space-y-1 rounded-lg border bg-card px-4 py-3 text-sm"
                  >
                    <div className="flex min-w-0 items-center gap-2">
                      <Link2 aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
                      <ConnectionLink connection={connection} />
                    </div>
                    <p className="text-xs wrap-anywhere text-muted-foreground">
                      {relationLabel(connection)}
                    </p>
                  </li>
                ))}
                {!data.connections.length && (
                  <li>
                    <ContentNotice variant="inline" title="No saved connections you can access" />
                  </li>
                )}
              </ul>
            </CardContent>
          </Card>
        </TabsContent>
      </Tabs>
    </div>
  );
}

/** How a connection relates to the record, such as "Affiliation" or "Created from". */
function relationLabel({ relation, direction }: InteractionConnection) {
  if (relation === "related_to") return "Related record";
  if (relation === "created_from")
    return direction === "incoming" ? "Created from this record" : "Created from";
  const words = relation.replaceAll("_", " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function ConnectionLink({ connection }: { connection: InteractionConnection }) {
  const { organizationId } = useWorkspaceScope();
  if (connection.entityType === "contact" || connection.entityType === "company")
    return (
      <Link
        to="/interactions"
        search={(previous) => ({
          ...previous,
          workspaceId: organizationId,
          section: connection.entityType === "contact" ? "person" : "company",
          profileId: connection.entityId,
          recordId: undefined,
          tab: undefined,
          days: "all",
        })}
        className="min-w-0 font-medium wrap-anywhere underline-offset-4 hover:underline"
      >
        {connection.title}
      </Link>
    );
  if (connection.entityType === "calendar_event") return <MeetingLink connection={connection} />;
  if (connection.entityType === "contact_interaction")
    return (
      <InteractionRecordLink
        entityId={connection.entityId}
        className="min-w-0 wrap-anywhere underline underline-offset-4"
      >
        {connection.title}
      </InteractionRecordLink>
    );
  return (
    <Link
      {...recordLink(organizationId, connection)}
      className="min-w-0 wrap-anywhere underline underline-offset-4"
    >
      {connection.title}
    </Link>
  );
}

function MeetingLink({ connection }: { connection: InteractionConnection }) {
  const { organizationId } = useWorkspaceScope();
  const event = useQuery(calendarEventOptions(organizationId, connection.entityId)).data;
  const date = event ? eventDate(event) : undefined;
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <CalendarDays aria-hidden className="size-3.5 shrink-0 text-muted-foreground" />
      <Link
        {...calendarLink(organizationId, connection.entityId, date)}
        className="truncate underline underline-offset-4"
      >
        {connection.title}
      </Link>
    </span>
  );
}
