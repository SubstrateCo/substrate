import { crmRecordCapabilities } from "@substrate/contracts/access/capabilities";

import { useInfiniteQuery, useQuery } from "@tanstack/react-query";

import { useState } from "react";
import { Linking, RefreshControl, ScrollView, View } from "react-native";

import { ContactForm } from "./contact-form";
import { ContactMethods } from "./contact-methods";
import { ContactMeetings } from "@/components/calendar/contact-meetings";
import { AffiliationForm, type Affiliation } from "@/components/crm/companies/affiliation-form";
import { CrmActivityLog } from "@/components/crm/crm-activity";
import { FollowUps } from "@/components/crm/follow-ups";
import { RecordSharing } from "@/components/crm/records/record-access";
import { RecordAttachments } from "@/components/crm/records/record-attachments";
import { RecordConnections } from "@/components/crm/records/record-connections";
import { RecordDiscussion } from "@/components/crm/records/record-discussion";
import { RecordDiscussions } from "@/components/crm/records/record-discussions";
import { InteractionForm } from "@/components/interactions/interaction-form";
import { InteractionRow } from "@/components/interactions/interaction-row";
import { PublishInteractionSheet } from "@/components/interactions/publish-interaction-sheet";
import { Button } from "@/components/ui/button";
import { Text } from "@/components/ui/text";
import {
  recordQueries,
  useContactWrite,
  useInteractionWrite,
  useRecordScope,
} from "@/features/records/queries";
import { recordLinkActions } from "@/features/records/record-links/record-tools";
import type { OnOpenConversation, OnOpenRecord } from "@/features/records/types";
import { DetailHeader } from "@/features/records/ui/layout";
import { DetailSection, Property } from "@/features/records/ui/rows";
import { ActionSheet, ConfirmSheet } from "@/features/records/ui/sheet";
import {
  ErrorState,
  LoadingRows,
  MutationError,
  Notice,
  SectionQuery,
} from "@/features/records/ui/states";
import { usePullRefresh } from "@/features/records/ui/use-pull-refresh";
import { appHref, asHref } from "@/features/workspace/routes";
import { captureToast } from "@/lib/toast";
import * as Clipboard from "expo-clipboard";
import { router } from "expo-router";
import { Archive, UserRound } from "lucide-react-native";

export function ContactDetailView({
  organizationId,
  contactId,
  onOpenRecord,
  onClose,
  onOpenConversation,
}: {
  organizationId: string;
  contactId: string;
  onOpenRecord: OnOpenRecord;
  onClose?: () => void;
  onOpenConversation?: OnOpenConversation;
}) {
  const scope = useRecordScope(organizationId);
  const query = useQuery(recordQueries.contact(scope, contactId));
  const pull = usePullRefresh(query.refetch);
  const interactions = useInfiniteQuery(
    recordQueries.interactionTimeline(scope, { search: "", contactEntityId: contactId }),
  );
  const write = useContactWrite(scope);
  const interactionWrite = useInteractionWrite(scope);
  const [editing, setEditing] = useState(false);
  const [sharing, setSharing] = useState(false);
  const [logging, setLogging] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [affiliating, setAffiliating] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [affiliationMenu, setAffiliationMenu] = useState<
    (Omit<Affiliation, "otherEntityId"> & { companyEntityId: string }) | null
  >(null);
  const [editingAffiliation, setEditingAffiliation] = useState<Affiliation | null>(null);

  if (query.isPending)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader kind="Contact" title="Loading…" icon={UserRound} onClose={onClose} />
        <LoadingRows label="Loading contact" />
      </View>
    );
  if (query.isError)
    return (
      <View className="flex-1 bg-surface">
        <DetailHeader kind="Contact" title="Contact" icon={UserRound} onClose={onClose} />
        <ErrorState error={query.error} noun="this contact" onRetry={() => void query.refetch()} />
      </View>
    );

  const contact = query.data;
  const { profile } = contact;
  const archived = !!contact.archivedAt;
  const { canEdit: editable, canArchive } = crmRecordCapabilities({
    level: contact.level,
    archived,
  });
  const interactionRows = interactions.data?.pages.flatMap((page) => page.items) ?? [];
  const fullName = [
    profile.namePrefix,
    profile.givenName,
    profile.middleName,
    profile.familyName,
    profile.nameSuffix,
  ]
    .filter(Boolean)
    .join(" ");

  return (
    <View className="flex-1 bg-surface" testID="contact-detail">
      <DetailHeader
        kind="Contact"
        title={profile.displayName}
        icon={UserRound}
        onClose={onClose}
        onEdit={editable ? () => setEditing(true) : undefined}
        actions={[
          ...recordLinkActions(organizationId, { kind: "contact", id: contactId }),
          ...(crmRecordCapabilities({ level: contact.level, archived }).canManageAccess
            ? [{ label: "Share", onPress: () => setSharing(true) }]
            : []),
          ...(editable
            ? [
                { label: "Log interaction", onPress: () => setLogging(true) },
                { label: "Record from discussion", onPress: () => setPublishing(true) },
              ]
            : []),
          ...(canArchive
            ? [
                archived
                  ? {
                      label: "Restore contact",
                      onPress: () =>
                        write.mutate({ action: "archive", entityId: contactId, archived: false }),
                    }
                  : {
                      label: "Archive contact",
                      destructive: true,
                      onPress: () => setArchiving(true),
                    },
              ]
            : []),
        ]}
      />
      {archived ? (
        <Notice icon={Archive}>This contact is archived. Restore it to make changes.</Notice>
      ) : null}
      <ScrollView
        refreshControl={
          <RefreshControl refreshing={pull.refreshing} onRefresh={pull.onRefresh} />
        }
      >
        {write.error && !editing && !archiving && !affiliating ? (
          <View className="px-4 pt-2">
            <MutationError error={write.error} />
          </View>
        ) : null}
        {profile.notes ? (
          <Text className="px-4 py-2 text-sm" selectable>
            {profile.notes}
          </Text>
        ) : null}
        <View className="mt-2 border-t border-border">
          {fullName && fullName !== profile.displayName ? (
            <Property label="Full name" value={fullName} />
          ) : null}
          {profile.nickname ? <Property label="Nickname" value={profile.nickname} /> : null}
          {contact.urls.map((url) => (
            <Property
              key={url.id}
              label={url.label || "Website"}
              value={url.url}
              onPress={() => void Linking.openURL(url.url).catch(() => undefined)}
              onLongPress={() => {
                const feedback = captureToast();
                void Clipboard.setStringAsync(url.url).then(
                  () => feedback.success("Copied"),
                  () => feedback.error("Couldn't copy. Try again."),
                );
              }}
            />
          ))}
        </View>
        <RecordConnections
          scope={scope}
          entityId={contactId}
          editable={editable}
          structureAction={
            editable ? { label: "Link company", onPress: () => setAffiliating(true) } : undefined
          }
          describeStructure={(record) => {
            const entry = contact.affiliations.find(
              ({ company }) => company.entityId === record.entityId,
            );
            return entry
              ? [entry.affiliation.title, entry.affiliation.isPrimary ? "Primary" : null]
                  .filter(Boolean)
                  .join(" · ") || undefined
              : undefined;
          }}
          onStructureSelect={(record) => {
            const entry = contact.affiliations.find(
              ({ company }) => company.entityId === record.entityId,
            );
            if (!entry) return false;
            setAffiliationMenu({
              companyEntityId: entry.company.entityId,
              name: entry.company.name,
              title: entry.affiliation.title,
              isPrimary: entry.affiliation.isPrimary,
            });
            return true;
          }}
          onOpenRecord={onOpenRecord}
        />
        <ContactMethods scope={scope} contact={contact} editable={editable} />
        <DetailSection
          title="Interactions"
          count={interactionRows.length || undefined}
          action={
            editable ? { label: "Log interaction", onPress: () => setLogging(true) } : undefined
          }
        >
          <SectionQuery
            pending={interactions.isPending}
            error={interactions.error}
            noun="interactions"
            onRetry={() => void interactions.refetch()}
            emptyText={interactionRows.length ? null : "No interactions logged."}
          >
            {interactionRows.map((interaction) => (
              <InteractionRow
                key={interaction.entityId}
                interaction={interaction}
                showContact={false}
                onPress={() => onOpenRecord({ kind: "interaction", id: interaction.entityId })}
              />
            ))}
            {interactions.hasNextPage ? (
              <Button
                variant="ghost"
                size="sm"
                className="self-start"
                disabled={interactions.isFetchingNextPage}
                onPress={() => void interactions.fetchNextPage()}
              >
                <Text>
                  {interactions.isFetchingNextPage ? "Loading…" : "Show older interactions"}
                </Text>
              </Button>
            ) : null}
          </SectionQuery>
        </DetailSection>
        <ContactMeetings
          scope={scope}
          contactEntityId={contactId}
          onOpenEvent={(eventId) => router.push(asHref(appHref("calendar", { eventId })))}
        />
        <FollowUps
          scope={scope}
          entityId={contactId}
          canCreate={editable}
          onOpenRecord={onOpenRecord}
        />
        <RecordAttachments
          scope={scope}
          target={{ organizationId: scope.organizationId, entityId: contactId }}
          editable={editable}
          noun="contact"
        />
        <RecordDiscussion
          scope={scope}
          entityId={contactId}
          archived={archived}
          onOpenConversation={onOpenConversation}
          onOpenRecord={onOpenRecord}
        />
        <RecordDiscussions
          scope={scope}
          entityId={contactId}
          onOpenConversation={onOpenConversation}
        />
        <CrmActivityLog scope={scope} entityId={contactId} />
        <View className="h-10" />
      </ScrollView>

      {sharing ? (
        <RecordSharing
          scope={scope}
          entityId={contactId}
          name={profile.displayName}
          onClose={() => setSharing(false)}
        />
      ) : null}
      {editing ? (
        <ContactForm
          contact={profile}
          pending={write.isPending}
          error={write.error}
          onClose={() => {
            write.reset();
            setEditing(false);
          }}
          onSubmit={(draft) =>
            write.mutate(
              { action: "updateContact", entityId: contactId, ...draft },
              { onSuccess: () => setEditing(false) },
            )
          }
        />
      ) : null}
      {logging ? (
        <InteractionForm
          scope={scope}
          contact={{ entityId: contactId, name: profile.displayName }}
          pending={interactionWrite.isPending}
          error={interactionWrite.error}
          onClose={() => {
            interactionWrite.reset();
            setLogging(false);
          }}
          onSubmit={(draft) =>
            interactionWrite.mutate(
              { action: "createInteraction", ...draft },
              { onSuccess: () => setLogging(false) },
            )
          }
        />
      ) : null}
      {publishing ? (
        <PublishInteractionSheet
          organizationId={organizationId}
          contact={{ entityId: contactId, name: profile.displayName }}
          onOpenConversation={onOpenConversation}
          onClose={() => setPublishing(false)}
          onPublished={(id) => onOpenRecord({ kind: "interaction", id })}
        />
      ) : null}
      {affiliating ? (
        <AffiliationForm
          scope={scope}
          mode={{ fixed: "contact", contactEntityId: contactId }}
          onClose={() => setAffiliating(false)}
        />
      ) : null}
      {affiliationMenu ? (
        <ActionSheet
          title={affiliationMenu.name}
          onClose={() => setAffiliationMenu(null)}
          actions={[
            {
              label: "Open company",
              onPress: () => onOpenRecord({ kind: "company", id: affiliationMenu.companyEntityId }),
            },
            ...(editable
              ? [
                  {
                    label: "Edit affiliation",
                    onPress: () =>
                      setEditingAffiliation({
                        otherEntityId: affiliationMenu.companyEntityId,
                        name: affiliationMenu.name,
                        title: affiliationMenu.title,
                        isPrimary: affiliationMenu.isPrimary,
                      }),
                  },
                  {
                    label: "Remove from company",
                    destructive: true,
                    onPress: () =>
                      write.mutate({
                        action: "removeAffiliation",
                        contactEntityId: contactId,
                        companyEntityId: affiliationMenu.companyEntityId,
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
          mode={{ fixed: "contact", contactEntityId: contactId }}
          affiliation={editingAffiliation}
          onClose={() => setEditingAffiliation(null)}
        />
      ) : null}
      {archiving ? (
        <ConfirmSheet
          title="Archive this contact?"
          description="Archived contacts leave active lists and become read-only until restored."
          confirmLabel="Archive"
          destructive
          pending={write.isPending}
          error={write.error}
          onCancel={() => setArchiving(false)}
          onConfirm={() =>
            write.mutate(
              { action: "archive", entityId: contactId, archived: true },
              { onSuccess: () => setArchiving(false) },
            )
          }
        />
      ) : null}
    </View>
  );
}
