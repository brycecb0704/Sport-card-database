import { resolveParallel, resolveImageVariation, readSerial } from "./parallel-identity.ts";
function equal(actual: unknown, expected: unknown) {
  if (actual !== expected) throw Error("Expected "+expected+", got "+actual);
}
Deno.test("Chrome shine and serial stamps do not identify parallels", () => {
  equal(resolveParallel("Refractor","uncertain","Chrome shines"),"Unknown");
  equal(resolveParallel("Gold","distinctive_pattern","Rainbow glare"),"Unknown");
  equal(resolveParallel("Gold","numbered","12/50"),"Unknown");
  equal(resolveParallel("Refractor","base_design","Standard base design"),"Unknown");
  equal(resolveParallel("Base","base_design","Standard base design"),"Base");
});
Deno.test("Specific evidence distinguishes named parallels", () => {
  equal(resolveParallel("Refractor","printed_name","Refractor on back"),"Refractor");
  equal(resolveParallel("Gold Refractor","distinctive_pattern","Gold diffraction pattern distinct from base"),"Gold Refractor");
  equal(resolveParallel("Blue Wave","distinctive_pattern","Blue wave pattern different from base"),"Blue Wave");
  equal(resolveParallel("Blue Wave","printed_name","Gold Wave printed on back"),"Unknown");
});
Deno.test("Image variations and serial stamps are separate", () => {
  equal(resolveImageVariation(true,"Image Variation","uncertain","Maybe different"),"");
  equal(resolveImageVariation(true,"Image Variation - batting pose","image_comparison","Different pose compared to base photo"),"Image Variation - batting pose");
  equal(readSerial("12/99").run,99);
  equal(readSerial("/99").run,99);
  equal(readSerial("254").run,null);
  equal(readSerial("100/99").run,null);
});
