import { type ApiInput, readResult } from "@substrate/contracts/http-result";
import type {
  meetingTargetInput,
  meetingParticipantInput,
  meetingHeartbeatInput,
  meetingEndInput,
  meetingRemoveInput,
  meetingPublishInput,
  meetingSubscribeInput,
  meetingQualityInput,
  meetingRenegotiateInput,
  meetingCloseInput,
} from "@substrate/contracts/meetings";

import { api } from "@/api/client";
import type { z } from "zod";

export const getMeeting = ({ data, signal }: ApiInput<z.input<typeof meetingTargetInput>>) =>
  readResult(api.meetings.snapshot.$get({ query: data }, { init: { signal } }));
export const enableMeetingChannel = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingTargetInput>>) =>
  readResult(api.meetings.channels.enable.$post({ json: data }, { init: { signal } }));
export const getMeetingIceServers = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingParticipantInput>>) =>
  readResult(api.meetings.ice.$post({ json: data }, { init: { signal } }));
export const joinMeeting = ({ data, signal }: ApiInput<z.input<typeof meetingTargetInput>>) =>
  readResult(api.meetings.join.$post({ json: data }, { init: { signal } }));
export const heartbeatMeeting = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingHeartbeatInput>>) =>
  readResult(api.meetings.heartbeat.$post({ json: data }, { init: { signal } }));
export const leaveMeeting = ({ data, signal }: ApiInput<z.input<typeof meetingParticipantInput>>) =>
  readResult(api.meetings.leave.$post({ json: data }, { init: { signal } }));
export const endMeeting = ({ data, signal }: ApiInput<z.input<typeof meetingEndInput>>) =>
  readResult(api.meetings.end.$post({ json: data }, { init: { signal } }));
export const removeMeetingParticipant = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingRemoveInput>>) =>
  readResult(api.meetings.remove.$post({ json: data }, { init: { signal } }));
export const publishMeetingTracks = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingPublishInput>>) =>
  readResult(api.meetings.publish.$post({ json: data }, { init: { signal } }));
export const subscribeMeetingTracks = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingSubscribeInput>>) =>
  readResult(api.meetings.subscribe.$post({ json: data }, { init: { signal } }));
export const renegotiateMeeting = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingRenegotiateInput>>) =>
  readResult(api.meetings.renegotiate.$post({ json: data }, { init: { signal } }));
export const setMeetingQuality = ({
  data,
  signal,
}: ApiInput<z.input<typeof meetingQualityInput>>) =>
  readResult(api.meetings.quality.$post({ json: data }, { init: { signal } }));
export const closeMeetingTracks = ({ data, signal }: ApiInput<z.input<typeof meetingCloseInput>>) =>
  readResult(api.meetings.close.$post({ json: data }, { init: { signal } }));
