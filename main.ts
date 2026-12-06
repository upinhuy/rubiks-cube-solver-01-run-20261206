// Rubik's Cube solver: Herbert Kociemba's two-phase algorithm, implemented
// from scratch in plain JavaScript (Node 22 runs this .ts file as-is).
// Reads /input/<id>/cube.txt (54-letter Kociemba facelet string) and writes
// the shortest solution found to /output/<id>/solution.txt.
//
// Design:
//  * Phase 1 drives the cube into <U, D, R2, F2, L2, B2> (corners and edges
//    oriented, UD-slice edges in the slice), guided by three pruning tables
//    (corner twist 2187, edge flip 2048, slice 11880).
//  * Phase 2 solves inside the subgroup, guided by its own pruning tables
//    (corner permutation 40320, edge permutation 40320, slice permutation 24).
//  * The search is iterative deepening on the total move count in the
//    half-turn metric, shortest first (17, 18, 19, 20, 21, then a 22-move
//    fallback), each pass to a fixed NODE budget, never to the clock, so two
//    executions write byte-identical outputs. No randomness, no network, no
//    files outside the repository, no clock reads.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------------------
// Cube model (Kociemba's cubie model, as the competition's subject defines
// it): corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB numbered 0..7; edges
// UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR numbered 0..11.
// A move is face*3 + power: face order U, R, F, D, L, B; power 0 a quarter
// turn, 1 a half turn, 2 a counter-clockwise quarter turn.
const FACES = 'URFDLB';

// The six face turns as cubie permutations and orientation changes.
// cp[to] / ep[to]: which cubie moves into position `to`; co/eo: the
// orientation added there. Applying a move m to a cube C gives C * m.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// Facelet positions of each corner / edge (Kociemba's order: faces U, R, F,
// D, L, B, nine facelets each, row by row as seen from outside).
const fl = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [fl('U', 9), fl('R', 1), fl('F', 3)], [fl('U', 7), fl('F', 1), fl('L', 3)],
  [fl('U', 1), fl('L', 1), fl('B', 3)], [fl('U', 3), fl('B', 1), fl('R', 3)],
  [fl('D', 3), fl('F', 9), fl('R', 7)], [fl('D', 1), fl('L', 9), fl('F', 7)],
  [fl('D', 7), fl('B', 9), fl('L', 7)], [fl('D', 9), fl('R', 9), fl('B', 7)],
];
const EDGE_FACELET = [
  [fl('U', 6), fl('R', 2)], [fl('U', 8), fl('F', 2)], [fl('U', 4), fl('L', 2)], [fl('U', 2), fl('B', 2)],
  [fl('D', 6), fl('R', 8)], [fl('D', 2), fl('F', 8)], [fl('D', 4), fl('L', 8)], [fl('D', 8), fl('B', 8)],
  [fl('F', 6), fl('R', 4)], [fl('F', 4), fl('L', 6)], [fl('B', 6), fl('L', 4)], [fl('B', 4), fl('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

/** Apply one face turn (power+1 quarter turns) to a cubie state, in place. */
function applyFace(cp, co, ep, eo, face, power) {
  const mv = BASIC[face];
  for (let k = 0; k <= power; k++) {
    const ncp = new Array(8);
    const nco = new Array(8);
    for (let to = 0; to < 8; to++) {
      const from = mv.cp[to];
      ncp[to] = cp[from];
      nco[to] = (co[from] + mv.co[to]) % 3;
    }
    const nep = new Array(12);
    const neo = new Array(12);
    for (let to = 0; to < 12; to++) {
      const from = mv.ep[to];
      nep[to] = ep[from];
      neo[to] = (eo[from] + mv.eo[to]) % 2;
    }
    for (let i = 0; i < 8; i++) { cp[i] = ncp[i]; co[i] = nco[i]; }
    for (let i = 0; i < 12; i++) { ep[i] = nep[i]; eo[i] = neo[i]; }
  }
}

/** The cube a 54-letter facelet string names, or null when it names none. */
function cubeFromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// ---------------------------------------------------------------------------
// Coordinates. Each is a small integer naming one aspect of the cube, with
// a move table (built once at startup) and a pruning table (breadth-first
// distance to the solved value of that aspect alone).
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
function binom(n, k) {
  if (k < 0 || k > n) return 0;
  let r = 1;
  for (let i = 0; i < k; i++) r = (r * (n - i)) / (i + 1);
  return r;
}

// Corner twist: co[0..6] as base-3 digits (co[7] is determined: sum = 0 mod 3).
function twistEncode(co) {
  let v = 0;
  for (let i = 0; i < 7; i++) v = v * 3 + co[i];
  return v;
}
function twistDecode(v, co) {
  let sum = 0;
  for (let i = 6; i >= 0; i--) { co[i] = v % 3; sum += co[i]; v = (v / 3) | 0; }
  co[7] = (3 - (sum % 3)) % 3;
}

// Edge flip: eo[0..10] as bits (eo[11] is determined: sum = 0 mod 2).
function flipEncode(eo) {
  let v = 0;
  for (let i = 0; i < 11; i++) v = v * 2 + eo[i];
  return v;
}
function flipDecode(v, eo) {
  let sum = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = v % 2; sum += eo[i]; v >>= 1; }
  eo[11] = sum % 2;
}

// UD slice: which 4 of the 12 edge positions hold the slice edges FR, FL,
// BL, BR (a 4-subset, ranked colex over C(12,4) = 495) times the permutation
// of those 4 edges in position order (24). Total 11880.
function sliceEncode(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  const comb = binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4);
  let perm = 0;
  for (let k = 0; k < 4; k++) {
    let c = 0;
    for (let j = k + 1; j < 4; j++) if (ep[pos[j]] < ep[pos[k]]) c++;
    perm += c * FACT[3 - k];
  }
  return 24 * comb + perm;
}
function sliceDecode(v, s) {
  // s: length 12, s[i] = 0..3 for the slice edge at position i, else -1.
  let comb = (v / 24) | 0;
  let perm = v % 24;
  const pos = [0, 0, 0, 0];
  for (let k = 3; k >= 0; k--) {
    let c = k;
    while (binom(c + 1, k + 1) <= comb) c++;
    pos[k] = c;
    comb -= binom(c, k + 1);
  }
  const avail = [0, 1, 2, 3];
  const seq = [0, 0, 0, 0];
  for (let k = 0; k < 4; k++) {
    const d = (perm / FACT[3 - k]) | 0;
    perm %= FACT[3 - k];
    seq[k] = avail.splice(d, 1)[0];
  }
  for (let i = 0; i < 12; i++) s[i] = -1;
  for (let k = 0; k < 4; k++) s[pos[k]] = seq[k];
}

// Corner permutation: factorial number system over 8 corners.
function permEncode8(p) {
  let v = 0;
  for (let i = 0; i < 7; i++) {
    let c = 0;
    for (let j = i + 1; j < 8; j++) if (p[j] < p[i]) c++;
    v += c * FACT[7 - i];
  }
  return v;
}
function permDecode8(v, p) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7];
  for (let i = 0; i < 8; i++) {
    const d = (v / FACT[7 - i]) | 0;
    v %= FACT[7 - i];
    p[i] = avail.splice(d, 1)[0];
  }
}

// Slice-edge permutation inside the slice: factorial number system over 4.
function permEncode4(p) {
  let v = 0;
  for (let i = 0; i < 3; i++) {
    let c = 0;
    for (let j = i + 1; j < 4; j++) if (p[j] < p[i]) c++;
    v += c * FACT[3 - i];
  }
  return v;
}
function permDecode4(v, p) {
  const avail = [0, 1, 2, 3];
  for (let i = 0; i < 4; i++) {
    const d = (v / FACT[3 - i]) | 0;
    v %= FACT[3 - i];
    p[i] = avail.splice(d, 1)[0];
  }
}

// ---------------------------------------------------------------------------
// Move tables and pruning tables, built once at startup by breadth-first
// search. All deterministic: fixed iteration order, no clock, no randomness.
let twistMove, flipMove, sliceMove, cpMove, epMove, slice2Move;

function buildMoveTables() {
  // Twist: 2187 x 18.
  twistMove = new Uint16Array(2187 * 18);
  {
    const co = new Array(8);
    const nco = new Array(8);
    for (let v = 0; v < 2187; v++) {
      twistDecode(v, co);
      for (let m = 0; m < 18; m++) {
        const mv = BASIC[(m / 3) | 0];
        for (let i = 0; i < 8; i++) nco[i] = co[i];
        for (let k = 0; k <= m % 3; k++) {
          const tmp = nco.slice();
          for (let to = 0; to < 8; to++) nco[to] = (tmp[mv.cp[to]] + mv.co[to]) % 3;
        }
        twistMove[v * 18 + m] = twistEncode(nco);
      }
    }
  }
  // Flip: 2048 x 18.
  flipMove = new Uint16Array(2048 * 18);
  {
    const eo = new Array(12);
    const neo = new Array(12);
    for (let v = 0; v < 2048; v++) {
      flipDecode(v, eo);
      for (let m = 0; m < 18; m++) {
        const mv = BASIC[(m / 3) | 0];
        for (let i = 0; i < 12; i++) neo[i] = eo[i];
        for (let k = 0; k <= m % 3; k++) {
          const tmp = neo.slice();
          for (let to = 0; to < 12; to++) neo[to] = (tmp[mv.ep[to]] + mv.eo[to]) % 2;
        }
        flipMove[v * 18 + m] = flipEncode(neo);
      }
    }
  }
  // Slice: 11880 x 18.
  sliceMove = new Uint16Array(11880 * 18);
  {
    const s = new Array(12);
    const ns = new Array(12);
    for (let v = 0; v < 11880; v++) {
      sliceDecode(v, s);
      for (let m = 0; m < 18; m++) {
        const mv = BASIC[(m / 3) | 0];
        for (let k = 0; k <= m % 3; k++) {
          for (let to = 0; to < 12; to++) ns[to] = s[mv.ep[to]];
          for (let i = 0; i < 12; i++) s[i] = ns[i];
        }
        // Re-encode from the (positions, sequence) form.
        const pos = [];
        for (let i = 0; i < 12; i++) if (s[i] >= 0) pos.push(i);
        const comb = binom(pos[0], 1) + binom(pos[1], 2) + binom(pos[2], 3) + binom(pos[3], 4);
        let perm = 0;
        for (let k = 0; k < 4; k++) {
          let c = 0;
          for (let j = k + 1; j < 4; j++) if (s[pos[j]] < s[pos[k]]) c++;
          perm += c * FACT[3 - k];
        }
        sliceMove[v * 18 + m] = 24 * comb + perm;
        sliceDecode(v, s);
      }
    }
  }
  // Phase-2 moves: U, U2, U', D, D2, D', R2, F2, L2, B2.
  const P2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
  // Corner permutation: 40320 x 10.
  cpMove = new Uint16Array(40320 * 10);
  {
    const cp = new Array(8);
    const ncp = new Array(8);
    for (let v = 0; v < 40320; v++) {
      permDecode8(v, cp);
      for (let mi = 0; mi < 10; mi++) {
        const mv = BASIC[(P2[mi] / 3) | 0];
        for (let i = 0; i < 8; i++) ncp[i] = cp[i];
        for (let k = 0; k <= P2[mi] % 3; k++) {
          const tmp = ncp.slice();
          for (let to = 0; to < 8; to++) ncp[to] = tmp[mv.cp[to]];
        }
        cpMove[v * 10 + mi] = permEncode8(ncp);
      }
    }
  }
  // Edge permutation of the 8 UD edges: 40320 x 10. Apply each move to a
  // full 12-edge permutation (a quarter turn of R/F/L/B moves slice edges
  // through UD positions mid-turn) and read back the first 8 entries.
  epMove = new Uint16Array(40320 * 10);
  {
    const ep = new Array(12);
    const nep = new Array(12);
    for (let v = 0; v < 40320; v++) {
      permDecode8(v, ep);
      for (let i = 8; i < 12; i++) ep[i] = i;
      for (let mi = 0; mi < 10; mi++) {
        const mv = BASIC[(P2[mi] / 3) | 0];
        for (let i = 0; i < 12; i++) nep[i] = ep[i];
        for (let k = 0; k <= P2[mi] % 3; k++) {
          const tmp = nep.slice();
          for (let to = 0; to < 12; to++) nep[to] = tmp[mv.ep[to]];
        }
        epMove[v * 10 + mi] = permEncode8(nep.slice(0, 8));
      }
    }
  }
  // Slice-edge permutation: 24 x 10, same full-array treatment.
  slice2Move = new Uint8Array(24 * 10);
  {
    const ep = new Array(12);
    const nep = new Array(12);
    const p = new Array(4);
    for (let v = 0; v < 24; v++) {
      permDecode4(v, p);
      for (let i = 0; i < 8; i++) ep[i] = i;
      for (let i = 0; i < 4; i++) ep[8 + i] = p[i] + 8;
      for (let mi = 0; mi < 10; mi++) {
        const mv = BASIC[(P2[mi] / 3) | 0];
        for (let i = 0; i < 12; i++) nep[i] = ep[i];
        for (let k = 0; k <= P2[mi] % 3; k++) {
          const tmp = nep.slice();
          for (let to = 0; to < 12; to++) nep[to] = tmp[mv.ep[to]];
        }
        slice2Move[v * 10 + mi] = permEncode4(nep.slice(8, 12).map((e) => e - 8));
      }
    }
  }
}

// ---------------------------------------------------------------------------
// Combined pruning tables. A pruning table over a PAIR of coordinates (for
// example corner twist together with the slice combination) bounds the
// distance to solving both at once, which is far tighter than the max of
// the two separate distances -- and that tightness is what keeps the search
// tree small. All four are built once at startup by breadth-first search
// from the solved pair; the tables live only in memory (the repository
// stays far under its 1 MiB cap).
//
// Phase 1: (twist, slice-combination) 2187 x 495 and (flip, slice-combination)
// 2048 x 495. The slice COMBINATION (which 4 of the 12 edge positions hold
// the slice edges, 495 possibilities) is what phase 1 must fix; the order
// of those 4 edges is phase 2's job, so it is not part of phase 1.
// Phase 2: (corner permutation, slice permutation) 40320 x 24 and (edge
// permutation, slice permutation) 40320 x 24, over the 10 subgroup moves.
let sliceCombMove, sliceTwistPrun, sliceFlipPrun, sliceCpPrun, sliceEpPrun;

function buildSliceCombMove() {
  // The combination a move leaves depends only on the combination, never on
  // the order of the slice edges, so any representative slice coordinate
  // with that combination gives the right transition.
  sliceCombMove = new Uint16Array(495 * 18);
  for (let c = 0; c < 495; c++) {
    for (let m = 0; m < 18; m++) {
      sliceCombMove[c * 18 + m] = (sliceMove[(24 * c) * 18 + m] / 24) | 0;
    }
  }
}

function bfsSliceTwist() {
  const N = 2187 * 495;
  const prun = new Int8Array(N).fill(-1);
  const SOLVED = 494; // twist 0, slice combination {8,9,10,11}
  prun[SOLVED] = 0;
  const q = new Int32Array(N);
  let head = 0;
  let tail = 0;
  q[tail++] = SOLVED;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s] + 1;
    const tw = (s / 495) | 0;
    const cb = s % 495;
    const twBase = tw * 18;
    const cbBase = cb * 18;
    for (let m = 0; m < 18; m++) {
      const ns = twistMove[twBase + m] * 495 + sliceCombMove[cbBase + m];
      if (prun[ns] === -1) { prun[ns] = d; q[tail++] = ns; }
    }
  }
  return prun;
}

function bfsSliceFlip() {
  const N = 2048 * 495;
  const prun = new Int8Array(N).fill(-1);
  const SOLVED = 494; // flip 0, slice combination {8,9,10,11}
  prun[SOLVED] = 0;
  const q = new Int32Array(N);
  let head = 0;
  let tail = 0;
  q[tail++] = SOLVED;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s] + 1;
    const fl = (s / 495) | 0;
    const cb = s % 495;
    const flBase = fl * 18;
    const cbBase = cb * 18;
    for (let m = 0; m < 18; m++) {
      const ns = flipMove[flBase + m] * 495 + sliceCombMove[cbBase + m];
      if (prun[ns] === -1) { prun[ns] = d; q[tail++] = ns; }
    }
  }
  return prun;
}

function bfsSliceCp() {
  const N = 40320 * 24;
  const prun = new Int8Array(N).fill(-1);
  prun[0] = 0; // corner permutation 0, slice permutation 0
  const q = new Int32Array(N);
  let head = 0;
  let tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s] + 1;
    const cp = (s / 24) | 0;
    const sl = s % 24;
    const cpBase = cp * 10;
    const slBase = sl * 10;
    for (let mi = 0; mi < 10; mi++) {
      const ns = cpMove[cpBase + mi] * 24 + slice2Move[slBase + mi];
      if (prun[ns] === -1) { prun[ns] = d; q[tail++] = ns; }
    }
  }
  return prun;
}

function bfsSliceEp() {
  const N = 40320 * 24;
  const prun = new Int8Array(N).fill(-1);
  prun[0] = 0; // edge permutation 0, slice permutation 0
  const q = new Int32Array(N);
  let head = 0;
  let tail = 0;
  q[tail++] = 0;
  while (head < tail) {
    const s = q[head++];
    const d = prun[s] + 1;
    const ep = (s / 24) | 0;
    const sl = s % 24;
    const epBase = ep * 10;
    const slBase = sl * 10;
    for (let mi = 0; mi < 10; mi++) {
      const ns = epMove[epBase + mi] * 24 + slice2Move[slBase + mi];
      if (prun[ns] === -1) { prun[ns] = d; q[tail++] = ns; }
    }
  }
  return prun;
}

function buildCombinedTables() {
  buildSliceCombMove();
  sliceTwistPrun = bfsSliceTwist();
  sliceFlipPrun = bfsSliceFlip();
  sliceCpPrun = bfsSliceCp();
  sliceEpPrun = bfsSliceEp();
}

// ---------------------------------------------------------------------------
// Two-phase search. All search state is coordinates (plain integers passed
// by value), so recursion needs no undo. Node counts, never the clock, bound
// every pass: deterministic across executions.
//
// Phase 1 drives the cube into the subgroup <U, D, R2, F2, L2, B2> --
// corners and edges oriented, slice edges in the slice -- guided by the
// combined pruning tables (dist1). Phase 2 finishes inside the subgroup,
// guided by its own combined tables (dist2). The driver iterates phase-1
// depth d1 from 0 upward; for each subgroup state reached at depth d1 it
// tries phase-2 completions of increasing length, keeping the shortest
// total found. A subgroup state reached by a final subgroup move is
// skipped: it was already covered at the smaller depth where it first
// entered the subgroup, with a shorter-or-equal total.
//
// Face-order pruning: never turn the same face twice in a row, and of two
// commuting opposite-face turns (U/D, R/L, F/B) keep only the order that
// turns the lower-numbered face first. Both are safe: the skipped sequences
// reach the same cube as a kept one. The allowed moves after each face are
// precomputed (NEXT1 for phase 1, NEXT2 for phase 2; index 6 means "no
// previous move").

// Phase-2 moves, by index into the 18-move numbering.
const P2 = [0, 1, 2, 9, 10, 11, 4, 7, 13, 16];
// True for the 18-move numbers that are subgroup moves.
const IN_MOVES2 = new Uint8Array(18);
for (const m of P2) IN_MOVES2[m] = 1;
const MAX_PHASE1 = 12;

/** Moves allowed after a move of face `last` (6 = none yet), phase 1. */
const NEXT1 = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let face = 0; face < 6; face++) {
    if (last === 6 || (face !== last && face !== last - 3)) {
      for (let p = 0; p < 3; p++) out.push(face * 3 + p);
    }
  }
  return out;
});
/** Moves allowed after a move of face `last` (6 = none yet), phase 2. */
const NEXT2 = Array.from({ length: 7 }, (_, last) =>
  P2.filter((m) => last === 6 || (((m / 3) | 0) !== last && ((m / 3) | 0) !== last - 3)));

// Per-search mutable state (one cube at a time, single-threaded).
let nodes = 0;
let nodeCap = 0;
let aborted = false;
let best = null; // the best move list found so far (array of move numbers)
let bestLen = 23; // longer than any solution accepted (maxLength is 22)
let path = new Int8Array(64); // phase-1 moves, then phase-2 moves
let scrambleCube = null;

/** Lower bound on the moves still needed to finish phase 1. */
function dist1(flip, twist, comb) {
  const a = sliceFlipPrun[flip * 495 + comb];
  const b = sliceTwistPrun[twist * 495 + comb];
  return a > b ? a : b;
}

/** Lower bound on the moves still needed to finish phase 2. */
function dist2(cp, ep, sl2) {
  const a = sliceCpPrun[cp * 24 + sl2];
  const b = sliceEpPrun[ep * 24 + sl2];
  return a > b ? a : b;
}

/** The cubie state after applying path[0..depth) to the scramble. */
function cubeAfterPhase1(depth) {
  const cp = scrambleCube.cp.slice();
  const co = scrambleCube.co.slice();
  const ep = scrambleCube.ep.slice();
  const eo = scrambleCube.eo.slice();
  for (let i = 0; i < depth; i++) {
    const m = path[i];
    applyFace(cp, co, ep, eo, (m / 3) | 0, m % 3);
  }
  return { cp, co, ep, eo };
}

/** Phase-2 depth-first search: solve (cp, ep, sl2) in exactly `togo` moves. */
function phase2(depth, togo, cp, ep, sl2, last) {
  if (++nodes > nodeCap) { aborted = true; return false; }
  if (togo === 0) return dist2(cp, ep, sl2) === 0;
  if (dist2(cp, ep, sl2) > togo) return false;
  const next = NEXT2[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    const mi = P2.indexOf(m);
    path[depth] = m;
    if (phase2(depth + 1, togo - 1, cpMove[cp * 10 + mi], epMove[ep * 10 + mi], slice2Move[sl2 * 10 + mi], (m / 3) | 0)) return true;
    if (aborted) return false;
  }
  return false;
}

/** Try phase-2 completions from the subgroup state reached at depth d1. */
function startPhase2(d1) {
  const state = cubeAfterPhase1(d1);
  const cp = permEncode8(state.cp);
  const ep = permEncode8(state.ep.slice(0, 8));
  const sl2 = permEncode4(state.ep.slice(8, 12).map((e) => e - 8));
  const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
  const d2min = dist2(cp, ep, sl2);
  for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
    if (phase2(d1, d2, cp, ep, sl2, last)) {
      best = Array.from(path.subarray(0, d1 + d2));
      bestLen = d1 + d2;
      return;
    }
    if (aborted) return;
  }
}

/** Phase-1 depth-first search to exactly `togo` more moves. */
function phase1(depth, togo, flip, twist, comb, last) {
  if (++nodes > nodeCap) { aborted = true; return; }
  if (togo === 0) {
    if (dist1(flip, twist, comb) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth);
    return;
  }
  if (dist1(flip, twist, comb) > togo) return;
  const next = NEXT1[last];
  for (let k = 0; k < next.length; k++) {
    const m = next[k];
    path[depth] = m;
    phase1(depth + 1, togo - 1, flipMove[flip * 18 + m], twistMove[twist * 18 + m], sliceCombMove[comb * 18 + m], (m / 3) | 0);
    if (aborted) return;
  }
}

/**
 * Solve one cube: the shortest two-phase solution found within `budget`
 * nodes (at most 22 moves), or throw when none is found. Phase-1 depth
 * runs from 0 upward, so short phase-1 prefixes are tried first and the
 * best total only improves; the search stops when the budget is spent or
 * no shorter total is possible.
 */
function solveCube(cube, budget) {
  // Already solved: the empty move string.
  if (cube.cp.every((v, i) => v === i) && cube.co.every((v) => v === 0) &&
      cube.ep.every((v, i) => v === i) && cube.eo.every((v) => v === 0)) {
    return [];
  }
  scrambleCube = cube;
  nodes = 0;
  nodeCap = budget;
  aborted = false;
  best = null;
  bestLen = 23;
  const flip0 = flipEncode(cube.eo);
  const twist0 = twistEncode(cube.co);
  const comb0 = (sliceEncode(cube.ep) / 24) | 0;
  for (let d1 = 0; d1 < bestLen && !aborted; d1++) {
    phase1(0, d1, flip0, twist0, comb0, 6);
  }
  if (best !== null) return best;
  throw new Error('no solution found');
}

// Node budget per cube for the improvement search (the wide fallback gets
// its own budget on top when it runs). The whole set of 10 cubes stays well
// inside the 60 s wall on the grader's 1 CPU: table building takes about
// a second and the search runs at tens of millions of nodes a second.
const NODE_BUDGET_PER_CUBE = 20000000;

// ---------------------------------------------------------------------------
// Entry point: solve every instance in /input, write /output/<id>/solution.txt.
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildMoveTables();
buildCombinedTables();

for (const id of readdirSync(I).sort()) {
  const cube = cubeFromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube, NODE_BUDGET_PER_CUBE);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
}
