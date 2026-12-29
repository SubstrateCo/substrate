import { useQuery } from "@tanstack/react-query";

import { useState } from "react";

import { WorkspaceAccess } from "./workspace-access";
import { PendingButton } from "@/components/feedback/actions/pending-button";
import { ContentNotice } from "@/components/feedback/content-notice";
import { FormMessage } from "@/components/feedback/dialogs/form-message";
import { NativeField, NativeForm } from "@/components/forms/native-form";
import { PageBody, PageContent, PageLayout, PageSection } from "@/components/layout/page-layout";
import { PageHeader } from "@/components/layout/page-layout/page-header";
import { Button } from "@/components/ui/button";
import { useNow } from "@/hooks/timing/use-now";
import { useDeviceMutations } from "@/queries/devices/mutations";
import { devicePairingOptions } from "@/queries/devices/options";
import { organizationsQueryOptions } from "@/queries/organizations/options";
import { Check, Laptop } from "lucide-react";
import { z } from "zod";

const pairingCode = z
  .string()
  .trim()
  .min(1)
  .max(30)
  .transform((value) => value.toUpperCase());

function DeviceApproval({
  userId,
  pairing,
  organizations,
  activeOrganizationId,
}: {
  userId: string;
  pairing: {
    pairingId: string;
    descriptor: { name: string; platform: string };
    status: string;
    expiresAt: string;
  };
  organizations: readonly { id: string; name: string }[];
  activeOrganizationId?: string | null;
}) {
  const [name, setName] = useState(pairing.descriptor.name);
  const [selected, setSelected] = useState<string[]>(
    activeOrganizationId && organizations.some((org) => org.id === activeOrganizationId)
      ? [activeOrganizationId]
      : [],
  );
  const mutations = useDeviceMutations(userId);
  const [finished, setFinished] = useState<"approved" | "rejected">();
  const pending = mutations.approve.isPending || mutations.reject.isPending;
  const status = finished ?? pairing.status;
  const now = useNow(status === "pending");
  if (status !== "pending")
    return (
      <ContentNotice
        variant="compact"
        icon={status === "approved" ? Check : Laptop}
        title={status === "approved" ? "Device connected" : "Pairing closed"}
        description={
          status === "approved"
            ? "You can return to your device. It will finish connecting automatically."
            : "This request is no longer waiting for approval. Start pairing again on the device if needed."
        }
      />
    );
  if (Date.parse(pairing.expiresAt) <= now)
    return (
      <ContentNotice
        variant="compact"
        icon={Laptop}
        title="This code has expired"
        description="Start pairing again on your device to get a new code."
      />
    );
  return (
    <NativeForm
      pending={pending}
      onSubmit={() =>
        mutations.approve.mutate(
          { id: pairing.pairingId, input: { name: name.trim(), organizationIds: selected } },
          { onSuccess: () => setFinished("approved") },
        )
      }
    >
      <p className="text-sm text-muted-foreground">
        {pairing.descriptor.name} ({pairing.descriptor.platform}) wants to connect to your account.
        Approve only if you started this request on a device you trust.
      </p>
      <NativeField
        id="paired-device-name"
        label="Device name"
        name="name"
        required
        missingMessage="Enter a name for this device."
        maxLength={200}
        value={name}
        onChange={(event) => setName(event.target.value)}
        description="Choose a name you’ll recognize, such as Home computer or Office server."
      />
      <WorkspaceAccess
        organizations={organizations}
        selected={selected}
        onChange={setSelected}
        disabled={pending}
      />
      <FormMessage
        error={mutations.approve.error ?? mutations.reject.error}
        errorDescription="We couldn’t complete this request. Check that the pairing code is still active."
      />
      <div className="flex flex-wrap justify-end gap-2">
        <Button
          type="button"
          variant="outline"
          disabled={pending}
          onClick={() =>
            mutations.reject.mutate(pairing.pairingId, { onSuccess: () => setFinished("rejected") })
          }
        >
          Reject
        </Button>
        <PendingButton type="submit" pending={pending} disabled={!name.trim() || !selected.length}>
          Approve device
        </PendingButton>
      </div>
    </NativeForm>
  );
}

export function PairDevice({
  userId,
  initialCode = "",
  activeOrganizationId,
}: {
  userId: string;
  initialCode?: string;
  activeOrganizationId?: string | null;
}) {
  const [code, setCode] = useState(initialCode.trim().toUpperCase());
  const pairing = useQuery(devicePairingOptions(userId, code));
  const organizations = useQuery(organizationsQueryOptions());
  return (
    <div className="grid gap-4">
      <NativeForm
        pending={pairing.isFetching}
        onSubmit={(form) => {
          const value = pairingCode.safeParse(form.get("code"));
          if (value.success) setCode(value.data);
        }}
      >
        <NativeField
          id="device-pairing-code"
          label="Pairing code"
          name="code"
          defaultValue={initialCode}
          required
          missingMessage="Enter the code shown on your device."
          maxLength={30}
          autoComplete="one-time-code"
          description="Enter the code shown by Substrate on the device you want to connect."
        />
        <div>
          <PendingButton type="submit" variant="outline" pending={pairing.isFetching}>
            Look up code
          </PendingButton>
        </div>
      </NativeForm>
      {code && (pairing.isPending || organizations.isPending) && (
        <p role="status" className="text-sm text-muted-foreground">
          Checking your device…
        </p>
      )}
      {code && pairing.isError && (
        <ContentNotice
          variant="compact"
          icon={Laptop}
          title="Couldn’t find this device"
          description="Check the code, or start pairing again on your device if it has expired."
        />
      )}
      {organizations.isError && (
        <ContentNotice
          variant="compact"
          title="Couldn’t load your workspaces"
          action={
            <Button variant="outline" onClick={() => void organizations.refetch()}>
              Try again
            </Button>
          }
        />
      )}
      {pairing.data && organizations.data && (
        <DeviceApproval
          key={pairing.data.pairingId}
          userId={userId}
          pairing={pairing.data}
          organizations={organizations.data}
          activeOrganizationId={activeOrganizationId}
        />
      )}
    </div>
  );
}

export function DevicePairingPage({
  userId,
  code,
  organizationId,
}: {
  userId: string;
  code?: string;
  organizationId?: string | null;
}) {
  return (
    <PageLayout id="device-pairing" aria-label="Connect a device">
      <PageContent>
        <PageBody width="reading">
          <PageHeader variant="page" title="Connect a device" />
          <PageSection>
            <PairDevice userId={userId} initialCode={code} activeOrganizationId={organizationId} />
          </PageSection>
        </PageBody>
      </PageContent>
    </PageLayout>
  );
}
