// 卒業判定と履修計画の計算エンジン。約束事は docs/engine-contract.md。
// 純粋関数のみ。LLM・日付・DOM・乱数には触れず、引数は書き換えない。

/**
 * @typedef {string} TermId  '2026a'（前期） / '2026b'（後期）
 * @typedef {{ id:string, name:string, min:number, max?:number, ruleId:string }} Category
 * @typedef {{ totalMin:number, cap:number, categories:Category[], mandatory:string[][],
 *             thesis:{ courseIds:string[], minCredits:number } }} Model
 * @typedef {{ id:string, name:string, categoryId:string|null, credits:number, countsTowardCap?:boolean,
 *             halves:('a'|'b')[], slots:{day:number, period:number}[], prereqs?:string[], hours:number,
 *             interest:number, lottery?:boolean }} Course
 * @typedef {{ model:Model, courses:Record<string, Course> }} World
 * @typedef {{ entryYear:number, currentTerm:TermId,
 *             results:{courseId:string, term:TermId, outcome:'passed'|'failed'}[],
 *             placements:Record<string, TermId>, official:{credits:Record<string, number>}|null,
 *             manual:{id:string, name:string, credits:number, categoryId:string}[],
 *             reflections:Record<string, {hours:number}>, capOverride:Record<TermId, number> }} State
 * @typedef {{ terms:TermId[], weights:{interest:number, balance:number, days:number, stay?:number},
 *             locked?:TermId[], forced?:string[], exclude?:string[] }} SolveOptions
 */

/* ---------- 学期 ---------- */

/** @param {TermId} term @returns {TermId} */
export function nextTerm(term) {
  const year = Number(term.slice(0, 4));
  return term.endsWith('a') ? `${year}b` : `${year + 1}a`;
}

/** 両端を含む。from が to より後なら空。 @param {TermId} from @param {TermId} to @returns {TermId[]} */
export function termRange(from, to) {
  const out = [];
  for (let t = from; t <= to; t = nextTerm(t)) out.push(t);
  return out;
}

/** @param {TermId} term @param {number} entryYear */
export function gradeLabel(term, entryYear) {
  const grade = Number(term.slice(0, 4)) - entryYear + 1;
  return `${grade}年${term.endsWith('a') ? '前期' : '後期'}`;
}

/** @param {TermId} term @returns {{year:number, month:number}} */
export function graduationMonth(term) {
  const year = Number(term.slice(0, 4));
  return term.endsWith('a') ? { year, month: 9 } : { year: year + 1, month: 3 };
}

function engPrevTerm(term) {
  const year = Number(term.slice(0, 4));
  return term.endsWith('b') ? `${year}a` : `${year - 1}b`;
}

/* ---------- 共通の下ごしらえ ---------- */

function engCmp(a, b) {
  return a < b ? -1 : a > b ? 1 : 0;
}

// 単位の足し算で出る浮動小数の誤差をならす。
function engRound(x) {
  return Math.round(x * 1e6) / 1e6;
}

function engPassed(state) {
  return new Set(state.results.filter((r) => r.outcome === 'passed').map((r) => r.courseId));
}

// 今の学期に落とした科目。同じ学期には入れ直せないが、CAP は使ったまま。
function engFailedNow(state) {
  return new Set(state.results
    .filter((r) => r.outcome === 'failed' && r.term === state.currentTerm)
    .map((r) => r.courseId));
}

// 実行されうる計画。過去の学期、未知の科目、今の学期に落とした科目の置き直しは除く。
function engPlan(world, state) {
  const failedNow = engFailedNow(state);
  return Object.entries(state.placements)
    .filter(([id, term]) => world.courses[id] && term >= state.currentTerm
      && !(term === state.currentTerm && failedNow.has(id)))
    .sort((x, y) => engCmp(x[1], y[1]) || engCmp(x[0], y[0]));
}

function engTermIds(world, state, term) {
  return engPlan(world, state).filter(([, t]) => t === term).map(([id]) => id);
}

function engCapOf(world, state, term) {
  return state.capOverride[term] ?? world.model.cap;
}

function engCapCredits(course) {
  return course.countsTowardCap === false ? 0 : course.credits;
}

function engDayBits(course) {
  return course.slots.reduce((m, s) => m | (1 << s.day), 0);
}

// 曜日5 x 時限5 を 25 ビットにする。
function engSlotBits(course) {
  return course.slots.reduce((m, s) => m | (1 << (s.day * 5 + s.period - 1)), 0);
}

function engBitCount(x) {
  let n = 0;
  for (let v = x; v; v &= v - 1) n++;
  return n;
}

function engZeroByCategory(world) {
  return Object.fromEntries(world.model.categories.map((c) => [c.id, 0]));
}

function engBasis(world, state) {
  if (!state.official) return earnedByCategory(world, state);
  const out = engZeroByCategory(world);
  for (const id of Object.keys(out)) out[id] = state.official.credits[id] ?? 0;
  return out;
}

function engManual(world, state) {
  const out = engZeroByCategory(world);
  for (const m of state.manual) if (m.categoryId in out) out[m.categoryId] += m.credits;
  return out;
}

/* ---------- 修得単位と公式値の突き合わせ ---------- */

/** 合格した科目だけを1回ずつ数える。手動の単位は含めない。 @param {World} world @param {State} state */
export function earnedByCategory(world, state) {
  const out = engZeroByCategory(world);
  for (const id of engPassed(state)) {
    const c = world.courses[id];
    if (c && c.categoryId in out) out[c.categoryId] = engRound(out[c.categoryId] + c.credits);
  }
  return out;
}

/** @param {World} world @param {State} state */
export function reconcile(world, state) {
  if (!state.official) return [];
  const own = earnedByCategory(world, state);
  const official = engBasis(world, state);
  return world.model.categories
    .map(({ id }) => ({ categoryId: id, official: official[id], own: own[id], diff: engRound(own[id] - official[id]) }))
    .filter((r) => r.diff !== 0);
}

/** @param {World} world @param {State} state */
export function mismatchCandidates(world, state) {
  const diffs = reconcile(world, state);
  const over = new Map(diffs.filter((r) => r.diff > 0).map((r) => [r.categoryId, r.diff]));
  const under = diffs.filter((r) => r.diff < 0);
  const found = [];
  for (const courseId of engPassed(state)) {
    const c = world.courses[courseId];
    if (!c || !over.has(c.categoryId)) continue;
    const d = over.get(c.categoryId);
    for (const u of under) {
      const afterFrom = engRound(d - c.credits);
      const afterTo = engRound(u.diff + c.credits);
      if (Math.abs(afterFrom) < d && Math.abs(afterTo) < -u.diff) {
        found.push({ courseId, from: c.categoryId, to: u.categoryId, exact: afterFrom === 0 && afterTo === 0 });
      }
    }
  }
  return found
    .sort((x, y) => Number(y.exact) - Number(x.exact) || engCmp(x.courseId, y.courseId) || engCmp(x.to, y.to))
    .map(({ courseId, from, to }) => ({ courseId, from, to }));
}

/* ---------- 授業外学習の時間 ---------- */

/** 記録時間÷推定時間の中央値。 @param {World} world @param {State} state */
export function calibration(world, state) {
  const records = Object.entries(state.reflections).filter(([id]) => world.courses[id]);
  const count = records.length;
  const ratios = records
    .filter(([id]) => world.courses[id].hours > 0)
    .map(([id, r]) => r.hours / world.courses[id].hours)
    .sort((a, b) => a - b);
  if (count < 3 || ratios.length === 0) return { factor: 1, count };
  const mid = Math.floor(ratios.length / 2);
  const factor = ratios.length % 2 ? ratios[mid] : (ratios[mid - 1] + ratios[mid]) / 2;
  return { factor, count };
}

/** @param {World} world @param {State} state @param {string} courseId */
export function courseHours(world, state, courseId) {
  const record = state.reflections[courseId];
  if (record) return record.hours;
  const c = world.courses[courseId];
  return c ? c.hours * calibration(world, state).factor : 0;
}

/** @param {World} world @param {State} state @param {TermId} term */
export function termHours(world, state, term) {
  const ids = term < state.currentTerm
    ? [...new Set(state.results.filter((r) => r.term === term).map((r) => r.courseId))]
    : engTermIds(world, state, term);
  return ids.reduce((sum, id) => sum + courseHours(world, state, id), 0);
}

/** @param {World} world @param {State} state @returns {{min:number, max:number}|null} */
export function pastHoursRange(world, state) {
  const terms = [...new Set(state.results.map((r) => r.term).filter((t) => t < state.currentTerm))];
  if (terms.length === 0) return null;
  const hours = terms.map((t) => termHours(world, state, t));
  return { min: Math.min(...hours), max: Math.max(...hours) };
}

/** CAP に数える単位。今の学期は、落とした科目の分も含む。 */
export function termCredits(world, state, term) {
  const ids = engTermIds(world, state, term);
  if (term === state.currentTerm) ids.push(...engFailedNow(state));
  return engRound(ids.reduce((sum, id) => sum + (world.courses[id] ? engCapCredits(world.courses[id]) : 0), 0));
}

/** 授業のある曜日の数。 */
export function termDays(world, state, term) {
  return engBitCount(engTermIds(world, state, term).reduce((m, id) => m | engDayBits(world.courses[id]), 0));
}

/* ---------- 計画の問題 ---------- */

const engIssueOrder = ['conflict', 'cap', 'notOffered', 'prereq', 'repeat', 'thesis'];

// 卒業研究の着手条件。満たしていれば null。
function engThesisIssue(world, state, plan, passed) {
  const { thesis, mandatory, categories } = world.model;
  if (thesis.courseIds.some((id) => passed.has(id))) return null;
  const starts = plan.filter(([id]) => thesis.courseIds.includes(id)).map(([, t]) => t);
  if (starts.length === 0) return null;
  const term = starts.sort()[0];
  const before = plan.filter(([id, t]) => t < term && !passed.has(id));
  const basis = engBasis(world, state);
  const manual = engManual(world, state);
  let credits = 0;
  for (const cat of categories) {
    let sum = basis[cat.id] + manual[cat.id];
    for (const [id] of before) if (world.courses[id].categoryId === cat.id) sum += world.courses[id].credits;
    credits += Math.min(sum, cat.max ?? Infinity);
  }
  credits = engRound(credits);
  const done = new Set([...passed, ...before.map(([id]) => id)]);
  const missing = mandatory
    .filter((g) => !g.every((id) => thesis.courseIds.includes(id)) && !g.some((id) => done.has(id)))
    .map((g) => g.slice());
  if (credits >= thesis.minCredits && missing.length === 0) return null;
  return { kind: 'thesis', term, credits, minCredits: thesis.minCredits, missing };
}

/** @param {World} world @param {State} state @returns {object[]} 学期順 */
export function planIssues(world, state) {
  const passed = engPassed(state);
  const failedNow = engFailedNow(state);
  const plan = engPlan(world, state);
  const issues = [];

  // 今の学期に落とした科目を同じ学期に置き直したものは、その学期には取れない。
  for (const [courseId, term] of Object.entries(state.placements)) {
    if (world.courses[courseId] && term === state.currentTerm && failedNow.has(courseId)) {
      issues.push({ kind: 'notOffered', term, courseId });
    }
  }

  for (const term of [...new Set(plan.map(([, t]) => t))]) {
    const ids = plan.filter(([, t]) => t === term).map(([id]) => id);
    const cells = new Map();
    for (const id of ids) {
      for (const s of world.courses[id].slots) {
        const key = s.day * 10 + s.period;
        if (!cells.has(key)) cells.set(key, new Set());
        cells.get(key).add(id);
      }
    }
    for (const [key, set] of cells) {
      if (set.size > 1) {
        issues.push({ kind: 'conflict', term, day: Math.floor(key / 10), period: key % 10, courseIds: [...set].sort() });
      }
    }
    const credits = termCredits(world, state, term);
    const cap = engCapOf(world, state, term);
    if (credits > cap) issues.push({ kind: 'cap', term, credits, cap });
  }

  for (const [courseId, term] of plan) {
    const c = world.courses[courseId];
    if (!c.halves.includes(term.slice(4))) issues.push({ kind: 'notOffered', term, courseId });
    const missing = (c.prereqs ?? []).filter(
      (p) => !passed.has(p) && !plan.some(([id, t]) => id === p && t < term));
    if (missing.length) issues.push({ kind: 'prereq', term, courseId, missing });
    if (passed.has(courseId)) issues.push({ kind: 'repeat', term, courseId });
  }

  const thesis = engThesisIssue(world, state, plan, passed);
  if (thesis) issues.push(thesis);

  return issues.sort((x, y) => engCmp(x.term, y.term)
    || engIssueOrder.indexOf(x.kind) - engIssueOrder.indexOf(y.kind)
    || (x.day ?? 0) - (y.day ?? 0) || (x.period ?? 0) - (y.period ?? 0)
    || engCmp(x.courseId ?? '', y.courseId ?? ''));
}

/* ---------- 進み具合と判定 ---------- */

/** @param {World} world @param {State} state */
export function progress(world, state) {
  const passed = engPassed(state);
  const plan = engPlan(world, state);
  const basis = engBasis(world, state);
  const manual = engManual(world, state);
  const rows = world.model.categories.map((cat) => {
    const earned = basis[cat.id];
    const planned = engRound(plan
      .filter(([id]) => !passed.has(id) && world.courses[id].categoryId === cat.id)
      .reduce((sum, [id]) => sum + world.courses[id].credits, 0));
    const counted = engRound(Math.min(earned + manual[cat.id] + planned, cat.max ?? Infinity));
    const short = engRound(Math.max(0, cat.min - counted));
    const status = earned >= cat.min ? 'done' : short === 0 ? 'planned' : 'short';
    return { categoryId: cat.id, min: cat.min, max: cat.max, earned, manual: manual[cat.id], planned, counted, short, status };
  });
  const add = (key) => engRound(rows.reduce((sum, r) => sum + r[key], 0));
  const counted = add('counted');
  const total = {
    earned: add('earned'), manual: add('manual'), planned: add('planned'), counted,
    min: world.model.totalMin, short: engRound(Math.max(0, world.model.totalMin - counted)),
  };
  const have = new Set([...passed, ...plan.map(([id]) => id)]);
  const missingMandatory = world.model.mandatory.filter((g) => !g.some((id) => have.has(id))).map((g) => g.slice());
  return { basis: state.official ? 'official' : 'own', rows, total, missingMandatory };
}

function engIsShort(p) {
  return p.total.short > 0 || p.missingMandatory.length > 0 || p.rows.some((r) => r.short > 0);
}

/** mismatches は reconcile の結果。 @param {World} world @param {State} state */
export function assess(world, state) {
  const p = progress(world, state);
  const issues = planIssues(world, state);
  const mismatches = reconcile(world, state);
  let verdict;
  if (mismatches.length) verdict = 'mismatch';
  else if (engIsShort(p)) verdict = 'short';
  else if (issues.length) verdict = 'issues';
  else if (!engIsShort(progress(world, { ...state, placements: {} }))) verdict = 'complete';
  else verdict = 'meets';
  return { verdict, progress: p, issues, mismatches };
}

/** 計画の最後の学期。判定は見ない。 */
export function graduationTerm(world, state) {
  const terms = Object.values(state.placements).filter((t) => t >= state.currentTerm).sort();
  return terms.length ? terms[terms.length - 1] : engPrevTerm(state.currentTerm);
}

/** @param {World} world @param {State} state */
export function planMetrics(world, state) {
  const required = new Set([...world.model.mandatory.flat(), ...world.model.thesis.courseIds]);
  const plan = engPlan(world, state);
  let weighted = 0;
  let weight = 0;
  for (const [id] of plan) {
    const c = world.courses[id];
    if (required.has(id) || c.categoryId === null) continue;
    weighted += c.interest * c.credits;
    weight += c.credits;
  }
  let peak = null;
  const days = {};
  const credits = {};
  for (const term of [...new Set(plan.map(([, t]) => t))]) {
    const hours = termHours(world, state, term);
    if (!peak || hours > peak.hours) peak = { term, hours };
    days[term] = termDays(world, state, term);
    credits[term] = termCredits(world, state, term);
  }
  return { interest: weight ? weighted / weight : 0, peak, days, credits };
}

/* ---------- 計画の自動作成 ---------- */

// 探索は評価の回数で打ち切る。時計を見ないので、どの端末でも同じ結果になる。
const engEvalBudget = 80000;

// 評価は配列の辞書式比較で、小さいほど良い。先頭ほど重い:
// [条件の不足, 変更数(stay が支配的なときだけ), 単位数, 「1つでよい必修」の取りすぎ,
//  重み付きの好み, 学期の偏り, 科目数, 今の計画との違い, 学期の遅さ]
function engBetter(a, b) {
  for (let k = 0; k < a.length; k++) {
    if (a[k] < b[k] - 1e-9) return true;
    if (a[k] > b[k] + 1e-9) return false;
  }
  return false;
}

// 探索用に、科目を番号と数値の配列にまとめる。
function engModel(world, state, options, movableTerms, fixed) {
  const { model, courses } = world;
  const passed = engPassed(state);
  const failedNow = engFailedNow(state);
  const exclude = new Set(options.exclude ?? []);
  const forced = new Set(options.forced ?? []);
  const terms = [...new Set([...movableTerms, ...fixed.map(([, t]) => t)])].sort();
  const movable = terms.map((t) => movableTerms.includes(t));
  const fits = (id, t) => movable[t] && courses[id].halves.includes(terms[t].slice(4))
    && !(terms[t] === state.currentTerm && failedNow.has(id));
  const planned = (id) => state.placements[id] >= state.currentTerm;

  const fixedAt = new Map(fixed.filter(([id, t]) => courses[id]
    && !(t === state.currentTerm && failedNow.has(id))).map(([id, t]) => [id, terms.indexOf(t)]));
  let open = Object.keys(courses).sort().filter((id) => !passed.has(id) && !fixedAt.has(id)
    && !exclude.has(id) && terms.some((_, t) => fits(id, t)));
  // 先修科目がどうやっても取れない科目は、候補から外す（連鎖するので繰り返す）。
  for (let size = -1; size !== open.length;) {
    size = open.length;
    const reachable = new Set([...passed, ...fixedAt.keys(), ...open]);
    open = open.filter((id) => (courses[id].prereqs ?? []).every((p) => reachable.has(p)));
  }
  // どの区分にも数えない科目は、指定・必修・計画済み・先修のどれかでなければ入れる理由がない。
  const catIndex = new Map(model.categories.map((c, i) => [c.id, i]));
  const required = new Set([...model.mandatory.flat(), ...model.thesis.courseIds]);
  const useful = new Set(open.filter((id) => catIndex.has(courses[id].categoryId)
    || forced.has(id) || required.has(id) || planned(id)));
  for (const id of useful) for (const p of courses[id].prereqs ?? []) if (open.includes(p)) useful.add(p);
  open = open.filter((id) => useful.has(id));

  const ids = [...fixedAt.keys(), ...open];
  const index = new Map(ids.map((id, i) => [id, i]));
  const factor = calibration(world, state).factor;
  const items = ids.map((id) => {
    const c = courses[id];
    const pre = (c.prereqs ?? []).filter((p) => !passed.has(p)).map((p) => index.get(p) ?? -1);
    return {
      id,
      fixedTerm: fixedAt.has(id) ? fixedAt.get(id) : -1,
      credits: c.credits,
      capCredits: engCapCredits(c),
      cat: catIndex.get(c.categoryId) ?? -1,
      counts: !passed.has(id),
      slots: engSlotBits(c),
      days: engDayBits(c),
      hours: state.reflections[id] ? state.reflections[id].hours : c.hours * factor,
      interest: c.interest,
      elective: !required.has(id) && c.categoryId !== null,
      thesis: model.thesis.courseIds.includes(id),
      forced: forced.has(id),
      terms: fixedAt.has(id) ? [] : terms.map((_, t) => t).filter((t) => fits(id, t)),
      pre,
    };
  });

  const basis = engBasis(world, state);
  const manual = engManual(world, state);
  const cats = model.categories.map((c) => ({
    base: basis[c.id] + manual[c.id], min: c.min, max: c.max ?? Infinity,
  }));
  const groups = model.mandatory.map((g) => ({
    passed: g.filter((id) => passed.has(id)).length,
    members: g.map((id) => index.get(id)).filter((i) => i !== undefined),
    thesis: g.every((id) => model.thesis.courseIds.includes(id)),
  }));
  const failed = [...failedNow].filter((id) => courses[id]).map((id) => courses[id]);
  const failedCap = failed.reduce((s, c) => s + engCapCredits(c), 0);
  const failedSlots = failed.reduce((m, c) => m | engSlotBits(c), 0);
  // 今の計画での学期番号。未計画は -1、対象外の学期にある場合は -2。
  const current = items.map((it) => {
    if (!planned(it.id)) return -1;
    const t = terms.indexOf(state.placements[it.id]);
    return t < 0 ? -2 : t;
  });

  return {
    terms, movable, items, cats, groups, current,
    movableCount: Math.max(1, movableTerms.length),
    cap: terms.map((t) => engCapOf(world, state, t)),
    baseCap: terms.map((t) => (t === state.currentTerm ? failedCap : 0)),
    baseSlots: terms.map((t) => (t === state.currentTerm ? failedSlots : 0)),
    totalMin: model.totalMin,
    thesisMin: model.thesis.minCredits,
    thesisDone: model.thesis.courseIds.some((id) => passed.has(id)),
    weights: options.weights,
    missingForced: [...forced].filter((id) => !index.has(id)).length,
  };
}

// 時間割の細部を見なくても「この学期の並びでは無理」と言い切れるときだけ true。
function engImpossible(m) {
  const { items, terms, cats, groups } = m;
  if (m.missingForced > 0) return true;
  // 先修の順と開講学期だけを見た、各科目の最も早い学期。
  const earliest = items.map((it) => (it.fixedTerm >= 0 ? it.fixedTerm : Infinity));
  for (let pass = 0; pass < terms.length; pass++) {
    items.forEach((it, i) => {
      if (it.fixedTerm >= 0) return;
      const after = it.pre.reduce((a, p) => Math.max(a, p < 0 ? Infinity : earliest[p]), -1);
      earliest[i] = it.terms.find((t) => t > after) ?? Infinity;
    });
  }
  if (items.some((it, i) => it.forced && earliest[i] === Infinity)) return true;
  const open = groups.filter((g) => g.passed === 0);
  const groupAt = (g) => g.members.reduce((a, i) => Math.min(a, earliest[i]), Infinity);
  if (open.some((g) => groupAt(g) === Infinity)) return true;

  const reach = cats.map((c) => c.base);
  items.forEach((it, i) => {
    if (it.cat >= 0 && it.counts && earliest[i] !== Infinity) reach[it.cat] += it.credits;
  });
  const best = reach.map((v, c) => Math.min(v, cats[c].max));
  if (best.some((v, c) => v < cats[c].min) || best.reduce((a, b) => a + b, 0) < m.totalMin) return true;

  const have = cats.map((c) => Math.min(c.base, c.max));
  const now = have.reduce((a, b) => a + b, 0);
  const need = Math.max(m.totalMin - now, cats.reduce((s, c, i) => s + Math.max(0, c.min - have[i]), 0));
  const fixedLoad = (t) => items.reduce((s, it) => s + (it.fixedTerm === t ? it.capCredits : 0), m.baseCap[t]);
  const room = terms.map((_, t) => (m.movable[t] ? Math.max(0, m.cap[t] - fixedLoad(t)) : 0));
  const free = items.reduce((s, it) => s + (it.capCredits === 0 || it.fixedTerm >= 0 ? it.credits : 0), 0);
  if (need > room.reduce((a, b) => a + b, 0) + free) return true;

  if (m.thesisDone || !open.some((g) => g.thesis)) return false;
  const others = open.filter((g) => !g.thesis).reduce((a, g) => Math.max(a, groupAt(g)), -1);
  return !terms.some((_, s) => {
    const byThen = now + free + room.slice(0, s).reduce((a, b) => a + b, 0);
    return s > others && byThen >= m.thesisMin
      && open.filter((g) => g.thesis).every((g) => g.members.some((i) => earliest[i] <= s));
  });
}

// 決定的な局所探索。返り値は各科目の学期番号（-1 は入れない）。
function engSearch(m) {
  const { items, cats, groups, terms } = m;
  const T = terms.length;
  const at = items.map((it) => it.fixedTerm);
  const slots = m.baseSlots.slice();
  const load = m.baseCap.slice();
  items.forEach((it) => {
    if (it.fixedTerm >= 0) {
      slots[it.fixedTerm] |= it.slots;
      load[it.fixedTerm] += it.capCredits;
    }
  });
  const { interest: wi, balance: wb, days: wd, stay: ws = 0 } = m.weights;
  const dominant = ws > 0 && ws > wi + wb + wd;
  const currentCredits = items.reduce(
    (s, it, i) => s + (it.fixedTerm < 0 && m.current[i] !== -1 ? it.credits : 0), 0);
  const hours = new Array(T);
  const dayBits = new Array(T);
  const sums = new Array(cats.length);
  let evals = 0;

  const counted = () => {
    let total = 0;
    for (let c = 0; c < cats.length; c++) total += Math.min(sums[c], cats[c].max);
    return total;
  };

  const evaluate = () => {
    evals++;
    hours.fill(0);
    dayBits.fill(0);
    for (let c = 0; c < cats.length; c++) sums[c] = cats[c].base;
    let credits = 0, count = 0, late = 0, changes = 0, num = 0, den = 0;
    let unmet = 0, forcedOut = m.missingForced, start = T;
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const t = at[i];
      if (it.fixedTerm < 0 && t !== m.current[i]) changes++;
      if (t < 0) {
        if (it.forced) forcedOut++;
        continue;
      }
      if (it.cat >= 0 && it.counts) sums[it.cat] += it.credits;
      hours[t] += it.hours;
      dayBits[t] |= it.days;
      if (it.elective) { num += it.interest * it.credits; den += it.credits; }
      if (it.thesis && t < start) start = t;
      for (const p of it.pre) if (p < 0 || at[p] < 0 || at[p] >= t) unmet++;
      if (it.fixedTerm >= 0) continue;
      credits += it.credits;
      count++;
      late += t;
    }

    let short = Math.max(0, m.totalMin - counted());
    for (let c = 0; c < cats.length; c++) short += Math.max(0, cats[c].min - Math.min(sums[c], cats[c].max));
    let missing = 0, extra = 0;
    for (const g of groups) {
      let taken = g.passed;
      for (const i of g.members) if (at[i] >= 0) taken++;
      if (taken === 0) missing++;
      else extra += taken - 1;
    }

    let early = 0, deficit = 0;
    if (start < T && !m.thesisDone) {
      for (const g of groups) {
        if (!g.thesis && g.passed === 0 && !g.members.some((i) => at[i] >= 0 && at[i] < start)) early++;
      }
      for (let c = 0; c < cats.length; c++) sums[c] = cats[c].base;
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (at[i] >= 0 && at[i] < start && it.cat >= 0 && it.counts) sums[it.cat] += it.credits;
      }
      deficit = Math.max(0, m.thesisMin - counted());
    }

    let peak = 0, squares = 0, days = 0;
    for (let t = 0; t < T; t++) {
      if (hours[t] > peak) peak = hours[t];
      squares += hours[t] * hours[t];
      days += engBitCount(dayBits[t]);
    }
    const penalty = 100 * (missing + forcedOut) + 30 * unmet + 20 * early + 10 * short + 3 * deficit;
    const taste = (wb * peak) / 20 + (wd * days) / (5 * m.movableCount) - (den ? (wi * num) / den : 0)
      + (dominant ? 0 : (ws * changes) / 20);
    // stay が効くときは、今の計画より単位を減らすためだけの変更はしない。
    const units = ws > 0 && !dominant ? Math.max(credits, currentCredits) : credits;
    return [penalty, dominant ? changes : 0, units, extra, taste, wb ? squares : 0, count, changes, late];
  };

  const take = (i) => {
    const t = at[i];
    if (t < 0) return;
    slots[t] &= ~items[i].slots;
    load[t] -= items[i].capCredits;
    at[i] = -1;
  };
  const put = (i, t) => {
    const it = items[i];
    if ((slots[t] & it.slots) || (it.capCredits && load[t] + it.capCredits > m.cap[t])) return false;
    slots[t] |= it.slots;
    load[t] += it.capCredits;
    at[i] = t;
    return true;
  };
  const restore = (snapshot) => {
    for (let i = 0; i < items.length; i++) if (at[i] !== snapshot[i]) take(i);
    for (let i = 0; i < items.length; i++) if (snapshot[i] >= 0 && at[i] < 0) put(i, snapshot[i]);
  };

  let score = evaluate();

  // changes は [科目, 行き先] の組。良くなるなら採用し、そうでなければ元に戻す。
  const attempt = (changes) => {
    const before = changes.map(([i]) => at[i]);
    for (const [i] of changes) take(i);
    if (changes.every(([i, t]) => t < 0 || put(i, t))) {
      const next = evaluate();
      if (engBetter(next, score)) {
        score = next;
        return true;
      }
    }
    for (const [i] of changes) take(i);
    changes.forEach(([i], k) => { if (before[k] >= 0) put(i, before[k]); });
    return false;
  };

  // 科目の並びは、必修・先修を先に、次に好みの順。重み 0 の性質は並びに使わない。
  const needed = new Set(groups.flatMap((g) => g.members));
  items.forEach((it, i) => { if (it.forced) needed.add(i); });
  for (let pass = 0; pass < 6; pass++) {
    for (const i of [...needed]) for (const p of items[i].pre) if (p >= 0) needed.add(p);
  }
  const appeal = (i) => wi * items[i].interest - (wb * items[i].hours) / 20 - (wd * engBitCount(items[i].days)) / 5;
  const order = items.map((_, i) => i)
    .filter((i) => items[i].fixedTerm < 0)
    .sort((a, b) => Number(needed.has(b)) - Number(needed.has(a)) || appeal(b) - appeal(a) || a - b);

  // 揺さぶりの間、固定しておく科目。
  const held = new Set();

  const placeEach = () => {
    let moved = false;
    for (const i of order) {
      for (const t of items[i].terms) if (!held.has(i) && at[i] !== t && attempt([[i, t]])) moved = true;
      if (!held.has(i) && at[i] >= 0 && attempt([[i, -1]])) moved = true;
    }
    return moved;
  };
  const swapIn = () => {
    let moved = false;
    for (const i of order) {
      for (const j of order) {
        if (held.has(i) || at[i] < 0 || at[j] >= 0) continue;
        for (const t of items[j].terms) {
          // 別の区分どうしは、空いた学期に入れる置き換えだけを試す。
          if (t !== at[i] && items[i].cat !== items[j].cat) continue;
          if (attempt([[i, -1], [j, t]])) { moved = true; break; }
        }
      }
    }
    return moved;
  };
  // i を別の学期へどかして、空いた学期に j を入れる。または i と j の学期を入れ替える。
  const shuffle = () => {
    for (const i of order) {
      const home = at[i];
      if (home < 0 || held.has(i)) continue;
      for (const j of order) {
        if (i === j || held.has(j)) continue;
        // 区分も時間割も重ならない組は、動かしても効果が薄い。
        if (items[i].cat !== items[j].cat && !(items[i].slots & items[j].slots)) continue;
        if (at[j] >= 0) {
          if (at[j] !== home && items[i].terms.includes(at[j]) && items[j].terms.includes(home)
            && attempt([[i, at[j]], [j, home]])) return true;
        } else if (items[j].terms.includes(home)) {
          for (const t of items[i].terms) if (t !== home && attempt([[i, t], [j, home]])) return true;
        }
      }
    }
    return false;
  };
  // 2科目を同時に足す・動かす・外す・1科目に置き換える。
  const pairs = () => {
    for (let a = 0; a < order.length; a++) {
      for (let b = a + 1; b < order.length; b++) {
        if (evals > engEvalBudget) return false;
        const i = order[a], j = order[b];
        if (held.has(i) || held.has(j) || (at[i] < 0) !== (at[j] < 0)) continue;
        const both = at[i] >= 0;
        for (const t of items[i].terms) {
          for (const u of items[j].terms) if (attempt([[i, t], [j, u]])) return true;
        }
        if (!both) continue;
        if (attempt([[i, -1], [j, -1]])) return true;
        for (const k of order) {
          if (at[k] >= 0) continue;
          for (const t of items[k].terms) if (attempt([[i, -1], [j, -1], [k, t]])) return true;
        }
      }
    }
    return false;
  };
  const descend = (thorough) => {
    while (evals <= engEvalBudget) {
      if (placeEach()) continue;
      if (swapIn()) continue;
      if (shuffle()) continue;
      if (thorough && pairs()) continue;
      return;
    }
  };

  // 出発点は「空」と「今の計画」の2つ。
  const empty = at.slice();
  descend(false);
  let bestAt = at.slice();
  let best = score;
  const keep = () => {
    if (!engBetter(score, best)) return false;
    best = score;
    bestAt = at.slice();
    return true;
  };
  restore(empty);
  for (const i of order) if (items[i].terms.includes(m.current[i])) put(i, m.current[i]);
  score = evaluate();
  keep();
  descend(false);
  keep();

  // 揺さぶり: 科目を無理に入れる（または外す）と固定して探し直し、良くなれば採る。
  const small = order.length * T <= 60;
  const force = (j, t) => {
    take(j);
    for (const i of order) if (!held.has(i) && at[i] === t && (items[i].slots & items[j].slots)) take(i);
    for (let n = order.length - 1; n >= 0 && load[t] + items[j].capCredits > m.cap[t]; n--) {
      const i = order[n];
      if (!held.has(i) && at[i] === t && items[i].capCredits) take(i);
    }
    return put(j, t);
  };
  // kick は [科目, 学期] の組の並び。学期 -1 は「外す」。
  const tryKick = (kick) => {
    restore(bestAt);
    if (kick.every(([j, t]) => at[j] === t)) return false;
    const banned = [];
    let fits = true;
    for (const [j, t] of kick) {
      held.add(j);
      if (t >= 0) fits = force(j, t) && fits;
      else {
        take(j);
        banned.push([j, items[j].terms]);
        items[j].terms = [];
      }
    }
    if (fits) {
      score = evaluate();
      descend(small);
    }
    held.clear();
    for (const [j, saved] of banned) items[j].terms = saved;
    if (!fits) return false;
    descend(small);
    return keep();
  };
  const kicks = [];
  for (const i of order) {
    for (const t of items[i].terms) kicks.push([i, t]);
    kicks.push([i, -1]);
  }
  let idle = 0;
  for (let k = 0; idle < kicks.length && evals <= engEvalBudget; k = (k + 1) % kicks.length) {
    idle = tryKick([kicks[k]]) ? 0 : idle + 1;
  }
  // 回数に余りがある（問題が小さい）ときは、2科目を同時に固定して揺さぶる。
  for (let a = 0; a < kicks.length && evals <= engEvalBudget; a++) {
    for (let b = a + 1; b < kicks.length && evals <= engEvalBudget; b++) {
      if (kicks[a][0] !== kicks[b][0]) tryKick([kicks[a], kicks[b]]);
    }
  }
  restore(bestAt);
  score = best;
  descend(true);
  keep();
  return bestAt;
}

// 実行できない科目（先修や着手条件を満たさないもの）を、不足のある案から取り除く。
function engPrune(world, state, placements, fixedIds) {
  const out = { ...placements };
  for (;;) {
    const bad = planIssues(world, { ...state, placements: out }).flatMap((issue) => {
      if (issue.kind === 'prereq') return [issue.courseId];
      if (issue.kind !== 'thesis') return [];
      return world.model.thesis.courseIds.filter((id) => out[id] === issue.term);
    }).filter((id) => !fixedIds.has(id));
    if (bad.length === 0) return out;
    for (const id of bad) delete out[id];
  }
}

// keeps(term) は、動かさない学期の計画を結果に残すかどうか。
function engSolve(world, state, options, keeps, quickFail) {
  const locked = new Set(options.locked ?? []);
  const movableTerms = [...new Set(options.terms)]
    .filter((t) => t >= state.currentTerm && !locked.has(t)).sort();
  const fixed = Object.entries(state.placements)
    .filter(([, t]) => t >= state.currentTerm && !movableTerms.includes(t) && keeps(t));
  const m = engModel(world, state, options, movableTerms, fixed);
  if (quickFail && engImpossible(m)) return null;

  const at = engSearch(m);
  const found = fixed.concat(m.items
    .map((it, i) => [it.id, m.terms[at[i]]])
    .filter((_, i) => at[i] >= 0 && m.items[i].fixedTerm < 0));
  let placements = Object.fromEntries(found.sort((x, y) => engCmp(x[1], y[1]) || engCmp(x[0], y[0])));
  const next = { ...state, placements };
  const feasible = !engIsShort(progress(world, next)) && planIssues(world, next).length === 0
    && (options.forced ?? []).every((id) => id in placements);
  if (!feasible) placements = engPrune(world, state, placements, new Set(fixed.map(([id]) => id)));
  return { placements, state: { ...state, placements }, feasible };
}

/**
 * options.terms のうち locked でない学期に科目を割り当てる。それ以外の学期の計画はそのまま残す。
 * @param {World} world @param {State} state @param {SolveOptions} options
 * @returns {{placements:Record<string, TermId>, state:State, feasible:boolean}}
 */
export function solve(world, state, options) {
  return engSolve(world, state, options, () => true, false);
}

/** 最も早く卒業できる案。latest までに無ければ null。 */
export function earliestPlan(world, state, options) {
  const { from, latest, blocked = [], ...rest } = options;
  const locked = new Set(rest.locked ?? []);
  const start = from > state.currentTerm ? from : state.currentTerm;
  const lastLocked = Object.values(state.placements)
    .filter((t) => t >= state.currentTerm && locked.has(t)).sort().pop() ?? '';
  // start より前と locked 以外の計画（打ち切りより後、blocked の学期）は組み直す。
  const keeps = (t) => locked.has(t) || t < start;
  for (const end of termRange(start, latest)) {
    if (end < lastLocked || (blocked.includes(end) && !locked.has(end))) continue;
    const terms = termRange(start, end).filter((t) => !blocked.includes(t));
    const plan = engSolve(world, state, { ...rest, terms }, keeps, true);
    if (plan?.feasible) return { graduation: end, placements: plan.placements, state: plan.state };
  }
  return null;
}

/* ---------- もしものとき ---------- */

/** 今の学期のその科目を落とした State。 */
export function afterFailing(world, state, courseId) {
  const placements = { ...state.placements };
  delete placements[courseId];
  const failed = { courseId, term: state.currentTerm, outcome: 'failed' };
  const results = engFailedNow(state).has(courseId) ? state.results.slice() : [...state.results, failed];
  return { ...state, results, placements };
}

const engVerdictRank = ['complete', 'meets', 'issues', 'short', 'mismatch'];

// 問題を区別する鍵。
function engIssueKey(issue) {
  return `${issue.kind}|${issue.term}|${issue.courseId ?? ''}|${issue.day ?? ''}|${issue.period ?? ''}`;
}

/** 抽選に落ちたときの代わりの科目。 @returns {{courseId:string, verdict:string}[]} */
export function lotteryFallbacks(world, state, courseId) {
  const original = world.courses[courseId];
  const term = state.placements[courseId];
  if (!original || !term || term < state.currentTerm) return [];
  const rest = { ...state.placements };
  delete rest[courseId];
  const before = planIssues(world, { ...state, placements: rest });
  const known = new Set(before.map(engIssueKey));
  const oldCap = new Map(before.filter((i) => i.kind === 'cap').map((i) => [i.term, i.credits]));
  const passed = engPassed(state);
  const failedNow = term === state.currentTerm ? engFailedNow(state) : new Set();
  const group = new Set(world.model.mandatory.filter((g) => g.includes(courseId)).flat());

  return Object.values(world.courses)
    .filter((c) => c.id !== courseId && c.categoryId === original.categoryId
      && c.halves.includes(term.slice(4)) && !passed.has(c.id) && !(c.id in rest) && !failedNow.has(c.id))
    .flatMap((c) => {
      const next = { ...state, placements: { ...rest, [c.id]: term } };
      const worse = planIssues(world, next).some((i) => !known.has(engIssueKey(i))
        || (i.kind === 'conflict' && i.courseIds.includes(c.id))
        || (i.kind === 'cap' && i.credits > (oldCap.get(i.term) ?? 0)));
      return worse ? [] : [{ course: c, verdict: assess(world, next).verdict }];
    })
    .sort((x, y) => Number(group.has(y.course.id)) - Number(group.has(x.course.id))
      || engVerdictRank.indexOf(x.verdict) - engVerdictRank.indexOf(y.verdict)
      || y.course.interest - x.course.interest || engCmp(x.course.id, y.course.id))
    .map(({ course, verdict }) => ({ courseId: course.id, verdict }));
}

/** @param {Record<string, TermId>} before @param {Record<string, TermId>} after */
export function diffPlacements(before, after) {
  const added = [];
  const removed = [];
  const moved = [];
  for (const courseId of [...new Set([...Object.keys(before), ...Object.keys(after)])].sort()) {
    const from = before[courseId];
    const to = after[courseId];
    if (from === undefined) added.push({ courseId, term: to });
    else if (to === undefined) removed.push({ courseId, term: from });
    else if (from !== to) moved.push({ courseId, from, to });
  }
  return { added, removed, moved };
}
