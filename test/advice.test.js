import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyAnswers, awayScenario, buildPlan, certScenario, conflictOptions, dropScenario, includeCourses, lotteryAtRisk, mismatchCause,
  newIssuesIfPlaced, openQuestions, pendingThreat, placeCourse, PLAN_PRESETS, planWorks, removeCourse, repairPlan, todoList, upcomingDates,
} from '../src/advice.js';
import { creditsBeforeTerm, planIssues, reconcile } from '../src/engine.js';
import { CERTIFICATIONS, COURSES, DEMO, EQUIVALENTS, MODEL, RULES } from './demo/data.js';

const { state: DEMO_STATE, mismatching: OFFICIAL_MISMATCHING } = DEMO;

const world = { model: MODEL, courses: COURSES, equivalents: EQUIVALENTS };
const clean = removeCourse(DEMO_STATE, 'eco');

test('最初の計画は木曜2限の重なりだけが問題で、片方を外せば成立する', () => {
  const issues = planIssues(world, DEMO_STATE);
  assert.deepEqual(issues.map(i => [i.kind, i.day, i.period, i.courseIds]), [['conflict', 3, 2, ['eco', 'phil']]]);
  assert.equal(planWorks(world, DEMO_STATE), false);
  assert.equal(planWorks(world, clean), true);
});

test('重なりは、関心の低いほうを外す選択肢を先に出し、残る余裕も示す', () => {
  const [first, second] = conflictOptions(world, DEMO_STATE, planIssues(world, DEMO_STATE)[0]);
  assert.deepEqual([first.keepId, first.dropped, first.works, first.surplus], ['phil', ['eco'], true, 0]);
  assert.equal(second.keepId, 'eco');
});

test('必修を外す選択肢は、成立しないと示して後ろに回す', () => {
  const state = { ...clean, placements: { ...clean.placements, evo: '2026b' } };
  const moved = { ...world, courses: { ...COURSES, evo: { ...COURSES.evo, slots: [{ day: 1, period: 3 }] } } };
  const [first, second] = conflictOptions(moved, state, planIssues(moved, state).find(i => i.kind === 'conflict'));
  assert.equal(first.keepId, 'gen');
  assert.deepEqual([second.keepId, second.works, second.missingMandatory], ['evo', false, [['gen']]]);
});

test('後期だけの必修を落とすと、卒業研究が次の年にずれて卒業が1年延びる', () => {
  const r = dropScenario(world, clean, 'gen');
  assert.deepEqual([r.kind, r.before, r.graduation], ['delay', '2027b', '2028b']);
  assert.equal(r.state.placements.gen, '2027b');
  assert.equal(r.state.placements.thesis1, '2028a');
  assert.equal(planWorks(world, r.state), true);
});

test('選択科目を落としても、代わりを1科目入れれば卒業時期は変わらない', () => {
  const r = dropScenario(world, clean, 'mola');
  assert.deepEqual([r.kind, r.graduation], ['replan', '2027b']);
  assert.equal(planWorks(world, r.state), true);
});

test('余裕がある計画なら、選択科目を落としても何も変えなくてよい', () => {
  const roomy = { ...clean, placements: { ...clean.placements, genome: '2027b' } };
  assert.equal(dropScenario(world, roomy, 'mola').kind, 'none');
});

test('重なりが残っていても、落とすと延びる科目を見落とさない', () => {
  for (const id of ['gen', 'lab2', 'semmol']) assert.equal(dropScenario(world, DEMO_STATE, id).kind, 'delay', id);
});

test('資格課程を足した計画には、その科目が全部入り、卒業要件も満たす', () => {
  for (const cert of CERTIFICATIONS) {
    const r = certScenario(world, clean, cert.courseIds);
    assert.ok(cert.courseIds.every(id => r.state.placements[id]), cert.name);
    assert.equal(planWorks(world, r.state), true);
  }
});

test('通わない学期には科目を置かず、読み替えになる科目を知らせる', () => {
  const r = awayScenario(world, clean, ['2027a', '2027b']);
  assert.ok(Object.values(r.state.placements).every(t => t !== '2027a' && t !== '2027b'));
  assert.equal(r.graduation, '2028b');
  assert.deepEqual(r.renamed.sort(), ['thesis1', 'thesis2']);
});

test('科目を足す前に、起きる問題を知らせる。起きないなら空', () => {
  assert.deepEqual(newIssuesIfPlaced(world, clean, 'eco', '2026b').map(i => i.kind), ['conflict']);
  assert.deepEqual(newIssuesIfPlaced(world, clean, 'neuro', '2027b').map(i => i.kind), ['notOffered']);
  assert.deepEqual(newIssuesIfPlaced(world, clean, 'genome', '2026b'), []);
});

test('教員の授業を足すとき、もう計画にあれば何もしない', () => {
  assert.equal(includeCourses(world, clean, ['dev', 'neuro']).kind, 'already');
  const r = includeCourses(world, clean, ['dev', 'signal', 'neuro']);
  assert.ok(r.state.placements.signal);
  assert.equal(planWorks(world, r.state), true);
});

test('卒業研究の前の単位。教養と外国語を除くと条件に届かない', () => {
  assert.equal(creditsBeforeTerm(world, clean, '2027a'), 87 + 2 + 17);
  const [q] = openQuestions(world, clean, RULES, {});
  assert.deepEqual([q.ruleId, q.threatens, q.problem.credits], ['R-047', true, 77]);
});

test('回答待ちの質問も、卒業の判定を保留にし続ける。回答が来たら保留が消える', () => {
  assert.equal(pendingThreat(world, clean, RULES, {}).ruleId, 'R-047');
  assert.equal(pendingThreat(world, clean, RULES, { 'R-047': 'waiting' }).ruleId, 'R-047');
  assert.equal(pendingThreat(world, clean, RULES, { 'R-047': 'same' }), null);
});

test('「教養と外国語は含まない」という回答は計算に反映され、直した計画は条件を満たす', () => {
  const strict = applyAnswers(world, RULES, { 'R-047': 'other' });
  assert.deepEqual(planIssues(strict, clean).map(i => [i.kind, i.term, i.credits]), [['thesis', '2027a', 77]]);
  const r = repairPlan(strict, clean);
  assert.equal(r.kind, 'reach');
  assert.equal(planWorks(strict, r.state), true);
  assert.ok(creditsBeforeTerm(strict, r.state, r.state.placements.thesis1) >= 100);
});

test('集中講義が上限に入らないという回答で、上限超えが消える', () => {
  const over = { ...clean, placements: { ...clean.placements, weather: '2026b', ip: '2026b', genome: '2026b', signal: '2026b' } };
  assert.ok(planIssues(world, over).some(i => i.kind === 'cap'));
  assert.ok(!planIssues(applyAnswers(world, RULES, { 'R-052': 'other' }), over).some(i => i.kind === 'cap'));
  assert.equal(openQuestions(world, over, RULES, {}).find(q => q.ruleId === 'R-052').helps, true);
  assert.equal(openQuestions(world, clean, RULES, {}).find(q => q.ruleId === 'R-052').helps, false);
});

test('卒業できない計画には、比べる卒業時期を示さない', () => {
  const none = { ...clean, placements: {} };
  assert.equal(certScenario(world, none, CERTIFICATIONS[0].courseIds).before, null);
  const noThesis = ['thesis1', 'thesis2'].reduce(removeCourse, clean);
  assert.equal(dropScenario(world, noThesis, 'gen').kind, 'unknown');
  const r = repairPlan(world, none);
  assert.deepEqual([r.kind, planWorks(world, r.state)], ['reach', true]);
});

test('資格課程を計画に入れたあとは、どの試算も黙って外さない', () => {
  for (const cert of CERTIFICATIONS) {
    const state = certScenario(world, clean, cert.courseIds).state;
    const all = plan => cert.courseIds.every(id => plan.placements[id]);
    const dropped = dropScenario(world, state, 'phil');
    assert.ok(dropped.kind === 'none' || dropped.kind === 'impossible' || all(dropped.state), cert.name);
    for (const p of PLAN_PRESETS) { const made = buildPlan(world, state, p.weights, false); assert.ok(!made.feasible || all(made), `${cert.name} ${p.name}`); }
  }
});

test('2028年度以降に置いた卒業研究は、どの試算でも読み替えを知らせる', () => {
  assert.deepEqual(dropScenario(world, clean, 'gen').renamed.sort(), ['thesis1', 'thesis2']);
  assert.deepEqual(dropScenario(world, clean, 'mola').renamed, []);
});

test('演習は2つ取っても1つ分しか数えず、片方を外せば抽選の心配もない', () => {
  const both = placeCourse(clean, 'semcell', '2026b');
  assert.equal(planWorks(world, removeCourse(both, 'phil')), false);
  assert.equal(lotteryAtRisk(world, both, 'semmol'), false);
  const noOther = { ...world, courses: { ...COURSES, semcell: { ...COURSES.semcell, halves: ['a'] } } };
  assert.equal(lotteryAtRisk(noOther, clean, 'semmol'), true);
});

test('公式との差は、ちょうど説明できるときだけ原因を示す', () => {
  const withOfficial = change => ({ ...clean, official: { asOf: '2026a', credits: { ...clean.official.credits, ...change } } });
  const one = mismatchCause(world, withOfficial({ sel: 10, free: 8 }), 'sel');
  assert.ok(one.courses.some(c => c.courseId === 'bioeth' && c.to === 'free'));
  assert.equal(mismatchCause(world, withOfficial({ sel: 8, free: 10 }), 'sel').kind, 'unknown');
  assert.equal(mismatchCause(world, clean, 'sel').kind, 'none');
});

test('手入力の単位が公式に入ったら、その扱いにして食い違いを解ける', () => {
  const posted = { ...clean, official: { asOf: '2026a', credits: { ...clean.official.credits, free: 8 } } };
  const cause = mismatchCause(world, posted, 'free');
  assert.deepEqual([cause.kind, cause.manual.id], ['manual', 'm1']);
  const fixed = { ...posted, manual: posted.manual.map(m => ({ ...m, posted: true })) };
  assert.deepEqual(reconcile(world, fixed), []);
  assert.equal(planWorks(world, fixed), true);
});

test('やることは、公式との不一致、今学期の重なり、教務への確認、回答待ちの順に並ぶ', () => {
  const kinds = (state, answers = {}) => todoList(world, state, RULES, answers).map(t => t.kind);
  assert.deepEqual(kinds({ ...DEMO_STATE, official: { asOf: '2026a', credits: OFFICIAL_MISMATCHING } }), ['mismatch', 'issue', 'question', 'questions']);
  assert.deepEqual(kinds(clean), ['question', 'questions']);
  const all = value => Object.fromEntries(Object.keys(RULES).filter(id => RULES[id].question).map(id => [id, value]));
  assert.deepEqual(kinds(clean, all('waiting')), ['waiting']);
  assert.deepEqual(kinds(clean, all('same')), []);
});

test('締切は今学期の科目だけを、日付の順に、今日以降だけ出す', () => {
  const dates = upcomingDates(world, clean, '2026-12-10');
  assert.ok(dates.length > 0);
  assert.ok(dates.every((d, i) => d.date >= '2026-12-10' && (i === 0 || dates[i - 1].date <= d.date) && clean.placements[d.courseId] === '2026b'));
});
