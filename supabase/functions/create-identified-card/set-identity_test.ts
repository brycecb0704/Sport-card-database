import { unresolvedSetCandidate } from "./set-identity.ts";
Deno.test("Only same-set or unlinked candidates block a distinct product", () => {
  const sets = new Set(["chrome-platinum"]);
  if (unresolvedSetCandidate("chrome", sets)) throw Error("Different set blocked");
  if (!unresolvedSetCandidate("chrome-platinum", sets)) throw Error("Same set allowed");
  if (!unresolvedSetCandidate(null, sets)) throw Error("Unlinked entry allowed");
  if (unresolvedSetCandidate("chrome", new Set())) throw Error("New set blocked");
});
