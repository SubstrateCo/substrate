import type { AgentAvatarCode } from "@substrate/contracts/agents";
import type { ActorType } from "@substrate/contracts/records";

import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { PersonCardContext, type PersonCardRenderer } from "./person-card-context";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag } from "@/components/feedback/badges/tag";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { PersonCall } from "@/components/presence/person-call";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Pressable } from "@/components/ui/pressable";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useWorkspaceScope } from "@/components/workspace/workspace-scope-context";
import { actorIdentity, actorKindLabel, type ActorIdentity } from "@/lib/actors/identity";
import { harnessLabel } from "@/lib/agents/harness/harness-meta";
import { roleLabel } from "@/lib/organizations/member-policy";
import { useDirectMessage } from "@/queries/messaging/conversations/conversations";
import { messagingProfileOptions } from "@/queries/messaging/profiles";
import { LockKeyhole, MessageCircle } from "lucide-react";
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
  const state = cardStates[profile.status];
  return (
    <div className="p-0.5">
      <PersonCard
        state={state}
        name={name}
        profile={data}
        call={
          data?.type === "human" && <PersonCall organizationId={organizationId} actorId={actorId} />
        }
        action={
          canMessage && (
            <Tooltip>
              <TooltipTrigger asChild>
                <PendingButton
                  size="icon-sm"
                  variant="ghost"
                  aria-label="Message"
                  pending={directMessage.isPending}
                  onClick={openDirectMessage}
                >
                  <MessageCircle aria-hidden="true" />
                </PendingButton>
              </TooltipTrigger>
              <TooltipContent>Message</TooltipContent>
            </Tooltip>
          )
        }
      />
    </div>
  );
}

type PersonCardProfile = {
  name: string;
  type: ActorType;
  self: boolean;
  external: boolean;
  email: string | null;
  image: string | null;
  avatar: AgentAvatarCode | null;
  role: string | null;
  agent: { ownerName: string | null; harness: string | null; model: string | null } | null;
};

function agentLine(agent: NonNullable<PersonCardProfile["agent"]>) {
  if (!agent.harness) return null;
  return [harnessLabel(agent.harness), agent.model].filter(Boolean).join(" · ");
}

function Header({
  actor,
  secondary,
  action,
  tags,
}: {
  actor: ActorIdentity;
  secondary: ReactNode;
  action?: ReactNode;
  tags?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 items-center gap-2">
      <ActorAvatar actor={actor} size="sm" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <p className="min-w-0 font-medium wrap-anywhere">{actor.name}</p>
          {tags}
        </div>
        {secondary}
      </div>
      {action && <div className="shrink-0">{action}</div>}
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
  const actor = actorIdentity(profile);
  const secondary = profile.agent ? agentLine(profile.agent) : profile.email;
  const tags = [
    profile.role && (
      <Tag key="role" size="sm">
        {roleLabel(profile.role)}
      </Tag>
    ),
    profile.external && (
      <Tag key="external" size="sm">
        External
      </Tag>
    ),
    profile.self && (
      <Tag key="self" size="sm">
        You
      </Tag>
    ),
  ].filter(Boolean);
  return (
    <div className="space-y-3">
      <Header
        actor={actor}
        action={action}
        tags={tags.length ? tags : undefined}
        secondary={
          secondary && <p className="text-xs wrap-anywhere text-muted-foreground">{secondary}</p>
        }
      />
      {call}
      {profile.agent?.ownerName && (
        <p className="text-xs wrap-anywhere text-muted-foreground">
          Owned by <span className="font-medium text-foreground">{profile.agent.ownerName}</span>
        </p>
      )}
    </div>
  );
}
