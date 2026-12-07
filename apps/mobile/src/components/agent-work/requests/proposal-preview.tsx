import { hiddenRecordText } from "@substrate/contracts/agent-work/presentation/requests/proposal-labels";
import {
  proposalPreview,
  type PreviewValue,
} from "@substrate/contracts/agent-work/presentation/requests/proposal-preview";
import type {
  ProposalRecord as ProposalRecordOf,
  ProposalTarget as ProposalTargetOf,
  RecordKind,
} from "@substrate/contracts/agent-work/presentation/requests/proposal-target";

import { View } from "react-native";

import { useAgentWorkEnv } from "../env";
import { MessageBody } from "@/components/messaging/messages/message-body";
import { Pressable } from "@/components/ui/pressable";
import { Skeleton } from "@/components/ui/skeleton";
import { Text } from "@/components/ui/text";
import type { WorkLink } from "@/features/agent-work/links";
import type { ResolvedReference } from "@/features/messaging/references/resolve-references";

const noReferences = new Map<string, ResolvedReference>();

export function Markdown({ body }: { body: string }) {
  return (
    <MessageBody
      body={body}
      references={noReferences}
      loading={false}
      canOpen={() => false}
      onOpen={() => undefined}
    />
  );
}

type ProposalRecord = ProposalRecordOf<WorkLink>;
type ProposalTarget = ProposalTargetOf<WorkLink>;

/** A record a proposal names: a link, its name, a loading line, or a placeholder when hidden. */
export function RecordName({ record, kind }: { record: ProposalRecord; kind: RecordKind }) {
  const { openLink } = useAgentWorkEnv();
  if (record.access === "loading")
    return <Skeleton accessibilityLabel="Loading" className="h-4 w-32 rounded" />;
  if (record.access === "hidden")
    return <Text className="text-sm text-muted-foreground">{hiddenRecordText[kind]}</Text>;
  const { link } = record;
  if (!link) return <Text className="text-sm font-medium">{record.label}</Text>;
  return (
    <Pressable
      role="link"
      pressScale={false}
      hitSlop={6}
      onPress={() => openLink(link)}
      className="self-start"
    >
      <Text className="text-sm font-medium text-primary">{record.label}</Text>
    </Pressable>
  );
}

function PreviewValueView({ value }: { value: PreviewValue<WorkLink> }) {
  if (value.kind === "record") return <RecordName record={value.record} kind={value.recordKind} />;
  if (value.kind === "records")
    return (
      <View className="gap-1">
        {value.records.map(({ key, record }) => (
          <RecordName key={key} record={record} kind={value.recordKind} />
        ))}
      </View>
    );
  return value.markdown ? (
    <Markdown body={value.text} />
  ) : (
    <Text className="text-sm">{value.text}</Text>
  );
}

/** What an approval would do, as the web `ProposalPreview`. */
export function ProposalPreview({ target }: { target: ProposalTarget }) {
  const { rows, quote } = proposalPreview(target);
  return (
    <View className="gap-2">
      <View className="gap-1.5">
        {rows.map((row, index) => (
          <View key={index} className="min-w-0 gap-1">
            <Text className="text-sm text-muted-foreground">{row.label}</Text>
            <View className="min-w-0">
              <PreviewValueView value={row.value} />
            </View>
          </View>
        ))}
      </View>
      {quote === undefined ? null : (
        <View className="rounded-lg border border-border bg-inset px-3 py-2">
          <Markdown body={quote} />
        </View>
      )}
    </View>
  );
}
