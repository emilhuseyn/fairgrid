import { $, h, chrome, checkList, ruleLink, copyText, short } from './ui.js';
import { sampleRule, canonicalRule, compileRule, verifyAll, rulePay, inputBytes, decodeOutput, allInputs, PINS, NOT_INPUTS, money } from './payrule.js';
import { DEFAULT_PROCESSOR, readProcessor, publishCost, fmtOkb, dryRunPublish, walletPublish, explorerTx, explorerAddr } from './chain.js';
import { sha256Hex, toHex } from './circuit.js';

chrome('studio.html');

const STORE = 'fairgrid.studio.rule';
let rule = load();
let compiled = null;
let procInfo = null;
let published = null;

function load() {
  try { const s = localStorage.getItem(STORE); if (s) return canonicalRule(JSON.parse(s)); } catch { /* ignore */ }
  return canonicalRule(sampleRule());
}
function save() { try { localStorage.setItem(STORE, JSON.stringify(rule)); } catch { /* ignore */ } }

// ---------- rule editor ----------
function money0(units) { return units * rule.unit; }
function toUnits(v) { const n = Number(v); return Number.isFinite(n) && n >= 0 ? Math.round(n / rule.unit) : 0; }

function renderEditor() {
  $('#employer').value = rule.employer;
  $('#title').value = rule.title;
  $('#effective').value = rule.effectiveFrom;
  $('#currency').value = rule.currency;
  $('#unit').value = String(rule.unit);

  const t = $('#grid');
  t.replaceChildren();
  t.append(h('tr', {}, h('th', {}, 'Grade \\ step'), rule.steps.map((s, j) => h('th', {}, h('input', { class: 'name', value: s, 'aria-label': `Step ${j + 1} name`, oninput: (e) => { rule.steps[j] = e.target.value; changed(); } })))));
  rule.grades.forEach((g, i) => {
    t.append(h('tr', {},
      h('th', {}, h('input', { class: 'name', value: g, 'aria-label': `Grade ${i + 1} name`, oninput: (e) => { rule.grades[i] = e.target.value; changed(); } })),
      rule.grid[i].map((v, j) => h('td', {}, h('input', { type: 'number', min: 0, step: rule.unit, value: money0(v), 'aria-label': `${g}, ${rule.steps[j]}`, onchange: (e) => { rule.grid[i][j] = toUnits(e.target.value); e.target.value = money0(rule.grid[i][j]); changed(); } })))));
  });
  for (const key of ['performance', 'conditions']) {
    const tb = $(key === 'performance' ? '#perf' : '#cond');
    tb.replaceChildren();
    rule[key].forEach((p, i) => tb.append(h('tr', {},
      h('td', {}, h('input', { class: 'name', value: p.name, 'aria-label': `${key} ${i} name`, oninput: (e) => { p.name = e.target.value; changed(); } })),
      h('td', {}, h('input', { type: 'number', min: 0, step: rule.unit, value: money0(p.add), 'aria-label': `${key} ${i} amount`, onchange: (e) => { p.add = toUnits(e.target.value); e.target.value = money0(p.add); changed(); } })))));
  }
}

for (const [id, key] of [['employer', 'employer'], ['title', 'title'], ['effective', 'effectiveFrom'], ['currency', 'currency']]) {
  $('#' + id).addEventListener('input', (e) => { rule[key] = key === 'currency' ? e.target.value.toUpperCase() : e.target.value; changed(); });
}
$('#unit').addEventListener('change', (e) => {
  const nu = Number(e.target.value);
  const conv = (u) => Math.round((u * rule.unit) / nu);
  rule.grid = rule.grid.map((row) => row.map(conv));
  rule.performance.forEach((p) => { p.add = conv(p.add); });
  rule.conditions.forEach((p) => { p.add = conv(p.add); });
  rule.unit = nu;
  renderEditor();
  changed();
});
$('#loadDemo').addEventListener('click', () => { rule = canonicalRule(sampleRule()); renderEditor(); changed(); });

// ---------- compile ----------
const checks = checkList($('#checks'));
let timer = null;
function changed() {
  save();
  published = null;
  $('#pubOut').replaceChildren();
  $('#dryOut').replaceChildren();
  clearTimeout(timer);
  timer = setTimeout(recompile, 250);
}

async function recompile() {
  try {
    compiled = compileRule(rule);
  } catch (e) {
    compiled = null;
    checks('compile', 'no', 'Rule is not valid: ' + e.message);
    checks('exhaustive', 'skip', 'Fix the rule first.');
    $('#publish').disabled = true; $('#dryRun').disabled = true;
    return;
  }
  const v = verifyAll(compiled.rule, compiled.netlist, compiled.nIn, compiled.nOut);
  const hash = await sha256Hex(compiled.netlist);
  checks('compile', 'ok', `Compiled to ${compiled.gates} NAND gates. Netlist SHA-256 ${hash.slice(0, 20)}...`);
  checks('exhaustive', v.pass === 1024 ? 'ok' : 'no', `All 1,024 possible inputs simulated: ${v.pass} give exactly the table's pay.`);
  checks('pins', 'ok', '10 input pins, no memory: the output depends only on grade, step, performance band and conditions tier.');
  $('#kGates').textContent = compiled.gates.toLocaleString();
  $('#kBytes').textContent = compiled.netlist.length.toLocaleString();
  $('#kOut').textContent = compiled.nOut;
  $('#publish').disabled = v.pass !== 1024; $('#dryRun').disabled = v.pass !== 1024;
  showCost();
  renderRecord(hash);
}

function renderPins() {
  const box = $('#pinsViz');
  box.replaceChildren();
  for (const p of PINS) for (let b = 0; b < p.bits; b++) box.append(h('div', { title: p.label }, String(p.from + b), h('small', {}, `${p.name.slice(0, 5)}.${b}`)));
  $('#notInputs').textContent = 'Not an input, so the rule cannot use it: ' + NOT_INPUTS.join(', ') + '.';
}

// ---------- processor ----------
$('#proc').value = DEFAULT_PROCESSOR;
async function readProc() {
  const addr = $('#proc').value.trim();
  $('#procInfo').textContent = 'Reading the processor from X Layer...';
  try {
    procInfo = await readProcessor(addr);
    showCost();
  } catch (e) {
    procInfo = null;
    $('#procInfo').textContent = 'Could not read this processor: ' + e.message;
  }
}
function showCost() {
  if (!procInfo || !compiled) return;
  const left = procInfo.supplyCap - procInfo.minted;
  const cost = publishCost(procInfo, compiled.gates);
  $('#procInfo').replaceChildren(
    h('div', {}, h('span', { class: `pill ${procInfo.isCpu ? 'good' : 'bad'}` }, procInfo.isCpu ? 'Registered TapeOut processor' : 'NOT a TapeOut processor'), ' ',
      h('b', {}, procInfo.name), ' ', h('a', { href: explorerAddr(procInfo.processor), target: '_blank', rel: 'noopener' }, short(procInfo.processor))),
    h('div', { class: 'muted' }, `NAND supply left ${left.toLocaleString()} - mint price ${fmtOkb(procInfo.mintPrice, 6)} per gate - protocol fee ${fmtOkb(procInfo.protocolFee)} per mint - tapeout fee ${fmtOkb(procInfo.tapeoutFee)}`),
    h('div', {}, 'Cost to publish this rule: ', h('b', {}, fmtOkb(cost.total)), ` (mint ${compiled.gates} NAND ${fmtOkb(cost.mint)} + tapeout ${fmtOkb(cost.tapeout)}), plus X Layer gas.`));
  $('#publish').disabled = !procInfo.isCpu;
}
$('#readProc').addEventListener('click', readProc);

// ---------- dry run ----------
function testVectors() {
  const all = allInputs();
  const idx = [0, 1023, 7, 56, 63, 64, 448, 511, 512, 575, 960, 1016];
  let s = 11;
  while (idx.length < 20) { s = (s * 1103515245 + 12345) % 2147483648; idx.push(s % 1024); }
  return idx.map((k) => all[k]);
}

$('#dryRun').addEventListener('click', async () => {
  if (!compiled) return;
  const btn = $('#dryRun');
  btn.disabled = true;
  $('#pubStatus').textContent = 'Executing mint, tapeout and eval on live X Layer state (eth_simulateV1). Nothing is signed or sent...';
  $('#dryOut').replaceChildren();
  try {
    const vecs = testVectors();
    const dr = await dryRunPublish($('#proc').value.trim(), compiled.netlist, compiled.nIn, compiled.nOut, compiled.gates, vecs.map((x) => inputBytes(...x)));
    procInfo = dr.info; showCost();
    const rows = vecs.map((x, i) => {
      const o = dr.outputs[i];
      const chainV = o.ok ? decodeOutput(o.bytes, compiled.nOut) : null;
      const want = rulePay(compiled.rule, ...x);
      return { x, chainV, want, gas: o.gas, ok: chainV === want };
    });
    const allOk = rows.every((r) => r.ok);
    $('#pubStatus').textContent = '';
    $('#dryOut').replaceChildren(
      h('div', { class: `note ${allOk ? 'good' : 'bad'}` }, `Dry run on X Layer block state: tapeout would create circuit #${dr.circuitId} on ${dr.info.name}. `,
        `${rows.filter((r) => r.ok).length}/${rows.length} answers from the TapeOut contract's eval() equal the table. Tapeout gas ${dr.tapeoutGas.toLocaleString()}, eval gas about ${Math.max(...rows.map((r) => r.gas)).toLocaleString()} (free for readers).`),
      h('div', { style: 'max-height:260px;overflow:auto;margin-top:8px' }, h('table', {},
        h('tr', {}, h('th', {}, 'Grade'), h('th', {}, 'Step'), h('th', {}, 'Perf.'), h('th', {}, 'Cond.'), h('th', { class: 'num' }, 'eval() on X Layer'), h('th', { class: 'num' }, 'Table'), h('th', {}, '')),
        rows.map((r) => h('tr', {}, h('td', {}, r.x[0] + 1), h('td', {}, r.x[1] + 1), h('td', {}, r.x[2]), h('td', {}, r.x[3]),
          h('td', { class: 'num' }, r.chainV == null ? 'reverted' : money(compiled.rule, r.chainV)), h('td', { class: 'num' }, money(compiled.rule, r.want)),
          h('td', {}, h('span', { class: `pill ${r.ok ? 'good' : 'bad'}` }, r.ok ? 'match' : 'differs')))))));
  } catch (e) {
    $('#pubStatus').textContent = 'Dry run failed: ' + e.message;
  } finally {
    btn.disabled = false;
  }
});

// ---------- publish ----------
$('#publish').addEventListener('click', async () => {
  if (!compiled) return;
  if (!globalThis.ethereum) {
    $('#pubStatus').textContent = 'No browser wallet found. Install OKX Wallet or MetaMask, fund it with about 0.003 OKB on X Layer, and try again. The dry run works without a wallet.';
    return;
  }
  if (!procInfo) await readProc();
  if (!procInfo || !procInfo.isCpu) return;
  const cost = publishCost(procInfo, compiled.gates);
  const ok = confirm(`Publish "${rule.title}" on X Layer?\n\nYour wallet will send up to two transactions to TapeOut processor ${procInfo.name} (${procInfo.processor}):\n1. mint ${compiled.gates} NAND transistors: ${fmtOkb(cost.mint)}\n2. tape out the circuit: ${fmtOkb(cost.tapeout)}\nplus gas. A published circuit cannot be changed or deleted.`);
  if (!ok) return;
  const btn = $('#publish');
  btn.disabled = true;
  try {
    const res = await walletPublish(procInfo.processor, compiled.netlist, compiled.nIn, compiled.nOut, compiled.gates, (step, d) => {
      $('#pubStatus').textContent = step === 'mint' ? `Confirm in your wallet: mint ${d.need} NAND transistors...` : 'Confirm in your wallet: tape out the circuit...';
    });
    published = { processor: procInfo.processor, circuitId: String(res.circuitId), txHash: res.txHash };
    $('#pubStatus').textContent = '';
    const emp = ruleLink('check.html', rule, published);
    const rep = ruleLink('report.html', rule, published);
    $('#pubOut').replaceChildren(h('div', { class: 'note good' },
      h('div', {}, h('b', {}, `Published: circuit #${res.circuitId}`), ' in block ', res.blockNumber.toLocaleString(), '. ', h('a', { href: explorerTx(res.txHash), target: '_blank', rel: 'noopener' }, 'View transaction')),
      h('div', { class: 'row', style: 'margin-top:8px' },
        h('button', { class: 'btn', type: 'button', onclick: (e) => copyText(emp, e.target) }, 'Copy employee link'),
        h('a', { class: 'btn ghost', href: emp, target: '_blank' }, 'Open employee view'),
        h('a', { class: 'btn ghost', href: rep, target: '_blank' }, 'Open gap report'))));
    renderRecord(await sha256Hex(compiled.netlist));
  } catch (e) {
    $('#pubStatus').textContent = 'Not published: ' + (e.message || e);
  } finally {
    btn.disabled = false;
  }
});

// ---------- record ----------
function renderRecord(hash) {
  if (!compiled) return;
  const r = compiled.rule;
  const pubRows = published
    ? [['Status', `Published on X Layer as circuit #${published.circuitId}`], ['Processor', published.processor], ['Tapeout transaction', published.txHash], ['Employee link', ruleLink('check.html', r, published)]]
    : [['Status', 'Draft: not published']];
  $('#record').replaceChildren(
    h('table', {}, [
      ['Employer', r.employer], ['Rule', r.title], ['Effective from', r.effectiveFrom], ['Currency and unit', `${r.currency}, rounded to ${r.unit}`],
      ['Input pins', '10: grade (3 bits), step (3), performance band (2), conditions tier (2)'],
      ['Not inputs', NOT_INPUTS.join(', ')],
      ['Circuit', `${compiled.gates} NAND gates, ${compiled.netlist.length} bytes, ${compiled.nOut} output bits, no memory`],
      ['Netlist SHA-256', hash],
      ...pubRows,
    ].map(([k, v]) => h('tr', {}, h('th', { style: 'width:190px' }, k), h('td', { class: /SHA|transaction|Processor|link/.test(k) ? 'mono' : '' }, v)))),
    h('h3', { style: 'margin-top:14px' }, 'Pay table (base by grade and step)'),
    h('div', { style: 'overflow-x:auto' }, h('table', {},
      h('tr', {}, h('th', {}, ''), r.steps.map((s) => h('th', { class: 'num' }, s))),
      r.grades.map((g, i) => h('tr', {}, h('td', {}, g), r.grid[i].map((v) => h('td', { class: 'num' }, (v * r.unit).toLocaleString())))))),
    h('p', {}, 'Performance add-on: ', r.performance.map((p) => `${p.name} +${(p.add * r.unit).toLocaleString()}`).join('; '), '. Working-conditions allowance: ', r.conditions.map((p) => `${p.name} +${(p.add * r.unit).toLocaleString()}`).join('; '), '.'));
}
$('#printRec').addEventListener('click', () => window.print());

renderEditor();
renderPins();
recompile();
readProc();
