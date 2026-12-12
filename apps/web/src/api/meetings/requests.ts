import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type { meetingParticipantInput } from "@substrate/contracts/meetings";

import { api, get, jsonRequest } from "@/api/client";
import type { z } from "zod";

export const getMeeting = get(api.meetings.snapshot.$get);
export const getCallSummaries = get(api.meetings.summaries.$get);
export const getMeetingIceServers = jsonRequest(api.meetings.ice.$post);
export const joinMeeting = jsonRequest(api.meetings.join.$post);
export const extendMeeting = jsonRequest(api.meetings.extend.$post);
export const heartbeatMeeting = jsonRequest(api.meetings.heartbeat.$post);
// Leaving closes the meeting window, so the request must outlive the page.
export const leaveMeeting = ({ data, signal }: ApiInput<z.input<typeof meetingParticipantInput>>) =>
  readResult(api.meetings.leave.$post({ json: data }, { init: { signal, keepalive: true } }));
export const endMeeting = jsonRequest(api.meetings.end.$post);
export const removeMeetingParticipant = jsonRequest(api.meetings.remove.$post);
