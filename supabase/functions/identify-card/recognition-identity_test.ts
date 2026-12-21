import { confirmedAutograph } from "./recognition-identity.ts";
function assert(value: boolean) { if (!value) throw new Error("Assertion failed"); }
Deno.test("Printed signatures never count as certified autographs", () => {
  assert(!confirmedAutograph(true, "facsimile", ""));
  assert(!confirmedAutograph(true, "uncertain", "Nick Kurtz"));
  assert(!confirmedAutograph(true, "certified_on_card", "printed signature"));
  assert(!confirmedAutograph(true, "certified_on_card", "Nick Kurtz"));
});
Deno.test("Explicit manufacturer certification is required", () => {
  assert(confirmedAutograph(true, "certified_on_card", "Topps Certified Autograph Issue"));
  assert(confirmedAutograph(true, "certified_sticker", "This autograph is guaranteed by the manufacturer"));
  assert(!confirmedAutograph(false, "certified_on_card", "Certified Autograph Issue"));
});
