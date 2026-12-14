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
