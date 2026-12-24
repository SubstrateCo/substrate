import { api, get } from "./client";

export const loadFieldAvailability = get(api.objects["field-availability"].$get);
