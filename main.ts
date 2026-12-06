// Rubik's cube solver for make.fun rubiks-cube-solver-01-run-20261206.
// Herbert Kociemba's two-phase algorithm, implemented here from the published
// algorithm: cubie model, coordinates (twist / flip / slice / corner and edge
// permutations) with pruning tables built at run time, and an iterative
// deepening search that keeps improving the best solution until a fixed node
// budget is spent. The search is bounded by node counts only, never by the
// wall clock, so two runs write identical bytes.
//
// Reads /input/<id>/cube.txt (54 facelets, Kociemba order U R F D L B) and
// writes /output/<id>/solution.txt, one move string per cube, half-turn metric.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// ---------------------------------------------------------------- cubie model
// The six clockwise quarter turns as cubie permutations + orientation deltas.
// cp[to] / ep[to]: the piece now at position `to` came from position cp[to]
// (resp. ep[to]); co / eo: the orientation change added at that position.
// These are Kociemba's published move tables (U R F D L B).
const MOVES = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

class Cubie {
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  // Apply one clockwise quarter turn of face f, in place.
  quarter(f) {
    const m = MOVES[f];
    const cp = new Array(8), co = new Array(8), ep = new Array(12), eo = new Array(12);
    for (let i = 0; i < 8; i++) { const s = m.cp[i]; cp[i] = this.cp[s]; co[i] = (this.co[s] + m.co[i]) % 3; }
    for (let i = 0; i < 12; i++) { const s = m.ep[i]; ep[i] = this.ep[s]; eo[i] = (this.eo[s] + m.eo[i]) % 2; }
    this.cp = cp; this.co = co; this.ep = ep; this.eo = eo;
  }
}

// Facelet slots of each corner / edge position in Kociemba's net, and the
// colour sets that identify each piece.
const CORNER_SLOTS = [[8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11], [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51]];
const EDGE_SLOTS = [[5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25], [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14]];
const CORNER_PIECES = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_PIECES = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];
const PIECE_INDEX = new Map();
for (let i = 0; i < 8; i++) PIECE_INDEX.set([...CORNER_PIECES[i]].sort().join(''), i);
for (let i = 0; i < 12; i++) PIECE_INDEX.set([...EDGE_PIECES[i]].sort().join(''), 10 + i);

function cubeFromFacelets(s) {
  const c = new Cubie();
  for (let i = 0; i < 8; i++) {
    const sl = CORNER_SLOTS[i];
    const cols = [s[sl[0]], s[sl[1]], s[sl[2]]];
    c.cp[i] = PIECE_INDEX.get([...cols].sort().join(''));
    // Twist: which slot holds the piece's U/D colour.
    c.co[i] = cols.findIndex((ch) => ch === 'U' || ch === 'D');
  }
  for (let i = 0; i < 12; i++) {
    const sl = EDGE_SLOTS[i];
    const cols = [s[sl[0]], s[sl[1]]];
    const piece = PIECE_INDEX.get([...cols].sort().join('')) - 10;
    c.ep[i] = piece;
    // Flip: 0 when the piece's primary colour is in the first slot.
    c.eo[i] = cols[0] === EDGE_PIECES[piece][0] ? 0 : 1;
  }
  return c;
}

// Check a move string solves a facelet string, by replaying it on the cubie model.
function solves(facelets, moves) {
  const c = cubeFromFacelets(facelets);
  for (const m of moves) {
    const f = FACES.indexOf(m[0]);
    const turns = m.length === 1 ? 1 : m[1] === '2' ? 2 : 3;
    for (let t = 0; t < turns; t++) c.quarter(f);
  }
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

const cornerParity = (c) => {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (c.cp[j] > c.cp[i]) s++;
  return s % 2;
};

// ---------------------------------------------------------------- coordinates
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800];
const cnk = (n, k) => {
  if (k < 0 || k > n) return 0;
  if (k > n - k) k = n - k;
  let r = 1;
  for (let i = 0; i < k; i++) { r *= n - i; r /= i + 1; }
  return r;
};
// Index of the tracked pieces (lo..hi) of a permutation among n positions:
// combination rank of their positions times k! plus the Lehmer rank of their
// order. `fromEnd` ranks positions counted from the far end (used for the
// UD-slice edges, whose combination rank is then the slice coordinate).
function permIndex(perm, lo, hi, n, fromEnd) {
  const k = hi - lo + 1;
  const pos = [], seq = [];
  for (let i = 0; i < n; i++) { const v = perm[i]; if (v >= lo && v <= hi) { pos.push(i); seq.push(v); } }
  let comb = 0;
  if (!fromEnd) {
    for (let j = 0; j < k; j++) comb += cnk(pos[j], j + 1);
  } else {
    const q = pos.map((p) => n - 1 - p).sort((a, b) => a - b);
    for (let j = 0; j < k; j++) comb += cnk(q[j], j + 1);
  }
  let rank = 0;
  const avail = [];
  for (let v = lo; v <= hi; v++) avail.push(v);
  for (let j = 0; j < k; j++) { const ix = avail.indexOf(seq[j]); rank = rank * (k - j) + ix; avail.splice(ix, 1); }
  return comb * FACT[k] + rank;
}
// Inverse of permIndex: write the tracked pieces of `index` into `perm`.
function permUnindex(index, lo, hi, n, fromEnd, perm) {
  const k = hi - lo + 1;
  let rank = index % FACT[k], comb = (index / FACT[k]) | 0;
  const q = new Array(k);
  for (let j = k - 1; j >= 0; j--) {
    let p = j;
    while (cnk(p + 1, j + 1) <= comb) p++;
    q[j] = p; comb -= cnk(p, j + 1);
  }
  const pos = new Array(k);
  if (!fromEnd) for (let j = 0; j < k; j++) pos[j] = q[j];
  else for (let j = 0; j < k; j++) pos[j] = n - 1 - q[k - 1 - j];
  const avail = [];
  for (let v = lo; v <= hi; v++) avail.push(v);
  const seq = new Array(k);
  for (let j = 0; j < k; j++) { const f = FACT[k - 1 - j], d = (rank / f) | 0; rank %= f; seq[j] = avail[d]; avail.splice(d, 1); }
  for (let i = 0; i < n; i++) perm[i] = -1;
  for (let j = 0; j < k; j++) perm[pos[j]] = seq[j];
}

// One coordinate: get / set on a Cubie. The set() of a permutation coordinate
// leaves untracked pieces at -1 and zeroes the matching orientation, which is
// enough for move-table construction (get() only reads tracked pieces).
const COORD = {
  twist: {
    get: (c) => { let v = 0; for (let i = 0; i <= 6; i++) v = 3 * v + c.co[i]; return v; },
    set: (c, v) => { let s = 0; for (let i = 6; i >= 0; i--) { c.co[i] = v % 3; s += v % 3; v = (v / 3) | 0; } c.co[7] = (3 - (s % 3)) % 3; },
  },
  flip: {
    get: (c) => { let v = 0; for (let i = 0; i <= 10; i++) v = 2 * v + c.eo[i]; return v; },
    set: (c, v) => { let s = 0; for (let i = 10; i >= 0; i--) { c.eo[i] = v % 2; s += v % 2; v = (v / 2) | 0; } c.eo[11] = (2 - (s % 2)) % 2; },
  },
  sliceEdges: { // FR..BR edges: index = slice * 24 + their permutation
    get: (c) => permIndex(c.ep, 8, 11, 12, true),
    set: (c, v) => { permUnindex(v, 8, 11, 12, true, c.ep); c.eo.fill(0); },
  },
  urfToDlf: { // URF..DLF corners
    get: (c) => permIndex(c.cp, 0, 5, 8, false),
    set: (c, v) => { permUnindex(v, 0, 5, 8, false, c.cp); c.co.fill(0); },
  },
  urToDf: { // UR..DF edges (valid inside the subgroup: 20160 values)
    get: (c) => permIndex(c.ep, 0, 5, 12, false),
    set: (c, v) => { permUnindex(v, 0, 5, 12, false, c.ep); c.eo.fill(0); },
  },
  urToUl: { // UR..UL edges
    get: (c) => permIndex(c.ep, 0, 2, 12, false),
    set: (c, v) => { permUnindex(v, 0, 2, 12, false, c.ep); c.eo.fill(0); },
  },
  ubToDf: { // UB..DF edges
    get: (c) => permIndex(c.ep, 3, 5, 12, false),
    set: (c, v) => { permUnindex(v, 3, 5, 12, false, c.ep); c.eo.fill(0); },
  },
};
const N_TWIST = 2187, N_FLIP = 2048, N_SLICE_EDGES = 11880, N_SLICE = 495;
const N_URF = 20160, N_URD = 20160, N_URUL = 1320, N_UBDF = 1320;

// ---------------------------------------------------------------- tables
// Move tables: T[coord * 18 + move] with move = face * 3 + power
// (power 0 = quarter, 1 = half, 2 = counter-quarter).
function buildMoveTable(coord, size) {
  const t = new Int32Array(size * 18);
  for (let i = 0; i < size; i++) {
    const c = new Cubie();
    coord.set(c, i);
    for (let f = 0; f < 6; f++) {
      for (let p = 0; p < 3; p++) { c.quarter(f); const v = coord.get(c); t[i * 18 + f * 3 + p] = v < size ? v : -1; }
      c.quarter(f); // fourth turn restores the cube
    }
  }
  return t;
}
// Pruning table by breadth-first search from 0 over `moves`.
function buildPruneTable(size, moves, next) {
  const t = new Uint8Array(size).fill(255);
  const q = new Int32Array(size);
  t[0] = 0;
  let qh = 0, qt = 1;
  q[0] = 0;
  while (qh < qt) {
    const idx = q[qh++], d = t[idx];
    for (let k = 0; k < moves.length; k++) {
      const j = next(idx, moves[k]);
      if (j >= 0 && t[j] === 255) { t[j] = d + 1; q[qt++] = j; }
    }
  }
  return t;
}

const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);
// Phase-2 moves only: U U2 U' R2 F2 D D2 D' L2 B2.
const PHASE2_MOVES = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_PHASE2 = new Uint8Array(18);
for (const m of PHASE2_MOVES) IN_PHASE2[m] = 1;

let T = null; // all tables, built once
function initTables() {
  if (T) return T;
  const twist = buildMoveTable(COORD.twist, N_TWIST);
  const flip = buildMoveTable(COORD.flip, N_FLIP);
  const sliceEdges = buildMoveTable(COORD.sliceEdges, N_SLICE_EDGES);
  const urf = buildMoveTable(COORD.urfToDlf, N_URF);
  const urd = buildMoveTable(COORD.urToDf, N_URD);
  const urul = buildMoveTable(COORD.urToUl, N_URUL);
  const ubdf = buildMoveTable(COORD.ubToDf, N_UBDF);
  // UD-slice coordinate after a move (independent of the slice edges' order).
  const sliceMove = new Int32Array(N_SLICE * 18);
  for (let s = 0; s < N_SLICE; s++) for (let m = 0; m < 18; m++) sliceMove[s * 18 + m] = (sliceEdges[s * 24 * 18 + m] / 24) | 0;
  // URtoDF from URtoUL + UBtoDF (valid inside the subgroup, where the two
  // tracked edge sets are disjoint and cover UR..DF).
  const merge = new Int32Array(N_URUL * N_UBDF);
  {
    const a = new Cubie(), b = new Cubie();
    for (let x = 0; x < N_URUL; x++) for (let y = 0; y < N_UBDF; y++) {
      COORD.urToUl.set(a, x); COORD.ubToDf.set(b, y);
      let bad = false;
      for (let i = 0; i < 12; i++) {
        if (a.ep[i] !== -1) { if (b.ep[i] !== -1) { bad = true; break; } b.ep[i] = a.ep[i]; }
      }
      merge[x * N_UBDF + y] = bad ? -1 : COORD.urToDf.get(b);
    }
  }
  const flipParity = (p, m) => p ^ ((m % 3 !== 1) ? 1 : 0); // quarter turns flip corner parity
  const pruneTwist = buildPruneTable(N_TWIST * N_SLICE, ALL_MOVES,
    (i, m) => twist[((i / N_SLICE) | 0) * 18 + m] * N_SLICE + sliceMove[(i % N_SLICE) * 18 + m]);
  const pruneFlip = buildPruneTable(N_FLIP * N_SLICE, ALL_MOVES,
    (i, m) => flip[((i / N_SLICE) | 0) * 18 + m] * N_SLICE + sliceMove[(i % N_SLICE) * 18 + m]);
  const pruneUrf = buildPruneTable(N_URF * 24 * 2, PHASE2_MOVES,
    (i, m) => (urf[((i / 48) | 0) * 18 + m] * 24 + sliceEdges[(((i / 2) | 0) % 24) * 18 + m]) * 2 + flipParity(i % 2, m));
  const pruneUrd = buildPruneTable(N_URD * 24 * 2, PHASE2_MOVES,
    (i, m) => (urd[((i / 48) | 0) * 18 + m] * 24 + sliceEdges[(((i / 2) | 0) % 24) * 18 + m]) * 2 + flipParity(i % 2, m));
  T = { twist, flip, sliceEdges, urf, urd, urul, ubdf, sliceMove, merge, pruneTwist, pruneFlip, pruneUrf, pruneUrd };
  return T;
}

// ---------------------------------------------------------------- search
// Moves allowed after a move of face `last` (face 6 = none yet): never the
// same face twice, and of an opposite pair only the lower face first, since
// opposite faces commute (U before D, R before L, F before B).
const NEXT_FACES = Array.from({ length: 7 }, (_, last) => {
  const out = [];
  for (let f = 0; f < 6; f++) if (last === 6 || (f !== last && f !== last - 3)) out.push(f);
  return out;
});
const NEXT1 = NEXT_FACES.map((faces) => faces.flatMap((f) => [f * 3, f * 3 + 1, f * 3 + 2]));
const NEXT2 = NEXT_FACES.map((faces) => PHASE2_MOVES.filter((m) => faces.includes((m / 3) | 0)));

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

const path = new Int8Array(40);
let nodesUsed = 0, nodeLimit = 0, exhausted = false;
let best = null, bestLen = 23;
let S = null; // start coordinates of the cube being solved

const dist1 = (flip, twist, slice) =>
  Math.max(T.pruneFlip[flip * N_SLICE + slice], T.pruneTwist[twist * N_SLICE + slice]);
const dist2 = (urd, urf, sperm, parity) =>
  Math.max(T.pruneUrd[(urd * 24 + sperm) * 2 + parity], T.pruneUrf[(urf * 24 + sperm) * 2 + parity]);

// Small insertion sort of candidate moves by the pruning distance they lead
// to, so good branches are tried first and bestLen shrinks early. One slot
// per search depth: a recursive call must not clobber its caller's list.
const candMoves = new Int16Array(80 * 18);
const candDist = new Int16Array(80 * 18);
function orderedMoves(slot, cands, scoreAfter) {
  const base = slot * 18;
  let n = 0;
  for (let k = 0; k < cands.length; k++) {
    const m = cands[k], d = scoreAfter(m);
    let j = n;
    while (j > 0 && candDist[base + j - 1] > d) { candMoves[base + j] = candMoves[base + j - 1]; candDist[base + j] = candDist[base + j - 1]; j--; }
    candMoves[base + j] = m; candDist[base + j] = d; n++;
  }
  return n;
}

// Phase 2: iterative deepening inside the subgroup. Returns the depth at
// which the cube is solved, or -1.
function phase2(depth, togo, urd, urf, sperm, parity, lastFace) {
  if (++nodesUsed > nodeLimit) { exhausted = true; return -1; }
  const d = dist2(urd, urf, sperm, parity);
  if (d === 0) return depth;
  if (d > togo) return -1;
  const cands = NEXT2[lastFace];
  const n = orderedMoves(depth + 40, cands, (m) => dist2(
    T.urd[urd * 18 + m], T.urf[urf * 18 + m], T.sliceEdges[sperm * 18 + m],
    parity ^ ((m % 3 !== 1) ? 1 : 0)));
  for (let k = 0; k < n; k++) {
    const m = candMoves[(depth + 40) * 18 + k];
    path[depth] = m;
    const r = phase2(depth + 1, togo - 1,
      T.urd[urd * 18 + m], T.urf[urf * 18 + m], T.sliceEdges[sperm * 18 + m],
      parity ^ ((m % 3 !== 1) ? 1 : 0), (m / 3) | 0);
    if (r >= 0) return r;
    if (exhausted) return -1;
  }
  return -1;
}

// Try to finish the phase-1 prefix of length `depth` with a phase-2 search.
// Skipped when the prefix ends in a phase-2 move: that move belongs to phase
// 2, and the same total solution is reachable from the shorter prefix.
function tryPhase2(depth) {
  if (depth > 0 && IN_PHASE2[path[depth - 1]]) return;
  let urf = S.urf, urul = S.urul, ubdf = S.ubdf, frtobr = S.frtobr, parity = S.parity;
  for (let i = 0; i < depth; i++) {
    const m = path[i];
    urf = T.urf[urf * 18 + m]; urul = T.urul[urul * 18 + m]; ubdf = T.ubdf[ubdf * 18 + m];
    frtobr = T.sliceEdges[frtobr * 18 + m]; parity ^= (m % 3 !== 1) ? 1 : 0;
  }
  const urd = T.merge[urul * N_UBDF + ubdf];
  if (urd < 0) return;
  const d2min = dist2(urd, urf, frtobr, parity);
  const d2max = bestLen - 1 - depth;
  for (let d2 = d2min; d2 <= d2max; d2++) {
    const r = phase2(depth, d2, urd, urf, frtobr, parity, depth === 0 ? 6 : (path[depth - 1] / 3) | 0);
    if (r >= 0) { best = Array.from(path.subarray(0, r)); bestLen = r; return; }
    if (exhausted) return;
  }
}

// Phase 1: iterative deepening towards the subgroup. At every node already
// in the subgroup, try finishing with phase 2.
function phase1(depth, togo, flip, twist, slice, lastFace) {
  if (++nodesUsed > nodeLimit) { exhausted = true; return; }
  const d = dist1(flip, twist, slice);
  if (d === 0) tryPhase2(depth);
  if (exhausted || togo === 0 || d > togo) return;
  const cands = NEXT1[lastFace];
  const n = orderedMoves(depth, cands, (m) =>
    dist1(T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.sliceMove[slice * 18 + m]));
  for (let k = 0; k < n; k++) {
    const m = candMoves[depth * 18 + k];
    path[depth] = m;
    phase1(depth + 1, togo - 1,
      T.flip[flip * 18 + m], T.twist[twist * 18 + m], T.sliceMove[slice * 18 + m], (m / 3) | 0);
    if (exhausted) return;
  }
}

// Shortest two-phase solution found within `budget` search nodes.
function solveCube(cube, budget) {
  const flip0 = COORD.flip.get(cube), twist0 = COORD.twist.get(cube), frtobr0 = COORD.sliceEdges.get(cube);
  S = {
    flip: flip0, twist: twist0, frtobr: frtobr0,
    urf: COORD.urfToDlf.get(cube), urul: COORD.urToUl.get(cube), ubdf: COORD.ubToDf.get(cube),
    parity: cornerParity(cube),
  };
  const slice0 = (frtobr0 / 24) | 0;
  nodesUsed = 0; nodeLimit = budget; exhausted = false;
  best = null; bestLen = 23;
  const d1min = dist1(flip0, twist0, slice0);
  for (let d1 = d1min; d1 < bestLen && !exhausted; d1++) {
    phase1(0, d1, flip0, twist0, slice0, 6);
  }
  return best;
}

// ---------------------------------------------------------------- driver
// Node budgets: a fixed pool shared across the set, so the run is fully
// deterministic and bounded by work, never by the clock.
const PER_CUBE_NODES = 12_000_000;
const TOTAL_NODE_POOL = 120_000_000;

// ---------------------------------------------------------------- whole-cube rotations (other axes)
// Solving with a different pair of faces as the phase-1 axis often finds a
// shorter solution. A rotation is derived from 3D geometry, not hard-coded:
// every facelet has a 3D position and outward normal (from the net); a proper
// rotation R moves facelet i to P[i] and renames its colour by the face R
// sends it to, so the rotated string is again a valid cube. A move on face g
// of the rotated cube is the same turn of face faceMap[g] of the original.
const FACE_POS = [
  (r, c) => [c - 1, 1, r - 1], (r, c) => [1, 1 - r, 1 - c], (r, c) => [c - 1, 1 - r, 1],
  (r, c) => [c - 1, -1, 1 - r], (r, c) => [-1, 1 - r, c - 1], (r, c) => [1 - c, 1 - r, -1],
];
const FACE_NRM = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];
const POS3 = new Array(54), NRM3 = new Array(54);
for (let i = 0; i < 54; i++) {
  const f = (i / 9) | 0, r = ((i % 9) / 3) | 0, c = i % 3;
  POS3[i] = FACE_POS[f](r, c); NRM3[i] = FACE_NRM[f];
}
const key3 = (p) => p.join(',');
const POS_INDEX = new Map();
for (let i = 0; i < 54; i++) POS_INDEX.set(key3(POS3[i]) + '|' + key3(NRM3[i]), i);
function makeRotation(rot) {
  const P = new Array(54);
  for (let i = 0; i < 54; i++) {
    P[i] = POS_INDEX.get(key3(rot(POS3[i])) + '|' + key3(rot(NRM3[i])));
  }
  const faceMap = new Array(6); // rotated face g -> original face
  for (let f = 0; f < 6; f++) {
    const to = FACE_NRM.findIndex((n) => key3(n) === key3(rot(FACE_NRM[f])));
    faceMap[to] = f;
  }
  return { P, faceMap };
}
// Identity (UD axis), tip forward (FB axis), roll right (RL axis).
const ROTATIONS = [
  makeRotation(([x, y, z]) => [x, y, z]),
  makeRotation(([x, y, z]) => [x, -z, y]),
  makeRotation(([x, y, z]) => [-y, x, z]),
];
function rotateFacelets(s, rot) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[rot.P[i]] = FACES[rot.faceMapInv[FACES.indexOf(s[i])]];
  return out.join('');
}
// faceMap maps rotated face -> original face; its inverse renames colours.
for (const rot of ROTATIONS) {
  rot.faceMapInv = new Array(6);
  for (let g = 0; g < 6; g++) rot.faceMapInv[rot.faceMap[g]] = g;
}
function unmapMoves(moves, rot) {
  return moves.map((m) => FACES[rot.faceMap[FACES.indexOf(m[0])]] + m.slice(1));
}

const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
initTables();
let pool = TOTAL_NODE_POOL;
const ids = readdirSync(I).sort();
for (const id of ids) {
  const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
  const budget = Math.min(PER_CUBE_NODES, pool);
  // Try each axis with a third of the budget and keep the shortest verified
  // solution. Deterministic: fixed split, no clock.
  let bestMoves = null;
  const perAxis = Math.max(1, (budget / ROTATIONS.length) | 0);
  for (const rot of ROTATIONS) {
    const rs = rotateFacelets(facelets, rot);
    const rcube = cubeFromFacelets(rs);
    const moves = solveCube(rcube, perAxis);
    pool -= nodesUsed;
    if (moves === null) continue;
    const names = unmapMoves(moves.map(moveName), rot);
    if (solves(facelets, names) && (bestMoves === null || names.length < bestMoves.length)) {
      bestMoves = names;
    }
    if (process.env.MAKEFUN_DEBUG) console.error(`${id} axis=${ROTATIONS.indexOf(rot)} len=${names.length} nodes=${nodesUsed}`);
  }
  const names = bestMoves ?? [];
  const ok = bestMoves !== null && solves(facelets, names);
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), (ok ? names.join(' ') : '') + '\n');
}
