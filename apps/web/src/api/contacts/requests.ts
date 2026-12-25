import { api, get, jsonRequest } from "../client";

export const listContacts = get(api.contacts.$get);
export const createContactFromMessage = jsonRequest(api.contacts["from-message"].$post);
export const getContact = get(api.contacts.record.$get);
export const mutateContact = jsonRequest(api.contacts.mutations.$post);
export const listCompanies = get(api.contacts.companies.$get);
export const getCompany = get(api.contacts.company.$get);
export const mutateCompany = jsonRequest(api.contacts.companies.mutations.$post);
export const getFollowUps = get(api.contacts["follow-ups"].$get);
export const createFollowUp = jsonRequest(api.contacts["follow-ups"].$post);
export const getContactTimeline = get(api.contacts.timeline.$get);
