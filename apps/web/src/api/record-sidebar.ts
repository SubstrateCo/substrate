import { api, get, mutation } from "@/api/client";

export const loadRecordSidebar = get(api["record-sidebar"].$get);
export const changeRecordSidebar = mutation(api["record-sidebar"].$post);
