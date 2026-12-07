import { crmRecordCapabilities } from "@substrate/contracts/access/capabilities";

import { useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { Linking, RefreshControl, ScrollView, View } from "react-native";

import { CrmActivityLog } from "../crm-activity";
import { DealForm } from "../deals/deal-form";
import { FollowUps } from "../follow-ups";
import { InteractionRollup } from "../interaction-rollup";
import { RecordConnections } from "../records/record-connections";
import { RecordDiscussions } from "../records/record-discussions";
import { AffiliationForm, type Affiliation } from "./affiliation-form";
import { CompanyForm } from "./company-form";
import { Icon } from "@/components/ui/icon";
import { Text } from "@/components/ui/text";
import { formatMoney, newRequestId, outcomeLabels, outcomeTones } from "@/features/records/format";
import {
  recordQueries,
  useCompanyWrite,
  useContactWrite,
  useCreateDeal,
  useRecordScope,
} from "@/features/records/queries";
import { recordLinkActions } from "@/features/records/record-links/record-tools";
import type { OnOpenConversation, OnOpenRecord } from "@/features/records/types";
import { DetailHeader } from "@/features/records/ui/layout";
import { Chip, DetailSection, Property, Row } from "@/features/records/ui/rows";
import { ActionSheet, ConfirmSheet } from "@/features/records/ui/sheet";
import { ErrorState, LoadingRows, MutationError, Notice } from "@/features/records/ui/states";
import { useWorkspaceApps } from "@/features/workspace/use-workspace-apps";
import { Archive, Building2, Handshake, UserRound } from "lucide-react-native";

export function CompanyDetailView({
  organizationId,
  companyId,
  onOpenRecord,
  onClose,
  onOpenConversation,
}: {
  organizationId: string;
  companyId: string;
  onOpenRecord: OnOpenRecord;
  onClose?: () => void;
  onOpenConversation?: OnOpenConversation;
}) {
  const scope = useRecordScope(organizationId);
  const query = useQuery(recordQueries.company(scope, companyId));
  const crm = useWorkspaceApps(scope).enabled("crm");
  const write = useCompanyWrite(scope);
  const contactWrite = useContactWrite(scope);
  const [editing, setEditing] = useState(false);
  const [creatingDeal, setCreatingDeal] = useState(false);
  const [affiliating, setAffiliating] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [personMenu, setPersonMenu] = useState<
    (Omit<Affiliation, "otherEntityId"> & { contactEntityId: string }) | null
  >(null);
  const [editingAffiliation, setEditingAffiliation] = useState<Affiliation | null>(null);

  if (query.isPending)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader kind="Company" title="Loading…" icon={Building2} onClose={onClose} />
        <LoadingRows label="Loading company" />
      </View>
    );
  if (query.isError)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader kind="Company" title="Company" icon={Building2} onClose={onClose} />
        <ErrorState error={query.error} noun="this company" onRetry={() => void query.refetch()} />
      </View>
    );

  const detail = query.data;
  const { company } = detail;
  const archived = !!company.archivedAt;
  const access = crmRecordCapabilities({ level: detail.level, archived });
  const editable = access.canEdit;
  const mutationError = write.error ?? contactWrite.error;

  return (
    <View className="flex-1 bg-surface" testID="company-detail">
      <DetailHeader
        kind="Company"
        title={company.name}
        icon={Building2}
        onClose={onClose}
        onEdit={editable ? () => setEditing(true) : undefined}
        actions={[
          ...recordLinkActions(organizationId, { kind: "company", id: companyId }),
          ...(editable && crm ? [{ label: "New deal", onPress: () => setCreatingDeal(true) }] : []),
          ...(access.canArchive
            ? [
                archived
                  ? {
                      label: "Restore company",
                      onPress: () =>
                        write.mutate({ action: "archive", entityId: companyId, archived: false }),
                    }
                  : {
                      label: "Archive company",
                      destructive: true,
                      onPress: () => setArchiving(true),
                    },
              ]
            : []),
        ]}
      />
      {archived ? (
        <Notice icon={Archive}>This company is archived. Restore it to make changes.</Notice>
      ) : null}
      {!archived && !editable ? (
        <Notice>You can view this company but not change it.</Notice>
      ) : null}
      <ScrollView
        refreshControl={
          <RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />
        }
      >
        {mutationError && !editing && !archiving && !creatingDeal ? (
          <View className="px-4 pt-2">
            <MutationError error={mutationError} />
          </View>
        ) : null}
        <View className="mt-2 border-t border-border">
          <Property
            label="Website"
            value={company.website}
            onPress={
              company.website
                ? () => void Linking.openURL(company.website!).catch(() => undefined)
                : undefined
            }
          />
          <Property label="Domain" value={company.domain} />
        </View>
        <DetailSection title="Summary">
          <Text className="px-4 py-3 text-sm" selectable>
            {company.summary || "No summary."}
          </Text>
        </DetailSection>
        <DetailSection
          title="People"
          count={detail.contacts.length || undefined}
          action={
            editable ? { label: "Add person", onPress: () => setAffiliating(true) } : undefined
          }
        >
          {detail.contacts.length ? (
            detail.contacts.map(({ contact, affiliation }) => (
              <Row
                key={contact.entityId}
                title={contact.displayName}
                subtitle={
                  [affiliation.title, affiliation.isPrimary ? "Primary company" : null]
                    .filter(Boolean)
                    .join(" · ") || undefined
                }
                leading={<Icon as={UserRound} className="size-4 text-muted-foreground" />}
                onPress={() =>
                  setPersonMenu({
                    contactEntityId: contact.entityId,
                    name: contact.displayName,
                    title: affiliation.title,
                    isPrimary: affiliation.isPrimary,
                  })
                }
              />
            ))
          ) : (
            <Text className="px-4 py-3 text-sm text-muted-foreground">No people you can read.</Text>
          )}
        </DetailSection>
        {crm ? (
          <DetailSection
            title="Deals"
            count={detail.deals.length || undefined}
            action={
              editable ? { label: "New deal", onPress: () => setCreatingDeal(true) } : undefined
            }
          >
            {detail.deals.length ? (
              detail.deals.map((deal) => (
                <Row
                  key={deal.entityId}
                  title={deal.title}
                  subtitle={formatMoney(deal.amount, deal.currency) || undefined}
                  leading={<Icon as={Handshake} className="size-4 text-muted-foreground" />}
                  trailing={
                    <Chip label={outcomeLabels[deal.outcome]} tone={outcomeTones[deal.outcome]} />
                  }
                  onPress={() => onOpenRecord({ kind: "deal", id: deal.entityId })}
                />
              ))
            ) : (
              <Text className="px-4 py-3 text-sm text-muted-foreground">
                No deals you can read.
              </Text>
            )}
          </DetailSection>
        ) : null}
        <InteractionRollup
          scope={scope}
          entityId={companyId}
          kind="company"
          onOpenRecord={onOpenRecord}
        />
        <FollowUps
          scope={scope}
          entityId={companyId}
          canCreate={editable}
          onOpenRecord={onOpenRecord}
        />
        <RecordConnections
          scope={scope}
          entityId={companyId}
          editable={editable}
          onOpenRecord={onOpenRecord}
        />
        <RecordDiscussions
          scope={scope}
          entityId={companyId}
          onOpenConversation={onOpenConversation}
        />
        <CrmActivityLog scope={scope} entityId={companyId} />
        <View className="h-10" />
      </ScrollView>

      {editing ? (
        <CompanyForm
          company={company}
          pending={write.isPending}
          error={write.error}
          onClose={() => {
            write.reset();
            setEditing(false);
          }}
          onSubmit={(draft) =>
            write.mutate(
              { action: "updateCompany", entityId: companyId, ...draft },
              { onSuccess: () => setEditing(false) },
            )
          }
        />
      ) : null}
      {creatingDeal ? (
        <NewDeal
          organizationId={organizationId}
          company={{ entityId: companyId, name: company.name }}
          onOpenRecord={onOpenRecord}
          onClose={() => setCreatingDeal(false)}
        />
      ) : null}
      {affiliating ? (
        <AffiliationForm
          scope={scope}
          mode={{ fixed: "company", companyEntityId: companyId }}
          onClose={() => setAffiliating(false)}
        />
      ) : null}
      {personMenu ? (
        <ActionSheet
          title={personMenu.name}
          onClose={() => setPersonMenu(null)}
          actions={[
            {
              label: "Open contact",
              onPress: () => onOpenRecord({ kind: "contact", id: personMenu.contactEntityId }),
            },
            ...(editable
              ? [
                  {
                    label: "Edit affiliation",
                    onPress: () =>
                      setEditingAffiliation({
                        otherEntityId: personMenu.contactEntityId,
                        name: personMenu.name,
                        title: personMenu.title,
                        isPrimary: personMenu.isPrimary,
                      }),
                  },
                  {
                    label: "Remove from company",
                    destructive: true,
                    onPress: () =>
                      contactWrite.mutate({
                        action: "removeAffiliation",
                        contactEntityId: personMenu.contactEntityId,
                        companyEntityId: companyId,
                      }),
                  },
                ]
              : []),
          ]}
        />
      ) : null}
      {editingAffiliation ? (
        <AffiliationForm
          scope={scope}
          mode={{ fixed: "company", companyEntityId: companyId }}
          affiliation={editingAffiliation}
          onClose={() => setEditingAffiliation(null)}
        />
      ) : null}
      {archiving ? (
        <ConfirmSheet
          title="Archive this company?"
          description="Archived companies leave active lists and become read-only until restored."
          confirmLabel="Archive"
          destructive
          pending={write.isPending}
          error={write.error}
          onCancel={() => setArchiving(false)}
          onConfirm={() =>
            write.mutate(
              { action: "archive", entityId: companyId, archived: true },
              { onSuccess: () => setArchiving(false) },
            )
          }
        />
      ) : null}
    </View>
  );
}

export function NewDeal({
  organizationId,
  company,
  onOpenRecord,
  onClose,
}: {
  organizationId: string;
  company?: { entityId: string; name: string };
  onOpenRecord: OnOpenRecord;
  onClose: () => void;
}) {
  const scope = useRecordScope(organizationId);
  const write = useCreateDeal(scope);
  const [requestId] = useState(() => newRequestId());
  return (
    <DealForm
      scope={scope}
      initialCompany={company}
      pending={write.isPending}
      error={write.error}
      onClose={onClose}
      onSubmit={(draft) =>
        write.mutate(
          { requestId, ...draft },
          {
            onSuccess: (id) => {
              onClose();
              onOpenRecord({ kind: "deal", id });
            },
          },
        )
      }
    />
  );
}
