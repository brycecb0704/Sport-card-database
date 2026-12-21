import { confirmedAutograph, resolveEdition, resolveDesign, confirmedShortPrint } from "./recognition-identity.ts";
function assert(value: boolean) { if (!value) throw new Error("Assertion failed"); }
Deno.test("Printed signatures are not autographs", () => {
  assert(!confirmedAutograph(true,"facsimile","Printed signature"));
  assert(!confirmedAutograph(true,"certified_on_card","Nick Kurtz"));
  assert(confirmedAutograph(true,"certified_on_card","Topps Certified Autograph Issue"));
  assert(confirmedAutograph(true,"certified_sticker","This autograph is guaranteed by the manufacturer"));
});
Deno.test("Aftermarket authentication is distinct from manufacturer certification", () => {
  assert(confirmedAutograph(true,"authenticated_aftermarket","JSA authenticated autograph"));
  assert(!confirmedAutograph(true,"authenticated_aftermarket","Signed in person"));
  assert(!confirmedAutograph(true,"authenticated_aftermarket","PSA/DNA card grade"));
});
Deno.test("Reprint and design require specific evidence", () => {
  assert(resolveEdition(true,"1987 design","Reprint of 1987 design")==="Reprint - 1987 design");
  assert(resolveEdition(true,"1987 design","Retro border")==="");
  assert(resolveEdition(true,"","Facsimile signature")==="");
  assert(resolveDesign(true,"Borderless","printed_name","Borderless")==="Design - Borderless");
  assert(resolveDesign(true,"Borderless","design_comparison","Borderless design different from base")==="Design - Borderless");
  assert(resolveDesign(true,"Borderless","uncertain","Maybe borderless")==="");
});
Deno.test("Numbering does not establish short print status", () => {
  assert(!confirmedShortPrint(true,"Numbered /99"));
  assert(confirmedShortPrint(true,"Printed SSP designation"));
});
