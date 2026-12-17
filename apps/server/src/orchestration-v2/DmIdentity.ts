import * as Hash from "effect/Hash";

// Append neither list in place: old threads without a stored name use the same mapping.
const names =
  "Atlas Nova Echo Rune Lyra Sage Orion Vega Ash Juno Sol Zephyr Iris Flint Ember Reed River Willow Jasper Onyx Fox Piper Skye Rowan Cedar Hazel Finn Nico Leo Kai Quinn Phoenix Remy Wren Luna Arlo Silas Luca Ezra Max Mira Milo Cleo Raven Kit Theo June Oscar Ada Axel Stella Freya Ivy Casper Felix Jade Kira Dante Hugo Otto Ari Sasha Zane Violet".split(
    " ",
  );
const surnames =
  "Vale West Stone Hart Frost North Lane Moon Dawn Wood Brook Shore Steel Moss Lake Snow Gray Hill Blake Wells Chase Hale Reed Storm Knight Bell Park Ford Page Wolfe Nash Cross".split(
    " ",
  );

export function dmNameFor(threadId: string) {
  const hash = Hash.string(threadId) >>> 0;
  return (
    names[hash % names.length] + " " + surnames[Math.floor(hash / names.length) % surnames.length]
  );
}
