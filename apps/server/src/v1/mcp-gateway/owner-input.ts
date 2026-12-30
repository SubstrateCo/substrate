import { agentRequestPayload } from "@substrate/contracts/agent-work";
import { managedMcp } from "@substrate/database";
import type { Database } from "@substrate/database/trusted";

import type { Form } from "../../integrations/mcp/elicitation";
import type { CommittedPublisher } from "../../shared/committed";
import type { DeviceScope } from "../../shared/scope/types";
import { ServiceError } from "../../shared/service-result";
import { redactText } from "./redaction";
import type { ElicitResult } from "@modelcontextprotocol/sdk/types.js";
import { Clock, Data, Effect, Schedule } from "effect";

function unsupported(): never {
  throw new ServiceError("FORBIDDEN", "This provider prompt cannot be displayed safely.");
}

// Only present decisions the existing permission card can express in full.
// Never collect free-form credentials, follow URLs, or pick a default.
export function approvalCard(context: string, form?: Form) {
  const schema = form?.requestedSchema;
  const fields = Object.entries(schema?.properties ?? {});
  const [first] = fields;
  if (fields.length > 1 || schema?.required?.some((key) => key !== first?.[0])) unsupported();
  const answers = new Map<string, ElicitResult>([
    ["decline", { action: "decline" }],
    ["cancel", { action: "cancel" }],
  ]);
  const options: { id: string; label: string; style: "neutral" | "deny" }[] = [];
  const add = (label: string, content: Record<string, string | boolean>) => {
    if (!label.trim() || options.some((option) => option.label === label)) unsupported();
    const id = `choice-${options.length}`;
    options.push({ id, label, style: "neutral" });
    answers.set(id, { action: "accept", content });
  };
  const details = [context];
  if (form) details.push("Provider request (untrusted):", form.message);
  if (!first) add(form ? "Accept" : "Approve this write once", {});
  else {
    const [key, field] = first;
    details.push(field.title ?? key, field.description ?? "");
    if (field.enumNames && !field.enum) unsupported();
    if (field.type === "boolean" && !field.enum && !field.oneOf) {
      add("Yes", { [key]: true });
      add("No", { [key]: false });
    } else if (field.type === "string" && field.oneOf && !field.enum) {
      for (const entry of field.oneOf) add(entry.title, { [key]: entry.const });
    } else if (field.type === "string" && field.enum && !field.oneOf) {
      if (field.enumNames && field.enumNames.length !== field.enum.length) unsupported();
      field.enum.forEach((value, index) =>
        add(field.enumNames?.[index] ?? value, { [key]: value }),
      );
    } else unsupported();
  }
  options.push(
    { id: "decline", label: "Decline request", style: "deny" },
    { id: "cancel", label: "Cancel", style: "deny" },
  );
  if (new Set(options.map((option) => option.label)).size !== options.length) unsupported();
  const payload = agentRequestPayload.options[0].safeParse({
    type: "approval",
    title: form ? "Remote tool requests your decision" : "Allow this remote change?",
    detail: details.join("\n"),
    options,
  });
  if (!payload.success) unsupported();
  return { payload: payload.data, answers };
}

class PromptReadError extends Data.TaggedError("PromptReadError")<{ cause: unknown }> {}

export async function requestDecision(
  db: Database,
  scope: DeviceScope,
  publish: CommittedPublisher,
  input: Omit<Parameters<typeof managedMcp.openPrompt>[1], "payload">,
  card: ReturnType<typeof approvalCard>,
  signal: AbortSignal,
  secrets: string[],
) {
  const text = JSON.stringify(card.payload);
  if (redactText(text, secrets) !== text) unsupported();
  const deadline = input.expiresAt.getTime();
  const clock = Effect.runSync(Clock.Clock);
  const remaining = () => deadline - clock.currentTimeMillisUnsafe();
  const expired = new ServiceError("CONFLICT", "The owner request expired.");
  const checkActive = () => {
    signal.throwIfAborted();
    if (remaining() <= 0) throw expired;
  };
  checkActive();
  const opened = await managedMcp.openPrompt(db, { ...input, payload: card.payload });
  const promptId = opened.result;
  const close = async (status: "delivered" | "orphaned" | "expired") =>
    publish(await scope.device.agentWork.closeRequest(promptId, status));
  try {
    await publish(opened);
    checkActive();
    const poll = Effect.tryPromise({
      try: () => managedMcp.promptAnswer(db, { ...input, promptId }),
      catch: (cause) => new PromptReadError({ cause }),
    }).pipe(
      Effect.repeat({ schedule: Schedule.spaced("1 second"), while: (id) => id === null }),
      Effect.timeoutOrElse({ duration: remaining(), orElse: () => Effect.fail(expired) }),
    );
    const id = await Effect.runPromise(poll, { signal });
    checkActive();
    const answer = id === null ? undefined : card.answers.get(id);
    if (!answer || !(await close("delivered")).changed)
      throw new ServiceError("CONFLICT", "The owner request closed.");
    checkActive();
    return answer;
  } catch (error) {
    await close(error === expired || remaining() <= 0 ? "expired" : "orphaned");
    signal.throwIfAborted();
    throw error instanceof PromptReadError ? error.cause : error;
  }
}
