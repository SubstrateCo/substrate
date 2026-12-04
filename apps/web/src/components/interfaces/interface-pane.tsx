import { permissionVerbs, type PermissionLevel } from "@substrate/contracts/access/levels";

import { useMutation, useQueryClient } from "@tanstack/react-query";

import { useState } from "react";

import { InterfaceView } from "./interface-view";
import { mutateInterfaces, type InterfaceResponse } from "@/api/interfaces/requests";
import { PageHeader } from "@/components/layout/page-header";
import { ShareAccessDialog } from "@/components/records/management/share-access-dialog";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { formatDateTime } from "@/lib/format/date";
import { queryKeys } from "@/queries/keys";
import { Globe, Info, RotateCw, UserPlus, Users } from "lucide-react";

function InterfaceDetails({ detail }: { detail: InterfaceResponse["interface"] }) {
  const hosts = detail.definition.network.hosts;
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="outline" size="sm">
          <Info aria-hidden="true" />
          Details
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end">
        <div className="grid gap-4">
          <div className="grid gap-1">
            <span className="font-medium">Version {detail.version}</span>
            <span className="text-muted-foreground">
              Updated {formatDateTime(detail.updatedAt)}
            </span>
          </div>
          <p className="text-muted-foreground">
            Runs on this device with your access. Each person sees only the records they can open.
          </p>
          <div className="grid gap-2">
            <span className="flex items-center gap-2 font-medium">
              <Globe aria-hidden="true" className="size-4" />
              Web access
            </span>
            {hosts.length ? (
              <ul
                className="grid gap-1 text-muted-foreground"
                aria-label="Web hosts this interface can reach"
              >
                {hosts.map((host) => (
                  <li key={host} className="truncate font-mono text-xs">
                    {host}
                  </li>
                ))}
              </ul>
            ) : (
              <span className="text-muted-foreground">None. It reaches only Substrate data.</span>
            )}
          </div>
        </div>
      </PopoverContent>
    </Popover>
  );
}

export function InterfacePane({
  organizationId,
  response,
}: {
  organizationId: string;
  response: InterfaceResponse;
}) {
  const detail = response.interface;
  const client = useQueryClient();
  const [reloads, setReloads] = useState(0);
  const [sharing, setSharing] = useState(false);
  const share = useMutation({
    mutationFn: (input: { actorId: string; level: PermissionLevel | null }) =>
      mutateInterfaces({
        data: {
          action: "shareInterface",
          organizationId,
          requestId: crypto.randomUUID(),
          interfaceId: detail.entityId,
          actorEntityId: input.actorId,
          level: input.level,
        },
      }),
    onSettled: () => client.invalidateQueries({ queryKey: queryKeys.interfaces(organizationId) }),
  });
  return (
    <section className="flex min-h-0 min-w-0 flex-1 flex-col gap-6" aria-label={detail.name}>
      <PageHeader
        title={detail.name}
        description={detail.description || undefined}
        actions={
          <>
            <Button variant="outline" size="sm" onClick={() => setReloads((count) => count + 1)}>
              <RotateCw aria-hidden="true" />
              Reload
            </Button>
            <InterfaceDetails detail={detail} />
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                share.reset();
                setSharing(true);
              }}
            >
              {detail.level === "owner" ? (
                <UserPlus aria-hidden="true" />
              ) : (
                <Users aria-hidden="true" />
              )}
              {detail.level === "owner" ? "Share" : "View access"}
            </Button>
          </>
        }
      />
      <InterfaceView
        key={`${detail.entityId}:${detail.version}:${reloads}`}
        organizationId={organizationId}
        detail={detail}
      />
      {sharing && (
        <ShareAccessDialog
          name={detail.name}
          canManage={detail.level === "owner"}
          idPrefix="share-interface"
          description="Sharing an interface does not share its data. Each person sees the records they can already open."
          effect={(person, level) =>
            `${person} will ${level ? `be able to ${permissionVerbs[level]}` : "lose their direct access to"} ${detail.name}. They still see only the records their own access allows.`
          }
          people={response.people}
          members={detail.members}
          pending={share.isPending}
          onSave={async (actorId, level) => {
            await share.mutateAsync({ actorId, level });
          }}
          onClose={() => setSharing(false)}
        />
      )}
    </section>
  );
}
