import { $, h, chrome, checkList, resolveSource, verifySource, copyText } from './ui.js';
import { inputBits, inputBytes, decodeOutput, rulePay, simPay, money, NOT_INPUTS, PINS } from './payrule.js';
import { evalCircuit, dryRunPublish, DEFAULT_PROCESSOR, explorerAddr } from './chain.js';

chrome('check.html');

const src = resolveSource();
const rule = src.rule;
let state = null;

$('#ruleTitle').textContent = `${rule.title}`;
$('#ruleSub').textContent = `${rule.employer} - effective from ${rule.effectiveFrom}. ${src.pub ? 'Published on X Layer.' : 'Preview: this rule is not published on X Layer yet.'}`;
$('#notIn').textContent = NOT_INPUTS.join(', ');

const fill = (sel, names) => { $(sel).replaceChildren(...names.map((n, i) => h('option', { value: i }, n))); };
fill('#g', rule.grades);
fill('#s', rule.steps);
fill('#p', rule.performance.map((x) => `${x.name} (+${(x.add * rule.unit).toLocaleString()})`));
fill('#c', rule.conditions.map((x) => `${x.name} (+${(x.add * rule.unit).toLocaleString()})`));
$('#g').value = 4; $('#s').value = 3; $('#p').value = 1; $('#c').value = 0;

const sel = () => ['#g', '#s', '#p', '#c'].map((s) => Number($(s).value));

function showBits() {
  const bits = inputBits(...sel());
  const box = $('#bits');
  box.replaceChildren();
  let k = 0;
  for (const p of PINS) for (let b = 0; b < p.bits; b++, k++) box.append(h('div', { class: bits[k] ? 'b1' : '', title: p.label }, String(bits[k]), h('small', {}, `${p.name.slice(0, 5)}.${b}`)));
}

let lastChain = null;
let lastLocal = null;
function update() {
  showBits();
  lastChain = null;
  $('#chainStatus').textContent = '';
  const [g, s, p, c] = sel();
  const units = state ? simPay(state.netlist, state.nIn, state.nOut, g, s, p, c) : rulePay(rule, g, s, p, c);
  lastLocal = units;
  $('#pay').textContent = `${money(rule, units)} / ${rule.period}`;
  $('#paySrc').textContent = state && state.published
    ? 'Local simulation of the circuit read from X Layer. Press "Ask X Layer" to get the answer from the chain itself.'
    : 'Local simulation of the compiled circuit. Press "Ask X Layer" to execute it on live X Layer state.';
  $('#cmp').replaceChildren();
}
['#g', '#s', '#p', '#c'].forEach((s) => $(s).addEventListener('change', update));

$('#askChain').addEventListener('click', async () => {
  const [g, s, p, c] = sel();
  const btn = $('#askChain');
  btn.disabled = true;
  try {
    let units, how;
    if (state && state.published) {
      $('#chainStatus').textContent = 'Calling eval() on X Layer...';
      const out = await evalCircuit(state.pub.processor, state.pub.circuitId, inputBytes(g, s, p, c));
      units = decodeOutput(out, state.nOut);
      how = h('span', {}, `X Layer answered with eval(${state.pub.circuitId}, ${toHexByte(inputBytes(g, s, p, c))}) on `, h('a', { href: explorerAddr(state.pub.processor), target: '_blank', rel: 'noopener' }, 'the processor'), ` - ${money(rule, units)}.`);
    } else {
      $('#chainStatus').textContent = 'Unpublished rule: running mint, tapeout and eval on live X Layer state (eth_simulateV1)...';
      const c0 = state ? state.compiled : null;
      const dr = await dryRunPublish(DEFAULT_PROCESSOR, c0.netlist, c0.nIn, c0.nOut, c0.gates, [inputBytes(g, s, p, c)]);
      units = decodeOutput(dr.outputs[0].bytes, c0.nOut);
      how = `Dry run on X Layer state: the TapeOut contract taped this rule out as would-be circuit #${dr.circuitId} on ${dr.info.name} and its eval() returned ${money(rule, units)}. Nothing was published.`;
    }
    const local = lastLocal;
    lastChain = units;
    $('#chainStatus').replaceChildren(h('span', { class: `pill ${units === local ? 'good' : 'bad'}` }, units === local ? 'chain agrees' : 'chain differs'));
    $('#paySrc').replaceChildren(how);
  } catch (e) {
    $('#chainStatus').textContent = 'Could not reach X Layer: ' + e.message;
  } finally {
    btn.disabled = false;
  }
});

function toHexByte(bytes) { return '0x' + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join(''); }

$('#compare').addEventListener('click', () => {
  const actual = Number($('#actual').value);
  if (!Number.isFinite(actual) || actual <= 0) return;
  const [g, s, p, c] = sel();
  const units = state ? simPay(state.netlist, state.nIn, state.nOut, g, s, p, c) : rulePay(rule, g, s, p, c);
  const due = units * rule.unit;
  const diff = actual - due;
  const cur = rule.currency;
  let note;
  if (Math.abs(diff) < rule.unit / 2) note = h('div', { class: 'note good' }, `Your pay matches the rule: ${cur} ${due.toLocaleString()}.`);
  else if (diff < 0) note = h('div', { class: 'note bad' }, `You are paid ${cur} ${(-diff).toLocaleString()} a month less than the rule gives for your position (${cur} ${due.toLocaleString()}). That is ${((-diff / due) * 100).toFixed(1)}% below. Check that grade, step, band and tier are right; if they are, you can ask your employer to explain.`, h('div', { style: 'margin-top:8px' }, h('button', { class: 'btn', type: 'button', onclick: () => draftLetter(actual, due) }, 'Draft an information request')));
  else note = h('div', { class: 'note' }, `You are paid ${cur} ${diff.toLocaleString()} a month more than the rule gives (${cur} ${due.toLocaleString()}). Pay above the rule should rest on a documented reason.`);
  $('#cmp').replaceChildren(note);
});

function draftLetter(actual, due) {
  const [g, s, p, c] = sel();
  const cur = rule.currency;
  const pubLine = state && state.published
    ? `The rule is published on the X Layer blockchain as TapeOut circuit #${state.pub.circuitId} on processor ${state.pub.processor} (transaction ${state.pub.txHash}).`
    : 'The rule was shared with me as a FairGrid rule link.';
  $('#letter').textContent = `To: HR department, ${rule.employer}
Subject: Request for pay information under Article 7 of Directive (EU) 2023/970

Dear HR team,

I am writing to request information about my pay, as provided for by Article 7 of Directive (EU) 2023/970 and the national law that implements it.

According to the published pay rule "${rule.title}" (effective from ${rule.effectiveFrom}), my position is:
- Job grade: ${rule.grades[g]}
- Step: ${rule.steps[s]}
- Performance band: ${rule.performance[p].name}
- Working conditions: ${rule.conditions[c].name}

For this position the rule gives a monthly base pay of ${cur} ${due.toLocaleString()}. My current monthly base pay is ${cur} ${actual.toLocaleString()}, which is ${cur} ${(due - actual).toLocaleString()} lower.
${pubLine}

Please provide in writing:
1. My individual pay level and how it was determined, including which grade, step, band and tier you have recorded for me.
2. The average pay levels, broken down by sex, for the category of workers performing the same work or work of equal value as me.
3. If my pay differs from the published rule, the reason for the difference and the criteria behind it.

I understand you are required to reply within a reasonable period and at the latest within two months of this request.

Kind regards,
[Your name]
[Employee number]
[Date]`;
  $('#letterCard').classList.remove('hidden');
  $('#letterCard').scrollIntoView({ behavior: 'smooth' });
}
$('#copyLetter').addEventListener('click', (e) => copyText($('#letter').innerText, e.target));

const checks = checkList($('#checks'));
update();
verifySource(src, checks).then((st) => { state = st; update(); }).catch((e) => checks('err', 'no', e.message));
