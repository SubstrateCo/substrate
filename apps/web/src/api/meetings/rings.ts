import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type {
  meetingRingCreateInput,
  meetingCallInput,
  meetingRingCancelInput,
  meetingRingRespondInput,
} from "@substrate/contracts/meetings";
import type { workspaceInput } from "@substrate/contracts/workspace";

import { api } from "@/api/client";
import type { z } from "zod";

export const createMeetingRing = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingRingCreateInput>>) =>
  readResult(api.meetings.rings.create.$post({ json: data }, { init: { signal } }));
export const meetingRingInbox = ({ data, signal }: ApiInput<z.input<typeof workspaceInput>>) =>
  readResult(api.meetings.rings.inbox.$get({ query: data }, { init: { signal } }));
export const listMeetingRings = ({ data, signal }: ApiInput<z.input<typeof meetingCallInput>>) =>
  readResult(api.meetings.rings.list.$get({ query: data }, { init: { signal } }));
export const cancelMeetingRing = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingRingCancelInput>>) =>
  readResult(api.meetings.rings.cancel.$post({ json: data }, { init: { signal } }));
export const respondMeetingRing = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingRingRespondInput>>) =>
  readResult(api.meetings.rings.respond.$post({ json: data }, { init: { signal } }));
