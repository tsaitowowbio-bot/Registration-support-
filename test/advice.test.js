import test from 'node:test';
import assert from 'node:assert/strict';
import {
  awayScenario, certScenario, conflictOptions, creditsBefore, dropScenario, includeCourses, newIssuesIfPlaced,
  openQuestions, planWorks, removeCourse, todoList, upcomingDates,
} from '../src/advice.js';
import { planIssues } from '../src/engine.js';
import { CERTIFICATIONS, COURSES, DEMO_STATE, EQUIVALENTS, MODEL, OFFICIAL_MISMATCHING, RULES } from '../src/data.js';

const world = { model: MODEL, courses: COURSES };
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
  const r = awayScenario(world, clean, ['2027a', '2027b'], EQUIVALENTS);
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
  assert.equal(creditsBefore(world, clean, '2027a'), 87 + 2 + 17);
  const [q] = openQuestions(world, clean, RULES, {});
  assert.deepEqual([q.ruleId, q.matters, q.credits], ['R-047', true, 77]);
});

test('答えで計画が変わらない質問と、質問済みの項目は後ろに回す', () => {
  const list = openQuestions(world, clean, RULES, { 'R-047': true });
  assert.deepEqual(list.map(q => [q.ruleId, q.matters, q.asked]), [['R-052', false, false], ['R-058', false, false], ['R-047', true, true]]);
});

test('やることは、公式との不一致、今学期の重なり、教務への確認の順に並ぶ', () => {
  const kinds = state => todoList(world, state, RULES, {}).map(t => t.kind);
  assert.deepEqual(kinds({ ...DEMO_STATE, official: { asOf: '2026a', credits: OFFICIAL_MISMATCHING } }), ['mismatch', 'issue', 'question', 'questions']);
  assert.deepEqual(kinds(clean), ['question', 'questions']);
  const asked = Object.fromEntries(Object.keys(RULES).map(id => [id, true]));
  assert.deepEqual(todoList(world, clean, RULES, asked), []);
});

test('締切は今学期の科目だけを、日付の順に、今日以降だけ出す', () => {
  const dates = upcomingDates(world, clean, '2026-12-10');
  assert.ok(dates.length > 0);
  assert.ok(dates.every((d, i) => d.date >= '2026-12-10' && (i === 0 || dates[i - 1].date <= d.date) && clean.placements[d.courseId] === '2026b'));
});
