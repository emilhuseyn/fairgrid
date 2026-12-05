// node tests/run.mjs            local tests only
// node tests/run.mjs --chain    also runs read-only checks against X Layer mainnet (no keys, no transactions)
import { sampleRule, compileRule, verifyAll, rulePay, inputBytes, decodeOutput, canonicalRule, encodeRuleParam, decodeRuleParam, allInputs } from '../app/js/payrule.js';
import { decodeNetlist, encodeNetlist } from '../app/js/circuit.js';
import { analyse, parseCsv } from '../app/js/report.js';
import { readFileSync } from 'node:fs';

const chain = process.argv.includes('--chain');
let failed = 0;
const ok = (cond, msg) => { console.log(`${cond ? 'PASS' : 'FAIL'}  ${msg}`); if (!cond) failed++; };

// 1. the sample rule compiles and every input matches the table
const rule = sampleRule();
const c = compileRule(rule);
const v = verifyAll(c.rule, c.netlist, c.nIn, c.nOut);
ok(v.pass === 1024, `sample rule: ${v.pass}/1024 inputs match the table (${c.gates} NAND gates, ${c.netlist.length} bytes, ${c.nOut} output bits)`);

// 2. netlist codec round trip
const dec = decodeNetlist(c.netlist, c.nIn);
ok(encodeNetlist(dec.elements).every((b, i) => b === c.netlist[i]), 'netlist decode/encode round trip is byte-exact');

// 3. compilation is deterministic (employees recompile the rule and compare bytes with the chain)
const c2 = compileRule(decodeRuleParam(encodeRuleParam(rule)));
ok(c2.netlist.length === c.netlist.length && c2.netlist.every((b, i) => b === c.netlist[i]), 'rule -> link -> rule recompiles to identical bytes');

// 4. random rules, including irregular grids, all verify exhaustively
let seed = 7;
const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed % n; };
let allGood = true;
let maxGates = 0;
for (let t = 0; t < 25; t++) {
  const r = canonicalRule(sampleRule());
  r.grid = r.grid.map((row) => row.map(() => rnd(t % 2 ? 4000 : 900)));
  r.performance.forEach((p) => { p.add = rnd(60); });
  r.conditions.forEach((x) => { x.add = rnd(60); });
  const cc = compileRule(r);
  const vv = verifyAll(cc.rule, cc.netlist, cc.nIn, cc.nOut);
  maxGates = Math.max(maxGates, cc.gates);
  if (vv.pass !== 1024) { allGood = false; console.log('  random rule failed', t, vv.fails); }
}
ok(allGood, `25 random rules (grids up to 4,000 units) verify 1024/1024 each; largest circuit ${maxGates} gates`);

// 5. the demo payroll analyses as expected
const rows = parseCsv(readFileSync(new URL('../app/data/demo-payroll.csv', import.meta.url), 'utf8'));
const a = analyse(c.rule, rows, (g, s, p, x) => rulePay(c.rule, g, s, p, x));
ok(rows.length === 120 && a.deviations.length > 0, `demo payroll: ${rows.length} rows, ${a.deviations.length} paid off-rule, raw gap ${a.overall.meanGapPct.toFixed(1)}%, off-rule gap ${a.overall.offRuleGapPct.toFixed(1)}%`);

if (chain) {
  const ch = await import('../app/js/chain.js');
  // 6. eval encoding against a circuit already on X Layer (an 8-bit adder: inputs a = bits 0-7, b = bits 8-15)
  const adderCpu = '0x1900801e311184063b9d9c119c9d98aa4950e12c';
  const out = await ch.evalCircuit(adderCpu, 1, Uint8Array.from([200, 100]));
  ok(out[0] + out[1] * 256 === 300, `live eval on X Layer: 200 + 100 = ${out[0] + out[1] * 256} (third-party adder circuit #1 on ${adderCpu})`);

  // 7. the default processor is a real TapeOut processor with NAND supply left
  const info = await ch.readProcessor(ch.DEFAULT_PROCESSOR);
  const cost = ch.publishCost(info, c.gates);
  ok(info.isCpu && info.supplyCap - info.minted > BigInt(c.gates), `processor "${info.name}" is registered with the TapeOut factory; publish cost ${ch.fmtOkb(cost.total)} (mint ${ch.fmtOkb(cost.mint)} + tapeout ${ch.fmtOkb(cost.tapeout)})`);

  // 8. full publish dry run on live state: mint, tapeout, then eval the new circuit on 40 inputs
  const all = allInputs();
  const picks = [0, 1023, 7, 63, 64, 511, 512, 1000];
  for (let i = 0; i < 32; i++) picks.push(rnd(1024));
  const vecs = picks.map((k) => all[k]);
  const dr = await ch.dryRunPublish(ch.DEFAULT_PROCESSOR, c.netlist, c.nIn, c.nOut, c.gates, vecs.map((x) => inputBytes(...x)));
  const agree = dr.outputs.every((o, i) => o.ok && decodeOutput(o.bytes, c.nOut) === rulePay(c.rule, ...vecs[i]));
  const maxGas = Math.max(...dr.outputs.map((o) => o.gas));
  ok(agree, `dry run on X Layer state: tapeout would create circuit #${dr.circuitId} (tapeout gas ${dr.tapeoutGas.toLocaleString()}); ${dr.outputs.length}/${dr.outputs.length} on-chain evals equal the table; eval gas up to ${maxGas.toLocaleString()}`);
}

console.log(failed ? `\n${failed} FAILED` : '\nall passed');
process.exit(failed ? 1 : 0);
