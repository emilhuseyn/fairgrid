// A pay rule: grade x step grid plus a performance add-on and a working-conditions allowance.
// Compiled into a combinational NAND circuit with 10 input pins and no other inputs:
//   pins 0-2 grade (0-7), pins 3-5 step (0-7), pins 6-7 performance band (0-3), pins 8-9 conditions tier (0-3).
// The output is the monthly pay in "units" (rule.unit money per unit), LSB-first.

import { Builder, encodeNetlist, compileSim, simulate, intToBits, bitsToInt, packBits, unpackBits } from './circuit.js';

export const FORMAT = 'fairgrid/1';
export const PINS = [
  { name: 'grade', bits: 3, from: 0, label: 'Job grade (job evaluation result: skills, effort, responsibility)' },
  { name: 'step', bits: 3, from: 3, label: 'Step in grade (time in grade)' },
  { name: 'performance', bits: 2, from: 6, label: 'Performance band (documented review)' },
  { name: 'conditions', bits: 2, from: 8, label: 'Working-conditions allowance tier' },
];
export const N_IN = 10;
export const NOT_INPUTS = ['gender', 'age', 'nationality or ethnicity', 'part-time status', 'parental or sick leave', 'name', 'negotiation history'];

export function sampleRule() {
  const grades = ['G1 Associate', 'G2 Senior associate', 'G3 Specialist', 'G4 Coordinator', 'G5 Analyst / engineer', 'G6 Senior analyst / engineer', 'G7 Manager', 'G8 Head of function'];
  const steps = ['S1 0-1 yr', 'S2 1-2 yrs', 'S3 2-4 yrs', 'S4 4-6 yrs', 'S5 6-9 yrs', 'S6 9-12 yrs', 'S7 12-15 yrs', 'S8 15+ yrs'];
  const grid = grades.map((_, g) => {
    const base = Math.round((2400 * Math.pow(1.18, g)) / 10);
    return steps.map((__, s) => base + Math.round(base * 0.035 * s));
  });
  return {
    format: FORMAT,
    employer: 'Harbor & Co. (fictional demo employer)',
    title: 'Monthly base pay rule 2027',
    currency: 'EUR',
    unit: 10,
    period: 'month',
    effectiveFrom: '2027-01-01',
    grades,
    steps,
    grid,
    performance: [
      { name: 'P0 Developing', add: 0 },
      { name: 'P1 Meets expectations', add: 5 },
      { name: 'P2 Exceeds', add: 12 },
      { name: 'P3 Outstanding', add: 20 },
    ],
    conditions: [
      { name: 'C0 Standard hours', add: 0 },
      { name: 'C1 Shift work', add: 8 },
      { name: 'C2 Night or weekend', add: 16 },
      { name: 'C3 Hazardous duties', add: 24 },
    ],
  };
}

// Fixed key order so the same rule always serialises (and hashes) the same way.
export function canonicalRule(r) {
  return {
    format: FORMAT,
    employer: String(r.employer),
    title: String(r.title),
    currency: String(r.currency),
    unit: Number(r.unit),
    period: String(r.period),
    effectiveFrom: String(r.effectiveFrom),
    grades: r.grades.map(String),
    steps: r.steps.map(String),
    grid: r.grid.map((row) => row.map(Number)),
    performance: r.performance.map((p) => ({ name: String(p.name), add: Number(p.add) })),
    conditions: r.conditions.map((c) => ({ name: String(c.name), add: Number(c.add) })),
  };
}

export function validateRule(r) {
  const errs = [];
  const int = (v) => Number.isInteger(v) && v >= 0 && v <= 60000;
  if (r.format !== FORMAT) errs.push(`format must be ${FORMAT}`);
  if (!(r.unit > 0)) errs.push('unit must be positive');
  if (!Array.isArray(r.grades) || r.grades.length !== 8) errs.push('exactly 8 grades');
  if (!Array.isArray(r.steps) || r.steps.length !== 8) errs.push('exactly 8 steps');
  if (!Array.isArray(r.grid) || r.grid.length !== 8 || r.grid.some((row) => !Array.isArray(row) || row.length !== 8)) errs.push('grid must be 8 x 8');
  else r.grid.forEach((row, g) => row.forEach((v, s) => { if (!int(v)) errs.push(`grid[${g}][${s}] must be a whole number 0-60000`); }));
  for (const k of ['performance', 'conditions']) {
    if (!Array.isArray(r[k]) || r[k].length !== 4) errs.push(`exactly 4 ${k} entries`);
    else r[k].forEach((p, i) => { if (!int(p.add)) errs.push(`${k}[${i}].add must be a whole number`); });
  }
  return errs;
}

export function rulePay(r, g, s, p, c) {
  return r.grid[g][s] + r.performance[p].add + r.conditions[c].add;
}

export function outBitsFor(r) {
  const maxGrid = Math.max(...r.grid.flat());
  const maxP = Math.max(...r.performance.map((x) => x.add));
  const maxC = Math.max(...r.conditions.map((x) => x.add));
  return Math.max(1, Math.ceil(Math.log2(maxGrid + maxP + maxC + 1)));
}

function permutations(n) {
  const out = [];
  const rec = (pre, rest) => {
    if (!rest.length) { out.push(pre); return; }
    rest.forEach((x, i) => rec([...pre, x], [...rest.slice(0, i), ...rest.slice(i + 1)]));
  };
  rec([], [...Array(n).keys()]);
  return out;
}

// Re-index a table so that address bit k of the new table is canonical bit perm[k].
function permuteTable(table, perm) {
  const n = perm.length;
  const out = new Array(table.length);
  for (let a = 0; a < table.length; a++) {
    let canon = 0;
    for (let k = 0; k < n; k++) if ((a >> k) & 1) canon |= 1 << perm[k];
    out[a] = table[canon];
  }
  return out;
}

function bestOrder(table, nVars, width) {
  let best = null;
  for (const perm of permutations(nVars)) {
    const b = new Builder(nVars);
    const vars = perm.map((_, k) => b.input(k));
    b.rom(vars, permuteTable(table, perm), width);
    const n = b.elements.length;
    if (!best || n < best.n) best = { perm, n };
  }
  return best.perm;
}

// Grid ROM over (grade, step) and add-on ROM over (performance, conditions), then one adder.
export function compileRule(rule) {
  const r = canonicalRule(rule);
  const errs = validateRule(r);
  if (errs.length) throw new Error(errs.join('; '));
  const W = outBitsFor(r);
  const gridTable = [];
  for (let a = 0; a < 64; a++) gridTable.push(r.grid[a & 7][a >> 3]);
  const addTable = [];
  for (let a = 0; a < 16; a++) addTable.push(r.performance[a & 3].add + r.conditions[a >> 2].add);
  const gridW = Math.ceil(Math.log2(Math.max(...gridTable) + 1)) || 1;
  const addW = Math.ceil(Math.log2(Math.max(...addTable) + 1)) || 1;
  const permA = bestOrder(gridTable, 6, gridW);
  const permB = bestOrder(addTable, 4, addW);

  const b = new Builder(N_IN);
  const gridVars = permA.map((cb) => b.input(cb)); // canonical bits 0-5 = pins 0-5
  const addVars = permB.map((cb) => b.input(6 + cb)); // canonical bits 0-3 = pins 6-9
  const A = b.rom(gridVars, permuteTable(gridTable, permA), gridW);
  const B = b.rom(addVars, permuteTable(addTable, permB), addW);
  const sum = b.add(A, B, W);
  const fin = b.finish(sum);
  const netlist = encodeNetlist(fin.elements);
  return { rule: r, netlist, nIn: N_IN, nOut: W, gates: fin.elements.length, nand: fin.elements.length };
}

export function inputBits(g, s, p, c) {
  return [...intToBits(g, 3), ...intToBits(s, 3), ...intToBits(p, 2), ...intToBits(c, 2)];
}

export function inputBytes(g, s, p, c) {
  return packBits(inputBits(g, s, p, c));
}

export function decodeOutput(bytes, nOut) {
  return bitsToInt(unpackBits(bytes, nOut));
}

export function allInputs() {
  const out = [];
  for (let c = 0; c < 4; c++) for (let p = 0; p < 4; p++) for (let s = 0; s < 8; s++) for (let g = 0; g < 8; g++) out.push([g, s, p, c]);
  return out;
}

// Checks every one of the 1,024 possible inputs of a netlist against the rule's table.
export function verifyAll(rule, netlist, nIn, nOut) {
  const sim = compileSim(netlist, nIn, nOut);
  let pass = 0;
  const fails = [];
  for (const [g, s, p, c] of allInputs()) {
    const got = bitsToInt(simulate(sim, inputBits(g, s, p, c)));
    const want = rulePay(rule, g, s, p, c);
    if (got === want) pass++;
    else if (fails.length < 5) fails.push({ g, s, p, c, got, want });
  }
  return { pass, total: 1024, fails, gates: sim.gates };
}

export function simPay(netlist, nIn, nOut, g, s, p, c) {
  const sim = compileSim(netlist, nIn, nOut);
  return bitsToInt(simulate(sim, inputBits(g, s, p, c)));
}

export function money(rule, units) {
  const v = units * rule.unit;
  return `${rule.currency} ${v.toLocaleString('en-US')}`;
}

// URL-safe base64 of the canonical rule JSON (UTF-8).
export function encodeRuleParam(rule) {
  const json = JSON.stringify(canonicalRule(rule));
  const bytes = new TextEncoder().encode(json);
  let s = '';
  bytes.forEach((b) => { s += String.fromCharCode(b); });
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function decodeRuleParam(p) {
  const b64 = p.replace(/-/g, '+').replace(/_/g, '/');
  const s = atob(b64 + '==='.slice((b64.length + 3) % 4));
  const bytes = Uint8Array.from(s, (ch) => ch.charCodeAt(0));
  return canonicalRule(JSON.parse(new TextDecoder().decode(bytes)));
}
