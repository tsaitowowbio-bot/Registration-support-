// 卒業判定と履修計画の計算エンジン。約束事は docs/engine-contract.md。
// 純粋関数のみ。LLM・日付・DOM・乱数には触れず、引数は書き換えない。

/**
 * @typedef {string} TermId  '2026a'（前期） / '2026b'（後期）
 * @typedef {{ id:string, name:string, min:number, max?:number, ruleId:string }} Category
 * @typedef {{ totalMin:number, cap:number, categories:Category[], mandatory:string[][],
 *             thesis:{ courseIds:string[], minCredits:number, categoryIds?:string[] } }} Model
 * @typedef {{ id:string, name:string, categoryId:string|null, credits:number, countsTowardCap?:boolean,
 *             halves:('a'|'b')[], slots:{day:number, period:number}[], prereqs?:string[], hours:number,
 *             interest:number, lottery?:boolean }} Course
 * @typedef {{ model:Model, courses:Record<string, Course> }} World
 * @typedef {{ entryYear:number, currentTerm:TermId,
 *             results:{courseId:string, term:TermId, outcome:'passed'|'failed'}[],
 *             placements:Record<string, TermId>, official:{credits:Record<string, number>}|null,
 *             manual:{id:string, name:string, credits:number, categoryId:string, posted?:boolean}[],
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

// posted のものは公式（または自前計算）の側に入るので、ここには含めない。
function engManual(world, state) {
  const out = engZeroByCategory(world);
  for (const m of state.manual) if (!m.posted && m.categoryId in out) out[m.categoryId] += m.credits;
  return out;
}

// 「この中から1つ」で余る計画の科目。卒業単位に足さない。plan は早い学期、次に id の順。
function engSpare(world, plan, passed) {
  const out = new Set();
  for (const group of world.model.mandatory) {
    if (group.length < 2) continue;
    const planned = plan.filter(([id]) => group.includes(id) && !passed.has(id));
    for (const [id] of group.some((g) => passed.has(g)) ? planned : planned.slice(1)) out.add(id);
  }
  return out;
}

/* ---------- 修得単位と公式値の突き合わせ ---------- */

/** 合格した科目を1回ずつと、手入力のうち posted のものを数える。 @param {World} world @param {State} state */
export function earnedByCategory(world, state) {
  const out = engZeroByCategory(world);
  for (const id of engPassed(state)) {
    const c = world.courses[id];
    if (c && c.categoryId in out) out[c.categoryId] = engRound(out[c.categoryId] + c.credits);
  }
  for (const m of state.manual) {
    if (m.posted && m.categoryId in out) out[m.categoryId] = engRound(out[m.categoryId] + m.credits);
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

/** term が始まる前の単位の見込み。卒業研究の着手条件はこの数え方で判定する。 @param {World} world @param {State} state */
export function creditsBeforeTerm(world, state, term) {
  const { thesis, categories } = world.model;
  const passed = engPassed(state);
  const plan = engPlan(world, state);
  const spare = engSpare(world, plan, passed);
  const before = plan.filter(([id, t]) => t < term && !passed.has(id) && !spare.has(id));
  const basis = engBasis(world, state);
  const manual = engManual(world, state);
  let credits = 0;
  for (const cat of categories) {
    if (thesis.categoryIds && !thesis.categoryIds.includes(cat.id)) continue;
    let sum = basis[cat.id] + manual[cat.id];
    for (const [id] of before) if (world.courses[id].categoryId === cat.id) sum += world.courses[id].credits;
    credits += Math.min(sum, cat.max ?? Infinity);
  }
  return engRound(credits);
}

// 卒業研究の着手条件。満たしていれば null。
function engThesisIssue(world, state, plan, passed) {
  const { thesis, mandatory } = world.model;
  if (thesis.courseIds.some((id) => passed.has(id))) return null;
  const starts = plan.filter(([id]) => thesis.courseIds.includes(id)).map(([, t]) => t);
  if (starts.length === 0) return null;
  const term = starts.sort()[0];
  const before = plan.filter(([, t]) => t < term);
  const credits = creditsBeforeTerm(world, state, term);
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
  const spare = engSpare(world, plan, passed);
  const rows = world.model.categories.map((cat) => {
    const earned = basis[cat.id];
    const planned = engRound(plan
      .filter(([id]) => !passed.has(id) && !spare.has(id) && world.courses[id].categoryId === cat.id)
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
// 科目数がこれ以下なら「小さい問題」として念入りに（2科目ずつも）探す。
const engSmallCourses = 12;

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
    thesis: model.thesis.categoryIds?.includes(c.id) ?? true,
  }));
  const groups = model.mandatory.map((g) => ({
    passed: g.filter((id) => passed.has(id)).length,
    oneOf: g.length > 1,
    members: g.slice().sort().map((id) => index.get(id)).filter((i) => i !== undefined),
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
  return new engSearcher(m).run();
}

// 単位と時間は整数にして積み上げる。足し引きを繰り返しても誤差が出ない。
const engScale = 1e6;

// 探索の状態。数値は型付き配列に置き、移動のたびに集計を差分で更新する。
// 科目ごとのオブジェクトを探索中に読むと、ブラウザの JIT が脱最適化を繰り返して数倍遅くなる。
class engSearcher {
  constructor(m) {
    const { items, cats, groups } = m;
    const N = items.length;
    const T = m.terms.length;
    const C = cats.length;
    const G = groups.length;
    const ints = (f) => Int32Array.from(items, f);
    const fixedQ = (f) => Float64Array.from(items, (it) => Math.round(f(it) * engScale));
    this.N = N;
    this.T = T;
    this.C = C;
    this.G = G;
    const { interest, balance, days, stay = 0 } = m.weights;
    this.w = Float64Array.of(interest, balance, days, stay);
    this.dominant = stay > 0 && stay > interest + balance + days;
    this.thesisDone = m.thesisDone;
    this.totalMin = m.totalMin;
    this.thesisMin = m.thesisMin;
    this.movableCount = m.movableCount;

    this.fixedTerm = ints((it) => it.fixedTerm);
    this.credits = fixedQ((it) => it.credits);
    this.hours = fixedQ((it) => it.hours);
    this.liking = fixedQ((it) => (it.elective ? it.interest * it.credits : 0));
    this.weight = fixedQ((it) => (it.elective ? it.credits : 0));
    this.capCredits = Float64Array.from(items, (it) => it.capCredits);
    this.cat = ints((it) => (it.counts ? it.cat : -1));
    this.slotBits = ints((it) => it.slots);
    this.dayBits = ints((it) => it.days);
    this.thesis = ints((it) => Number(it.thesis));
    this.forced = ints((it) => Number(it.forced));
    this.current = Int32Array.from(m.current);
    this.allowed = items.map((it) => it.terms);
    this.pre = items.map((it) => it.pre);
    this.withPre = items.map((_, i) => i).filter((i) => items[i].pre.length);
    this.thesisItems = items.map((_, i) => i).filter((i) => items[i].thesis);
    this.cap = Float64Array.from(m.cap);
    this.catBase = Float64Array.from(cats, (c) => Math.round(c.base * engScale));
    this.catMin = Float64Array.from(cats, (c) => c.min * engScale);
    this.catMax = Float64Array.from(cats, (c) => c.max * engScale);
    this.catThesis = Int32Array.from(cats, (c) => Number(c.thesis));
    // 余りが出うる「この中から1つ」のグループ。members は id 順。
    this.oneOf = groups.filter((g) => g.oneOf && g.members.length > (g.passed ? 0 : 1));
    this.spare = new Int32Array(N); // 余りの科目の番号。先頭の spareCount 個が有効
    this.spareCount = 0;
    this.isSpare = new Uint8Array(N);
    this.spareSum = new Float64Array(C);
    this.groupPassed = Int32Array.from(groups, (g) => g.passed);
    this.groupThesis = Int32Array.from(groups, (g) => Number(g.thesis));
    this.members = groups.map((g) => g.members);
    this.groupsOf = items.map((_, i) => groups.map((_g, g) => g).filter((g) => groups[g].members.includes(i)));

    // 配置と、その集計。
    this.at = new Int32Array(N).fill(-1);
    this.slots = Int32Array.from(m.baseSlots);
    this.load = Float64Array.from(m.baseCap);
    this.catSum = Float64Array.from(this.catBase);
    this.catTerm = new Float64Array(C * T);
    this.termHoursQ = new Float64Array(T);
    this.dayCount = new Int32Array(T * 5);
    this.taken = Int32Array.from(this.groupPassed);
    // [単位, 科目数, 学期の遅さ, 今の計画との違い, 好み×単位, 好みの単位, 通学日, 未指定の forced]
    this.sum = new Float64Array(8);
    this.sum[7] = m.missingForced;
    for (let i = 0; i < N; i++) {
      if (this.fixedTerm[i] >= 0) continue;
      if (this.current[i] !== -1) this.sum[3]++;
      this.sum[7] += this.forced[i];
    }
    for (let i = 0; i < N; i++) if (this.fixedTerm[i] >= 0) this.set(i, this.fixedTerm[i]);
    this.currentCredits = items.reduce(
      (s, it, i) => s + (it.fixedTerm < 0 && m.current[i] !== -1 ? this.credits[i] : 0), 0);

    this.score = new Float64Array(9);
    this.next = new Float64Array(9);
    this.evals = 0;
    this.held = new Uint8Array(N); // 揺さぶりの間、固定しておく科目
    this.banned = new Uint8Array(N); // 揺さぶりの間、入れない科目

    // 科目の並びは、必修・先修を先に、次に好みの順。重み 0 の性質は並びに使わない。
    const needed = new Set(groups.flatMap((g) => g.members));
    items.forEach((it, i) => { if (it.forced) needed.add(i); });
    for (let pass = 0; pass < 6; pass++) {
      for (const i of [...needed]) for (const p of items[i].pre) if (p >= 0) needed.add(p);
    }
    const appeal = items.map((it) => interest * it.interest - (balance * it.hours) / 20 - (days * engBitCount(it.days)) / 5);
    this.order = items.map((_, i) => i)
      .filter((i) => items[i].fixedTerm < 0)
      .sort((a, b) => Number(needed.has(b)) - Number(needed.has(a)) || appeal[b] - appeal[a] || a - b);
  }

  // 科目 i を学期 t に置く（-1 は外す）。空きの確認はしない。
  set(i, t) {
    const from = this.at[i];
    if (from === t) return;
    const { sum, T } = this;
    const movable = this.fixedTerm[i] < 0;
    const cat = this.cat[i];
    const step = from < 0 ? 1 : t < 0 ? -1 : 0;
    if (from >= 0) this.shift(i, from, -1);
    if (t >= 0) this.shift(i, t, 1);
    this.at[i] = t;
    if (cat >= 0) {
      this.catSum[cat] += step * this.credits[i];
      if (from >= 0) this.catTerm[cat * T + from] -= this.credits[i];
      if (t >= 0) this.catTerm[cat * T + t] += this.credits[i];
    }
    if (step) {
      sum[4] += step * this.liking[i];
      sum[5] += step * this.weight[i];
      const groups = this.groupsOf[i];
      for (let k = 0; k < groups.length; k++) this.taken[groups[k]] += step;
    }
    if (!movable) return;
    sum[0] += step * this.credits[i];
    sum[1] += step;
    sum[2] += (t < 0 ? 0 : t) - (from < 0 ? 0 : from);
    sum[3] += Number(t !== this.current[i]) - Number(from !== this.current[i]);
    if (this.forced[i]) sum[7] -= step;
  }

  // 学期 t の時間割・単位・時間・通学日に、科目 i を足す（sign=1）か引く（sign=-1）。
  shift(i, t, sign) {
    if (sign > 0) this.slots[t] |= this.slotBits[i];
    else this.slots[t] &= ~this.slotBits[i];
    this.load[t] += sign * this.capCredits[i];
    this.termHoursQ[t] += sign * this.hours[i];
    for (let bits = this.dayBits[i], d = 0; bits; bits >>= 1, d++) {
      if (!(bits & 1)) continue;
      const k = t * 5 + d;
      const before = this.dayCount[k];
      this.dayCount[k] = before + sign;
      if (before === 0) this.sum[6]++;
      else if (before + sign === 0) this.sum[6]--;
    }
  }

  fits(i, t) {
    const capCredits = this.capCredits[i];
    return !this.banned[i] && !(this.slots[t] & this.slotBits[i])
      && !(capCredits && this.load[t] + capCredits > this.cap[t]);
  }

  put(i, t) {
    if (!this.fits(i, t)) return false;
    this.set(i, t);
    return true;
  }

  // progress と同じく、「この中から1つ」で余る科目は単位に数えない。
  markSpare() {
    if (this.oneOf.length === 0) return;
    const { at, cat, isSpare, spare, spareSum } = this;
    for (let n = 0; n < this.spareCount; n++) isSpare[spare[n]] = 0;
    spareSum.fill(0);
    let count = 0;
    for (let g = 0; g < this.oneOf.length; g++) {
      const { members, passed } = this.oneOf[g];
      let kept = -1;
      for (let n = 0; n < members.length && !passed; n++) {
        const i = members[n];
        if (at[i] >= 0 && (kept < 0 || at[i] < at[kept])) kept = i;
      }
      for (let n = 0; n < members.length; n++) {
        const i = members[n];
        if (i === kept || at[i] < 0 || cat[i] < 0 || isSpare[i]) continue;
        isSpare[i] = 1;
        spare[count++] = i;
        spareSum[cat[i]] += this.credits[i];
      }
    }
    this.spareCount = count;
  }

  // 条件の不足。0 なら要件も計画も満たしている。
  penalty() {
    const { at, taken, catSum, sum, T, C, G } = this;
    this.markSpare();
    let counted = 0;
    let short = 0;
    for (let c = 0; c < C; c++) {
      const v = Math.min(catSum[c] - this.spareSum[c], this.catMax[c]);
      counted += v;
      if (v < this.catMin[c]) short += this.catMin[c] - v;
    }
    short += Math.max(0, this.totalMin * engScale - counted);
    let missing = sum[7];
    for (let g = 0; g < G; g++) if (taken[g] === 0) missing++;
    let unmet = 0;
    for (let k = 0; k < this.withPre.length; k++) {
      const i = this.withPre[k];
      const t = at[i];
      if (t < 0) continue;
      const pre = this.pre[i];
      for (let n = 0; n < pre.length; n++) {
        const p = pre[n];
        if (p < 0 || at[p] < 0 || at[p] >= t) unmet++;
      }
    }
    let early = 0;
    let deficit = 0;
    let start = T;
    for (let k = 0; k < this.thesisItems.length; k++) {
      const t = at[this.thesisItems[k]];
      if (t >= 0 && t < start) start = t;
    }
    if (start < T && !this.thesisDone) {
      for (let g = 0; g < G; g++) {
        if (this.groupThesis[g] || this.groupPassed[g]) continue;
        const members = this.members[g];
        let done = false;
        for (let n = 0; n < members.length && !done; n++) done = at[members[n]] >= 0 && at[members[n]] < start;
        if (!done) early++;
      }
      let before = 0;
      for (let c = 0; c < C; c++) {
        if (!this.catThesis[c]) continue;
        let v = this.catBase[c];
        for (let t = 0; t < start; t++) v += this.catTerm[c * T + t];
        for (let n = 0; n < this.spareCount; n++) {
          const i = this.spare[n];
          if (this.cat[i] === c && at[i] < start) v -= this.credits[i];
        }
        before += Math.min(v, this.catMax[c]);
      }
      deficit = Math.max(0, this.thesisMin * engScale - before);
    }
    return 100 * missing + 30 * unmet + 20 * early + (10 * short + 3 * deficit) / engScale;
  }

  // 「1つでよい必修」の取りすぎ。
  extra() {
    let n = 0;
    for (let g = 0; g < this.G; g++) if (this.taken[g] > 1) n += this.taken[g] - 1;
    return n;
  }

  // 重みに応じた好み。関心は高く、最も重い学期は軽く、通学日は少なく。
  taste() {
    const { w, sum } = this;
    let peak = 0;
    for (let t = 0; t < this.T; t++) if (this.termHoursQ[t] > peak) peak = this.termHoursQ[t];
    return (w[1] * (peak / engScale)) / 20 + (w[2] * sum[6]) / (5 * this.movableCount)
      - (sum[5] ? (w[0] * sum[4]) / sum[5] : 0) + (this.dominant ? 0 : (w[3] * sum[3]) / 20);
  }

  squares() {
    if (!this.w[1]) return 0;
    let total = 0;
    for (let t = 0; t < this.T; t++) total += (this.termHoursQ[t] / engScale) ** 2;
    return total;
  }

  // 評価は9段の辞書式比較で、小さいほど良い。k 段目の値を返す。先頭ほど重い:
  // [条件の不足, 変更数(stay が支配的なときだけ), 単位数, 「1つでよい必修」の取りすぎ,
  //  重み付きの好み, 学期の偏り, 科目数, 今の計画との違い, 学期の遅さ]
  level(k) {
    const { sum } = this;
    switch (k) {
      case 0: return this.penalty();
      case 1: return this.dominant ? sum[3] : 0;
      // stay が効くときは、今の計画より単位を減らすためだけの変更はしない。
      case 2: return (this.w[3] > 0 && !this.dominant ? Math.max(sum[0], this.currentCredits) : sum[0]) / engScale;
      case 3: return this.extra();
      case 4: return this.taste();
      case 5: return this.squares();
      case 6: return sum[1];
      case 7: return sum[3];
      default: return sum[2];
    }
  }

  // 今の配置が score より良ければ採用して true。負けが決まった段で打ち切る。
  better() {
    this.evals++;
    const { score, next } = this;
    let won = false;
    for (let k = 0; k < 9; k++) {
      const v = this.level(k);
      if (!won) {
        if (v > score[k] + 1e-9) return false;
        won = v < score[k] - 1e-9;
      }
      next[k] = v;
    }
    if (!won) return false;
    this.score = next;
    this.next = score;
    return true;
  }

  rescore() {
    this.score[0] = Infinity;
    this.better();
  }

  // i を ti へ（-1 は外す）。良くなるなら採用し、そうでなければ元に戻す。
  try1(i, ti) {
    const a = this.at[i];
    this.set(i, -1);
    if ((ti < 0 || this.put(i, ti)) && this.better()) return true;
    this.set(i, -1);
    this.set(i, a);
    return false;
  }

  try2(i, ti, j, tj) {
    const a = this.at[i];
    const b = this.at[j];
    this.set(i, -1);
    this.set(j, -1);
    if ((ti < 0 || this.put(i, ti)) && (tj < 0 || this.put(j, tj)) && this.better()) return true;
    this.set(i, -1);
    this.set(j, -1);
    this.set(i, a);
    this.set(j, b);
    return false;
  }

  // i と j を外して、k を tk に入れる。
  replaceTwo(i, j, k, tk) {
    const a = this.at[i];
    const b = this.at[j];
    this.set(i, -1);
    this.set(j, -1);
    if (this.put(k, tk) && this.better()) return true;
    this.set(k, -1);
    this.set(i, a);
    this.set(j, b);
    return false;
  }

  placeEach() {
    const { order, held } = this;
    let moved = false;
    for (let n = 0; n < order.length; n++) {
      const i = order[n];
      if (held[i]) continue;
      const terms = this.allowed[i];
      for (let k = 0; k < terms.length; k++) if (this.at[i] !== terms[k] && this.try1(i, terms[k])) moved = true;
      if (this.at[i] >= 0 && this.try1(i, -1)) moved = true;
    }
    return moved;
  }

  swapIn() {
    const { order, held, at, cat } = this;
    let moved = false;
    for (let n = 0; n < order.length; n++) {
      const i = order[n];
      for (let o = 0; o < order.length; o++) {
        const j = order[o];
        if (held[i] || at[i] < 0 || at[j] >= 0) continue;
        const terms = this.allowed[j];
        for (let k = 0; k < terms.length; k++) {
          // 別の区分どうしは、空いた学期に入れる置き換えだけを試す。
          if (terms[k] !== at[i] && cat[i] !== cat[j]) continue;
          if (this.try2(i, -1, j, terms[k])) { moved = true; break; }
        }
      }
    }
    return moved;
  }

  // i を別の学期へどかして、空いた学期に j を入れる。または i と j の学期を入れ替える。
  shuffle() {
    const { order, held, at, cat, slotBits, allowed } = this;
    for (let n = 0; n < order.length; n++) {
      const i = order[n];
      const home = at[i];
      if (home < 0 || held[i]) continue;
      for (let o = 0; o < order.length; o++) {
        const j = order[o];
        if (i === j || held[j]) continue;
        // 区分も時間割も重ならない組は、動かしても効果が薄い。
        if (cat[i] !== cat[j] && !(slotBits[i] & slotBits[j])) continue;
        const there = at[j];
        if (there >= 0) {
          if (there !== home && allowed[i].includes(there) && allowed[j].includes(home)
            && this.try2(i, there, j, home)) return true;
        } else if (allowed[j].includes(home)) {
          const terms = allowed[i];
          for (let k = 0; k < terms.length; k++) if (terms[k] !== home && this.try2(i, terms[k], j, home)) return true;
        }
      }
    }
    return false;
  }

  // 2科目を同時に足す・動かす・外す・1科目に置き換える。
  pairs() {
    const { order, held, at, allowed } = this;
    for (let a = 0; a < order.length; a++) {
      for (let b = a + 1; b < order.length; b++) {
        if (this.evals > engEvalBudget) return false;
        const i = order[a];
        const j = order[b];
        if (held[i] || held[j] || (at[i] < 0) !== (at[j] < 0)) continue;
        const both = at[i] >= 0;
        for (const t of allowed[i]) {
          for (const u of allowed[j]) if (this.try2(i, t, j, u)) return true;
        }
        if (!both) continue;
        if (this.try2(i, -1, j, -1)) return true;
        for (const k of order) {
          if (at[k] >= 0) continue;
          for (const t of allowed[k]) if (this.replaceTwo(i, j, k, t)) return true;
        }
      }
    }
    return false;
  }

  descend(thorough) {
    while (this.evals <= engEvalBudget) {
      if (this.placeEach()) continue;
      if (this.swapIn()) continue;
      if (this.shuffle()) continue;
      if (thorough && this.pairs()) continue;
      return;
    }
  }

  restore(snapshot) {
    for (let i = 0; i < this.N; i++) if (this.at[i] !== snapshot[i]) this.set(i, -1);
    for (let i = 0; i < this.N; i++) this.set(i, snapshot[i]);
  }

  keep() {
    const { score, best } = this;
    for (let k = 0; k < 9; k++) {
      if (score[k] > best[k] + 1e-9) return false;
      if (score[k] < best[k] - 1e-9) {
        best.set(score);
        this.bestAt.set(this.at);
        return true;
      }
    }
    return false;
  }

  // j を t に入れる。ぶつかる科目と、上限を超える分は追い出す。
  force(j, t) {
    const { order, held, at } = this;
    this.set(j, -1);
    for (let n = 0; n < order.length; n++) {
      const i = order[n];
      if (!held[i] && at[i] === t && (this.slotBits[i] & this.slotBits[j])) this.set(i, -1);
    }
    for (let n = order.length - 1; n >= 0 && this.load[t] + this.capCredits[j] > this.cap[t]; n--) {
      const i = order[n];
      if (!held[i] && at[i] === t && this.capCredits[i]) this.set(i, -1);
    }
    return this.put(j, t);
  }

  // 科目を無理に入れる（または t=-1 で外す）と固定して探し直し、良くなれば採る。j2=-1 なら1科目。
  kick(j, t, j2, t2, small) {
    this.restore(this.bestAt);
    if (this.at[j] === t && (j2 < 0 || this.at[j2] === t2)) return false;
    const fits = this.pin(j, t) && (j2 < 0 || this.pin(j2, t2));
    if (fits) {
      this.rescore();
      this.descend(small);
    }
    this.held.fill(0);
    this.banned.fill(0);
    if (!fits) return false;
    this.descend(small);
    return this.keep();
  }

  pin(j, t) {
    this.held[j] = 1;
    if (t >= 0) return this.force(j, t);
    this.set(j, -1);
    this.banned[j] = 1;
    return true;
  }

  run() {
    const { order, allowed, at } = this;
    // 出発点は「空」と「今の計画」の2つ。
    const empty = Int32Array.from(at);
    this.rescore();
    this.descend(false);
    this.best = Float64Array.from(this.score);
    this.bestAt = Int32Array.from(at);
    this.restore(empty);
    for (const i of order) if (allowed[i].includes(this.current[i])) this.put(i, this.current[i]);
    this.rescore();
    this.keep();
    this.descend(false);
    this.keep();

    const kicks = [];
    for (const i of order) {
      for (const t of allowed[i]) kicks.push([i, t]);
      kicks.push([i, -1]);
    }
    const small = order.length <= engSmallCourses;
    let idle = 0;
    for (let k = 0; idle < kicks.length && this.evals <= engEvalBudget; k = (k + 1) % kicks.length) {
      idle = this.kick(kicks[k][0], kicks[k][1], -1, -1, small) ? 0 : idle + 1;
    }
    // 問題が小さいときは、2科目を同時に固定して揺さぶる。
    for (let a = 0; small && a < kicks.length && this.evals <= engEvalBudget; a++) {
      for (let b = a + 1; b < kicks.length && this.evals <= engEvalBudget; b++) {
        if (kicks[a][0] !== kicks[b][0]) this.kick(kicks[a][0], kicks[a][1], kicks[b][0], kicks[b][1], small);
      }
    }
    this.restore(this.bestAt);
    this.score.set(this.best);
    if (small) this.descend(true);
    this.keep();
    return Array.from(this.bestAt);
  }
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
