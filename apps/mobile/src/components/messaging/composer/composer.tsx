import { messagingLimits } from "@substrate/contracts/messaging/input";

import { useRef, useState } from "react";

import { AttachmentDrafts } from "./attachment-drafts";
import { ComposerNotice, ComposerView } from "./composer-view";
import type { AndroidSendInput } from "./reference-editor-props";
import { ReferencePicker } from "./reference-picker";
import { ReferenceTextInput } from "./reference-text-input";
import { useReferenceEditing } from "./use-reference-editing";
import { draftKey } from "@/features/messaging/composer/draft-store";
import { pickDocuments, pickPhotos } from "@/features/messaging/composer/pick-files";
import { bodyForSend, sendRequestFor } from "@/features/messaging/composer/send-request";
import { useAttachmentUploads } from "@/features/messaging/composer/use-attachment-uploads";
import { useStoredDraft } from "@/features/messaging/composer/use-stored-draft";
import { useSendMessage } from "@/features/messaging/queries/messages/use-message-mutations";
import {
  bodyFromParts,
  partLabels,
  partsFromBody,
  type DraftPart,
} from "@/features/messaging/references/token-draft";
import { useMessagingScope } from "@/features/messaging/scope";
import { errorText, newRequestId } from "@/features/records/format";
import { ActionSheet } from "@/features/records/ui/sheet";

export function Composer({
  organizationId,
  conversationId,
  threadId,
  label,
}: {
  organizationId: string;
  conversationId: string;
  threadId?: string;
  label: string;
}) {
  const { userId } = useMessagingScope(organizationId);
  const key = draftKey(userId, organizationId, conversationId, threadId);
  return (
    <DestinationComposer
      key={key}
      draftId={key}
      organizationId={organizationId}
      conversationId={conversationId}
      threadId={threadId}
      label={label}
    />
  );
}

function DestinationComposer({
  draftId,
  organizationId,
  conversationId,
  threadId,
  label,
}: {
  draftId: string;
  organizationId: string;
  conversationId: string;
  threadId?: string;
  label: string;
}) {
  const { draft, update, read } = useStoredDraft(draftId);
  const uploads = useAttachmentUploads();
  const send = useSendMessage(organizationId, conversationId, threadId);
  const [attaching, setAttaching] = useState(false);
  const [pickError, setPickError] = useState<string>();
  const androidSendRef = useRef<AndroidSendInput>(null);
  const [androidFocused, setAndroidFocused] = useState(false);
  const [reading, setReading] = useState(false);
  const [readFailed, setReadFailed] = useState(false);
  const parts = partsFromBody(draft.body, draft.labels);
  const body = bodyFromParts(parts).trim();
  const tooLong = body.length > messagingLimits.body;
  // Android may still hold the entire first word outside the saved draft.
  const canSend =
    uploads.ready && (androidFocused || (!tooLong && (!!body || uploads.items.length > 0)));

  const setParts = (next: DraftPart[]) =>
    update((current) => ({
      ...current,
      body: bodyFromParts(next),
      labels: { ...current.labels, ...partLabels(next) },
    }));
  const {
    query,
    caretRequest,
    setCaret,
    pick: pickReference,
  } = useReferenceEditing(parts, setParts);

  const submit = async () => {
    if (!canSend || send.isPending || reading) return;
    const fileIds = uploads.fileIds;
    setReading(true);
    setReadFailed(false);
    let message;
    try {
      message = await bodyForSend(
        body,
        fileIds.length > 0,
        androidFocused ? (androidSendRef.current?.readBody ?? null) : null,
      );
    } catch {
      setReadFailed(true);
      return;
    } finally {
      setReading(false);
    }
    if (message === null) return;
    const request = sendRequestFor(read().request, message, fileIds, newRequestId);
    update((current) => ({ ...current, request }));
    send.mutate(
      { body: message, attachmentFileIds: fileIds, requestId: request.id },
      {
        onSuccess: () => {
          uploads.clear();
          update((current) => {
            if (current.request?.id !== request.id) return current;
            return current.body.trim() === message
              ? { body: "", labels: {} }
              : { body: current.body, labels: current.labels };
          });
        },
      },
    );
  };

  const pick = async (picker: () => Promise<Parameters<typeof uploads.add>[0]>) => {
    try {
      setPickError(undefined);
      uploads.add(await picker());
    } catch {
      setPickError("Couldn't open your files. Check the app's access in Settings.");
    }
  };

  let notice;
  if (readFailed)
    notice = (
      <ComposerNotice tone="error">Couldn’t read your draft. Try sending again.</ComposerNotice>
    );
  else if (send.error)
    notice = (
      <ComposerNotice tone="error">{`${errorText(send.error, "Couldn't send.")} Your message is kept. Send again to retry.`}</ComposerNotice>
    );
  else if (tooLong)
    notice = (
      <ComposerNotice tone="error">{`Messages can be up to ${messagingLimits.body.toLocaleString()} characters.`}</ComposerNotice>
    );
  else if (uploads.limitError ?? pickError)
    notice = <ComposerNotice tone="error">{(uploads.limitError ?? pickError)!}</ComposerNotice>;

  return (
    <>
      <ComposerView
        picker={
          query ? (
            <ReferencePicker
              organizationId={organizationId}
              conversationId={conversationId}
              query={query}
              onPick={pickReference}
            />
          ) : undefined
        }
        attachments={
          <AttachmentDrafts
            items={uploads.items}
            disabled={reading || send.isPending}
            onRetry={(key) => uploads.retry(key)}
            onRemove={(key) => uploads.remove(key)}
          />
        }
        notice={notice}
        input={
          <ReferenceTextInput
            androidSendRef={androidSendRef}
            onAndroidFocusChange={setAndroidFocused}
            parts={parts}
            label={label}
            placeholder={label}
            editable={!send.isPending}
            caretRequest={caretRequest}
            onChange={setParts}
            onCaret={setCaret}
          />
        }
        canSend={canSend}
        pending={reading || send.isPending}
        onAttach={() => setAttaching(true)}
        onSendPressIn={() => androidSendRef.current?.preserveFocus()}
        onSend={() => void submit()}
      />
      {attaching ? (
        <ActionSheet
          title="Attach"
          onClose={() => setAttaching(false)}
          actions={[
            { label: "Photo library", onPress: () => void pick(pickPhotos) },
            { label: "Files", onPress: () => void pick(pickDocuments) },
          ]}
        />
      ) : null}
    </>
  );
}
