// A different linked product may reuse the same player, year and card number.
export function unresolvedSetCandidate(setId: unknown, matchingSetIds: Set<string>): boolean {
  return !setId || matchingSetIds.has(String(setId));
}
