import { createContext } from "react";

/** The workspace held open by the meeting window, including its pre-join screen. */
export const MeetingOrganizationContext = createContext<string | undefined>(undefined);
