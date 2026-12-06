// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206.
// Herbert Kociemba's two-phase algorithm (see solver notes below), run from
// three whole-cube frames and budgeted by search nodes only, so two runs
// agree byte for byte. Node 22, no dependencies, no network, no clock reads.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// Cube model for the 3x3x3: cubie form (corner/edge permutation + orientation),
// the facelet string (Kociemba order, faces U R F D L B), and whole-cube
// rotations by relabelling. Written from the cube's geometry for this entry.

const FACES = 'URFDLB';

/** Corner positions: URF UFL ULB UBR DFR DLF DBL DRB. */
const CORNER_POS = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
/** Edge positions: UR UF UL UB DR DF DL DB FR FL BL BR. */
const EDGE_POS = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** The six quarter-turns as cubie maps: for each destination position, the
 *  source position and the orientation added. Faces U R F D L B. */
const TURN = [
  { // U
    cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // R
    cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2],
    ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // F
    cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0],
    ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  },
  { // D
    cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // L
    cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0],
    ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  },
  { // B
    cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1],
    ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
  },
];

const f = (face: string, n: number) => 9 * FACES.indexOf(face) + n - 1;
/** Facelet indices of each corner's three stickers, in the cubie's own order. */
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
/** Facelet indices of each edge's two stickers, in the cubie's own order. */
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];

/** A cube state: corner permutation/orientation and edge permutation/orientation. */
class Cube {
  cp: Int8Array;
  co: Int8Array;
  ep: Int8Array;
  eo: Int8Array;

  constructor() {
    this.cp = Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7]);
    this.co = new Int8Array(8);
    this.ep = Int8Array.from([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11]);
    this.eo = new Int8Array(12);
  }

  clone(): Cube {
    const c = new Cube();
    c.cp.set(this.cp);
    c.co.set(this.co);
    c.ep.set(this.ep);
    c.eo.set(this.eo);
    return c;
  }

  /** Apply one basic quarter-turn of face `face` (0..5) to this cube. */
  turnFace(face: number): Cube {
    const t = TURN[face];
    const cp = this.cp, co = this.co, ep = this.ep, eo = this.eo;
    const ncp = new Int8Array(8), nco = new Int8Array(8);
    const nep = new Int8Array(12), neo = new Int8Array(12);
    for (let i = 0; i < 8; i++) {
      ncp[i] = cp[t.cp[i]];
      nco[i] = (co[t.cp[i]] + t.co[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      nep[i] = ep[t.ep[i]];
      neo[i] = (eo[t.ep[i]] + t.eo[i]) % 2;
    }
    this.cp = ncp; this.co = nco; this.ep = nep; this.eo = neo;
    return this;
  }

  /** Apply move number m (face*3 + power: 0 quarter, 1 half, 2 counter-quarter). */
  turn(m: number): Cube {
    const face = (m / 3) | 0;
    const times = (m % 3) + 1;
    for (let k = 0; k < times; k++) this.turnFace(face);
    return this;
  }

  apply(moves: readonly number[]): Cube {
    for (const m of moves) this.turn(m);
    return this;
  }

  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }

  /** The 54-letter facelet string (Kociemba order). */
  toFacelets(): string {
    const out = new Array<string>(54);
    for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
    for (let i = 0; i < 8; i++) {
      for (let n = 0; n < 3; n++) {
        out[CORNER_FACELET[i][(n + this.co[i]) % 3]] = CORNER_POS[this.cp[i]][n];
      }
    }
    for (let i = 0; i < 12; i++) {
      for (let n = 0; n < 2; n++) {
        out[EDGE_FACELET[i][(n + this.eo[i]) % 2]] = EDGE_POS[this.ep[i]][n];
      }
    }
    return out.join('');
  }

  /** The cube a facelet string names, or null when it names none. */
  static fromFacelets(s: string): Cube | null {
    if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
    for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
    const c = new Cube();
    const seenC = new Set<number>();
    for (let i = 0; i < 8; i++) {
      let ori = 0;
      while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
      if (ori === 3) return null;
      const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
      const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
      const j = CORNER_POS.findIndex(
        (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
      );
      if (j < 0 || seenC.has(j)) return null;
      seenC.add(j);
      c.cp[i] = j;
      c.co[i] = ori;
    }
    const seenE = new Set<number>();
    for (let i = 0; i < 12; i++) {
      const a = s[EDGE_FACELET[i][0]];
      const b = s[EDGE_FACELET[i][1]];
      let j = EDGE_POS.findIndex((ec) => ec[0] === a && ec[1] === b);
      let o = 0;
      if (j < 0) {
        j = EDGE_POS.findIndex((ec) => ec[0] === b && ec[1] === a);
        o = 1;
      }
      if (j < 0 || seenE.has(j)) return null;
      seenE.add(j);
      c.ep[i] = j;
      c.eo[i] = o;
    }
    if (c.toFacelets() !== s) return null;
    return c;
  }
}

/** The name of move number m: U, U2, U', R, ... */
const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

/** A move string (moves separated by white space) as move numbers, or null. */
function parseMoves(text: string): number[] | null {
  const out: number[] = [];
  for (const tok of text.split(/\s+/)) {
    if (tok === '') continue;
    const m = /^([URFDLB])([2']?)$/.exec(tok);
    if (m === null) return null;
    out.push(FACES.indexOf(m[1]) * 3 + (m[2] === '' ? 0 : m[2] === '2' ? 1 : 2));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Whole-cube rotations, on the facelet string.
//
// A rotation is a 3x3 signed permutation matrix R (det +1) acting on 3D points
// (x right, y up, z toward the F viewer). A facelet is a (position, normal)
// pair; the sticker at (p, n) moves to (R p, R n). After rotating, colours are
// relabelled so the centres read U R F D L B again: the relabel maps each old
// face letter to the face its normal rotates to. Solving the relabelled cube
// and mapping each move letter back through the inverse relabel solves the
// original. (Verified: a solved cube stays solved; solutions map back and
// verify against the kit's checker.)
// ---------------------------------------------------------------------------

const NORMALS: Record<string, [number, number, number]> = {
  U: [0, 1, 0], R: [1, 0, 0], F: [0, 0, 1], D: [0, -1, 0], L: [-1, 0, 0], B: [0, 0, -1],
};
const FACE_OF_NORMAL: Record<string, string> = {};
for (const [f, n] of Object.entries(NORMALS)) FACE_OF_NORMAL[n.join(',')] = f;

/** Facelet index -> 3D position, from the net (rows read as seen from outside). */
function posOf(idx: number): [number, number, number] {
  const face = (idx / 9) | 0, r = ((idx % 9) / 3) | 0, c = idx % 3;
  switch (face) {
    case 0: return [c - 1, 1, r - 1]; // U
    case 1: return [1, 1 - r, 1 - c]; // R
    case 2: return [c - 1, 1 - r, 1]; // F
    case 3: return [c - 1, -1, 1 - r]; // D
    case 4: return [-1, 1 - r, c - 1]; // L
    default: return [1 - c, 1 - r, -1]; // B
  }
}

const IDX_OF: Map<string, number> = new Map();
for (let i = 0; i < 54; i++) {
  const p = posOf(i);
  const n = NORMALS[FACES[(i / 9) | 0]];
  IDX_OF.set(p.join(',') + '|' + n.join(','), i);
}

interface Rotation {
  /** R applied to a 3D vector. */
  apply(p: [number, number, number]): [number, number, number];
  /** R^-1 applied to a 3D vector. */
  inverse(p: [number, number, number]): [number, number, number];
}

const rot = (
  m: (p: [number, number, number]) => [number, number, number],
  inv: (p: [number, number, number]) => [number, number, number],
): Rotation => ({ apply: m, inverse: inv });

/** The three phase-1 axes: UD (identity), FB and RL. */
const AXIS_ROTATIONS: Rotation[] = [
  rot(([x, y, z]) => [x, y, z], ([x, y, z]) => [x, y, z]),
  rot(([x, y, z]) => [x, -z, y], ([x, y, z]) => [x, z, -y]), // U -> F
  rot(([x, y, z]) => [-y, x, z], ([x, y, z]) => [y, -x, z]), // U -> L
];

/**
 * The cube seen from a rotated frame: its relabelled facelet string, and
 * `unmap`, which maps a move letter of the rotated frame back to the original.
 */
function rotateCube(facelets: string, r: Rotation): { facelets: string; unmap: (letter: string) => string } {
  const rotated = new Array<string>(54);
  for (let i = 0; i < 54; i++) {
    const p = posOf(i);
    const n = NORMALS[FACES[(i / 9) | 0]];
    const src = IDX_OF.get(r.inverse(p).join(',') + '|' + r.inverse(n).join(','));
    if (src === undefined) throw new Error('rotation: no source facelet');
    rotated[i] = facelets[src];
  }
  // Colour relabel: old letter L -> the face L's normal rotates to.
  const pi: Record<string, string> = {};
  for (const L of FACES) pi[L] = FACE_OF_NORMAL[r.apply(NORMALS[L]).join(',')];
  const relabelled = rotated.map((ch) => pi[ch]).join('');
  const piInv: Record<string, string> = {};
  for (const [k, v] of Object.entries(pi)) piInv[v] = k;
  return { facelets: relabelled, unmap: (letter: string) => piInv[letter] };
}

/** Map a solution (move numbers) from a rotated frame back to the original. */
function unmapMoves(moves: readonly number[], unmap: (letter: string) => string): number[] {
  return moves.map((m) => FACES.indexOf(unmap(FACES[(m / 3) | 0])) * 3 + (m % 3));
}

// Herbert Kociemba's two-phase algorithm, implemented from its coordinates:
// phase 1 reaches the subgroup <U, D, R2, F2, L2, B2> (edges and corners
// oriented, the four middle-slice edges in the slice); phase 2 solves inside
// it. The search is iterative deepening (IDA*) with pruning tables, driven by
// a NODE budget only — never the wall clock — so two runs agree byte for byte.
//
// Coordinates (all built from the cube at run time, nothing shipped):
//   twist   corner orientation of the first 7 corners, base 3 (2187)
//   flip    edge orientation of the first 11 edges, base 2 (2048)
//   FRtoBR  the four slice edges (FR FL BL BR) among the 12 edge slots (11880)
//           = slice (which 4 slots, 495) x 24 (their order); the slice alone
//           is the coordinate divided by 24.
//   URFtoDLF  corners URF..DLF among the 8 corner slots (20160)
//   URtoDF  edges UR..DF among the 12 edge slots, valid on subgroup states
//           only (20160); reached through the merge of URtoUL and UBtoDF.
//   URtoUL / UBtoDF  edges UR..UL / UB..DF among the 12 slots (1320 each);
//           on subgroup states both are below 336, and the merge table
//           (336 x 336) combines them into URtoDF.
//
// Pruning tables are breadth-first distances in the coordinate graphs:
//   sliceFlip, sliceTwist (phase 1), sliceURFtoDLFParity, sliceURtoDFParity
//   (phase 2, with the corner parity folded in).



// ---------------------------------------------------------------------------
// small combinatorics

const Cnk = (n: number, k: number): number => {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
};
const factorial = (n: number): number => {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
};
const rotateLeft = (a: number[], l: number, r: number): void => {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
};
const rotateRight = (a: number[], l: number, r: number): void => {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
};

/**
 * A permutation coordinate: the positions and the order of a run of cubies
 * (corners or edges) among all their slots. The index is
 * colex-rank(positions) * k! + Lehmer-rank(order). `fromEnd` ranks the
 * positions from the last slot instead of the first (used for FRtoBR, whose
 * rank 0 is then the slice edges sitting in the slice slots).
 */
function permutationIndex(corners: boolean, start: number, end: number, fromEnd = false) {
  const maxOur = end - start;
  const maxB = factorial(maxOur + 1);
  const maxAll = corners ? 7 : 11;
  const name = corners ? 'cp' : 'ep';
  const our = new Array<number>(maxOur + 1).fill(0);
  return {
    set(cube: Cube, index: number): Cube {
      for (let i = 0; i <= maxOur; i++) our[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[name] as Int8Array;
      for (let i = 0; i <= maxAll; i++) perm[i] = -1;
      for (let j = 1; j <= maxOur; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) {
          rotateRight(our, 0, j);
          k--;
        }
      }
      let x = maxOur;
      if (fromEnd) {
        for (let j = 0; j <= maxAll; j++) {
          const c = Cnk(maxAll - j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[maxOur - x];
            a -= c;
            x--;
          }
        }
      } else {
        for (let j = maxAll; j >= 0; j--) {
          const c = Cnk(j, x + 1);
          if (a - c >= 0) {
            perm[j] = our[x];
            a -= c;
            x--;
          }
        }
      }
      return cube;
    },
    get(cube: Cube): number {
      const perm = cube[name] as Int8Array;
      for (let i = 0; i <= maxOur; i++) our[i] = -1;
      let a = 0;
      let b = 0;
      let x = 0;
      if (fromEnd) {
        for (let j = maxAll; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += Cnk(maxAll - j, x + 1);
            our[maxOur - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= maxAll; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += Cnk(j, x + 1);
            our[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = maxOur; j >= 0; j--) {
        let k = 0;
        while (our[j] !== start + j) {
          rotateLeft(our, 0, j);
          k++;
        }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const COORD = {
  twist: {
    set(cube: Cube, twist: number): Cube {
      let parity = 0;
      for (let i = 6; i >= 0; i--) {
        const ori = twist % 3;
        twist = (twist / 3) | 0;
        cube.co[i] = ori;
        parity += ori;
      }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube: Cube): number {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
      return v;
    },
  },
  flip: {
    set(cube: Cube, flip: number): Cube {
      let parity = 0;
      for (let i = 10; i >= 0; i--) {
        const ori = flip % 2;
        flip = (flip / 2) | 0;
        cube.eo[i] = ori;
        parity += ori;
      }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube: Cube): number {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
      return v;
    },
  },
  URFtoDLF: permutationIndex(true, 0, 5),
  URtoUL: permutationIndex(false, 0, 2),
  UBtoDF: permutationIndex(false, 3, 5),
  URtoDF: permutationIndex(false, 0, 5),
  FRtoBR: permutationIndex(false, 8, 11, true),
};

const cornerParity = (cube: Cube): number => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------------------
// table sizes

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRtoBR = 11880;
const N_SLICE1 = 495;
const N_SLICE2 = 24;
const N_URFtoDLF = 20160;
const N_URtoDF = 20160;
const N_URtoUL = 1320;
const N_UBtoDF = 1320;
const N_PARITY = 2;

const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

/** Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2. */
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

/** The moves allowed after a move of face f: no face twice running, and
 *  opposite faces only in the order U D, R L, F B. */
const NEXT1: Int8Array[] = Array.from({ length: 7 }, (_, last) => {
  const out: number[] = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
    }
  }
  return Int8Array.from(out);
});
const NEXT2: Int8Array[] = Array.from({ length: 7 }, (_, last) =>
  Int8Array.from(MOVES2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3))),
);

// ---------------------------------------------------------------------------
// tables, built once at run time

interface Tables {
  twist: Int32Array;
  flip: Int32Array;
  FRtoBR: Int32Array;
  URFtoDLF: Int32Array;
  URtoDF: Int32Array;
  URtoUL: Int32Array;
  UBtoDF: Int32Array;
  merge: Int32Array;
  sliceTwist: Uint8Array;
  sliceFlip: Uint8Array;
  sliceURFtoDLFParity: Uint8Array;
  sliceURtoDFParity: Uint8Array;
  sliceMove: Int32Array; // slice (495) x 18 -> slice after the move
}

let T: Tables | null = null;

function moveTable(coord: keyof typeof COORD, size: number): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const get = (COORD[coord] as { get(c: Cube): number }).get;
  const set = (COORD[coord] as { set(c: Cube, v: number): Cube }).set;
  for (let i = 0; i < size; i++) {
    set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube.turnFace(j);
        table[i * 18 + j * 3 + k] = get(cube);
      }
      cube.turnFace(j);
    }
  }
  return table;
}

/** Breadth-first distances from 0 in a graph given by successor function. */
function pruningTable(size: number, succ: (i: number, m: number) => number, moves: readonly number[]): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  const queue = new Int32Array(size);
  let head = 0, tail = 0;
  queue[tail++] = 0;
  let done = 1;
  while (head < tail) {
    const i = queue[head++];
    const d = table[i];
    for (const m of moves) {
      const j = succ(i, m);
      if (table[j] === 255) {
        table[j] = d + 1;
        queue[tail++] = j;
        if (++done === size) return table;
      }
    }
  }
  return table;
}

function initTables(): Tables {
  if (T !== null) return T;
  const twist = moveTable('twist', N_TWIST);
  const flip = moveTable('flip', N_FLIP);
  const FRtoBR = moveTable('FRtoBR', N_FRtoBR);
  const URFtoDLF = moveTable('URFtoDLF', N_URFtoDLF);
  const URtoDF = moveTable('URtoDF', N_URtoDF);
  const URtoUL = moveTable('URtoUL', N_URtoUL);
  const UBtoDF = moveTable('UBtoDF', N_UBtoDF);

  // The slice a move leaves: from the FRtoBR row of (slice, order 0).
  const sliceMove = new Int32Array(N_SLICE1 * 18);
  for (let s = 0; s < N_SLICE1; s++) {
    for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = (FRtoBR[s * 24 * 18 + m] / 24) | 0;
  }

  // Merge URtoUL x UBtoDF into URtoDF. On subgroup states both are < 336;
  // other pairs are unreachable there and stay -1.
  const merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORD.URtoUL.set(a, x);
      COORD.UBtoDF.set(b, y);
      let bad = false;
      for (let i = 0; i < 12; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            bad = true;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      merge[x * 336 + y] = bad ? -1 : COORD.URtoDF.get(b);
    }
  }

  const all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17];
  const sliceTwist = pruningTable(N_SLICE1 * N_TWIST, (i, m) => {
    const slice = i % N_SLICE1;
    const tw = (i / N_SLICE1) | 0;
    return twist[tw * 18 + m] * N_SLICE1 + sliceMove[slice * 18 + m];
  }, all);
  const sliceFlip = pruningTable(N_SLICE1 * N_FLIP, (i, m) => {
    const slice = i % N_SLICE1;
    const fl = (i / N_SLICE1) | 0;
    return flip[fl * 18 + m] * N_SLICE1 + sliceMove[slice * 18 + m];
  }, all);
  const sliceURFtoDLFParity = pruningTable(N_SLICE2 * N_URFtoDLF * N_PARITY, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (URFtoDLF[c * 18 + m] * N_SLICE2 + FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  }, MOVES2);
  const sliceURtoDFParity = pruningTable(N_SLICE2 * N_URtoDF * N_PARITY, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE2;
    const c = (i / 2 / N_SLICE2) | 0;
    return (URtoDF[c * 18 + m] * N_SLICE2 + FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  }, MOVES2);

  T = { twist, flip, FRtoBR, URFtoDLF, URtoDF, URtoUL, UBtoDF, merge, sliceTwist, sliceFlip, sliceURFtoDLFParity, sliceURtoDFParity, sliceMove };
  return T;
}

// ---------------------------------------------------------------------------
// the search

interface SolveOptions {
  /** Longest solution accepted (half-turn metric). */
  maxLength?: number;
  /** Total search nodes; the run stops when spent. Deterministic. */
  nodes?: number;
  /** Stop at the first solution found (a cheap fallback). */
  first?: boolean;
  /** Cap on nodes spent on one phase-2 attempt; aborting it tries the next
   *  phase-1 solution instead (guards a wandering first phase 2). */
  p2cap?: number;
}

interface SolveResult {
  moves: number[] | null;
  nodes: number;
}

/**
 * The shortest solution of `cube` found within the node budget: phase 1 by
 * iterative deepening into the subgroup, then for each phase-1 solution an
 * optimal phase 2 inside the moves left. With `first` it stops at its first
 * solution. `moves` is null when none fits maxLength within the budget.
 */
function solve(cube: Cube, { maxLength = 22, nodes = Infinity, first = false, p2cap = Infinity }: SolveOptions = {}): SolveResult {
  const t = initTables();
  const flip0 = COORD.flip.get(cube);
  const twist0 = COORD.twist.get(cube);
  const frtobr0 = COORD.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORD.URFtoDLF.get(cube);
  const urtoul0 = COORD.URtoUL.get(cube);
  const ubtodf0 = COORD.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = maxLength + 1;
  let spent = 0;
  let stop = false;
  let p2spent = 0;
  let p2abort = false;

  // Hoisted table references for the hot loops.
  const Tflip = t.flip, Ttwist = t.twist, Tfr = t.FRtoBR;
  const Tur = t.URtoDF, Tuc = t.URFtoDLF;
  const TsF = t.sliceFlip, TsT = t.sliceTwist;
  const TsUR = t.sliceURtoDFParity, TsUC = t.sliceURFtoDLFParity;

  function phase2(depth: number, togo: number, urtodf: number, urftodlf: number, frtobr: number, parity: number, last: number): boolean {
    if (++spent > nodes) {
      stop = true;
      return false;
    }
    if (++p2spent > p2cap) {
      p2abort = true;
      return false;
    }
    const b1 = (N_SLICE2 * urtodf + frtobr) * 2 + parity;
    const b2 = (N_SLICE2 * urftodlf + frtobr) * 2 + parity;
    const v1 = TsUR[b1];
    const v2 = TsUC[b2];
    const d2 = v1 > v2 ? v1 : v2;
    if (togo === 0) return d2 === 0;
    if (d2 > togo) return false;
    const next = NEXT2[last];
    const ub = urtodf * 18, cb = urftodlf * 18, sb = frtobr * 18;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (phase2(depth + 1, togo - 1, Tur[ub + m], Tuc[cb + m], Tfr[sb + m], PARITY_MOVE[parity][m], (m / 3) | 0)) return true;
      if (stop || p2abort) return false;
    }
    return false;
  }

  function startPhase2(d1: number): void {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = Tuc[urftodlf * 18 + m];
      frtobr = Tfr[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = t.URtoUL[urtoul * 18 + m];
      ubtodf = t.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = t.merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const bb1 = (N_SLICE2 * urtodf + frtobr) * 2 + parity;
    const bb2 = (N_SLICE2 * urftodlf + frtobr) * 2 + parity;
    const w1 = TsUR[bb1];
    const w2 = TsUC[bb2];
    const d2min = w1 > w2 ? w1 : w2;
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      p2spent = 0;
      p2abort = false;
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
      if (p2abort) return;
    }
  }

  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number): void {
    if (++spent > nodes) {
      stop = true;
      return;
    }
    const sf = TsF[N_SLICE1 * flip + slice];
    const st = TsT[N_SLICE1 * twist + slice];
    const d1 = sf > st ? sf : st;
    if (togo === 0) {
      if (d1 === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
      return;
    }
    if (d1 > togo) return;
    const next = NEXT1[last];
    const fb = flip * 18, tb = twist * 18, sb = slice * 24 * 18;
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(depth + 1, togo - 1, Tflip[fb + m], Ttwist[tb + m], (Tfr[sb + m] / 24) | 0, (m / 3) | 0);
      if (stop) return;
    }
  }

  for (let d1 = 0; d1 < bestLen && !stop; d1++) phase1(0, d1, flip0, twist0, slice0, 6);
  return { moves: best, nodes: Math.min(spent, nodes) };
}

// ---------------------------------------------------------------------------
// Driver: read the set, solve every cube, write the solutions.
//
// Budget (node counts only — never the wall clock, so two runs agree):
//   phase A  a first solution of at most 22 moves (cheap fallback, always kept)
//   axes     the cube solved from three frames (UD, FB, RL), 10M nodes each,
//            the shortest verified solution wins
//   fallback a wide first-solution retry if phase A ever finds nothing
// Every candidate is verified by replaying it on the original cube before it
// is accepted; a cube with no solution still gets a (valid, empty) answer.

const NODES_PER_AXIS = 10_000_000;
const AXES = AXIS_ROTATIONS;

function solveCube(facelets: string): number[] | null {
  const cube = Cube.fromFacelets(facelets);
  if (cube === null) return null;
  let best = solve(cube, { maxLength: 22, first: true, nodes: 3_000_000, p2cap: 200_000 }).moves;
  if (best === null) best = solve(cube, { maxLength: 22, first: true, nodes: 50_000_000 }).moves;
  if (best === null) return null;
  let bestLen = best.length;
  const check = (moves: number[] | null): boolean => {
    if (moves === null) return false;
    return cube.clone().apply(moves).isSolved();
  };
  if (!check(best)) return null;
  for (const axis of AXES) {
    const { facelets: rotated, unmap } = rotateCube(facelets, axis);
    const rcube = Cube.fromFacelets(rotated);
    if (rcube === null) continue;
    const r = solve(rcube, { maxLength: 22, nodes: NODES_PER_AXIS });
    if (r.moves === null || r.moves.length >= bestLen) continue;
    const back = unmapMoves(r.moves, unmap);
    if (back.length < bestLen && check(back)) {
      best = back;
      bestLen = back.length;
    }
  }
  return best;
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
for (const id of readdirSync(I).sort()) {
  let moves: number[] | null = null;
  try {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    moves = solveCube(facelets);
  } catch (err) {
    console.error(id, 'failed:', err instanceof Error ? err.message : err);
    moves = null;
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
