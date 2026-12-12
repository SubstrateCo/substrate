import { useMessageReferences, type MessageContextState } from "./use-message-references";
import { MessageMarkdown } from "@/components/messaging/markdown/message-markdown";

export function ReferencedMessageBody({
  context,
  body,
  linkPreviews = true,
}: {
  context: MessageContextState;
  body: string;
  linkPreviews?: boolean;
}) {
  const references = useMessageReferences(context);
  return (
    <MessageMarkdown
      body={body}
      referencesLoading={context.loading}
      references={references}
      linkPreviews={linkPreviews}
    />
  );
}
