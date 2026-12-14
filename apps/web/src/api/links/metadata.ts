import { api, jsonRequest } from "../client";

export const getLinkTitles = jsonRequest(api.links.metadata.$post);
