/*
 * 計算エンジンの結果を「次に何をすればよいか」に変える純粋関数。
 * 画面の文章は作らず、種類・科目・数値だけを返す。
 */
import {
  afterFailing, assess, diffPlacements, earliestPlan, graduationTerm, lotteryFallbacks,
  planIssues, planMetrics, progress, solve, termRange,
} from './engine.js';

/** 公式との不一致を別にして、この計画で卒業要件を満たし、実行もできるか */
export function planWorks(world, state) {
  const p = progress(world, state);
  return p.total.short === 0 && p.rows.every(r => r.short === 0) && p.missingMandatory.length === 0 && planIssues(world, state).length === 0;
}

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
  const regular = `${state.entryYear + 3}b`;
  return termRange(state.currentTerm, lastPlaced > regular ? lastPlaced : regular);
}

/** term が始まる前に修得している見込みの単位。only を渡すと、その区分だけを数える */
export function creditsBefore(world, state, term, only) {
  const placements = Object.fromEntries(Object.entries(state.placements).filter(([, t]) => t < term));
  return progress(world, { ...state, placements }).rows
    .filter(r => !only || only.includes(r.categoryId))
    .reduce((sum, r) => sum + r.earned + r.manual + r.planned, 0);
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
      works: p.total.short === 0 && p.rows.every(r => r.short === 0) && p.missingMandatory.length === 0,
      surplus: p.total.counted - p.total.min, short: p.total.short,
      shortRows: p.rows.filter(r => r.short > 0), missingMandatory: p.missingMandatory,
      issuesLeft: otherIssues.length,
      interestLost: dropped.reduce((sum, id) => sum + world.courses[id].interest, 0),
    };
  }).sort((a, b) => b.works - a.works || a.issuesLeft - b.issuesLeft || a.interestLost - b.interestLost);
}

/** この学期に足せるか。足すと増える問題を返す（空なら足せる） */
export function newIssuesIfPlaced(world, state, courseId, term) {
  const key = i => JSON.stringify([i.kind, i.term, i.courseId ?? i.courseIds ?? null, i.day ?? null, i.period ?? null]);
  const before = new Set(planIssues(world, state).map(key));
  return planIssues(world, placeCourse(state, courseId, term)).filter(i => !before.has(key(i)));
}

const ADVICE_STAY = { interest: 0.05, balance: 0.05, days: 0, stay: 20 };

function adviceReplan(world, original, state, extra = {}) {
  const currentIsClean = !planIssues(world, state).some(i => i.term === state.currentTerm);
  const plan = earliestPlan(world, state, {
    from: state.currentTerm, latest: `${state.entryYear + 7}b`, weights: ADVICE_STAY,
    locked: currentIsClean ? [state.currentTerm] : [], ...extra,
  });
  if (!plan) return { kind: 'impossible' };
  const before = graduationTerm(world, original);
  return {
    kind: plan.graduation > before ? 'delay' : 'replan', graduation: plan.graduation, before,
    diff: diffPlacements(original.placements, plan.placements), state: plan.state,
  };
}

/** 今学期の重なりを、おすすめの残し方で解消した状態。学期が終わった後の試算の出発点にする */
function adviceSettle(world, state) {
  const clash = planIssues(world, state).find(i => i.kind === 'conflict' && i.term === state.currentTerm);
  return clash ? adviceSettle(world, conflictOptions(world, state, clash)[0].state) : state;
}

/** 今学期のこの科目を落としたら。計画の変更がいらなければ 'none' */
export function dropScenario(world, original, courseId) {
  const settled = adviceSettle(world, original);
  const state = settled.placements[courseId] ? settled : original;
  const failed = afterFailing(world, state, courseId);
  if (planWorks(world, failed)) return { kind: 'none', graduation: graduationTerm(world, failed), before: graduationTerm(world, state) };
  return adviceReplan(world, state, failed);
}

export function certScenario(world, state, courseIds) {
  const passed = new Set(state.results.filter(r => r.outcome === 'passed').map(r => r.courseId));
  return adviceReplan(world, state, state, { forced: courseIds.filter(id => !passed.has(id)), locked: [] });
}

/** 通わない学期がある場合の参考試算。卒業できるかの判定には使わない */
export function awayScenario(world, state, blocked, equivalents) {
  const result = adviceReplan(world, state, state, { blocked });
  if (!result.state) return result;
  const renamed = Object.entries(result.state.placements)
    .filter(([id, term]) => equivalents[id] && Number(term.slice(0, 4)) >= equivalents[id].fromYear)
    .map(([id]) => id);
  return { ...result, renamed };
}

/** 今の計画をなるべく変えずに、指定した科目を入れる */
export function includeCourses(world, state, courseIds) {
  const passed = new Set(state.results.filter(r => r.outcome === 'passed').map(r => r.courseId));
  const forced = courseIds.filter(id => !passed.has(id));
  if (forced.every(id => state.placements[id])) return { kind: 'already' };
  const plan = solve(world, state, { terms: planTerms(state), weights: ADVICE_STAY, forced });
  if (!plan.feasible) return { kind: 'impossible' };
  return { kind: 'replan', diff: diffPlacements(state.placements, plan.placements), state: plan.state };
}

export const PLAN_PRESETS = [
  { id: 'interest', name: '関心を優先', weights: { interest: 10, balance: 0.5, days: 0.2 } },
  { id: 'balance', name: '負担をならす', weights: { interest: 0.5, balance: 10, days: 0.2 } },
  { id: 'days', name: '通学日を減らす', weights: { interest: 0.5, balance: 0.5, days: 10 } },
];

export function buildPlan(world, state, weights, lockCurrent) {
  const plan = solve(world, state, { terms: planTerms(state), weights, locked: lockCurrent ? [state.currentTerm] : [] });
  return { ...plan, metrics: planMetrics(world, plan.state), diff: diffPlacements(state.placements, plan.placements) };
}

/**
 * あいまいなルールの答えが逆だったとき、計画が崩れるか。
 * どのルールも、今は学生に安全な側（または断定できない側）で計算している。
 */
export const RULE_CHECKS = {
  'R-047': (world, state) => {
    const start = world.model.thesis.courseIds.map(id => state.placements[id]).filter(Boolean).sort()[0];
    if (!start) return { matters: false };
    const narrow = creditsBefore(world, state, start, ['base', 'req', 'sel', 'free']);
    return { matters: narrow < world.model.thesis.minCredits, start, credits: narrow, minCredits: world.model.thesis.minCredits };
  },
  'R-052': (world, state) => {
    const courses = Object.fromEntries(Object.entries(world.courses).map(([id, c]) => [id, c.intensive ? { ...c, countsTowardCap: false } : c]));
    return { matters: planIssues({ ...world, courses }, state).length !== planIssues(world, state).length };
  },
  'R-058': (world, state) => ({ matters: progress(world, state).rows.some(r => r.categoryId === 'sel' && r.short > 0) }),
};

/** 要確認リスト。答えで計画が変わるものを先に */
export function openQuestions(world, state, rules, asked) {
  return Object.keys(rules).filter(id => rules[id].question)
    .map(id => ({ ruleId: id, asked: Boolean(asked[id]), ...RULE_CHECKS[id](world, state) }))
    .sort((a, b) => a.asked - b.asked || b.matters - a.matters || a.ruleId.localeCompare(b.ruleId));
}

/** ホームに出す「やること」。先頭の1件だけを大きく見せる */
export function todoList(world, state, rules, asked) {
  const a = assess(world, state);
  const now = a.issues.filter(i => i.term === state.currentTerm);
  const later = a.issues.filter(i => i.term !== state.currentTerm);
  const short = a.progress.total.short > 0 || a.progress.rows.some(r => r.short > 0) || a.progress.missingMandatory.length > 0;
  const questions = openQuestions(world, state, rules, asked).filter(q => !q.asked);
  const lottery = Object.entries(state.placements)
    .filter(([id, t]) => t === state.currentTerm && world.courses[id].lottery && lotteryFallbacks(world, state, id).length === 0).map(([id]) => id);
  return [
    ...(a.mismatches.length ? [{ kind: 'mismatch', mismatches: a.mismatches }] : []),
    ...now.map(issue => ({ kind: 'issue', now: true, issue })),
    ...(short ? [{ kind: 'short', progress: a.progress }] : []),
    ...later.map(issue => ({ kind: 'issue', now: false, issue })),
    ...questions.filter(q => q.matters).map(question => ({ kind: 'question', question })),
    ...lottery.map(courseId => ({ kind: 'lottery', courseId })),
    ...(questions.some(q => !q.matters) ? [{ kind: 'questions', count: questions.filter(q => !q.matters).length }] : []),
  ];
}

/** 今学期の科目の、これからの締切と試験 */
export function upcomingDates(world, state, todayIso) {
  return Object.entries(state.placements).filter(([, t]) => t === state.currentTerm)
    .flatMap(([id]) => (world.courses[id].dates ?? []).map(([date, title]) => ({ courseId: id, date, title })))
    .filter(d => d.date >= todayIso)
    .sort((a, b) => a.date.localeCompare(b.date) || a.courseId.localeCompare(b.courseId));
}

