/**
 * QR Code generator — byte mode, error-correction level M, versions 1–10.
 *
 * Why hand-written rather than a dependency: this app's whole shell is ~110 KB
 * gzipped and the QR is for one screen, so a 12 KB library to draw one code is a
 * poor trade — and a URL is a single short byte string, which is the case the
 * standard handles most simply. Why level M rather than the maximum: M tolerates
 * ~15 % damage, which is plenty for a phone camera on a screen, and it keeps the
 * symbol at version 3 (29×29) for the portal's URL instead of a denser one.
 *
 * Fidelity is checked against a *reference encoder*, not by eye:
 * `qr.test.ts` compares every module of every symbol here with matrices produced
 * by the Python `qrcode` package (`__fixtures__/qr-reference.json`), across
 * versions 1–10, so the encoding, the Reed–Solomon blocks, the interleaving, the
 * masking choice and the format/version bits are all verified rather than assumed.
 *
 * The pieces, in the order the standard applies them:
 *
 *   1. data codewords   — mode indicator, character count, bytes, terminator, padding
 *   2. error correction — Reed–Solomon over GF(256), split into the version's blocks
 *   3. interleaving     — data blocks then EC blocks, column by column
 *   4. function patterns— finders, separators, timing, alignment, dark module
 *   5. format/version   — BCH-protected, masked with 0x5412
 *   6. data placement   — the two-column zigzag from the bottom right
 *   7. masking          — all eight candidates, lowest penalty wins
 */

/** Error-correction level bits used in the format information (L=01, M=00, Q=11, H=10). */
const ECC_LEVEL_M = 0b00;

interface BlockSpec {
  /** Codewords in the whole symbol at level M. */
  total: number;
  /** Error-correction codewords per block. */
  ecPerBlock: number;
  /** Groups of blocks: [howMany, dataCodewordsEach]. */
  groups: readonly (readonly [number, number])[];
}

/** ISO/IEC 18004 table 9, level M only, versions 1–10. */
const LEVEL_M: readonly BlockSpec[] = [
  { total: 26, ecPerBlock: 10, groups: [[1, 16]] },
  { total: 44, ecPerBlock: 16, groups: [[1, 28]] },
  { total: 70, ecPerBlock: 26, groups: [[1, 44]] },
  { total: 100, ecPerBlock: 18, groups: [[2, 32]] },
  { total: 134, ecPerBlock: 24, groups: [[2, 43]] },
  { total: 172, ecPerBlock: 16, groups: [[4, 27]] },
  { total: 196, ecPerBlock: 18, groups: [[4, 31]] },
  { total: 242, ecPerBlock: 22, groups: [[2, 38], [2, 39]] },
  { total: 292, ecPerBlock: 22, groups: [[3, 36], [2, 37]] },
  { total: 346, ecPerBlock: 26, groups: [[4, 43], [1, 44]] },
];

/** Alignment-pattern centre coordinates, table E.1 (version 1 has none). */
const ALIGNMENT_CENTRES: readonly (readonly number[])[] = [
  [],
  [6, 18],
  [6, 22],
  [6, 26],
  [6, 30],
  [6, 34],
  [6, 22, 38],
  [6, 24, 42],
  [6, 26, 46],
  [6, 28, 50],
];

// region Reed–Solomon over GF(256), primitive polynomial 0x11D

/** Multiply in GF(256) — Russian peasant, reducing by 0x11D. */
function gfMultiply(a: number, b: number): number {
  let result = 0;
  let x = a;
  let y = b;
  while (y > 0) {
    if (y & 1) result ^= x;
    x <<= 1;
    if (x & 0x100) x ^= 0x11d;
    y >>= 1;
  }
  return result;
}

/** Generator polynomial of degree `degree`, as coefficients high-order first. */
function generatorPolynomial(degree: number): number[] {
  let polynomial = [1];
  for (let i = 0; i < degree; i += 1) {
    // Multiply by (x + α^i).
    const next = new Array<number>(polynomial.length + 1).fill(0);
    const root = alphaPow(i);
    for (let j = 0; j < polynomial.length; j += 1) {
      next[j] = next[j]! ^ polynomial[j]!;
      next[j + 1] = next[j + 1]! ^ gfMultiply(polynomial[j]!, root);
    }
    polynomial = next;
  }
  return polynomial;
}

/** α^exponent in GF(256). */
function alphaPow(exponent: number): number {
  let value = 1;
  for (let i = 0; i < exponent; i += 1) {
    value = gfMultiply(value, 2);
  }
  return value;
}

/** The `ecCount` error-correction codewords for one block of data. */
function reedSolomon(data: readonly number[], ecCount: number): number[] {
  const generator = generatorPolynomial(ecCount);
  const remainder = new Array<number>(ecCount).fill(0);
  for (const byte of data) {
    const factor = byte ^ remainder[0]!;
    remainder.shift();
    remainder.push(0);
    for (let i = 0; i < ecCount; i += 1) {
      remainder[i] = remainder[i]! ^ gfMultiply(generator[i + 1]!, factor);
    }
  }
  return remainder;
}

// endregion

/** The smallest version (1-based) whose level-M capacity fits `byteLength`. */
export function versionFor(byteLength: number): number {
  for (let version = 1; version <= LEVEL_M.length; version += 1) {
    const spec = LEVEL_M[version - 1]!;
    const dataCodewords = spec.groups.reduce((sum, [count, codewords]) => sum + count * codewords, 0);
    // Byte mode: 4-bit mode indicator + count field (8 bits below version 10) + data.
    const headerBits = 4 + (version < 10 ? 8 : 16);
    if (headerBits + byteLength * 8 <= dataCodewords * 8) return version;
  }
  throw new RangeError(`too long for a version-10 QR at level M: ${byteLength} bytes`);
}

function dataCodewordCount(version: number): number {
  const spec = LEVEL_M[version - 1]!;
  return spec.groups.reduce((sum, [count, codewords]) => sum + count * codewords, 0);
}

/**
 * Mode indicator, character count, payload, terminator, padding — as codewords.
 *
 * The bit-level part is short enough to keep explicit: 4 bits of mode, 8 or 16 of
 * count, then the bytes; the terminator is up to four zero bits, and the remainder
 * is filled with `0xEC` and `0x11` alternately.
 */
function encodeData(bytes: readonly number[], version: number): number[] {
  const bits: number[] = [];
  const push = (value: number, length: number): void => {
    for (let i = length - 1; i >= 0; i -= 1) bits.push((value >> i) & 1);
  };

  push(0b0100, 4); // byte mode
  push(bytes.length, version < 10 ? 8 : 16);
  for (const byte of bytes) push(byte, 8);

  const capacityBits = dataCodewordCount(version) * 8;
  for (let i = 0; i < 4 && bits.length < capacityBits; i += 1) bits.push(0);
  while (bits.length % 8 !== 0) bits.push(0);

  const codewords: number[] = [];
  for (let i = 0; i < bits.length; i += 8) {
    let value = 0;
    for (let j = 0; j < 8; j += 1) value = (value << 1) | (bits[i + j] ?? 0);
    codewords.push(value);
  }

  for (let pad = 0xec; codewords.length < dataCodewordCount(version); pad = pad === 0xec ? 0x11 : 0xec) {
    codewords.push(pad);
  }
  return codewords;
}

/** Split the data codewords into the version's blocks and append their EC codewords. */
function withErrorCorrection(dataCodewords: readonly number[], version: number): number[] {
  const spec = LEVEL_M[version - 1]!;
  const blocks: number[][] = [];
  let offset = 0;
  for (const [count, codewords] of spec.groups) {
    for (let i = 0; i < count; i += 1) {
      blocks.push(dataCodewords.slice(offset, offset + codewords));
      offset += codewords;
    }
  }
  const ecBlocks = blocks.map((block) => reedSolomon(block, spec.ecPerBlock));

  // Interleave: one codeword from each data block in turn, then the same for EC.
  const interleaved: number[] = [];
  const longestData = Math.max(...blocks.map((block) => block.length));
  for (let i = 0; i < longestData; i += 1) {
    for (const block of blocks) if (i < block.length) interleaved.push(block[i]!);
  }
  for (let i = 0; i < spec.ecPerBlock; i += 1) {
    for (const block of ecBlocks) interleaved.push(block[i]!);
  }
  return interleaved;
}

// region Function patterns

/**
 * BCH(15,5) format information for level M and `mask`, XOR-masked with 0x5412.
 *
 * Returned as the 15-bit *integer*: the standard places bit 0 first, so keeping
 * the value (rather than an MSB-first array) is what stops the placement below
 * from being accidentally reversed.
 */
function formatValue(mask: number): number {
  const data = (ECC_LEVEL_M << 3) | mask;
  let remainder = data << 10;
  for (let i = 4; i >= 0; i -= 1) {
    if ((remainder >> (10 + i)) & 1) remainder ^= 0x537 << i;
  }
  return ((data << 10) | remainder) ^ 0x5412;
}

/** BCH(18,6) version information, for versions 7 and up. */
function versionValue(version: number): number {
  let remainder = version << 12;
  for (let i = 5; i >= 0; i -= 1) {
    if ((remainder >> (12 + i)) & 1) remainder ^= 0x1f25 << i;
  }
  return (version << 12) | remainder;
}

type Grid = (boolean | null)[][];

function placeFunctionPatterns(grid: Grid, version: number): void {
  const size = grid.length;
  const dark = (row: number, column: number): void => {
    if (row < 0 || column < 0 || row >= size || column >= size) return;
    grid[row]![column] = true;
  };
  const light = (row: number, column: number): void => {
    if (row < 0 || column < 0 || row >= size || column >= size) return;
    grid[row]![column] = false;
  };

  // Finder patterns with their separators, in three corners.
  for (const [row, column] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ] as const) {
    for (let dy = -1; dy <= 7; dy += 1) {
      for (let dx = -1; dx <= 7; dx += 1) {
        const inner = dy >= 0 && dy <= 6 && dx >= 0 && dx <= 6;
        const ring = inner && (dy === 0 || dy === 6 || dx === 0 || dx === 6);
        const core = inner && dy >= 2 && dy <= 4 && dx >= 2 && dx <= 4;
        if (ring || core) dark(row + dy, column + dx);
        else light(row + dy, column + dx);
      }
    }
  }

  // Timing patterns along row and column 6.
  for (let i = 8; i < size - 8; i += 1) {
    if (i % 2 === 0) {
      dark(6, i);
      dark(i, 6);
    } else {
      light(6, i);
      light(i, 6);
    }
  }

  // Alignment patterns, skipping the three that would overlap finders.
  const centres = ALIGNMENT_CENTRES[version - 1]!;
  for (const row of centres) {
    for (const column of centres) {
      const overlapsFinder =
        (row === 6 && column === 6) ||
        (row === 6 && column === size - 7) ||
        (row === size - 7 && column === 6);
      if (overlapsFinder) continue;
      for (let dy = -2; dy <= 2; dy += 1) {
        for (let dx = -2; dx <= 2; dx += 1) {
          const ring = Math.max(Math.abs(dy), Math.abs(dx));
          if (ring === 1) light(row + dy, column + dx);
          else dark(row + dy, column + dx);
        }
      }
    }
  }

  // The always-dark module is written with the format information, not here: the
  // mask is chosen by scoring the symbol with the format area blank, and the
  // reference encoder scores with this module light too. One module is enough to
  // change which mask wins.

  // Reserve the format areas so data placement skips them.
  for (let i = 0; i < 9; i += 1) {
    if (grid[8]![i] === null) grid[8]![i] = false;
    if (grid[i]![8] === null) grid[i]![8] = false;
  }
  for (let i = 0; i < 8; i += 1) {
    if (grid[8]![size - 1 - i] === null) grid[8]![size - 1 - i] = false;
    if (grid[size - 1 - i]![8] === null) grid[size - 1 - i]![8] = false;
  }

  // Reserve the version-info areas (filled in later) for versions 7+.
  if (version >= 7) {
    for (let i = 0; i < 6; i += 1) {
      for (let j = 0; j < 3; j += 1) {
        if (grid[size - 11 + j]![i] === null) grid[size - 11 + j]![i] = false;
        if (grid[i]![size - 11 + j] === null) grid[i]![size - 11 + j] = false;
      }
    }
  }
}

/**
 * Write the format information: bit 0 first, in the order the standard lays out.
 *
 * Two copies, one around the top-left finder and one split between the bottom-left
 * and top-right, so a symbol still reads with a damaged corner. The layout is easy
 * to get subtly wrong (it skips the timing row and column), which is why the tests
 * compare every module with a reference encoder rather than checking that it scans.
 */
function writeFormatBits(grid: Grid, mask: number): void {
  const size = grid.length;
  const bits = formatValue(mask);
  const bit = (i: number): boolean => ((bits >> i) & 1) === 1;

  // Vertical copy, in column 8.
  for (let i = 0; i < 15; i += 1) {
    const row = i < 6 ? i : i < 8 ? i + 1 : size - 15 + i;
    grid[row]![8] = bit(i);
  }

  // Horizontal copy, in row 8.
  for (let i = 0; i < 15; i += 1) {
    const column = i < 8 ? size - i - 1 : i < 9 ? 7 : 15 - i - 1;
    grid[8]![column] = bit(i);
  }

  // The module that is always dark, just above the bottom-left format copy.
  grid[size - 8]![8] = true;
}

function writeVersionBits(grid: Grid, version: number): void {
  if (version < 7) return;
  const size = grid.length;
  const bits = versionValue(version);
  const bit = (i: number): boolean => ((bits >> i) & 1) === 1;
  for (let i = 0; i < 18; i += 1) {
    // Bottom-left block, then top-right block; both read bit 0 first.
    grid[Math.floor(i / 3)]![(i % 3) + size - 11] = bit(i);
    grid[(i % 3) + size - 11]![Math.floor(i / 3)] = bit(i);
  }
}

// endregion

/** The zigzag: two columns at a time, right to left, upwards then downwards. */
function placeData(grid: Grid, codewords: readonly number[]): void {
  const size = grid.length;
  const bits: number[] = [];
  for (const codeword of codewords) {
    for (let i = 7; i >= 0; i -= 1) bits.push((codeword >> i) & 1);
  }

  let bitIndex = 0;
  let upward = true;
  for (let right = size - 1; right >= 1; right -= 2) {
    // Column 6 is the vertical timing pattern and is skipped entirely.
    if (right === 6) right = 5;
    for (let step = 0; step < size; step += 1) {
      const row = upward ? size - 1 - step : step;
      for (const column of [right, right - 1]) {
        if (grid[row]![column] !== null) continue;
        grid[row]![column] = bitIndex < bits.length ? bits[bitIndex] === 1 : false;
        bitIndex += 1;
      }
    }
    upward = !upward;
  }
}

function maskBit(mask: number, row: number, column: number): boolean {
  switch (mask) {
    case 0:
      return (row + column) % 2 === 0;
    case 1:
      return row % 2 === 0;
    case 2:
      return column % 3 === 0;
    case 3:
      return (row + column) % 3 === 0;
    case 4:
      return (Math.floor(row / 2) + Math.floor(column / 3)) % 2 === 0;
    case 5:
      return ((row * column) % 2) + ((row * column) % 3) === 0;
    case 6:
      return (((row * column) % 2) + ((row * column) % 3)) % 2 === 0;
    default:
      return (((row + column) % 2) + ((row * column) % 3)) % 2 === 0;
  }
}

/** Whether a module belongs to a function pattern (and so is never masked). */
function isFunctionModule(version: number, size: number, row: number, column: number): boolean {
  const inFinder = (top: number, left: number): boolean =>
    row >= top - 1 && row <= top + 7 && column >= left - 1 && column <= left + 7;
  if (inFinder(0, 0) || inFinder(0, size - 7) || inFinder(size - 7, 0)) return true;
  // Timing patterns.
  if (row === 6 || column === 6) return true;
  const centres = ALIGNMENT_CENTRES[version - 1]!;
  for (const centreRow of centres) {
    for (const centreColumn of centres) {
      const overlapsFinder =
        (centreRow === 6 && centreColumn === 6) ||
        (centreRow === 6 && centreColumn === size - 7) ||
        (centreRow === size - 7 && centreColumn === 6);
      if (overlapsFinder) continue;
      if (Math.abs(row - centreRow) <= 2 && Math.abs(column - centreColumn) <= 2) return true;
    }
  }
  // Format information. *Only* the 30 modules the standard reserves — not all of
  // row 8 and column 8, which also carry data between the finders. Masking the
  // data modules there was the bug this check caught: 4-18 modules per symbol
  // came out inverted.
  const inColumnEight = (r: number): boolean =>
    r <= 8 || r === size - 8 || r >= size - 7;
  const inRowEight = (c: number): boolean => c <= 8 || c >= size - 8;
  if (column === 8 && inColumnEight(row)) return true;
  if (row === 8 && inRowEight(column)) return true;
  // Version information: two 3x6 blocks, for versions 7 and up.
  if (version >= 7) {
    if (row < 6 && column >= size - 11 && column <= size - 9) return true;
    if (column < 6 && row >= size - 11 && row <= size - 9) return true;
  }
  return false;
}

function applyMask(grid: Grid, version: number, mask: number): boolean[][] {
  const size = grid.length;
  return grid.map((row, rowIndex) =>
    row.map((cell, columnIndex) => {
      const value = cell === true;
      if (isFunctionModule(version, size, rowIndex, columnIndex)) return value;
      return maskBit(mask, rowIndex, columnIndex) ? !value : value;
    }),
  );
}

/**
 * Penalty score (the four rules), lower is better.
 *
 * Implemented to match the reference encoder the tests compare against, module for
 * module — the mask is recorded in the format information, so *any* of the eight is
 * decodable; matching makes the whole symbol comparable instead of only the data.
 * The rules are the standard's:
 *
 *   1. runs of five or more like modules: `length - 2`
 *   2. every 2x2 block of one colour: 3 (counted without double-counting overlaps)
 *   3. the 1:1:3:1:1 finder-like pattern with four light modules beside it: 40
 *   4. departure from a 50/50 balance: 10 per 5 %
 */
export function penalty(matrix: readonly boolean[][]): number {
  const size = matrix.length;
  let score = 0;

  // Rule 1.
  const runs = new Map<number, number>();
  const bump = (length: number): void => {
    if (length >= 5) runs.set(length, (runs.get(length) ?? 0) + 1);
  };
  for (let i = 0; i < size; i += 1) {
    let run = 1;
    let previous = matrix[i]![0];
    for (let j = 1; j < size; j += 1) {
      if (matrix[i]![j] === previous) run += 1;
      else {
        bump(run);
        run = 1;
        previous = matrix[i]![j];
      }
    }
    bump(run);
  }
  for (let i = 0; i < size; i += 1) {
    let run = 1;
    let previous = matrix[0]![i];
    for (let j = 1; j < size; j += 1) {
      if (matrix[j]![i] === previous) run += 1;
      else {
        bump(run);
        run = 1;
        previous = matrix[j]![i];
      }
    }
    bump(run);
  }
  for (const [length, count] of runs) score += count * (length - 2);

  // Rule 2.
  for (let row = 0; row < size - 1; row += 1) {
    const thisRow = matrix[row]!;
    const nextRow = matrix[row + 1]!;
    for (let column = 0; column < size - 1; column += 1) {
      const topRight = thisRow[column + 1];
      if (topRight !== nextRow[column + 1]) {
        // Not uniform — and the block to the right cannot be either.
        column += 1;
      } else if (topRight !== thisRow[column]) {
        continue;
      } else if (topRight !== nextRow[column]) {
        continue;
      } else {
        score += 3;
      }
    }
  }

  // Rule 3: an eleven-module window holding 10111010000 or 00001011101.
  const matchesAt = (at: (offset: number) => boolean): boolean =>
    !at(1) &&
    at(4) &&
    !at(5) &&
    at(6) &&
    !at(9) &&
    ((at(0) && at(2) && at(3) && !at(7) && !at(8) && !at(10)) ||
      (!at(0) && !at(2) && !at(3) && at(7) && at(8) && at(10)));
  for (let i = 0; i < size; i += 1) {
    for (let j = 0; j + 10 < size; j += 1) {
      const row = matrix[i]!;
      const column = (offset: number): boolean => matrix[j + offset]![i]!;
      if (matchesAt((offset) => row[j + offset]!)) score += 40;
      if (matchesAt(column)) score += 40;
    }
  }

  // Rule 4.
  let darkCount = 0;
  for (const row of matrix) for (const value of row) if (value) darkCount += 1;
  score += Math.floor(Math.abs((darkCount * 100) / (size * size) - 50) / 5) * 10;

  return score;
}

export interface QrCode {
  /** `true` is a dark module. Row-major, no quiet zone. */
  matrix: boolean[][];
  /** Modules per side (21, 25, … 57). */
  size: number;
  /** The symbol version, 1–10. */
  version: number;
  mask: number;
}

/**
 * Encode `text` (UTF-8) as a QR symbol at error-correction level M.
 *
 * `options.mask` forces a mask instead of letting the penalty rules choose one; it
 * exists so tests can compare each candidate against a reference encoder, which is
 * how a mistake in either the data path or the mask choice is told apart.
 */
export function qrCode(text: string, options: { mask?: number } = {}): QrCode {
  const bytes = [...new TextEncoder().encode(text)];
  const version = versionFor(bytes.length);
  const size = version * 4 + 17;

  const grid: Grid = Array.from({ length: size }, () => new Array<boolean | null>(size).fill(null));
  placeFunctionPatterns(grid, version);
  placeData(grid, withErrorCorrection(encodeData(bytes, version), version));

  // Score each mask *before* writing the format and version information, with those
  // areas still blank. That is the order the reference encoder scores in, and since
  // the format bits encode the mask itself, scoring the finished symbol would make
  // each candidate's score depend on its own mask — a slight bias towards whichever
  // bit pattern happens to look tidier.
  const candidates = Array.from({ length: 8 }, (_, mask) => {
    const matrix = applyMask(grid, version, mask);
    return { matrix, mask, score: penalty(matrix) };
  });

  const best =
    options.mask !== undefined
      ? candidates[options.mask]
      : candidates.reduce((winner, candidate) => (candidate.score < winner.score ? candidate : winner));
  if (!best) throw new RangeError(`mask out of range: ${options.mask}`);

  writeFormatBits(best.matrix as Grid, best.mask);
  writeVersionBits(best.matrix as Grid, version);
  return { matrix: best.matrix, size, version, mask: best.mask };
}
