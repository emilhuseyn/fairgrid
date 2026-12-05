// Gate-level circuit builder, TapeOut netlist codec and simulator.
// Netlist format and evaluation order follow the TapeOut processor:
//   signal 0 = constant 0, signal 1 = constant 1, signals 2..2+nIn-1 = input pins,
//   then one new signal per element in order; outputs are the last nOut signals.
//   NAND = opcode 0, a:u24, b:u24 (7 bytes). LATCH = 1, REF = 2 (decoded, never emitted here).
// Inputs and outputs are packed LSB-first: bit i lives in byte i>>3 at position i&7.

export const OP = { NAND: 0, LATCH: 1, REF: 2 };

export class Builder {
  constructor(nIn) {
    this.nIn = nIn;
    this.next = 2 + nIn;
    this.elements = [];
    this.cache = new Map();
    this.notOf = new Map();
  }
  get ZERO() { return 0; }
  get ONE() { return 1; }
  input(i) {
    if (i < 0 || i >= this.nIn) throw new RangeError(`input ${i} out of range`);
    return 2 + i;
  }
  raw(a, b) {
    const out = this.next++;
    this.elements.push({ op: OP.NAND, a, b, out });
    return out;
  }
  not(x) {
    if (x === 0) return 1;
    if (x === 1) return 0;
    if (this.notOf.has(x)) return this.notOf.get(x);
    const key = `n${x}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const o = this.raw(x, x);
    this.cache.set(key, o);
    this.notOf.set(o, x);
    return o;
  }
  nand(a, b) {
    if (a === 0 || b === 0) return 1;
    if (a === 1) return this.not(b);
    if (b === 1) return this.not(a);
    if (a === b) return this.not(a);
    if (this.notOf.get(a) === b || this.notOf.get(b) === a) return 1;
    if (a > b) [a, b] = [b, a];
    const key = `${a},${b}`;
    if (this.cache.has(key)) return this.cache.get(key);
    const o = this.raw(a, b);
    this.cache.set(key, o);
    return o;
  }
  and(a, b) { return this.not(this.nand(a, b)); }
  or(a, b) { return this.nand(this.not(a), this.not(b)); }
  xor(a, b) {
    if (a === 0) return b;
    if (b === 0) return a;
    if (a === 1) return this.not(b);
    if (b === 1) return this.not(a);
    if (a === b) return 0;
    const t = this.nand(a, b);
    return this.nand(this.nand(a, t), this.nand(b, t));
  }
  // s ? f1 : f0
  mux(s, f0, f1) {
    if (f0 === f1) return f0;
    if (s === 0) return f0;
    if (s === 1) return f1;
    if (f0 === 0 && f1 === 1) return s;
    if (f0 === 1 && f1 === 0) return this.not(s);
    if (f0 === 0) return this.and(s, f1);
    if (f1 === 0) return this.and(this.not(s), f0);
    if (f0 === 1) return this.nand(s, this.not(f1));
    if (f1 === 1) return this.nand(this.not(s), this.not(f0));
    return this.nand(this.nand(s, f1), this.nand(this.not(s), f0));
  }
  fullAdd(a, b, c) {
    if (c === 0) return { s: this.xor(a, b), c: this.and(a, b) };
    if (a === 0) return { s: this.xor(b, c), c: this.and(b, c) };
    if (b === 0) return { s: this.xor(a, c), c: this.and(a, c) };
    const t = this.nand(a, b);
    const x = this.nand(this.nand(a, t), this.nand(b, t));
    const u = this.nand(x, c);
    const s = this.nand(this.nand(x, u), this.nand(c, u));
    return { s, c: this.nand(t, u) };
  }
  // Unsigned ripple-carry add of two LSB-first bit vectors, result has `width` bits.
  add(xs, ys, width) {
    const out = [];
    let c = 0;
    for (let i = 0; i < width; i++) {
      const r = this.fullAdd(xs[i] ?? 0, ys[i] ?? 0, c);
      out.push(r.s);
      c = r.c;
    }
    return out;
  }
  // Read-only memory: vars are signals (LSB-first address), table[address] is an unsigned value.
  // Built as a shared reduced decision diagram, one multiplexer per distinct node.
  rom(vars, table, width) {
    const memo = new Map();
    const build = (level, arr) => {
      let same = true;
      for (let i = 1; i < arr.length; i++) if (arr[i] !== arr[0]) { same = false; break; }
      if (same) return arr[0] ? 1 : 0;
      const key = level + ':' + arr.join('');
      if (memo.has(key)) return memo.get(key);
      const half = arr.length >> 1;
      const lo = build(level - 1, arr.slice(0, half));
      const hi = build(level - 1, arr.slice(half));
      const node = this.mux(vars[level - 1], lo, hi);
      memo.set(key, node);
      return node;
    };
    const bits = [];
    for (let j = 0; j < width; j++) {
      bits.push(build(vars.length, table.map((v) => (v >> j) & 1)));
    }
    return bits;
  }
  // Appends buffers so that the last nOut signals are exactly `outs` (TapeOut reads outputs from the end).
  finish(outs) {
    const inv = outs.map((o) => this.raw(o, o));
    const fin = inv.map((n) => this.raw(n, n));
    return { nIn: this.nIn, nOut: outs.length, elements: this.elements, outputs: fin };
  }
}

export function encodeNetlist(elements) {
  const bytes = [];
  const u24 = (v) => {
    if (!Number.isInteger(v) || v < 0 || v > 0xffffff) throw new RangeError(`signal ${v} out of u24 range`);
    bytes.push((v >>> 16) & 255, (v >>> 8) & 255, v & 255);
  };
  for (const e of elements) {
    if (e.op !== OP.NAND) throw new Error('only NAND elements are emitted');
    bytes.push(OP.NAND);
    u24(e.a);
    u24(e.b);
  }
  return Uint8Array.from(bytes);
}

// Decodes any TapeOut netlist. REF elements are kept as records; this simulator refuses them.
export function decodeNetlist(bytes, nIn) {
  const els = [];
  let p = 0;
  let next = 2 + nIn;
  const u24 = () => { const v = (bytes[p] << 16) | (bytes[p + 1] << 8) | bytes[p + 2]; p += 3; return v; };
  while (p < bytes.length) {
    const op = bytes[p++];
    if (op === OP.NAND) {
      const a = u24(), b = u24(), out = next++;
      if (a >= out || b >= out) throw new Error(`NAND@${out} reads a later signal`);
      els.push({ op, a, b, out });
    } else if (op === OP.LATCH) {
      els.push({ op, d: u24(), out: next++ });
    } else if (op === OP.REF) {
      let cpu = '0x';
      for (let i = 0; i < 20; i++) cpu += bytes[p++].toString(16).padStart(2, '0');
      let id = 0n;
      for (let i = 0; i < 8; i++) id = (id << 8n) | BigInt(bytes[p++]);
      const ni = bytes[p++], no = bytes[p++];
      const ins = [];
      for (let i = 0; i < ni; i++) ins.push(u24());
      const outs = [];
      for (let i = 0; i < no; i++) outs.push(next++);
      els.push({ op, cpu, circuitId: id, ins, nOut: no, outs });
    } else {
      throw new Error(`unknown opcode ${op} at byte ${p - 1}`);
    }
  }
  return { elements: els, nSignals: next };
}

export function compileSim(bytes, nIn, nOut) {
  const { elements, nSignals } = decodeNetlist(bytes, nIn);
  for (const e of elements) if (e.op !== OP.NAND) throw new Error('only combinational NAND netlists are simulated here');
  if (nOut > nSignals - 2 - nIn) throw new Error('more outputs than elements');
  const n = elements.length;
  const A = new Int32Array(n), B = new Int32Array(n);
  elements.forEach((e, i) => { A[i] = e.a; B[i] = e.b; });
  return { nIn, nOut, nSignals, gates: n, A, B };
}

// bits: array of 0/1 of length nIn. Returns output bits (length nOut).
export function simulate(sim, bits) {
  const s = new Uint8Array(sim.nSignals);
  s[1] = 1;
  for (let i = 0; i < sim.nIn; i++) s[2 + i] = bits[i] ? 1 : 0;
  let k = 2 + sim.nIn;
  for (let i = 0; i < sim.gates; i++) s[k++] = s[sim.A[i]] & s[sim.B[i]] ? 0 : 1;
  const out = new Array(sim.nOut);
  for (let i = 0; i < sim.nOut; i++) out[i] = s[sim.nSignals - sim.nOut + i];
  return out;
}

export function packBits(bits) {
  const out = new Uint8Array(Math.max(1, Math.ceil(bits.length / 8)));
  bits.forEach((b, i) => { if (b) out[i >> 3] |= 1 << (i & 7); });
  return out;
}

export function unpackBits(bytes, n) {
  const out = new Array(n);
  for (let i = 0; i < n; i++) out[i] = (bytes[i >> 3] >> (i & 7)) & 1;
  return out;
}

export function bitsToInt(bits) {
  let v = 0;
  for (let i = bits.length - 1; i >= 0; i--) v = v * 2 + (bits[i] ? 1 : 0);
  return v;
}

export function intToBits(v, n) {
  const out = [];
  for (let i = 0; i < n; i++) out.push(Math.floor(v / 2 ** i) % 2);
  return out;
}

export function toHex(bytes) {
  return '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export function fromHex(hex) {
  const h = hex.replace(/^0x/, '');
  if (h.length % 2) throw new Error('odd hex length');
  const out = new Uint8Array(h.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.substr(i * 2, 2), 16);
  return out;
}

export async function sha256Hex(bytes) {
  const d = await globalThis.crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, '0')).join('');
}
