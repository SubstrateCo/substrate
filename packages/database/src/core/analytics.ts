import type {
  InboxSource,
  TurnAttentionReason,
  TurnInterruption,
  TurnOutcome,
  TurnStatus,
} from "@substrate/contracts/agent-work";
import type { AppId } from "@substrate/contracts/apps";
import type { TurnKind } from "@substrate/contracts/harness-runtime";
import type { ConversationKind } from "@substrate/contracts/messaging/input";
import type { ActorType, EntityType } from "@substrate/contracts/records";

export interface MessageAnalyticsProperties {
  message_id: string;
  conversation_id: string;
  conversation_organization_id: string;
  is_cross_org: boolean;
  organization_ids: string[];
  conversation_type: ConversationKind;
  channel_type: ConversationKind;
  is_private: boolean;
  message_context: AppId;
  subject_entity_type: EntityType | null;
  is_thread_reply: boolean;
  sender_type: ActorType;
  agent_id: string | null;
  turn_id: string | null;
  is_system_message: boolean;
}

interface AgentReferences {
  has_agent_reference: boolean;
  referenced_agent_count: number;
  referenced_agent_ids: string[];
}

interface AgentProperties {
  agent_id: string;
}

export interface TurnAnalyticsProperties extends AgentProperties {
  session_id: string;
  turn_id: string;
  attempt: number;
  turn_kind: TurnKind;
  is_handoff: boolean;
}

export interface AnalyticsEventProperties {
  message_sent: MessageAnalyticsProperties & AgentReferences & { attachment_count: number };
  message_edited: MessageAnalyticsProperties & AgentReferences;
  message_deleted: MessageAnalyticsProperties;
  agent_created: AgentProperties & { enabled: boolean };
  agent_enabled: AgentProperties;
  agent_disabled: AgentProperties;
  agent_deleted: AgentProperties;
  agent_work_admitted: AgentProperties & {
    session_id: string;
    work_item_id: string;
    trigger_type: InboxSource;
    can_start_turn: boolean;
    source_message_ids: string[];
    initiated_by_user_id: string | null;
  };
  agent_turn_started: TurnAnalyticsProperties & { trigger_types: InboxSource[] };
  agent_turn_finished: TurnAnalyticsProperties & {
    status: TurnStatus;
    outcome: TurnOutcome | null;
    duration_ms: number | null;
    attention_reason: TurnAttentionReason | null;
    interruption: TurnInterruption | null;
  };
  agent_usage_recorded: TurnAnalyticsProperties & {
    input_tokens: number | null;
    output_tokens: number | null;
    cached_input_tokens: number | null;
    usage_source: "harness";
    usage_complete: boolean;
  };
}

interface AnalyticsContext {
  id: string;
  timestamp: Date;
  userId: string;
  organizationId: string;
}

/** Content-free, event-specific facts delivered only after commit. */
export type AnalyticsEvent = {
  [Name in keyof AnalyticsEventProperties]: AnalyticsContext & {
    event: Name;
    properties: AnalyticsEventProperties[Name];
  };
}[keyof AnalyticsEventProperties];

/** Message identity and record metadata are resolved off the mutation's critical path. */
export type MessageAnalyticsFact = Omit<AnalyticsContext, "userId"> & {
  kind: "message";
  event: "message_sent" | "message_edited" | "message_deleted";
  message: {
    id: string;
    conversationId: string;
    conversationOrganizationId: string;
    conversationType: ConversationKind;
    private: boolean;
    subjectEntityId: string | null;
    authorActorEntityId: string;
    threadId: string | null;
    originTurnId: string | null;
    referencedAgentIds: string[];
    attachmentCount: number;
    system: boolean;
  };
};

export type AnalyticsEffect = AnalyticsEvent | MessageAnalyticsFact;
