import { $, h, chrome, checkList, resolveSource, verifySource } from './ui.js';
import { simPay, inputBytes, decodeOutput } from './payrule.js';
import { parseCsv, analyse } from './report.js';
import { evalCircuit, dryRunPublish, DEFAULT_PROCESSOR } from './chain.js';

chrome('report.html');

const src = resolveSource();
const rule = src.rule;
let state = null;
let result = null;
const pct = (v) => (Number.isFinite(v) ? `${v.toFixed(1)}%` : 'n/a');
const eur = (v) => `${rule.currency} ${Math.round(v).toLocaleString()}`;

const checks = checkList($('#checks'));
const ready = verifySource(src, checks).then((st) => { state = st; return st; });

async function run(text, label) {
  try {
    await ready;
    const rows = parseCsv(text);
    result = analyse(rule, rows, (g, s, p, c) => simPay(state.netlist, state.nIn, state.nOut, g, s, p, c));
    $('#loadStatus').textContent = `${label}: ${rows.length} people analysed in your browser.`;
    render();
  } catch (e) {
    $('#loadStatus').textContent = 'Could not read the file: ' + e.message;
  }
}

$('#useDemo').addEventListener('click', async () => {
  const text = await (await fetch('data/demo-payroll.csv')).text();
  run(text, 'Synthetic demo payroll');
});
$('#file').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  if (f) run(await f.text(), f.name);
});

function render() {
  const { overall: o, byGrade, deviations, indicators: ind } = result;
  $('#out').classList.remove('hidden');
  $('#kMean').textContent = pct(o.meanGapPct);
  $('#kMedian').textContent = pct(o.medianGapPct);
  $('#kRule').textContent = pct(o.ruleGapPct);
  $('#kOff').textContent = pct(o.offRuleGapPct);
  const tot = Math.max(Math.abs(o.ruleGapPct) + Math.abs(o.offRuleGapPct), 0.0001);
  $('#bar').replaceChildren(
    h('span', { style: `width:${(Math.abs(o.ruleGapPct) / tot) * 100}%;background:var(--accent)` }),
    h('span', { style: `width:${(Math.abs(o.offRuleGapPct) / tot) * 100}%;background:var(--bad)` }));
  $('#barText').replaceChildren(
    `Women's mean pay is ${pct(o.meanGapPct)} below men's (${o.nF} women, ${o.nM} men${o.nOther ? `, ${o.nOther} not counted` : ''}). `,
    h('b', { style: 'color:var(--accent)' }, `${pct(o.ruleGapPct)} comes from the rule`),
    ' - women and men sit in different grades, steps, bands and tiers. ',
    h('b', { style: 'color:var(--bad)' }, `${pct(o.offRuleGapPct)} comes from pay outside the rule`),
    '. The first part is only as fair as the job evaluation and the reviews behind it; the second part has no published criterion at all.');

  const flag = (f) => f === 'jpa' ? h('span', { class: 'pill bad' }, 'Joint pay assessment risk') : f === 'watch' ? h('span', { class: 'pill warn' }, 'Explained by the rule - check the criteria') : h('span', { class: 'pill good' }, 'Below 5%');
  $('#byGrade').replaceChildren(
    h('tr', {}, ['Grade', 'Women', 'Men', 'Mean gap', 'Median gap', 'From the rule', 'Outside the rule', ''].map((t, i) => h('th', { class: i && i < 7 ? 'num' : '' }, t))),
    ...byGrade.map((g) => h('tr', {}, h('td', {}, g.name), h('td', { class: 'num' }, g.nF), h('td', { class: 'num' }, g.nM),
      h('td', { class: 'num' }, pct(g.meanGapPct)), h('td', { class: 'num' }, pct(g.medianGapPct)), h('td', { class: 'num' }, pct(g.ruleGapPct)), h('td', { class: 'num' }, pct(g.offRuleGapPct)),
      h('td', {}, g.nF && g.nM ? flag(g.flag) : h('span', { class: 'muted small' }, 'one sex only')))));

  $('#devs').replaceChildren(
    h('tr', {}, ['Employee', 'Gender', 'Position', 'Rule pays', 'Actually paid', 'Difference'].map((t, i) => h('th', { class: i > 2 ? 'num' : '' }, t))),
    ...(deviations.length ? deviations.map((r) => h('tr', {}, h('td', {}, r.id), h('td', {}, r.gender),
      h('td', { class: 'small' }, `${rule.grades[r.grade - 1]}, ${rule.steps[r.step - 1]}, P${r.performance}, C${r.conditions}`),
      h('td', { class: 'num' }, eur(r.rulePay)), h('td', { class: 'num' }, eur(r.pay)),
      h('td', { class: 'num' }, h('span', { class: `pill ${r.dev < 0 ? 'bad' : 'warn'}` }, `${r.dev > 0 ? '+' : ''}${Math.round(r.dev).toLocaleString()} (${((r.dev / r.rulePay) * 100).toFixed(1)}%)`))))
      : [h('tr', {}, h('td', { colspan: 6 }, 'Everyone is paid exactly what the rule gives.'))]));

  $('#varTbl').replaceChildren(
    h('tr', {}, h('td', {}, 'Mean gap in add-ons'), h('td', { class: 'num' }, pct(ind.variableMeanGapPct))),
    h('tr', {}, h('td', {}, 'Median gap in add-ons'), h('td', { class: 'num' }, pct(ind.variableMedianGapPct))),
    h('tr', {}, h('td', {}, 'Women receiving any add-on'), h('td', { class: 'num' }, pct(ind.pctFReceivingVariable))),
    h('tr', {}, h('td', {}, 'Men receiving any add-on'), h('td', { class: 'num' }, pct(ind.pctMReceivingVariable))));
  $('#quart').replaceChildren(
    h('tr', {}, h('th', {}, 'Quartile'), h('th', { class: 'num' }, 'Women'), h('th', { class: 'num' }, 'Men')),
    ...ind.quartiles.map((q) => h('tr', {}, h('td', {}, ['Lowest', 'Lower middle', 'Upper middle', 'Highest'][q.q - 1]), h('td', { class: 'num' }, pct(q.pctF)), h('td', { class: 'num' }, pct(q.pctM)))));

  const combos = new Set(result.rows.map((r) => `${r.grade - 1},${r.step - 1},${r.performance},${r.conditions}`));
  $('#chainIntro').textContent = state.published
    ? `Every "rule pays" figure above was computed by simulating the circuit bytes read from X Layer (circuit #${state.pub.circuitId}). This payroll uses ${combos.size} distinct positions; you can also ask the chain for each one with eval().`
    : `This rule is not published yet, so "rule pays" comes from the local simulator. The button executes the rule on live X Layer state in a dry run (tapeout + eval for the ${combos.size} distinct positions in this payroll), without publishing.`;
}

$('#spot').addEventListener('click', async () => {
  if (!result || !state) return;
  const btn = $('#spot');
  btn.disabled = true;
  const combos = [...new Set(result.rows.map((r) => `${r.grade - 1},${r.step - 1},${r.performance},${r.conditions}`))].map((k) => k.split(',').map(Number));
  let agree = 0;
  try {
    if (state.published) {
      for (let i = 0; i < combos.length; i += 6) {
        const part = combos.slice(i, i + 6);
        $('#spotStatus').textContent = `eval() on X Layer: ${i}/${combos.length}...`;
        const outs = await Promise.all(part.map((x) => evalCircuit(state.pub.processor, state.pub.circuitId, inputBytes(...x))));
        outs.forEach((o, j) => { if (decodeOutput(o, state.nOut) === simPay(state.netlist, state.nIn, state.nOut, ...part[j])) agree++; });
      }
      $('#spotStatus').replaceChildren(h('span', { class: `pill ${agree === combos.length ? 'good' : 'bad'}` }, `${agree}/${combos.length} positions: X Layer eval() equals the report`));
    } else {
      const c = state.compiled;
      for (let i = 0; i < combos.length; i += 40) {
        const part = combos.slice(i, i + 40);
        $('#spotStatus').textContent = `Dry run on X Layer state: ${i}/${combos.length}...`;
        const dr = await dryRunPublish(DEFAULT_PROCESSOR, c.netlist, c.nIn, c.nOut, c.gates, part.map((x) => inputBytes(...x)));
        dr.outputs.forEach((o, j) => { if (o.ok && decodeOutput(o.bytes, c.nOut) === simPay(state.netlist, state.nIn, state.nOut, ...part[j])) agree++; });
      }
      $('#spotStatus').replaceChildren(h('span', { class: `pill ${agree === combos.length ? 'good' : 'bad'}` }, `${agree}/${combos.length} positions: TapeOut eval() in the dry run equals the report`));
    }
  } catch (e) {
    $('#spotStatus').textContent = 'Stopped: ' + e.message;
  } finally {
    btn.disabled = false;
  }
});
