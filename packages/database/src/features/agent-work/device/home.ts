import { userAgents } from "../../../core/actors/user-agents.schema";
import { desktopDevices } from "../../../core/devices/schema";
import type { DatabaseExecutor } from "../../../core/executor";
import { eq, sql } from "drizzle-orm";

export function oneTaskAtATime(deviceId: string) {
  return sql<boolean>`(select ${desktopDevices.oneTaskAtATime} from ${desktopDevices}
    where ${desktopDevices.id} = ${deviceId})`;
}

export async function homeDeviceOf(db: DatabaseExecutor, userAgentId: string) {
  const [agent] = await db
    .select({ homeDeviceId: userAgents.homeDeviceId })
    .from(userAgents)
    .where(eq(userAgents.id, userAgentId));
  return agent?.homeDeviceId ?? null;
}
