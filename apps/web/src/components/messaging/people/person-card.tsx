import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ExternalProvider } from "@substrate/contracts/external-assistants";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";

import { useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { PersonCardContext, type PersonCardRenderer } from "./person-card-context";
import { HarnessIcon } from "@/components/agents/model-picker/harness-icon";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag } from "@/components/feedback/badges/tag";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { ActorAvatar, ActorKindTag } from "@/components/people/actor-avatar";
import { PersonCall } from "@/components/presence/person-call";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Pressable } from "@/components/ui/pressable";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity, actorKindLabel, type ActorIdentity } from "@/lib/actors/identity";
import { harnessLabel, harnessOptions } from "@/lib/agents/harness/harness-meta";
import {
  externalAssistantStatus,
  externalAssistantStatusLabels,
} from "@/lib/external-assistants/status";
import { formatDateTime, formatRelativeTime } from "@/lib/format/date";
import { assistantLink } from "@/lib/navigation/record-links";
import { roleLabel } from "@/lib/organizations/member-policy";
import { ownAgentStatusQueryOptions } from "@/queries/agents/catalog";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { messagingProfileOptions } from "@/queries/messaging/profiles";
import { Bot, LockKeyhole, MessageCircle, Settings } from "lucide-react";
import { toast } from "sonner";

export function PersonCardProvider({
  render,
  children,
}: {
  render: PersonCardRenderer;
  children: ReactNode;
}) {
  return <PersonCardContext.Provider value={render}>{children}</PersonCardContext.Provider>;
}

export function PersonCardTarget({
  actorId,
  name,
  children,
}: {
  actorId?: string | null;
  name: string;
  children: ReactElement;
}) {
  const render = useContext(PersonCardContext);
  return render && actorId ? render(actorId, name, children) : children;
}

const cardStates = { pending: "loading", error: "unavailable", success: "ready" } as const;

export function PersonHoverCard({
  conversationId,
  actorId,
  name,
  children,
}: {
  conversationId: string;
  actorId: string;
  name: string;
  children: ReactElement;
}) {
  const [mode, setMode] = useState<"closed" | "preview" | "activated">("closed");
  const activated = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  const clearTimer = () => clearTimeout(timer.current);
  useEffect(() => () => clearTimeout(timer.current), []);
  const onOpenChange = (open: boolean) => {
    clearTimer();
    if (open) activated.current = true;
    setMode(open ? "activated" : "closed");
  };
  const enter = () => {
    clearTimer();
    if (mode !== "closed") return;
    timer.current = setTimeout(() => {
      activated.current = false;
      setMode("preview");
    }, 400);
  };
  const leave = () => {
    clearTimer();
    if (mode !== "preview") return;
    timer.current = setTimeout(() => setMode("closed"), 150);
  };
  const content = useRef<HTMLDivElement>(null);
  return (
    <Popover open={mode !== "closed"} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        <Pressable
          className="max-w-full text-left align-baseline"
          onPointerEnter={(event) => {
            if (event.pointerType === "mouse") enter();
          }}
          onPointerLeave={leave}
          onClick={(event) => {
            if (mode !== "preview") return;
            event.preventDefault();
            onOpenChange(true);
            content.current?.focus();
          }}
        >
          {children}
        </Pressable>
      </PopoverTrigger>
      <PopoverContent
        ref={content}
        aria-label={`${name} profile`}
        side="bottom"
        align="start"
        collisionPadding={8}
        className="w-80 max-w-(--radix-popover-content-available-width)"
        onPointerEnter={clearTimer}
        onPointerLeave={leave}
        onOpenAutoFocus={(event) => {
          if (!activated.current) event.preventDefault();
        }}
        onCloseAutoFocus={(event) => {
          if (!activated.current) event.preventDefault();
        }}
      >
        <PersonHoverCardBody
          conversationId={conversationId}
          actorId={actorId}
          name={name}
          onClose={() => onOpenChange(false)}
        />
      </PopoverContent>
    </Popover>
  );
}

function PersonHoverCardBody({
  conversationId,
  actorId,
  name,
  onClose,
}: {
  conversationId: string;
  actorId: string;
  name: string;
  onClose: () => void;
}) {
  const { organizationId } = useWorkspaceScope();
  const navigate = useNavigate();
  const profile = useQuery(messagingProfileOptions(organizationId, conversationId, actorId));
  const directMessage = useDirectMessage(organizationId);
  const openDirectMessage = () => {
    if (!profile.data?.email) return;
    directMessage.mutate(
      { id: profile.data.directConversationId, emails: [profile.data.email] },
      {
        onSuccess: ({ id }) => {
          onClose();
          void navigate({
            to: "/messages",
            search: { workspaceId: organizationId, conversationId: id },
          });
        },
        onError: (error) =>
          toast.error(actionErrorMessage(error, "We couldn’t open this conversation. Try again.")),
      },
    );
  };
  const data = profile.data;
  const canMessage = data?.type === "human" && !data.self && !data.external && !!data.email;
  const assistant = data?.agent?.assistant;
  const openAssistantMessage = (assistantId: string) =>
    directMessage.mutate(
      { agentIds: [assistantId] },
      {
        onSuccess: ({ id }) => {
          onClose();
          void navigate({
            to: "/messages",
            search: { workspaceId: organizationId, conversationId: id },
          });
        },
        onError: (error) =>
          toast.error(actionErrorMessage(error, "We couldn’t open this conversation. Try again.")),
      },
    );
  const state = cardStates[profile.status];
  const messageButton = (onClick: () => void) => (
    <PendingButton size="sm" variant="outline" pending={directMessage.isPending} onClick={onClick}>
      <MessageCircle aria-hidden="true" />
      Message
    </PendingButton>
  );
  let action: ReactNode = canMessage && messageButton(openDirectMessage);
  if (assistant)
    action = (
      <div className="flex gap-2">
        {messageButton(() => openAssistantMessage(assistant.id))}
        <Button asChild size="sm" variant="outline">
          <Link {...assistantLink(organizationId, assistant.id)} onClick={onClose}>
            <Settings aria-hidden="true" />
            Settings
          </Link>
        </Button>
      </div>
    );
  return (
    <div className="p-0.5">
      <PersonCard
        state={state}
        name={name}
        profile={data}
        call={
          data?.type === "human" && <PersonCall organizationId={organizationId} actorId={actorId} />
        }
        action={action}
      />
    </div>
  );
}

type PersonCardProfile = {
  name: string;
  type: "human" | "agent";
  self: boolean;
  external: boolean;
  email: string | null;
  image: string | null;
  avatar: AgentAvatarCode | null;
  role: string | null;
  agent: {
    ownerName: string | null;
    harness: string | null;
    model: string | null;
    provider?: ExternalProvider | null;
    /** The viewer's own external assistant; null for everyone else. */
    assistant?: { id: string; label: string | null } | null;
  } | null;
};

/** The tag already says "Agent", so the line names only how the agent runs. */
function agentLine(agent: NonNullable<PersonCardProfile["agent"]>) {
  if (!agent.harness) return null;
  const harness = harnessOptions.find((option) => option.value === agent.harness)?.value;
  const text = [harnessLabel(agent.harness), agent.model].filter(Boolean).join(" · ");
  return (
    <p className="flex min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      {harness && <HarnessIcon harness={harness} compact />}
      <span className="truncate" title={text}>
        {text}
      </span>
    </p>
  );
}

/** The tag names the provider, so the line says only what the actor is, and the owner's label. */
function assistantLine(accountLabel: string | null | undefined) {
  const text = ["External assistant", accountLabel].filter(Boolean).join(" · ");
  return (
    <p className="truncate text-xs text-muted-foreground" title={text}>
      {text}
    </p>
  );
}

/**
 * The owner's view of their assistant's connection. Only the owner's card renders it, so the
 * agents list loads at most once, for the owner, when the Agents area has not cached it.
 */
function AssistantStatusLine({ assistantId }: { assistantId: string }) {
  const { userId } = useWorkspaceScope();
  const queryClient = useQueryClient();
  const catalog = useQuery({
    ...ownAgentStatusQueryOptions(queryClient, { userId, isOwner: true }),
    select: (list) =>
      list.agents.find((agent) => agent.id === assistantId && agent.kind === "external"),
  });
  // The skeleton holds the line's place, so the card does not jump when the list arrives.
  if (catalog.isLoading)
    return (
      <p aria-hidden="true" className="text-xs">
        <SkeletonText width="10rem" />
      </p>
    );
  const assistant = catalog.data;
  if (assistant?.kind !== "external") return null;
  const status = externalAssistantStatus(assistant);
  const lastSeenAt = assistant.connection.lastSeenAt;
  return (
    <p className="text-xs text-muted-foreground">
      {externalAssistantStatusLabels[status]}
      {(status === "connected" || status === "setup-incomplete") && lastSeenAt && (
        <>
          {" · last contact "}
          <time dateTime={lastSeenAt} title={formatDateTime(lastSeenAt)}>
            {formatRelativeTime(lastSeenAt)}
          </time>
        </>
      )}
    </p>
  );
}

function Header({
  actor,
  secondary,
  action,
  tags,
  badge,
}: {
  actor: ActorIdentity;
  secondary: ReactNode;
  action?: ReactNode;
  tags?: ReactNode;
  badge?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-start gap-3">
      <ActorAvatar actor={actor} size="xl" />
      <div className="min-w-0 flex-1">
        {/* The badge shares the name's row, so the lines and actions below get the full width. */}
        <div className="flex min-w-0 items-start gap-3">
          <p className="min-w-0 flex-1 font-medium wrap-anywhere">{actor.name}</p>
          {badge && <div className="shrink-0">{badge}</div>}
        </div>
        {secondary}
        {tags && <div className="mt-1 flex flex-wrap gap-1">{tags}</div>}
        {action && <div className="mt-2">{action}</div>}
      </div>
    </div>
  );
}

export function PersonIdentityCard({ actor }: { actor: ActorIdentity }) {
  return (
    <Header
      actor={actor}
      secondary={
        <p className={actor.kind === "agent" ? "sr-only" : "text-xs text-muted-foreground"}>
          {actorKindLabel(actor)}
        </p>
      }
    />
  );
}

function PersonCard({
  state,
  name,
  profile,
  action,
  call,
}: {
  state: "loading" | "unavailable" | "ready";
  name: string;
  profile?: PersonCardProfile;
  action?: ReactNode;
  /** Where the person's call is, while they are in one. */
  call?: ReactNode;
}) {
  if (state === "loading")
    return (
      <div role="status" aria-label={`Loading details for ${name}`} className="space-y-3">
        <Header
          actor={actorIdentity({ name })}
          secondary={
            <p aria-hidden="true" className="text-xs">
              <SkeletonText width="8rem" />
            </p>
          }
        />
      </div>
    );
  if (state === "unavailable" || !profile)
    return (
      <Header
        actor={actorIdentity({ name })}
        secondary={
          <p className="flex items-center gap-1 text-xs text-muted-foreground">
            <LockKeyhole aria-hidden="true" className="size-3" />
            Details unavailable
          </p>
        }
      />
    );
  const provider = profile.agent?.provider;
  const assistant = profile.agent?.assistant;
  const actor = actorIdentity({
    type: profile.type,
    name: profile.name,
    image: profile.image,
    avatar: profile.avatar,
    provider,
  });
  let secondary: ReactNode = profile.email && (
    <p className="text-xs wrap-anywhere text-muted-foreground">{profile.email}</p>
  );
  if (profile.agent)
    secondary = provider ? assistantLine(assistant?.label) : agentLine(profile.agent);
  const tags = [
    profile.role && <Tag key="role">{roleLabel(profile.role)}</Tag>,
    profile.external && <Tag key="external">External</Tag>,
    profile.self && <Tag key="self">You</Tag>,
  ].filter(Boolean);
  let badge: ReactNode = null;
  if (actor.kind === "agent")
    badge = provider ? (
      <ActorKindTag actor={actor} />
    ) : (
      <Tag icon={<Bot aria-hidden="true" className="size-3" />}>Agent</Tag>
    );
  return (
    <div className="space-y-3">
      <Header
        actor={actor}
        action={action}
        tags={tags.length ? tags : undefined}
        badge={badge}
        secondary={secondary}
      />
      {call}
      {(profile.agent?.ownerName || assistant) && (
        <div className="space-y-1">
          {profile.agent?.ownerName && (
            // A no-break space keeps "Owned by" with the name's first word; at most two lines.
            <p
              className="line-clamp-2 text-xs wrap-break-word text-muted-foreground"
              title={`Owned by ${profile.agent.ownerName}`}
            >
              {"Owned by "}
              <span className="font-medium text-foreground">{profile.agent.ownerName}</span>
            </p>
          )}
          {assistant && <AssistantStatusLine assistantId={assistant.id} />}
        </div>
      )}
    </div>
  );
}
