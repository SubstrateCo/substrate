import { api, jsonRequest } from "../client";

export const searchContext = jsonRequest(api.context.search.$post);
