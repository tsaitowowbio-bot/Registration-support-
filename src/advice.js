/*
 * 計算エンジンの結果を「次に何をすればよいか」に変える純粋関数。
 * 画面の文章は作らず、種類・科目・数値だけを返す。
 */
import {
  afterFailing, assess, diffPlacements, earliestPlan, graduationTerm, lotteryFallbacks, mismatchCandidates, nextTerm,
  planIssues, planMetrics, progress, reconcile, solve, studyYear, termRange,
} from './engine.js';

/** 教務の回答を規則に反映する。answers は { ルールID: 'waiting' | 'same' | 'other' } */
export const applyAnswers = (base, rules, answers) =>
  Object.keys(rules).filter(id => answers[id] === 'other' && rules[id].apply).reduce((world, id) => rules[id].apply(world), base);

/** 印を付けた科目を、関心が高いものとして扱う */
export function applyStars(base, stars) {
  return { ...base, courses: { ...base.courses, ...Object.fromEntries(stars.map(id => [id, { ...base.courses[id], interest: 1 }])) } };
}

const firstYearOf = state => state.firstYear ?? state.entryYear;

/** 公式との不一致を別にして、この計画で卒業要件を満たし、実行もできるか */
export function planWorks(world, state) {
  return enoughCredits(progress(world, state)) && planIssues(world, state).length === 0;
}

/** 卒業に要る単位と必修が、計画を含めて揃うか。p は progress の結果 */
export const enoughCredits = p => p.total.short === 0 && p.missingMandatory.length === 0
  && [...p.rows, ...p.groups, ...p.atLeast].every(r => r.short === 0);

export function removeCourse(state, courseId) {
  const placements = { ...state.placements };
  delete placements[courseId];
  return { ...state, placements };
}

export function placeCourse(state, courseId, term) {
  return { ...state, placements: { ...state.placements, [courseId]: term } };
}

/** 画面に並べる学期。今の学期から、4年の最後か計画の最後の遅いほうまで */
export function planTerms(state) {
  const lastPlaced = Object.values(state.placements).sort().at(-1) ?? state.currentTerm;
  const regular = `${firstYearOf(state) + 3}b`;
  return termRange(state.currentTerm, lastPlaced > regular ? lastPlaced : regular);
}

/** 重なった科目のうち、どれを残すと何が起きるか。おすすめ順 */
export function conflictOptions(world, state, issue) {
  return issue.courseIds.map(keepId => {
    const dropped = issue.courseIds.filter(id => id !== keepId);
    const next = dropped.reduce(removeCourse, state);
    const p = progress(world, next);
    const otherIssues = planIssues(world, next);
    return {
      keepId, dropped, state: next,
      works: enoughCredits(p),
      surplus: p.total.counted - p.total.min, short: p.total.short,
      shortRows: p.rows.filter(r => r.short > 0), missingMandatory: p.missingMandatory,
      issuesLeft: otherIssues.length,
      interestLost: dropped.reduce((sum, id) => sum + world.courses[id].interest, 0),
    };
  }).sort((a, b) => b.works - a.works || a.issuesLeft - b.issuesLeft || a.interestLost - b.interestLost);
}

/** この学期に足せるか。足すと増える問題を返す（空なら足せる）。科目は1つでも配列でもよい */
export function newIssuesIfPlaced(world, state, courseIds, term) {
  return issuesAdded(planIssues(world, state), planIssues(world, [courseIds].flat().reduce((next, id) => placeCourse(next, id, term), state)));
}
function issuesAdded(before, after) {
  const key = i => JSON.stringify([i.kind, i.term, i.courseId ?? i.courseIds ?? null, i.day ?? null, i.period ?? null, i.quarters ?? null]);
  const known = new Set(before.map(key));
  return after.filter(i => !known.has(key(i)));
}

const ADVICE_STAY = { interest: 0.05, balance: 0.05, days: 0, stay: 20 };

/** 計画に入れた資格課程の科目。組み直しても、黙って外さない */
const plannedCertCourses = (world, state) => Object.keys(state.placements).filter(id => world.courses[id].categoryId === null);

/** その年度以降に置くと、別の科目に読み替わるもの */
export function renamedCourses(world, state) {
  return Object.keys(state.placements).filter(id => world.equivalents[id] && Number(state.placements[id].slice(0, 4)) >= world.equivalents[id].fromYear);
}

/**
 * 卒業できる計画に組み直す。before は元の計画の卒業時期で、元の計画で卒業できないときは null。
 * kind: 'replan'（時期は同じ）/ 'delay' / 'early' / 'reach'（元は卒業できない計画だった）/ 'impossible'
 */
function adviceReplan(world, original, state, extra = {}) {
  const currentIsClean = !planIssues(world, state).some(i => i.term === state.currentTerm);
  const plan = earliestPlan(world, state, {
    from: state.currentTerm, latest: `${firstYearOf(state) + 7}b`, weights: ADVICE_STAY,
    locked: currentIsClean ? [state.currentTerm] : [], ...extra,
    forced: [...new Set([...plannedCertCourses(world, state), ...(extra.forced ?? [])])],
  });
  if (!plan) return { kind: 'impossible' };
  return adviceOutcome(world, original, plan);
}

function adviceOutcome(world, original, plan) {
  const graduation = graduationTerm(world, plan.state);
  const before = planWorks(world, original) ? graduationTerm(world, original) : null;
  const kind = before === null ? 'reach' : graduation > before ? 'delay' : graduation < before ? 'early' : 'replan';
  return { kind, graduation, before, diff: diffPlacements(original.placements, plan.placements), state: plan.state, renamed: renamedCourses(world, plan.state) };
}

/** 今の計画をなるべく残して、卒業できるように直した案 */
export const repairPlan = (world, state) => adviceReplan(world, state, state, { locked: [] });

/** 今学期の重なりを、おすすめの残し方で解消した状態。学期が終わった後の試算の出発点にする */
function adviceSettle(world, state) {
  const clash = planIssues(world, state).find(i => i.kind === 'conflict' && i.term === state.currentTerm);
  return clash ? adviceSettle(world, conflictOptions(world, state, clash)[0].state) : state;
}

/**
 * 今学期のこの科目を落としたら。計画の変更がいらなければ 'none'。
 * もとの計画で卒業できないときは比べる相手がないので 'unknown'。
 */
export function dropScenario(world, original, courseId) {
  const settled = adviceSettle(world, original);
  const state = settled.placements[courseId] ? settled : original;
  if (!planWorks(world, settled)) return { kind: 'unknown' };
  const failed = afterFailing(world, state, courseId);
  const before = graduationTerm(world, settled);
  if (planWorks(world, failed)) return { kind: 'none', graduation: graduationTerm(world, failed), before };
  return adviceReplan(world, settled, failed);
}

export function certScenario(world, state, courseIds) {
  const passed = new Set(state.results.filter(r => r.outcome === 'passed').map(r => r.courseId));
  return adviceReplan(world, state, state, { forced: courseIds.filter(id => !passed.has(id)), locked: [] });
}

/** 通わない学期がある場合の参考試算。卒業できるかの判定には使わない */
export const awayScenario = (world, state, blocked) => adviceReplan(world, state, state, { blocked });

/** 今の計画をなるべく変えずに、指定した科目を入れる */
export function includeCourses(world, state, courseIds) {
  const passed = new Set(state.results.filter(r => r.outcome === 'passed').map(r => r.courseId));
  const forced = courseIds.filter(id => !passed.has(id));
  if (forced.every(id => state.placements[id])) return { kind: 'already' };
  const plan = solve(world, state, { terms: planTerms(state), weights: ADVICE_STAY, forced: [...new Set([...plannedCertCourses(world, state), ...forced])] });
  if (!plan.feasible) return { kind: 'impossible' };
  return adviceOutcome(world, state, plan);
}

export const PLAN_PRESETS = [
  { id: 'interest', name: '関心を優先', weights: { interest: 10, balance: 0.5, days: 0.2 } },
  { id: 'balance', name: '負担をならす', weights: { interest: 0.5, balance: 10, days: 0.2 } },
  { id: 'days', name: '通学日を減らす', weights: { interest: 0.5, balance: 0.5, days: 10 } },
];

/** 重みを変えた別の案。holdMandatory なら、必修は今の学期から動かさない */
export function buildPlan(world, state, weights, lockCurrent, holdMandatory = false) {
  const hold = holdMandatory && planWorks(world, state) ? world.model.mandatory.flat() : [];
  const plan = solve(world, state, { terms: planTerms(state), weights, locked: lockCurrent ? [state.currentTerm] : [], hold, forced: plannedCertCourses(world, state) });
  return { ...plan, metrics: planMetrics(world, plan.state), diff: diffPlacements(state.placements, plan.placements) };
}

/**
 * あいまいなルールの答えが、今の計算と逆だったらどうなるか。
 * threatens: 今はない問題が増える。helps: 今の問題が減る。どちらでもなければ計画は変わらない。
 */
function adviceRuleEffect(world, state, rule) {
  if (rule.helpsWhenShort) return { helps: progress(world, state).rows.some(r => r.categoryId === rule.helpsWhenShort && r.short > 0) };
  if (!rule.apply) return {};
  const other = rule.apply(world);
  const before = planIssues(world, state);
  const after = planIssues(other, state);
  const added = issuesAdded(before, after);
  const threatens = added.length > 0 || (enoughCredits(progress(world, state)) && !enoughCredits(progress(other, state)));
  return threatens ? { threatens, problem: added[0] ?? null } : { helps: after.length < before.length };
}

/** 教務に確認すること。まだ聞いていないもの、答えで計画が変わるものを先に */
export function openQuestions(world, state, rules, answers) {
  const rank = q => ({ undefined: 0, waiting: 1 }[q.answer] ?? 2);
  return Object.keys(rules).filter(id => rules[id].question && (rules[id].onlyIf?.(state) ?? true))
    .map(id => {
      const settled = answers[id] === 'same' || answers[id] === 'other';
      const effect = settled ? {} : adviceRuleEffect(world, state, rules[id]);
      const now = !settled && (rules[id].matters?.(state) ?? false);
      return { ruleId: id, answer: answers[id], ...effect, now, matters: Boolean(now || effect.threatens || effect.helps) };
    })
    .sort((a, b) => rank(a) - rank(b) || b.now - a.now || b.matters - a.matters || a.ruleId.localeCompare(b.ruleId));
}

/** 「卒業できる」という判定が、教務の回答しだいで崩れるなら、その質問 */
export const pendingThreat = (world, state, rules, answers) => openQuestions(world, state, rules, answers).find(q => q.threatens) ?? null;

/** 公式と合わない区分について、差をちょうど説明できる原因 */
export function mismatchCause(world, state, categoryId) {
  const gaps = reconcile(world, state);
  const gap = gaps.find(g => g.categoryId === categoryId);
  if (!gap) return { kind: 'none' };
  const manual = state.manual.find(m => !m.posted && m.categoryId === categoryId && m.credits === -gap.diff);
  if (manual) return { kind: 'manual', manual };
  const diffOf = id => gaps.find(g => g.categoryId === id)?.diff ?? 0;
  const courses = mismatchCandidates(world, state).filter(c => [c.from, c.to].includes(categoryId)
    && diffOf(c.from) === world.courses[c.courseId].credits && diffOf(c.to) === -world.courses[c.courseId].credits);
  return courses.length ? { kind: 'course', courses } : { kind: 'unknown' };
}

/** 必修の「どちらか1つ」の相手 */
export const alternativesOf = (world, courseId) => (world.model.mandatory.find(g => g.includes(courseId)) ?? []).filter(id => id !== courseId);

/** 抽選に外れると計画が崩れ、しかも代わりがない科目 */
export function lotteryAtRisk(world, state, courseId) {
  return !planWorks(world, removeCourse(state, courseId)) && lotteryFallbacks(world, state, courseId).length === 0;
}

/** ホームに出す「やること」。先頭の1件だけを大きく見せる */
export function todoList(world, state, rules, answers) {
  const a = assess(world, state);
  const now = a.issues.filter(i => i.term === state.currentTerm);
  const later = a.issues.filter(i => i.term !== state.currentTerm);
  const short = !enoughCredits(a.progress);
  const questions = openQuestions(world, state, rules, answers);
  const unasked = questions.filter(q => !q.answer);
  const waiting = questions.filter(q => q.answer === 'waiting');
  const lottery = Object.keys(state.placements).filter(id => state.placements[id] === state.currentTerm && world.courses[id].lottery && lotteryAtRisk(world, state, id));
  return [
    ...(a.mismatches.length ? [{ kind: 'mismatch', mismatches: a.mismatches }] : []),
    ...now.map(issue => ({ kind: 'issue', now: true, issue })),
    ...(short ? [{ kind: 'short', progress: a.progress }] : []),
    ...later.map(issue => ({ kind: 'issue', now: false, issue })),
    ...unasked.filter(q => q.matters).map(question => ({ kind: 'question', question })),
    ...lottery.map(courseId => ({ kind: 'lottery', courseId })),
    ...(waiting.length ? [{ kind: 'waiting', count: waiting.length, matters: waiting.some(q => q.matters) }] : []),
    ...(unasked.some(q => !q.matters) ? [{ kind: 'questions', count: unasked.filter(q => !q.matters).length }] : []),
  ];
}

/** 今学期の科目の、これからの締切と試験 */
export function upcomingDates(world, state, todayIso) {
  return Object.entries(state.placements).filter(([, t]) => t === state.currentTerm)
    .flatMap(([id]) => (world.courses[id].dates ?? []).map(([date, title]) => ({ courseId: id, date, title })))
    .filter(d => d.date >= todayIso)
    .sort((a, b) => a.date.localeCompare(b.date) || a.courseId.localeCompare(b.courseId));
}


/* ---------- はじめの計画と、学期の区切り ---------- */

/** これから start の学期に、1年次の科目から受け始める人の状態。計画はまだ空 */
export const startState = (entryYear, start) => ({
  entryYear, firstYear: Number(start.slice(0, 4)), currentTerm: start,
  results: [], placements: {}, official: null, manual: [], reflections: {}, capOverride: {},
});

/**
 * はじめの計画。必修は配当年次に、選択科目は starter（{ 年次: 科目ID[] }）の年次に置き、合わないところだけを組み替える。
 * 条件を満たす計画が作れなければ null
 */
export function firstPlan(world, state, starter) {
  const passed = new Set(state.results.filter(r => r.outcome === 'passed').map(r => r.courseId));
  const terms = termRange(state.currentTerm, `${firstYearOf(state) + 7}b`);
  const wanted = [...world.model.mandatory.map(([id]) => [id, world.courses[id].year ?? 1]), ...Object.entries(starter).flatMap(([year, ids]) => ids.map(id => [id, Number(year)]))];
  const placements = Object.fromEntries(wanted.filter(([id]) => !passed.has(id))
    .map(([id, year]) => [id, terms.find(t => world.courses[id].halves.includes(t.slice(-1)) && studyYear(state, t) >= year)]));
  const plan = earliestPlan(world, { ...state, placements }, { from: state.currentTerm, latest: terms.at(-1), weights: ADVICE_STAY });
  return plan?.state ?? null;
}

/** 今の学期を終える。outcomes は { 科目ID: 'passed' | 'failed' | 'dropped' }。取らなかった科目は計画から外れる */
export function closeTerm(state, outcomes) {
  const term = state.currentTerm;
  const placements = Object.fromEntries(Object.entries(state.placements).filter(([, t]) => t !== term));
  const results = Object.entries(outcomes).filter(([, o]) => o !== 'dropped').map(([courseId, outcome]) => ({ courseId, term, outcome }));
  return { ...state, placements, results: [...state.results, ...results], currentTerm: nextTerm(term) };
}

/** 今の学期より前に修得していた科目の一覧を入れ替える */
export function setEarlier(state, courseIds) {
  const [year, half] = [Number(state.currentTerm.slice(0, 4)), state.currentTerm.slice(-1)];
  const term = half === 'b' ? `${year}a` : `${year - 1}b`;
  const known = new Set(state.results.filter(r => r.outcome === 'passed').map(r => r.courseId));
  const picked = new Set(courseIds);
  const placements = Object.fromEntries(Object.entries(state.placements).filter(([id]) => !picked.has(id)));
  return {
    ...state, placements,
    results: [...state.results.filter(r => r.outcome !== 'passed' || picked.has(r.courseId)), ...courseIds.filter(id => !known.has(id)).map(courseId => ({ courseId, term, outcome: 'passed' }))],
  };
}
