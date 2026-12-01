/**
 * The QR encoder, checked module-for-module against a reference implementation.
 *
 * `__fixtures__/qr-reference.json` was produced by the Python `qrcode` package
 * (the same library `qrencode` and most tooling follow): for each case it holds
 * the symbol version and every module of the final matrix, after encoding,
 * error-correction interleaving, format/version bits and mask selection. Comparing
 * every module means a bug anywhere in that chain fails here — not just "it looks
 * like a QR code", which a decoder round-trip can pass through a different mask.
 *
 * The cases cover versions 1, 3, 7 and 10: a single-block symbol, the portal's URL,
 * a symbol carrying version information, and one with mixed-size data blocks.
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { qrCode, versionFor } from "./qr";

interface ReferenceCase {
  name: string;
  text: string;
  version: number;
  size: number;
  rows: string[];
}

const reference: ReferenceCase[] = JSON.parse(
  readFileSync(new URL("./__fixtures__/qr-reference.json", import.meta.url), "utf8"),
);

const asRows = (matrix: readonly boolean[][]): string[] =>
  matrix.map((row) => row.map((cell) => (cell ? "1" : "0")).join(""));

describe("QR encoder against the reference", () => {
  for (const testCase of reference) {
    it(`${testCase.name} matches module-for-module (version ${testCase.version})`, () => {
      const symbol = qrCode(testCase.text);
      assert.equal(symbol.version, testCase.version, "version");
      assert.equal(symbol.size, testCase.size, "size");

      const actual = asRows(symbol.matrix);
      const differences: string[] = [];
      for (let row = 0; row < testCase.size; row += 1) {
        if (actual[row] !== testCase.rows[row]) {
          differences.push(`row ${row}: expected ${testCase.rows[row]} got ${actual[row]}`);
        }
      }
      assert.equal(
        differences.length,
        0,
        `${differences.length} row(s) differ, first:\n${differences[0] ?? ""}`,
      );
    });
  }

  it("always chooses the smallest version that fits", () => {
    // Byte mode at level M: version 1 holds 14 bytes, version 2 holds 26, and so on.
    assert.equal(versionFor(1), 1);
    assert.equal(versionFor(14), 1);
    assert.equal(versionFor(15), 2);
    assert.equal(versionFor(26), 2);
    assert.equal(versionFor(27), 3);
  });

  it("refuses a payload it cannot encode at all", () => {
    assert.throws(() => versionFor(10_000), RangeError);
  });

  it("produces a square matrix of the expected module count", () => {
    for (const testCase of reference) {
      const symbol = qrCode(testCase.text);
      assert.equal(symbol.matrix.length, symbol.size);
      for (const row of symbol.matrix) assert.equal(row.length, symbol.size);
    }
  });

  it("is deterministic", () => {
    const once = asRows(qrCode("https://portal-pwa.onrender.com/").matrix);
    const twice = asRows(qrCode("https://portal-pwa.onrender.com/").matrix);
    assert.deepEqual(once, twice);
  });
});
