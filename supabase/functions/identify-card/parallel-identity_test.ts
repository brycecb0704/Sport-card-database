import { resolveParallel } from "./parallel-identity.ts";
function equal(actual: string, expected: string) {
  if (actual !== expected) throw new Error("Expected " + expected + ", got " + actual);
}
Deno.test("Chrome shine does not prove a refractor", () => {
  equal(resolveParallel("Refractor", "uncertain", "Chrome shines"), "Unknown");
  equal(resolveParallel("Refractor", "distinctive_pattern", "Rainbow glare"), "Unknown");
  equal(resolveParallel("Refractor", "base_design", "Standard base design"), "Base");
});
Deno.test("Supported parallels remain available", () => {
  equal(resolveParallel("Refractor", "printed_name", "Refractor on back"), "Refractor");
  equal(resolveParallel("Gold Refractor", "distinctive_pattern", "Gold diffraction pattern distinct from base"), "Gold Refractor");
  equal(resolveParallel("Base", "base_design", "Base design"), "Base");
});
