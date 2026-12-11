import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type {
  meetingTargetInput,
  meetingJoinInput,
  meetingParticipantInput,
  meetingHeartbeatInput,
  meetingCallInput,
  meetingExtendInput,
} from "@substrate/contracts/meetings";

import { api } from "@/api/client";
import type { z } from "zod";

export const getMeeting = ({ data, signal }: ApiInput<z.input<typeof meetingTargetInput>>) =>
  readResult(api.meetings.snapshot.$get({ query: data }, { init: { signal } }));
export const getMeetingIceServers = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingParticipantInput>>) =>
  readResult(api.meetings.ice.$post({ json: data }, { init: { signal } }));
export const joinMeeting = ({ data, signal }: ApiInput<z.input<typeof meetingJoinInput>>) =>
  readResult(api.meetings.join.$post({ json: data }, { init: { signal } }));
export const extendMeeting = ({ data, signal }: ApiInput<z.input<typeof meetingExtendInput>>) =>
  readResult(api.meetings.extend.$post({ json: data }, { init: { signal } }));
export const heartbeatMeeting = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingHeartbeatInput>>) =>
  readResult(api.meetings.heartbeat.$post({ json: data }, { init: { signal } }));
// Leaving closes the meeting window, so the request must outlive the page.
export const leaveMeeting = ({ data, signal }: ApiInput<z.input<typeof meetingParticipantInput>>) =>
  readResult(api.meetings.leave.$post({ json: data }, { init: { signal, keepalive: true } }));
export const endMeeting = ({ data, signal }: ApiInput<z.input<typeof meetingCallInput>>) =>
  readResult(api.meetings.end.$post({ json: data }, { init: { signal } }));
export const removeMeetingParticipant = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingParticipantInput>>) =>
  readResult(api.meetings.remove.$post({ json: data }, { init: { signal } }));
