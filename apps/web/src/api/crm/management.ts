import { api, get } from "../client";

export const getCrmPeople = get(api.crm.people.$get);

export const getCrmGrants = get(api.crm.grants.$get);
