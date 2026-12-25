/*
 * 計算エンジンの結果を「次に何をすればよいか」に変える純粋関数。
 * 画面の文章は作らず、種類・科目・数値だけを返す。
 */
import {
  afterFailing, assess, creditsBeforeTerm, diffPlacements, earliestPlan, graduationTerm, lotteryFallbacks, mismatchCandidates,
  planIssues, planMetrics, progress, reconcile, solve, termRange,
} from './engine.js';

/** 教務の回答を規則に反映する。answers は { ルールID: 'waiting' | 'same' | 'other' } */
export function applyAnswers(base, answers) {
  let { model, courses } = base;
  if (answers['R-047'] === 'other') model = { ...model, thesis: { ...model.thesis, categoryIds: ['base', 'req', 'sel', 'free'] } };
  if (answers['R-052'] === 'other') courses = withoutIntensiveCap(courses);
  return { ...base, model, courses };
}
const withoutIntensiveCap = courses => Object.fromEntries(Object.entries(courses).map(([id, c]) => [id, c.intensive ? { ...c, countsTowardCap: false } : c]));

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
    from: state.currentTerm, latest: `${state.entryYear + 7}b`, weights: ADVICE_STAY,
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

export function buildPlan(world, state, weights, lockCurrent) {
  const plan = solve(world, state, { terms: planTerms(state), weights, locked: lockCurrent ? [state.currentTerm] : [], forced: plannedCertCourses(world, state) });
  return { ...plan, metrics: planMetrics(world, plan.state), diff: diffPlacements(state.placements, plan.placements) };
}

/**
 * あいまいなルールの答えが、今の計算と逆だったらどうなるか。
 * threatens: 卒業できるという判定が崩れる。helps: 今の問題が解ける。どちらでもなければ計画は変わらない。
 */
const RULE_CHECKS = {
  'R-047': (world, state) => {
    const start = world.model.thesis.courseIds.map(id => state.placements[id]).filter(Boolean).sort()[0];
    if (!start) return {};
    const { minCredits } = world.model.thesis;
    const credits = creditsBeforeTerm(applyAnswers(world, { 'R-047': 'other' }), state, start);
    return { threatens: credits < minCredits, start, credits, minCredits };
  },
  'R-052': (world, state) => ({ helps: planIssues(applyAnswers(world, { 'R-052': 'other' }), state).length < planIssues(world, state).length }),
  'R-058': (world, state) => ({ helps: progress(world, state).rows.some(r => r.categoryId === 'sel' && r.short > 0) }),
};

/** 教務に確認すること。まだ聞いていないもの、答えで計画が変わるものを先に */
export function openQuestions(world, state, rules, answers) {
  const rank = q => ({ undefined: 0, waiting: 1 }[q.answer] ?? 2);
  return Object.keys(rules).filter(id => rules[id].question)
    .map(id => {
      const settled = answers[id] === 'same' || answers[id] === 'other';
      const effect = settled ? {} : RULE_CHECKS[id](world, state);
      return { ruleId: id, answer: answers[id], ...effect, matters: Boolean(effect.threatens || effect.helps) };
    })
    .sort((a, b) => rank(a) - rank(b) || b.matters - a.matters || a.ruleId.localeCompare(b.ruleId));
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
  const short = a.progress.total.short > 0 || a.progress.rows.some(r => r.short > 0) || a.progress.missingMandatory.length > 0;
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

