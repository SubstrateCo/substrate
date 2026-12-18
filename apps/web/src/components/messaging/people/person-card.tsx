import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";

import { useContext, useEffect, useRef, useState, type ReactElement, type ReactNode } from "react";

import { PersonCardContext, type PersonCardRenderer } from "./person-card-context";
import { actionErrorMessage } from "@/components/feedback/action-error-message";
import { ActionTooltip } from "@/components/feedback/actions/action-tooltip";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { Tag } from "@/components/feedback/badges/tag";
import { SkeletonText } from "@/components/feedback/states/skeleton-text";
import { ActorAvatar } from "@/components/people/actor-avatar";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Pressable } from "@/components/ui/pressable";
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
  return <PersonCardContext value={render}>{children}</PersonCardContext>;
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
  const content = useRef<HTMLDivElement>(null);
  const clearTimer = () => clearTimeout(timer.current);
  const schedule = (fn: () => void, delay: number) => {
    clearTimer();
    timer.current = setTimeout(fn, delay);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  const onOpenChange = (open: boolean) => {
    clearTimer();
    if (open) activated.current = true;
    setMode(open ? "activated" : "closed");
  };
  const leave = () => {
    clearTimer();
    if (mode === "preview") schedule(() => setMode("closed"), 150);
  };
  const preserveFocusOnPreview = (event: Event) => {
    if (!activated.current) event.preventDefault();
  };

  return (
    <Popover open={mode !== "closed"} onOpenChange={onOpenChange}>
      <span className="inline-grid max-w-full min-w-0 grid-cols-1 align-baseline">
        <PopoverTrigger asChild>
          <Pressable
            onPointerEnter={(event) => {
              if (event.pointerType !== "mouse") return;
              clearTimer();
              if (mode === "closed")
                schedule(() => {
                  activated.current = false;
                  setMode("preview");
                }, 400);
            }}
            onPointerLeave={leave}
            onClick={(event) => {
              if (mode !== "preview") return;
              event.preventDefault();
              onOpenChange(true);
              content.current?.focus();
            }}
          >
            <span className="block rounded-sm text-left">{children}</span>
          </Pressable>
        </PopoverTrigger>
      </span>
      <PopoverContent
        ref={content}
        aria-label={`${name} profile`}
        side="bottom"
        align="start"
        collisionPadding={8}
        width="wide"
        onPointerEnter={clearTimer}
        onPointerLeave={leave}
        onOpenAutoFocus={preserveFocusOnPreview}
        onCloseAutoFocus={preserveFocusOnPreview}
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
  const data = profile.data;

  if (profile.isPending)
    return (
      <div role="status" aria-label={`Loading details for ${name}`} className="p-0.5">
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
  if (profile.isError || !data)
    return (
      <div className="p-0.5">
        <Header
          actor={actorIdentity({ name })}
          secondary={
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              <LockKeyhole aria-hidden="true" className="size-3" />
              Details unavailable
            </p>
          }
        />
      </div>
    );

  const canMessage = data.type === "human" && !data.self && !data.external && !!data.email;
  let secondary: string | null = data.email;
  if (data.agent)
    secondary = data.agent.harness
      ? [harnessLabel(data.agent.harness), data.agent.model].filter(Boolean).join(" · ")
      : null;
  const tags = [
    data.role && (
      <Tag key="role" size="sm">
        {roleLabel(data.role)}
      </Tag>
    ),
    data.external && (
      <Tag key="external" size="sm">
        External
      </Tag>
    ),
  ].filter(Boolean);

  return (
    <div className="space-y-3 p-0.5">
      <Header
        actor={actorIdentity(data)}
        action={
          canMessage && (
            <ActionTooltip label="Message">
              <PendingButton
                size="icon-sm"
                variant="ghost"
                aria-label="Message"
                pending={directMessage.isPending}
                onClick={() => {
                  if (!data.email) return;
                  directMessage.mutate(
                    { id: data.directConversationId, emails: [data.email] },
                    {
                      onSuccess: ({ id }) => {
                        onClose();
                        void navigate({
                          to: "/messages",
                          search: { workspaceId: organizationId, conversationId: id },
                        });
                      },
                      onError: (error) =>
                        toast.error(
                          actionErrorMessage(
                            error,
                            "We couldn’t open this conversation. Try again.",
                          ),
                        ),
                    },
                  );
                }}
              >
                <MessageCircle aria-hidden="true" />
              </PendingButton>
            </ActionTooltip>
          )
        }
        tags={tags.length ? tags : undefined}
        secondary={
          secondary && <p className="text-xs wrap-anywhere text-muted-foreground">{secondary}</p>
        }
      />
      {data.agent?.ownerName && (
        <p className="text-xs wrap-anywhere text-muted-foreground">
          Owned by <span className="font-medium text-foreground">{data.agent.ownerName}</span>
        </p>
      )}
    </div>
  );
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
