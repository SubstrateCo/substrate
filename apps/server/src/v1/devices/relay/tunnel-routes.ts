import type { DeviceService } from "../service";
import { tunnelUpgrade } from "./http";
import { Hono } from "hono";

export function createDeviceTunnelRoutes(service: DeviceService) {
  return new Hono().get("/devices/me/tunnel", tunnelUpgrade(service));
}
