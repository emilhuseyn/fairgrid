// Pay gap analysis against a frozen pay rule. Runs entirely in the browser; payroll data is never uploaded.
// Gap decomposition (exact): (mM - mF)/mM = (rM - rF)/mM + (dM - dF)/mM,
// where m = actual pay, r = pay the rule gives, d = m - r (pay outside the rule).

export const COLUMNS = ['employee_id', 'gender', 'grade', 'step', 'performance', 'conditions', 'monthly_base_pay'];

export function parseCsv(text) {
  const lines = text.replace(/\r/g, '').split('\n').filter((l) => l.trim() && !l.trim().startsWith('#'));
  if (!lines.length) throw new Error('empty file');
  const head = lines[0].split(',').map((h) => h.trim().toLowerCase());
  const idx = COLUMNS.map((c) => head.indexOf(c));
  const missing = COLUMNS.filter((c, i) => idx[i] < 0);
  if (missing.length) throw new Error('missing columns: ' + missing.join(', '));
  return lines.slice(1).map((l, n) => {
    const f = l.split(',').map((x) => x.trim());
    const num = (k, lo, hi) => {
      const v = Number(f[idx[COLUMNS.indexOf(k)]]);
      if (!Number.isFinite(v) || v < lo || v > hi) throw new Error(`row ${n + 2}: ${k} must be ${lo}-${hi}`);
      return v;
    };
    return {
      id: f[idx[0]],
      gender: (f[idx[1]] || '').toUpperCase(),
      grade: num('grade', 1, 8),
      step: num('step', 1, 8),
      performance: num('performance', 0, 3),
      conditions: num('conditions', 0, 3),
      pay: num('monthly_base_pay', 0, 1e7),
    };
  });
}

const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
function median(a) {
  if (!a.length) return NaN;
  const s = [...a].sort((x, y) => x - y);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}
const gapPct = (m, f) => ((m - f) / m) * 100;

function group(rows) {
  const F = rows.filter((r) => r.gender === 'F');
  const M = rows.filter((r) => r.gender === 'M');
  const mM = mean(M.map((r) => r.pay)), mF = mean(F.map((r) => r.pay));
  const rM = mean(M.map((r) => r.rulePay)), rF = mean(F.map((r) => r.rulePay));
  const dM = mean(M.map((r) => r.dev)), dF = mean(F.map((r) => r.dev));
  const ok = F.length > 0 && M.length > 0;
  return {
    nF: F.length, nM: M.length, nOther: rows.length - F.length - M.length,
    meanF: mF, meanM: mM,
    meanGapPct: ok ? gapPct(mM, mF) : NaN,
    medianGapPct: ok ? gapPct(median(M.map((r) => r.pay)), median(F.map((r) => r.pay))) : NaN,
    ruleGapPct: ok ? ((rM - rF) / mM) * 100 : NaN,
    offRuleGapPct: ok ? ((dM - dF) / mM) * 100 : NaN,
  };
}

// payUnits(g, s, p, c) returns the rule's pay in units for 0-based grade/step and band/tier.
export function analyse(rule, rows, payUnits) {
  const out = rows.map((r) => {
    const units = payUnits(r.grade - 1, r.step - 1, r.performance, r.conditions);
    const rulePay = units * rule.unit;
    const variable = (rule.performance[r.performance].add + rule.conditions[r.conditions].add) * rule.unit;
    return { ...r, units, rulePay, dev: r.pay - rulePay, variable };
  });
  const overall = group(out);
  const byGrade = rule.grades.map((name, g) => {
    const rs = out.filter((r) => r.grade === g + 1);
    const s = group(rs);
    const flag = Math.abs(s.offRuleGapPct) >= 5 ? 'jpa' : Math.abs(s.meanGapPct) >= 5 ? 'watch' : 'ok';
    return { grade: g + 1, name, n: rs.length, ...s, flag };
  });
  const F = out.filter((r) => r.gender === 'F'), M = out.filter((r) => r.gender === 'M');
  const varF = F.map((r) => r.variable), varM = M.map((r) => r.variable);
  const sorted = [...out].filter((r) => r.gender === 'F' || r.gender === 'M').sort((a, b) => a.pay - b.pay);
  const quartiles = [0, 1, 2, 3].map((q) => {
    const part = sorted.slice(Math.floor((q * sorted.length) / 4), Math.floor(((q + 1) * sorted.length) / 4));
    const f = part.filter((r) => r.gender === 'F').length;
    return { q: q + 1, n: part.length, pctF: (f / part.length) * 100, pctM: ((part.length - f) / part.length) * 100 };
  });
  const indicators = {
    meanGapPct: overall.meanGapPct,
    medianGapPct: overall.medianGapPct,
    variableMeanGapPct: gapPct(mean(varM), mean(varF)),
    variableMedianGapPct: gapPct(median(varM), median(varF)),
    pctFReceivingVariable: (F.filter((r) => r.variable > 0).length / F.length) * 100,
    pctMReceivingVariable: (M.filter((r) => r.variable > 0).length / M.length) * 100,
    quartiles,
  };
  const deviations = out.filter((r) => Math.abs(r.dev) >= 1).sort((a, b) => a.dev - b.dev);
  return { rows: out, overall, byGrade, indicators, deviations };
}
