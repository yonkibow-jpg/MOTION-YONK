import assert from "node:assert/strict";
import { pickFrameReferenceCharacters } from "../src/lib/agents/frameReferences";
import type { SharedStoryBible } from "../src/lib/agents/types";

const TWO_CHAR_BIBLE: Pick<SharedStoryBible, "characters"> = {
  characters: [
    {
      id: "char-raka",
      name: "Raka",
      face: "Wajah barista muda ramah",
      hair: "Rambut hitam pendek rapi",
      age: "25 tahun",
      outfit: "Celemek cokelat di atas kaos putih",
      signatureColors: "cokelat, putih, hitam",
    },
    {
      id: "char-kucing",
      name: "Kopi",
      face: "Wajah anak kucing mungil bermata bulat",
      hair: "Bulu hitam pendek halus",
      age: "Anak kucing",
      outfit: "Kalung merah kecil",
      signatureColors: "hitam, merah",
    },
  ],
};

function main() {
  // 1. Lamp-only scene picks NO characters and NO previous frame
  const lampOnly = pickFrameReferenceCharacters(
    TWO_CHAR_BIBLE,
    "Sebuah lampu meja hangat menyala lembut di sudut kafe kayu yang sepi."
  );
  assert.deepEqual(lampOnly, {
    characterNames: [],
    includePreviousFrame: false,
  });

  // 2. Scene mentioning only Raka picks only Raka + previous frame
  const rakaOnly = pickFrameReferenceCharacters(
    TWO_CHAR_BIBLE,
    "Raka menuangkan susu panas perlahan ke dalam cangkir keramik putih."
  );
  assert.deepEqual(rakaOnly, {
    characterNames: ["Raka"],
    includePreviousFrame: true,
  });

  // 3. Scene mentioning animal species ("anak kucing") picks only the kitten + previous frame
  const kittenOnly = pickFrameReferenceCharacters(
    TWO_CHAR_BIBLE,
    "Close-up anak kucing hitam berkalung merah sedang tidur melingkar di atas bantal."
  );
  assert.deepEqual(kittenOnly, {
    characterNames: ["Kopi"],
    includePreviousFrame: true,
  });

  // 4. Scene mentioning both characters picks both + previous frame
  const bothChars = pickFrameReferenceCharacters(
    TWO_CHAR_BIBLE,
    "Raka tersenyum sambil menatap Kopi yang duduk di dekat meja kasir."
  );
  assert.deepEqual(bothChars, {
    characterNames: ["Raka", "Kopi"],
    includePreviousFrame: true,
  });

  // 5. Pronouns with no direct character match keep ALL characters + previous frame
  for (const pronoun of ["dia", "ia", "mereka", "he", "she", "they"]) {
    const res = pickFrameReferenceCharacters(
      TWO_CHAR_BIBLE,
      `Close-up ${pronoun} menatap jendela kafe di pagi berkabut.`
    );
    assert.deepEqual(
      res,
      { characterNames: ["Raka", "Kopi"], includePreviousFrame: true },
      `Pronoun "${pronoun}" should keep all characters`
    );
  }

  // 6. Words merely containing pronoun substrings must NOT match as pronouns
  const falsePositiveScene =
    "Suasana siang dengan hiasan lampu kaca, meja kayu, dan media papan menu saat kamera merekam sheen cahaya.";
  const falsePositive = pickFrameReferenceCharacters(TWO_CHAR_BIBLE, falsePositiveScene);
  assert.deepEqual(falsePositive, {
    characterNames: [],
    includePreviousFrame: false,
  });

  // 7. Empty scene text picks no characters and no previous frame
  const emptyScene = pickFrameReferenceCharacters(TWO_CHAR_BIBLE, "   ");
  assert.deepEqual(emptyScene, {
    characterNames: [],
    includePreviousFrame: false,
  });

  console.log("FRAME_REFERENCES_TESTS_PASSED");
  console.log(`  lampOnly = ${JSON.stringify(lampOnly)}`);
  console.log(`  rakaOnly = ${JSON.stringify(rakaOnly)}`);
  console.log(`  kittenOnly = ${JSON.stringify(kittenOnly)}`);
  console.log(`  bothChars = ${JSON.stringify(bothChars)}`);
  console.log(`  falsePositive = ${JSON.stringify(falsePositive)}`);
}

main();
