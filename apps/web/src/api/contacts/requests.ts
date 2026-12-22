import type { ContactTimelineMode } from "@substrate/contracts/contacts/records";
import { type ApiInput, readResult } from "@substrate/contracts/http-result";

import { api, get, jsonRequest } from "../client";
import type { RecordListInput } from "../records/input";

export const listContacts = ({ data, signal }: ApiInput<RecordListInput>) =>
  readResult(api.contacts.$get({ query: { ...data, limit: "100" } }, { init: { signal } }));
export const getContact = get(api.contacts.record.$get);
export const mutateContact = jsonRequest(api.contacts.mutations.$post);
export const listCompanies = ({ data, signal }: ApiInput<RecordListInput>) =>
  readResult(
    api.contacts.companies.$get({ query: { ...data, limit: "100" } }, { init: { signal } }),
  );
export const getCompany = get(api.contacts.company.$get);
export const mutateCompany = jsonRequest(api.contacts.companies.mutations.$post);
export const getFollowUps = get(api.contacts["follow-ups"].$get);
export const createFollowUp = jsonRequest(api.contacts["follow-ups"].$post);
export const getContactTimeline = ({
  data,
  signal,
}: ApiInput<{
  organizationId: string;
  entityId: string;
  mode: ContactTimelineMode;
  beforeOccurredAt?: string;
  beforeEntityId?: string;
}>) =>
  readResult(api.contacts.timeline.$get({ query: { ...data, limit: "50" } }, { init: { signal } }));
