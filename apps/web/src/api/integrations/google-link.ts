import { api, jsonRequest } from "../client";

export const createGoogleLinkTicket = jsonRequest(api.integrations.google["link-tickets"].$post);

export const createBrowserGoogleLinkTicket = jsonRequest(
  api.integrations.google["browser-link-tickets"].$post,
);
