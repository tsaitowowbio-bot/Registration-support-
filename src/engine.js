// 卒業判定と履修計画の計算エンジン。約束事は docs/engine-contract.md。
// 純粋関数のみ。LLM・日付・DOM・乱数には触れず、引数は書き換えない。

/**
 * @typedef {string} TermId  '2026a'（前期） / '2026b'（後期）
 * @typedef {{ id:string, name:string, min:number, max?:number, ruleId:string }} Category
 * @typedef {{ totalMin:number, cap:number, capYear?:number, categories:Category[], mandatory:string[][],
 *             groups?:{id:string, name:string, categoryIds:string[], min:number, max?:number, ruleId:string}[],
 *             exclusive?:string[][],
 *             atLeast?:{id:string, name:string, courseIds:string[], minCredits:number, ruleId:string}[],
 *             thesis:{ courseIds:string[], minCredits?:number, categoryIds?:string[],
 *                      minByCategory?:Record<string, number>, minByGroup?:Record<string, number> } }} Model
 * @typedef {{ id:string, name:string, categoryId:string|null, credits:number, countsTowardCap?:boolean,
 *             halves:('a'|'b')[], slots:{day:number, period:number, q?:1|2}[], year?:number,
 *             prereqs?:string[], hours:number,
 *             interest:number, lottery?:boolean }} Course
 * @typedef {{ model:Model, courses:Record<string, Course> }} World
 * @typedef {{ entryYear:number, firstYear?:number, currentTerm:TermId,
 *             results:{courseId:string, term:TermId, outcome:'passed'|'failed'}[],
 *             placements:Record<string, TermId>, official:{credits:Record<string, number>}|null,
 *             manual:{id:string, name:string, credits:number, categoryId:string, posted?:boolean}[],
 *             reflections:Record<string, {hours:number}>, capOverride:Record<TermId, number> }} State
 * @typedef {{ terms:TermId[], weights:{interest:number, balance:number, days:number, stay?:number},
 *             locked?:TermId[], forced?:string[], exclude?:string[], hold?:string[] }} SolveOptions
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

/** その学期の年次。 @param {State} state @param {TermId} term */
export function studyYear(state, term) {
  return engYear(term) - (state.firstYear ?? state.entryYear) + 1;
}

/** @param {TermId} term @returns {{year:number, month:number}} */
export function graduationMonth(term) {
  const year = Number(term.slice(0, 4));
  return term.endsWith('a') ? { year, month: 9 } : { year: year + 1, month: 3 };
}

// 年度。
function engYear(term) {
  return Number(term.slice(0, 4));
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

// クォーター q の時間割。曜日5 x 時限5 を 25 ビットにする。
function engSlotBits(course, q) {
  return course.slots.reduce((m, s) => (s.q && s.q !== q ? m : m | (1 << (s.day * 5 + s.period - 1))), 0);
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

// exclusive で2つ目以降になる科目 → 代わりに数える科目。ids は優先する順で、重複しない。
function engExcluded(world, ids) {
  const out = new Map();
  const sets = world.model.exclusive ?? [];
  const kept = [];
  for (const id of sets.length ? ids : []) {
    const rival = kept.find((k) => sets.some((set) => set.includes(k) && set.includes(id)));
    if (rival === undefined) kept.push(id);
    else out.set(id, rival);
  }
  return out;
}

// 合格済みどうしは、単位の大きいもの、次に id の順で数える。
function engPassedOrder(world, passed) {
  const credits = (id) => world.courses[id]?.credits ?? 0;
  return [...passed].sort((x, y) => credits(y) - credits(x) || engCmp(x, y));
}

// 合格済みを先に、次に計画の順（早い学期、次に id）で数える。
function engExcludedIn(world, plan, passed) {
  return engExcluded(world,
    engPassedOrder(world, passed).concat(plan.map(([id]) => id).filter((id) => !passed.has(id))));
}

// 複数の区分を合わせた group の、max で頭打ちにした単位。values は区分ごとの単位。
function engGroupSum(group, values) {
  const raw = engRound(group.categoryIds.reduce((sum, id) => sum + (values[id] ?? 0), 0));
  return { raw, counted: Math.min(raw, group.max ?? Infinity) };
}

// group の max を超えて、卒業単位に数えない分。
function engGroupOver(model, values) {
  return (model.groups ?? []).reduce((sum, g) => {
    const { raw, counted } = engGroupSum(g, values);
    return sum + raw - counted;
  }, 0);
}

/* ---------- 修得単位と公式値の突き合わせ ---------- */

/** 合格した科目を1回ずつと、手入力のうち posted のものを数える。 @param {World} world @param {State} state */
export function earnedByCategory(world, state) {
  const out = engZeroByCategory(world);
  const passed = engPassed(state);
  const excluded = engExcluded(world, engPassedOrder(world, passed));
  for (const id of passed) {
    const c = world.courses[id];
    if (c && !excluded.has(id) && c.categoryId in out) out[c.categoryId] = engRound(out[c.categoryId] + c.credits);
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
  const passed = engPassed(state);
  const excluded = engExcluded(world, engPassedOrder(world, passed));
  for (const courseId of passed) {
    const c = world.courses[courseId];
    if (!c || excluded.has(courseId) || !over.has(c.categoryId)) continue;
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

// その年度で、今の計画より前に登録した分。今の学期に落とした科目を含む。
function engYearUsed(world, state, year) {
  const past = new Set(state.results
    .filter((r) => r.term < state.currentTerm && engYear(r.term) === year)
    .map((r) => `${r.term} ${r.courseId}`));
  const ids = [...past].map((key) => key.slice(key.indexOf(' ') + 1));
  if (engYear(state.currentTerm) === year) ids.push(...engFailedNow(state));
  return ids.reduce((sum, id) => sum + (world.courses[id] ? engCapCredits(world.courses[id]) : 0), 0);
}

/** その年度に登録する、CAP に数える単位。 @param {World} world @param {State} state @param {number} year */
export function yearCredits(world, state, year) {
  return engRound(engPlan(world, state)
    .filter(([, t]) => engYear(t) === year)
    .reduce((sum, [id]) => sum + engCapCredits(world.courses[id]), engYearUsed(world, state, year)));
}

function engYearCapOf(world, state, year) {
  return world.model.capYear === undefined ? Infinity : state.capOverride[year] ?? world.model.capYear;
}

/** 授業のある曜日の数。 */
export function termDays(world, state, term) {
  return engBitCount(engTermIds(world, state, term).reduce((m, id) => m | engDayBits(world.courses[id]), 0));
}

/* ---------- 計画の問題 ---------- */

const engIssueOrder = ['conflict', 'cap', 'capYear', 'notOffered', 'tooEarly', 'prereq', 'repeat', 'exclusive', 'thesis'];

// term が始まる前の区分ごとの単位。区分の max で頭打ちにし、数えない科目は除く。
function engCountsBefore(world, state, term) {
  const passed = engPassed(state);
  const plan = engPlan(world, state);
  const spare = engSpare(world, plan, passed);
  const excluded = engExcludedIn(world, plan, passed);
  const before = plan.filter(([id, t]) => t < term && !passed.has(id) && !spare.has(id) && !excluded.has(id));
  const basis = engBasis(world, state);
  const manual = engManual(world, state);
  const out = {};
  for (const cat of world.model.categories) {
    let sum = basis[cat.id] + manual[cat.id];
    for (const [id] of before) if (world.courses[id].categoryId === cat.id) sum += world.courses[id].credits;
    out[cat.id] = Math.min(sum, cat.max ?? Infinity);
  }
  return out;
}

// 着手条件の合計に数える単位。
function engThesisCredits(world, counts) {
  const only = world.model.thesis.categoryIds;
  const used = Object.fromEntries(Object.entries(counts).filter(([id]) => !only || only.includes(id)));
  return engRound(Object.values(used).reduce((a, b) => a + b, 0) - engGroupOver(world.model, used));
}

/** term が始まる前の単位の見込み。卒業研究の着手条件はこの数え方で判定する。 @param {World} world @param {State} state */
export function creditsBeforeTerm(world, state, term) {
  return engThesisCredits(world, engCountsBefore(world, state, term));
}

// 卒業研究の着手条件。満たしていれば null。
function engThesisIssue(world, state, plan, passed) {
  const { thesis, mandatory } = world.model;
  if (thesis.courseIds.some((id) => passed.has(id))) return null;
  const starts = plan.filter(([id]) => thesis.courseIds.includes(id)).map(([, t]) => t);
  if (starts.length === 0) return null;
  const term = starts.sort()[0];
  const before = plan.filter(([, t]) => t < term);
  const counts = engCountsBefore(world, state, term);
  const credits = engThesisCredits(world, counts);
  const minCredits = thesis.minCredits ?? 0;
  const groupCredits = (groupId) => {
    const group = world.model.groups?.find((g) => g.id === groupId);
    return group ? engGroupSum(group, counts).counted : 0;
  };
  const shortfalls = [
    ...Object.entries(thesis.minByCategory ?? {})
      .map(([categoryId, min]) => ({ categoryId, credits: engRound(counts[categoryId] ?? 0), min })),
    ...Object.entries(thesis.minByGroup ?? {})
      .map(([groupId, min]) => ({ groupId, credits: groupCredits(groupId), min })),
  ].filter((x) => x.credits < x.min);
  const done = new Set([...passed, ...before.map(([id]) => id)]);
  const missing = mandatory
    .filter((g) => !g.every((id) => thesis.courseIds.includes(id)) && !g.some((id) => done.has(id)))
    .map((g) => g.slice());
  if (credits >= minCredits && missing.length === 0 && shortfalls.length === 0) return null;
  return { kind: 'thesis', term, credits, minCredits, missing, shortfalls };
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
    // 曜限ごとに、前半と後半で授業がある科目。
    const cells = new Map();
    for (const id of ids) {
      for (const s of world.courses[id].slots) {
        const key = s.day * 10 + s.period;
        if (!cells.has(key)) cells.set(key, [new Set(), new Set()]);
        for (const q of s.q ? [s.q] : [1, 2]) cells.get(key)[q - 1].add(id);
      }
    }
    for (const [key, sets] of cells) {
      const [first, second] = sets.map((set) => [...set].sort());
      const same = first.length === second.length && first.every((id, n) => id === second[n]);
      for (const [courseIds, quarters] of same ? [[first, [1, 2]]] : [[first, [1]], [second, [2]]]) {
        if (courseIds.length > 1) {
          issues.push({ kind: 'conflict', term, day: Math.floor(key / 10), period: key % 10, quarters, courseIds });
        }
      }
    }
    const credits = termCredits(world, state, term);
    const cap = engCapOf(world, state, term);
    if (credits > cap) issues.push({ kind: 'cap', term, credits, cap });
  }

  // 年度の上限は、その年度で計画のある最後の学期に出す（plan は学期順）。
  for (const [year, term] of new Map(plan.map(([, t]) => [engYear(t), t]))) {
    const credits = yearCredits(world, state, year);
    const cap = engYearCapOf(world, state, year);
    if (credits > cap) issues.push({ kind: 'capYear', term, year, credits, cap });
  }

  const excluded = engExcludedIn(world, plan, passed);
  for (const [courseId, term] of plan) {
    const c = world.courses[courseId];
    if (!c.halves.includes(term.slice(4))) issues.push({ kind: 'notOffered', term, courseId });
    if (c.year > studyYear(state, term)) issues.push({ kind: 'tooEarly', term, courseId, year: c.year });
    const missing = (c.prereqs ?? []).filter(
      (p) => !passed.has(p) && !plan.some(([id, t]) => id === p && t < term));
    if (missing.length) issues.push({ kind: 'prereq', term, courseId, missing });
    if (passed.has(courseId)) issues.push({ kind: 'repeat', term, courseId });
    else if (excluded.has(courseId)) {
      issues.push({ kind: 'exclusive', term, courseId, with: excluded.get(courseId) });
    }
  }

  const thesis = engThesisIssue(world, state, plan, passed);
  if (thesis) issues.push(thesis);

  return issues.sort((x, y) => engCmp(x.term, y.term)
    || engIssueOrder.indexOf(x.kind) - engIssueOrder.indexOf(y.kind)
    || (x.day ?? 0) - (y.day ?? 0) || (x.period ?? 0) - (y.period ?? 0)
    || (x.quarters?.[0] ?? 0) - (y.quarters?.[0] ?? 0)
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
  const excluded = engExcludedIn(world, plan, passed);
  const rows = world.model.categories.map((cat) => {
    const earned = basis[cat.id];
    const planned = engRound(plan
      .filter(([id]) => !passed.has(id) && !spare.has(id) && !excluded.has(id)
        && world.courses[id].categoryId === cat.id)
      .reduce((sum, [id]) => sum + world.courses[id].credits, 0));
    const counted = engRound(Math.min(earned + manual[cat.id] + planned, cat.max ?? Infinity));
    const short = engRound(Math.max(0, cat.min - counted));
    const status = earned >= cat.min ? 'done' : short === 0 ? 'planned' : 'short';
    return { categoryId: cat.id, min: cat.min, max: cat.max, earned, manual: manual[cat.id], planned, counted, short, status };
  });
  const add = (key) => engRound(rows.reduce((sum, r) => sum + r[key], 0));
  const values = Object.fromEntries(rows.map((r) => [r.categoryId, r.counted]));
  const groups = (world.model.groups ?? []).map((g) => {
    const sum = engGroupSum(g, values);
    const short = engRound(Math.max(0, g.min - sum.counted));
    return { groupId: g.id, min: g.min, max: g.max, counted: sum.counted, raw: sum.raw, short };
  });
  const counted = engRound(add('counted') - engGroupOver(world.model, values));
  const total = {
    earned: add('earned'), manual: add('manual'), planned: add('planned'), counted,
    min: world.model.totalMin, short: engRound(Math.max(0, world.model.totalMin - counted)),
  };
  const have = new Set([...passed, ...plan.map(([id]) => id)]);
  const missingMandatory = world.model.mandatory.filter((g) => !g.some((id) => have.has(id))).map((g) => g.slice());
  const atLeast = (world.model.atLeast ?? []).map(({ id, courseIds, minCredits }) => {
    const credits = engRound([...new Set(courseIds)]
      .filter((c) => have.has(c) && world.courses[c] && !spare.has(c) && !excluded.has(c))
      .reduce((sum, c) => sum + world.courses[c].credits, 0));
    return { id, minCredits, credits, short: engRound(Math.max(0, minCredits - credits)) };
  });
  return { basis: state.official ? 'official' : 'own', rows, groups, atLeast, total, missingMandatory };
}

function engIsShort(p) {
  return p.total.short > 0 || p.missingMandatory.length > 0
    || [p.rows, p.groups, p.atLeast].some((list) => list.some((r) => r.short > 0));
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
// 科目数がこれより多いと、空から積むだけでは必修が後ろに残るので、探し始めの形を変える。
const engLargeCourses = 60;

// 探索用に、科目を番号と数値の配列にまとめる。
function engModel(world, state, options, movableTerms, fixed) {
  const { model, courses } = world;
  const passed = engPassed(state);
  const failedNow = engFailedNow(state);
  const exclude = new Set(options.exclude ?? []);
  const forced = new Set(options.forced ?? []);
  const terms = [...new Set([...movableTerms, ...fixed.map(([, t]) => t)])].sort();
  const movable = terms.map((t) => movableTerms.includes(t));
  const years = [...new Set(terms.map(engYear))];
  const yearBase = years.map((y) => engYearUsed(world, state, y));
  const yearCap = years.map((y) => engYearCapOf(world, state, y));
  const yearOf = terms.map((t) => years.indexOf(engYear(t)));
  // 過去の分だけで年度の上限を超えた年度には、何も入れられない。
  const fits = (id, t) => movable[t] && courses[id].halves.includes(terms[t].slice(4))
    && !(terms[t] === state.currentTerm && failedNow.has(id))
    && !(courses[id].year > studyYear(state, terms[t])) && yearBase[yearOf[t]] <= yearCap[yearOf[t]];
  const sets = model.exclusive ?? [];
  const rivals = (id) => sets.filter((set) => set.includes(id)).flat().filter((other) => other !== id);
  const planned = (id) => state.placements[id] >= state.currentTerm;

  const fixedAt = new Map(fixed.filter(([id, t]) => courses[id]
    && !(t === state.currentTerm && failedNow.has(id))).map(([id, t]) => [id, terms.indexOf(t)]));
  let open = Object.keys(courses).sort().filter((id) => !passed.has(id) && !fixedAt.has(id)
    && !exclude.has(id) && !rivals(id).some((other) => passed.has(other)) && terms.some((_, t) => fits(id, t)));
  // 先修科目がどうやっても取れない科目は、候補から外す（連鎖するので繰り返す）。
  for (let size = -1; size !== open.length;) {
    size = open.length;
    const reachable = new Set([...passed, ...fixedAt.keys(), ...open]);
    open = open.filter((id) => (courses[id].prereqs ?? []).every((p) => reachable.has(p)));
  }
  // どの区分にも数えない科目は、指定・必修・計画済み・先修のどれかでなければ入れる理由がない。
  const catIndex = new Map(model.categories.map((c, i) => [c.id, i]));
  const required = new Set([...model.mandatory.flat(), ...model.thesis.courseIds]);
  const atLeast = model.atLeast ?? [];
  const listed = new Set(atLeast.flatMap((a) => a.courseIds));
  const useful = new Set(open.filter((id) => catIndex.has(courses[id].categoryId)
    || forced.has(id) || required.has(id) || planned(id) || listed.has(id)));
  for (const id of useful) for (const p of courses[id].prereqs ?? []) if (open.includes(p)) useful.add(p);
  open = open.filter((id) => useful.has(id));

  const ids = [...fixedAt.keys(), ...open];
  const index = new Map(ids.map((id, i) => [id, i]));
  const factor = calibration(world, state).factor;
  const fixedPlan = [...fixedAt].map(([id, t]) => [id, terms[t]])
    .sort((x, y) => engCmp(x[1], y[1]) || engCmp(x[0], y[0]));
  const excluded = engExcludedIn(world, fixedPlan, passed);
  const items = ids.map((id) => {
    const c = courses[id];
    const pre = (c.prereqs ?? []).filter((p) => !passed.has(p)).map((p) => index.get(p) ?? -1);
    return {
      id,
      fixedTerm: fixedAt.has(id) ? fixedAt.get(id) : -1,
      credits: c.credits,
      capCredits: engCapCredits(c),
      cat: catIndex.get(c.categoryId) ?? -1,
      counts: !passed.has(id) && !excluded.has(id),
      slots1: engSlotBits(c, 1),
      slots2: engSlotBits(c, 2),
      rivals: rivals(id).map((other) => index.get(other)).filter((i) => i !== undefined),
      atLeast: passed.has(id) || excluded.has(id) ? []
        : atLeast.map((_, k) => k).filter((k) => atLeast[k].courseIds.includes(id)),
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
    thesisMin: model.thesis.minByCategory?.[c.id] ?? 0,
  }));
  const unions = (model.groups ?? []).map((g) => ({
    min: g.min, max: g.max ?? Infinity, thesisMin: model.thesis.minByGroup?.[g.id] ?? 0,
    cats: g.categoryIds.map((id) => catIndex.get(id)).filter((c) => c !== undefined),
  }));
  const passedExcluded = engExcluded(world, engPassedOrder(world, passed));
  const lists = atLeast.map((a) => ({
    min: a.minCredits,
    base: [...new Set(a.courseIds)]
      .filter((id) => passed.has(id) && courses[id] && !passedExcluded.has(id))
      .reduce((sum, id) => sum + courses[id].credits, 0),
  }));
  const groups = model.mandatory.map((g) => ({
    passed: g.filter((id) => passed.has(id)).length,
    oneOf: g.length > 1,
    members: g.slice().sort().map((id) => index.get(id)).filter((i) => i !== undefined),
    thesis: g.every((id) => model.thesis.courseIds.includes(id)),
  }));
  const failed = [...failedNow].filter((id) => courses[id]).map((id) => courses[id]);
  const failedCap = failed.reduce((s, c) => s + engCapCredits(c), 0);
  const failedSlots = [1, 2].map((q) => failed.reduce((m, c) => m | engSlotBits(c, q), 0));
  // 今の計画での学期番号。未計画は -1、対象外の学期にある場合は -2。
  const current = items.map((it) => {
    if (!planned(it.id)) return -1;
    const t = terms.indexOf(state.placements[it.id]);
    return t < 0 ? -2 : t;
  });

  return {
    terms, movable, items, cats, unions, lists, groups, current, yearOf, yearBase, yearCap,
    movableCount: Math.max(1, movableTerms.length),
    cap: terms.map((t) => engCapOf(world, state, t)),
    baseCap: terms.map((t) => (t === state.currentTerm ? failedCap : 0)),
    baseSlots: failedSlots.map((bits) => terms.map((t) => (t === state.currentTerm ? bits : 0))),
    totalMin: model.totalMin,
    thesisMin: model.thesis.minCredits ?? 0,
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

  // 区分ごとの上限つきの単位から、group の上限を超える分を引いた合計。
  const overOf = (values, u) => Math.max(0, u.cats.reduce((s, c) => s + values[c], 0) - u.max);
  const totalOf = (values) => values.reduce((a, b) => a + b, 0) - m.unions.reduce((a, u) => a + overOf(values, u), 0);
  const unionOf = (values, u) => Math.min(u.cats.reduce((s, c) => s + values[c], 0), u.max);
  // 学期 s より前に取れる科目をすべて取ったときの、区分ごとの単位。
  const reachBy = (s) => {
    const reach = cats.map((c) => c.base);
    items.forEach((it, i) => { if (it.cat >= 0 && it.counts && earliest[i] < s) reach[it.cat] += it.credits; });
    return reach.map((v, c) => Math.min(v, cats[c].max));
  };
  const best = reachBy(Infinity);
  if (best.some((v, c) => v < cats[c].min) || totalOf(best) < m.totalMin) return true;
  if (m.unions.some((u) => unionOf(best, u) < u.min)) return true;
  if (m.lists.some((list, k) => list.min > items.reduce((sum, it, i) => sum
    + (it.atLeast.includes(k) && earliest[i] !== Infinity ? it.credits : 0), list.base))) return true;

  const have = cats.map((c) => Math.min(c.base, c.max));
  const now = totalOf(have);
  // 足りない分を埋めるのに、少なくとも要る単位。
  const lacks = cats.map((c, i) => Math.max(0, c.min - have[i]));
  const grouped = new Set(m.unions.flatMap((u) => u.cats));
  const lack = m.unions.reduce((a, u) => a + Math.max(u.min - unionOf(have, u), u.cats.reduce((b, c) => b + lacks[c], 0)),
    lacks.reduce((a, v, c) => a + (grouped.has(c) ? 0 : v), 0));
  const need = Math.max(m.totalMin - now, lack);
  const fixedLoad = (t) => items.reduce((s, it) => s + (it.fixedTerm === t ? it.capCredits : 0), m.baseCap[t]);
  const room = terms.map((_, t) => (m.movable[t] ? Math.max(0, m.cap[t] - fixedLoad(t)) : 0));
  // 学期 s より前に登録できる単位。年度の上限も見る。
  const yearRoom = m.yearCap.map((cap, y) => Math.max(0, cap - items.reduce(
    (sum, it) => sum + (it.fixedTerm >= 0 && m.yearOf[it.fixedTerm] === y ? it.capCredits : 0), m.yearBase[y])));
  const roomBy = (s) => yearRoom.reduce((a, limit, y) => a + Math.min(limit,
    room.reduce((b, v, t) => b + (t < s && m.yearOf[t] === y ? v : 0), 0)), 0);
  const free = items.reduce((s, it) => s + (it.capCredits === 0 || it.fixedTerm >= 0 ? it.credits : 0), 0);
  if (need > roomBy(terms.length) + free) return true;

  if (m.thesisDone || !open.some((g) => g.thesis)) return false;
  const others = open.filter((g) => !g.thesis).reduce((a, g) => Math.max(a, groupAt(g)), -1);
  return !terms.some((_, s) => {
    const reach = reachBy(s);
    return s > others && now + free + roomBy(s) >= m.thesisMin
      && reach.every((v, c) => v >= cats[c].thesisMin) && m.unions.every((u) => unionOf(reach, u) >= u.thesisMin)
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
    this.slotBits1 = ints((it) => it.slots1);
    this.slotBits2 = ints((it) => it.slots2);
    this.dayBits = ints((it) => it.days);
    this.thesis = ints((it) => Number(it.thesis));
    this.forced = ints((it) => Number(it.forced));
    this.current = Int32Array.from(m.current);
    this.allowed = items.map((it) => it.terms);
    this.pre = items.map((it) => it.pre);
    this.rivals = items.map((it) => it.rivals);
    this.listsOf = items.map((it) => it.atLeast);
    this.withPre = items.map((_, i) => i).filter((i) => items[i].pre.length);
    this.thesisItems = items.map((_, i) => i).filter((i) => items[i].thesis);
    this.cap = Float64Array.from(m.cap);
    this.catBase = Float64Array.from(cats, (c) => Math.round(c.base * engScale));
    this.catMin = Float64Array.from(cats, (c) => c.min * engScale);
    this.catMax = Float64Array.from(cats, (c) => c.max * engScale);
    this.catThesis = Int32Array.from(cats, (c) => Number(c.thesis));
    this.catThesisMin = Float64Array.from(cats, (c) => c.thesisMin * engScale);
    this.catValue = new Float64Array(C); // 区分の max で頭打ちにした単位の作業用
    this.unionCats = m.unions.map((u) => u.cats);
    this.unionMin = Float64Array.from(m.unions, (u) => u.min * engScale);
    this.unionMax = Float64Array.from(m.unions, (u) => u.max * engScale);
    this.unionThesisMin = Float64Array.from(m.unions, (u) => u.thesisMin * engScale);
    this.listMin = Float64Array.from(m.lists, (l) => l.min * engScale);
    this.listSum = Float64Array.from(m.lists, (l) => Math.round(l.base * engScale));
    this.listSpare = new Float64Array(m.lists.length);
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
    this.slots1 = Int32Array.from(m.baseSlots[0]);
    this.slots2 = Int32Array.from(m.baseSlots[1]);
    this.load = Float64Array.from(m.baseCap);
    this.yearOf = Int32Array.from(m.yearOf);
    this.yearLoad = Float64Array.from(m.yearBase);
    this.yearCap = Float64Array.from(m.yearCap);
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
      const lists = this.listsOf[i];
      for (let k = 0; k < lists.length; k++) this.listSum[lists[k]] += step * this.credits[i];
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
    if (sign > 0) {
      this.slots1[t] |= this.slotBits1[i];
      this.slots2[t] |= this.slotBits2[i];
    } else {
      this.slots1[t] &= ~this.slotBits1[i];
      this.slots2[t] &= ~this.slotBits2[i];
    }
    this.load[t] += sign * this.capCredits[i];
    this.yearLoad[this.yearOf[t]] += sign * this.capCredits[i];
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
    if (this.banned[i] || (this.slots1[t] & this.slotBits1[i]) || (this.slots2[t] & this.slotBits2[i])) return false;
    const capCredits = this.capCredits[i];
    if (capCredits) {
      const y = this.yearOf[t];
      if (this.load[t] + capCredits > this.cap[t] || this.yearLoad[y] + capCredits > this.yearCap[y]) return false;
    }
    const rivals = this.rivals[i];
    for (let n = 0; n < rivals.length; n++) if (this.at[rivals[n]] >= 0) return false;
    return true;
  }

  // 科目 i と j の時間割が重なる。
  clash(i, j) {
    return (this.slotBits1[i] & this.slotBits1[j]) | (this.slotBits2[i] & this.slotBits2[j]);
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
    this.listSpare.fill(0);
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
        const lists = this.listsOf[i];
        if (i === kept || at[i] < 0 || (cat[i] < 0 && lists.length === 0) || isSpare[i]) continue;
        isSpare[i] = 1;
        spare[count++] = i;
        if (cat[i] >= 0) spareSum[cat[i]] += this.credits[i];
        for (let k = 0; k < lists.length; k++) this.listSpare[lists[k]] += this.credits[i];
      }
    }
    this.spareCount = count;
  }

  // 条件の不足。0 なら要件も計画も満たしている。
  penalty() {
    const { at, taken, catSum, catValue, sum, T, C, G } = this;
    this.markSpare();
    let counted = 0;
    let short = 0;
    for (let c = 0; c < C; c++) {
      const v = Math.min(catSum[c] - this.spareSum[c], this.catMax[c]);
      catValue[c] = v;
      counted += v;
      if (v < this.catMin[c]) short += this.catMin[c] - v;
    }
    for (let u = 0; u < this.unionCats.length; u++) {
      const raw = this.unionRaw(u, false);
      const v = Math.min(raw, this.unionMax[u]);
      counted -= raw - v;
      if (v < this.unionMin[u]) short += this.unionMin[u] - v;
    }
    for (let k = 0; k < this.listMin.length; k++) {
      short += Math.max(0, this.listMin[k] - (this.listSum[k] - this.listSpare[k]));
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
        let v = this.catBase[c];
        for (let t = 0; t < start; t++) v += this.catTerm[c * T + t];
        for (let n = 0; n < this.spareCount; n++) {
          const i = this.spare[n];
          if (this.cat[i] === c && at[i] < start) v -= this.credits[i];
        }
        v = Math.min(v, this.catMax[c]);
        catValue[c] = v;
        if (this.catThesis[c]) before += v;
        if (v < this.catThesisMin[c]) deficit += this.catThesisMin[c] - v;
      }
      for (let u = 0; u < this.unionCats.length; u++) {
        before -= Math.max(0, this.unionRaw(u, true) - this.unionMax[u]);
        const v = Math.min(this.unionRaw(u, false), this.unionMax[u]);
        if (v < this.unionThesisMin[u]) deficit += this.unionThesisMin[u] - v;
      }
      deficit += Math.max(0, this.thesisMin * engScale - before);
    }
    return 100 * missing + 30 * unmet + 20 * early + (10 * short + 3 * deficit) / engScale;
  }

  // group に入る区分の catValue の合計。thesisOnly なら着手条件の合計に数える区分だけ。
  unionRaw(u, thesisOnly) {
    const cats = this.unionCats[u];
    let raw = 0;
    for (let n = 0; n < cats.length; n++) if (!thesisOnly || this.catThesis[cats[n]]) raw += this.catValue[cats[n]];
    return raw;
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
          if (terms[k] !== at[i] && cat[i] !== cat[j] && !this.frees(i, j, terms[k])) continue;
          if (this.try2(i, -1, j, terms[k])) { moved = true; break; }
        }
      }
    }
    return moved;
  }

  // i を外すと、別の学期でも j が入るようになりうる（年度の上限、exclusive）。
  frees(i, j, t) {
    const y = this.yearOf[t];
    return (this.yearCap[y] !== Infinity && this.yearOf[this.at[i]] === y) || this.rivals[j].includes(i);
  }

  // i を別の学期へどかして、空いた学期に j を入れる。または i と j の学期を入れ替える。
  shuffle() {
    const { order, held, at, cat, allowed } = this;
    for (let n = 0; n < order.length; n++) {
      const i = order[n];
      const home = at[i];
      if (home < 0 || held[i]) continue;
      for (let o = 0; o < order.length; o++) {
        const j = order[o];
        if (i === j || held[j]) continue;
        // 区分も時間割も重ならない組は、動かしても効果が薄い。
        if (cat[i] !== cat[j] && !this.clash(i, j)) continue;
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

  // 外した科目を、不足がいちばん小さくなる学期へ戻す。減らなければ外したままにする。
  refill(i) {
    let best = -1;
    let low = this.penalty();
    for (const t of this.allowed[i]) {
      if (!this.put(i, t)) continue;
      const v = this.penalty();
      if (v < low) {
        low = v;
        best = t;
      }
      this.set(i, -1);
    }
    if (best >= 0) this.set(i, best);
  }

  // ぶつかる科目を追い出して1科目を入れ、追い出した科目は戻せる所へ戻す。全体で良くなれば採る。
  eject() {
    const { order, allowed, at, held } = this;
    const before = Int32Array.from(at);
    for (const j of order) {
      if (held[j]) continue;
      for (const t of allowed[j]) {
        if (this.evals > engEvalBudget) return false;
        if (at[j] === t) continue;
        if (this.force(j, t)) {
          for (const i of order) if (before[i] >= 0 && at[i] < 0) this.refill(i);
          if (this.better()) return true;
        }
        this.restore(before);
      }
    }
    return false;
  }

  descend(thorough) {
    while (this.evals <= engEvalBudget) {
      if (this.placeEach()) continue;
      if (this.swapIn()) continue;
      if (this.shuffle()) continue;
      if (this.N > engLargeCourses && this.score[0] > 0 && this.eject()) continue;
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
    const { order, held, at, yearOf, yearLoad, yearCap } = this;
    this.set(j, -1);
    for (let n = 0; n < order.length; n++) {
      const i = order[n];
      if (!held[i] && at[i] === t && this.clash(i, j)) this.set(i, -1);
    }
    for (const i of this.rivals[j]) if (!held[i] && this.fixedTerm[i] < 0) this.set(i, -1);
    for (let n = order.length - 1; n >= 0 && this.load[t] + this.capCredits[j] > this.cap[t]; n--) {
      const i = order[n];
      if (!held[i] && at[i] === t && this.capCredits[i]) this.set(i, -1);
    }
    const y = yearOf[t];
    for (let n = order.length - 1; n >= 0 && yearLoad[y] + this.capCredits[j] > yearCap[y]; n--) {
      const i = order[n];
      if (!held[i] && at[i] >= 0 && yearOf[at[i]] === y && this.capCredits[i]) this.set(i, -1);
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

  // i を、先修より後で after より後の、最も早い空きに入れる。足りない先修も先に入れる。
  pull(i, after) {
    if (this.at[i] >= 0) return true;
    let start = after;
    for (const p of this.pre[i]) {
      if (p < 0 || !this.pull(p, after)) return false;
      start = Math.max(start, this.at[p]);
    }
    return this.allowed[i].some((t) => t > start && this.put(i, t));
  }

  // 着手条件のある科目のほかで、不足が減るものを、好みの順に早い学期へ足す。
  fill() {
    const { order, allowed, at } = this;
    let low = this.penalty();
    for (const i of order) {
      if (at[i] >= 0 || this.thesis[i]) continue;
      for (const t of allowed[i]) {
        if (!this.put(i, t)) continue;
        const v = this.penalty();
        if (v < low) {
          low = v;
          break;
        }
        this.set(i, -1);
      }
    }
  }

  // 必修と指定の科目、次に足りない単位を早い学期から詰め、最後に着手条件のある科目を置く。
  frontLoad() {
    const { order, allowed, members, at } = this;
    for (const i of order) if (this.forced[i]) this.pull(i, -1);
    const first = (g) => Math.min(...members[g].map((i) => allowed[i][0] ?? this.T));
    const open = members.map((_, g) => g).sort((a, b) => first(a) - first(b) || a - b);
    const others = members.filter((_, g) => !this.groupThesis[g]).flat();
    for (const thesis of [0, 1]) {
      if (thesis) this.fill();
      const after = thesis ? Math.max(-1, ...others.map((i) => at[i])) : -1;
      for (const g of open) {
        if (this.groupThesis[g] === thesis && !this.taken[g]) members[g].some((i) => this.pull(i, after));
      }
    }
  }

  // 今の計画に寄せながらでは条件を満たせないことがあるので、先に一度、寄せずに探す。
  descendFree() {
    const stay = this.w[3];
    this.w[3] = 0;
    this.dominant = false;
    this.rescore();
    this.descend(false);
    this.w[3] = stay;
    this.dominant = true;
  }

  run() {
    const { order, allowed, at } = this;
    // 出発点は「空（大きい問題では必修を詰めた形）」と「今の計画」の2つ。
    const empty = Int32Array.from(at);
    if (this.N > engLargeCourses) {
      this.frontLoad();
      if (this.dominant) this.descendFree();
    }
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

// hold のうち、今の置き場所のまま動かさない科目。合格済みや、置き場所が無効なものは含めない。
function engHeld(world, state, hold = []) {
  const passed = engPassed(state);
  const planned = new Set(engPlan(world, state).map(([id]) => id));
  return new Set(hold.filter((id) => planned.has(id) && !passed.has(id)));
}

// keeps(term) は、動かさない学期の計画を結果に残すかどうか。
function engSolve(world, state, options, keeps, quickFail) {
  const locked = new Set(options.locked ?? []);
  const movableTerms = [...new Set(options.terms)]
    .filter((t) => t >= state.currentTerm && !locked.has(t)).sort();
  const held = engHeld(world, state, options.hold);
  const fixed = Object.entries(state.placements)
    .filter(([id, t]) => t >= state.currentTerm && (movableTerms.includes(t) ? held.has(id) : keeps(t)));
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
  // locked の学期の計画と hold の科目を残すので、それより前には卒業できない。
  const held = engHeld(world, state, rest.hold);
  const lastKept = Object.entries(state.placements)
    .filter(([id, t]) => t >= state.currentTerm && (locked.has(t) || (held.has(id) && !blocked.includes(t))))
    .map(([, t]) => t).sort().pop() ?? '';
  // start より前と locked 以外の計画（打ち切りより後、blocked の学期）は組み直す。
  const keeps = (t) => locked.has(t) || t < start;
  for (const end of termRange(start, latest)) {
    if (end < lastKept || (blocked.includes(end) && !locked.has(end))) continue;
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
  // capYear の term は計画の最後の学期なので、差し替えでずれても同じ年度なら同じ問題。
  return `${issue.kind}|${issue.kind === 'capYear' ? issue.year : issue.term}|${issue.courseId ?? ''}|${issue.day ?? ''}|${issue.period ?? ''}`;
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
  const oldCap = new Map(before.filter((i) => i.cap !== undefined).map((i) => [engIssueKey(i), i.credits]));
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
        || (i.cap !== undefined && i.credits > (oldCap.get(engIssueKey(i)) ?? 0)));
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
