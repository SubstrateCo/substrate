import { sidebarDetails } from "./sidebar-details";
import { expect, test } from "bun:test";

test("a full sidebar reads each placement and partner connection once, including missing placements", () => {
  let placementReads = 0;
  let connectionReads = 0;
  const placements = Array.from({ length: 1_000 }, (_, i) => ({
    get conversationId() {
      placementReads++;
      return String(i);
    },
    sectionId: null,
    sortKey: String(i),
    hidden: i % 2 === 0,
  }));
  const connections = Array.from({ length: 100 }, (_, i) => ({
    get conversationId() {
      connectionReads++;
      return String(i % 50);
    },
    organizationId: `partner-${i}`,
  }));
  const details = sidebarDetails(placements, connections);
  for (let i = 0; i < placements.length; i++) {
    const { placement, connectedIds } = details(String(i));
    expect(placement).toBe(placements[i]);
    expect([...connectedIds]).toEqual(i < 50 ? [`partner-${i}`, `partner-${i + 50}`] : []);
  }
  expect(details("missing")).toEqual({ placement: undefined, connectedIds: new Set() });
  expect([placementReads, connectionReads]).toEqual([placements.length, connections.length]);
});
