import { api, get, jsonRequest } from "@/api/client";

export const createMeetingRing = jsonRequest(api.meetings.rings.create.$post);
export const meetingRingInbox = get(api.meetings.rings.inbox.$get);
export const listMeetingRings = get(api.meetings.rings.list.$get);
export const cancelMeetingRing = jsonRequest(api.meetings.rings.cancel.$post);
export const respondMeetingRing = jsonRequest(api.meetings.rings.respond.$post);
