/** The participants as one short phrase: "Ada", "Ada and Bo", or "Ada, Bo and 3 others". */
export function participantNames(participants: readonly { name: string }[]) {
  const [first, second, ...rest] = participants.map((participant) => participant.name);
  if (!first) return "No contact you can read";
  if (!second) return first;
  if (!rest.length) return `${first} and ${second}`;
  return `${first}, ${second} and ${rest.length} ${rest.length === 1 ? "other" : "others"}`;
}
