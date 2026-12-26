import type {
  InboxSource,
  TurnAttentionReason,
  TurnInterruption,
  TurnOutcome,
  TurnStatus,
} from "@substrate/contracts/agent-work";
import type { AppId } from "@substrate/contracts/apps";
import type { HarnessKind, TurnKind, Usage } from "@substrate/contracts/harness-runtime";
import type { MeetingMediaService } from "@substrate/contracts/meetings";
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
  device_id: string | null;
  /** Started, unfinished unattended turns on this device at the transaction snapshot. */
  background_concurrency: number | null;
  session_id: string;
  turn_id: string;
  attempt: number;
  turn_kind: TurnKind;
  is_handoff: boolean;
  harness: HarnessKind;
  /** Native session model when reported, otherwise unknown. */
  model: string | null;
}

export interface AnalyticsEventProperties {
  message_sent: MessageAnalyticsProperties & AgentReferences & { attachment_count: number };
  message_edited: MessageAnalyticsProperties & AgentReferences;
  message_deleted: MessageAnalyticsProperties;
  agent_created: AgentProperties & { enabled: boolean };
  agent_enabled: AgentProperties;
  agent_disabled: AgentProperties;
  agent_deleted: AgentProperties;
  agent_gateway_decision: {
    source_message_id: string;
    source_message_ids: string[];
    candidate_actor_ids: string[];
    selected_actor_ids: string[];
    disposition: "stale" | "quiet" | "admitted";
    model: string;
    decision:
      | "selected"
      | "multiple"
      | "none"
      | "blocked"
      | "uncertain"
      | "unavailable"
      | "timeout";
    duration_ms: number;
    cost_usd: number | null;
    input_tokens: number | null;
    output_tokens: number | null;
    total_tokens: number | null;
    usage_complete: boolean;
  };
  agent_turn_stop_requested: AgentProperties & {
    turn_id: string;
    attempt: number;
    device_id: string | null;
    interruption: TurnInterruption | null;
  };
  agent_subscription_suppressed: AgentProperties & {
    subscription_id: string;
    source_message_id: string;
    reason: "overlapping_watch";
    overlap_reason: "standing_instruction" | "narrower_watch" | "duplicate_operation";
    winning_subscription_id: string;
  };
  agent_start_deferred: AgentProperties & {
    session_id: string;
    turn_id: string;
    delay_ms: number;
    reason: "host_retry" | "start_policy" | "lease_lost" | "invalidated";
  };
  agent_work_admitted: AgentProperties & {
    route: string;
    scheduled_delay_ms: number;
    subscription_id: string | null;
    session_id: string;
    work_item_id: string;
    trigger_type: InboxSource;
    can_start_turn: boolean;
    source_message_ids: string[];
    initiated_by_user_id: string | null;
  };
  agent_turn_started: TurnAnalyticsProperties & {
    trigger_types: InboxSource[];
    device_id: string;
    automatic: boolean;
    queue_wait_ms: number | null;
  };
  agent_turn_finished: TurnAnalyticsProperties & {
    /** Server-observed outputs across all attempts. Use the latest snapshot per turn. */
    turn_messages: number;
    turn_records: number;
    turn_owner_requests: number;
    needs_owner_attention: boolean;
    status: TurnStatus;
    outcome: TurnOutcome | null;
    duration_ms: number | null;
    attention_reason: TurnAttentionReason | null;
    interruption: TurnInterruption | null;
  };
  agent_usage_recorded: TurnAnalyticsProperties & {
    /** Cumulative budget charges, including earlier turns and retries in this goal. */
    goal_turn_id: string;
    goal_tool_calls: number;
    total_tokens: number | null;
    input_tokens: number | null;
    output_tokens: number | null;
    cached_input_tokens: number | null;
    cached_write_tokens: number | null;
    reasoning_tokens: number | null;
    model_usage: NonNullable<Usage["modelUsage"]> | null;
    usage_source: HarnessKind;
    usage_complete: boolean;
  };
}

/** Organization/provider usage from infrastructure jobs, not actions attributed to a user. */
interface MeetingUsageWindow {
  report_id: string;
  usage_start: string;
  /** Exclusive UTC end of the measured window. */
  usage_end: string;
  usage_source: "cloudflare";
  is_estimated: true;
}

export interface InfrastructureAnalyticsEventProperties {
  meeting_usage_recorded: MeetingUsageWindow & {
    organization_id: string;
    service: MeetingMediaService;
    egress_bytes: number;
    ingress_bytes: number;
    audio_egress_bytes: number | null;
    video_egress_bytes: number | null;
    other_egress_bytes: number | null;
    estimated_cost_usd_before_allowance: number;
    rate_usd_per_gb: number;
  };
  meeting_usage_reported: MeetingUsageWindow & {
    cloudflare_account_id: string;
    cloudflare_app_id: string;
    cloudflare_turn_key_id: string | null;
    sfu_total_egress_bytes: number;
    turn_total_egress_bytes: number | null;
    unmapped_sfu_egress_bytes: number;
    sfu_reconciliation_gap_bytes: number;
    turn_reconciliation_gap_bytes: number | null;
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
