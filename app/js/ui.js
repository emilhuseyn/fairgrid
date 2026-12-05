import { sampleRule, compileRule, decodeRuleParam, encodeRuleParam, verifyAll } from './payrule.js';
import { readPublished, explorerTx, explorerAddr } from './chain.js';
import { PUBLISHED_DEMO } from './config.js';
import { sha256Hex } from './circuit.js';

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function h(tag, attrs = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return e;
}

export function esc(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

const NAV = [
  ['index.html', 'Overview'],
  ['studio.html', 'Studio (employer)'],
  ['check.html', 'Check my pay'],
  ['report.html', 'Gap report (HR)'],
];

export function chrome(active) {
  const header = h('header', { class: 'site' }, h('div', { class: 'in' },
    h('a', { class: 'logo', href: 'index.html', 'aria-label': 'FairGrid home' },
      h('span', { class: 'mark', 'aria-hidden': 'true' }, ...Array.from({ length: 9 }, () => h('i'))), 'FairGrid'),
    h('nav', { class: 'main' }, NAV.map(([href, label]) => h('a', { href, class: href === active ? 'on' : '' }, label)))));
  const footer = h('footer', { class: 'site' }, h('div', { class: 'in' },
    'FairGrid is a prototype built for X Layer TapeOut Accelerate 2026. Not affiliated with OKX or TapeOut. Not legal advice. ',
    'The demo employer and its payroll are fictional. ',
    h('a', { href: 'index.html#how' }, 'How it works')));
  document.body.prepend(header);
  document.body.append(footer);
}

// Where the rule on this page comes from: a shared link, the published demo, or the unpublished sample.
export function resolveSource() {
  const q = new URLSearchParams(location.hash.slice(1));
  let rule, pub = null, origin;
  if (q.get('r')) {
    rule = decodeRuleParam(q.get('r'));
    origin = 'link';
    if (q.get('p') && q.get('c') && q.get('tx')) pub = { processor: q.get('p'), circuitId: q.get('c'), txHash: q.get('tx') };
  } else if (PUBLISHED_DEMO) {
    rule = sampleRule();
    pub = PUBLISHED_DEMO;
    origin = 'demo';
  } else {
    rule = sampleRule();
    origin = 'sample';
  }
  return { rule, pub, origin };
}

export function ruleLink(page, rule, pub) {
  const q = new URLSearchParams();
  q.set('r', encodeRuleParam(rule));
  if (pub) { q.set('p', pub.processor); q.set('c', String(pub.circuitId)); q.set('tx', pub.txHash); }
  const base = location.href.replace(/[^/]*([#?].*)?$/, '');
  return `${base}${page}#${q.toString()}`;
}

// Integrity checks shared by the employee and HR pages. Calls back with each check as it completes.
export async function verifySource(src, onCheck) {
  const compiled = compileRule(src.rule);
  const localHash = await sha256Hex(compiled.netlist);
  const res = { compiled, localHash, published: false, netlist: compiled.netlist, nIn: compiled.nIn, nOut: compiled.nOut };
  onCheck('compile', 'ok', `Rule compiled in your browser: ${compiled.gates} NAND gates, ${compiled.netlist.length} bytes, SHA-256 ${localHash.slice(0, 16)}...`);
  if (!src.pub) {
    const v = verifyAll(compiled.rule, compiled.netlist, compiled.nIn, compiled.nOut);
    onCheck('exhaustive', v.pass === 1024 ? 'ok' : 'no', `All ${v.total} possible inputs simulated: ${v.pass} match the rule's table.`);
    onCheck('chain', 'skip', 'Not published on X Layer yet. The X Layer buttons on this page run it on live chain state in a dry run, without publishing.');
    return res;
  }
  onCheck('chain', 'wait', 'Reading the tapeout transaction from X Layer...');
  let p;
  try {
    p = await readPublished(src.pub.processor, src.pub.circuitId, src.pub.txHash);
  } catch (e) {
    onCheck('chain', 'no', `Could not read the publication: ${e.message}`);
    return res;
  }
  const same = p.netlist.length === compiled.netlist.length && p.netlist.every((b, i) => b === compiled.netlist[i]);
  const when = new Date(p.timestamp * 1000).toISOString().replace('T', ' ').slice(0, 16) + ' UTC';
  onCheck('chain', 'ok', h('span', {}, `Published as circuit #${src.pub.circuitId} on processor `, h('a', { href: explorerAddr(src.pub.processor), target: '_blank', rel: 'noopener' }, short(src.pub.processor)), ` in block ${p.blockNumber.toLocaleString()} (${when}) by `, h('a', { href: explorerAddr(p.author), target: '_blank', rel: 'noopener' }, short(p.author)), '. ', h('a', { href: explorerTx(src.pub.txHash), target: '_blank', rel: 'noopener' }, 'Transaction')));
  onCheck('bytes', same ? 'ok' : 'no', same
    ? 'The circuit on X Layer is byte-for-byte the circuit this rule compiles to, so the table you see is exactly what the chain computes.'
    : 'The circuit on X Layer is NOT what this rule compiles to. Do not trust this table.');
  const pinsOk = p.nIn === 10 && p.info.nIn === 10 && p.info.nOut === compiled.nOut && p.info.nState === 0;
  onCheck('pins', pinsOk ? 'ok' : 'no', `On-chain circuit has ${p.info.nIn} input pins, ${p.info.nOut} output pins and ${p.info.nState} memory bits: grade, step, performance band and conditions tier only.`);
  const v = verifyAll(compiled.rule, p.netlist, p.nIn, p.nOut);
  onCheck('exhaustive', v.pass === 1024 ? 'ok' : 'no', `All ${v.total} possible inputs simulated on the bytes read from X Layer: ${v.pass} match the table.`);
  Object.assign(res, { published: same && pinsOk && v.pass === 1024, pub: src.pub, chain: p, netlist: p.netlist, nIn: p.nIn, nOut: p.nOut });
  return res;
}

export function checkList(ul) {
  const items = new Map();
  return (key, state, content) => {
    let li = items.get(key);
    if (!li) { li = h('li'); items.set(key, li); ul.append(li); }
    li.className = state;
    li.replaceChildren(content.nodeType ? content : document.createTextNode(content));
  };
}

export function short(a) { return a ? `${a.slice(0, 6)}...${a.slice(-4)}` : ''; }

export async function copyText(text, btn) {
  try {
    await navigator.clipboard.writeText(text);
    if (btn) { const t = btn.textContent; btn.textContent = 'Copied'; setTimeout(() => { btn.textContent = t; }, 1500); }
  } catch {
    prompt('Copy this:', text);
  }
}
