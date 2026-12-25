/* 生物学科2025年度の規則と時間割。計画の検算は、エンジンを使わずにここで計算し直す */
import test from 'node:test';
import assert from 'node:assert/strict';
import { APPLY_WAYS, COURSES, LABS, MODEL, RULES, SOURCES, STARTER, isRetake } from '../src/data.js';
import { applyAnswers, applyStars, buildPlan, closeTerm, dropScenario, firstPlan, openQuestions, PLAN_PRESETS, planWorks, removeCourse, repairPlan, setEarlier, startState } from '../src/advice.js';
import { assess, graduationTerm, planIssues, progress } from '../src/engine.js';

const world = { model: MODEL, courses: COURSES, equivalents: {} };
const made = Object.fromEntries(['2025a', '2025b', '2026a', '2026b', '2027a', '2027b'].map(t => [t, firstPlan(world, startState(2025, t), STARTER)]));
const plan = made['2027a'];
const sum = (ids, f = id => COURSES[id].credits) => ids.reduce((n, id) => n + f(id), 0);
const by = (placements, cat) => Object.keys(placements).filter(id => COURSES[id].categoryId === cat);

/** 便覧 p.73・p.76・p.56 の条件を、計画に直接当てはめる */
function check(placements, firstYear) {
  const c = cat => sum(by(placements, cat));
  assert.equal(c('req'), 38); assert.equal(c('found'), 4); assert.equal(c('eng'), 4); assert.equal(c('l2'), 4); assert.equal(c('sel1'), 16);
  assert.ok(c('sel2') >= 1); assert.ok(c('sel3') >= 24); assert.ok(c('sci') >= 12); assert.ok(c('hum') >= 8);
  assert.ok(Math.min(c('hum'), 12) + Math.min(c('nat'), 4) >= 12);
  const max = { sci: 16, sel2: 2, sel3: 31, sport: 3, other: 10 };
  const total = 38 + 12 + 16 + 12 + Object.entries(max).reduce((n, [k, v]) => n + Math.min(c(k), v), 0);
  assert.ok(total >= 124, `合計 ${total}`);
  assert.ok(sum(['x-phys', 'x-chem1', 'x-chem2', 'x-earthA', 'x-earthB'].filter(id => placements[id])) >= 2);
  const years = {};
  for (const t of new Set(Object.values(placements))) {
    const ids = Object.keys(placements).filter(id => placements[id] === t);
    assert.ok(sum(ids) <= 28, `${t} ${sum(ids)}単位`);
    years[t.slice(0, 4)] = (years[t.slice(0, 4)] ?? 0) + sum(ids);
    const used = new Set();
    for (const id of ids) {
      assert.ok(COURSES[id].halves.includes(t.at(-1)), id);
      assert.ok(Number(t.slice(0, 4)) - firstYear + 1 >= COURSES[id].year, `${id} の年次`);
      for (const s of COURSES[id].slots) for (const q of s.q ? [s.q] : [1, 2]) { const key = `${s.day}${s.period}${q}`; assert.ok(!used.has(key), `${t} ${id} が重なる`); used.add(key); }
    }
  }
  for (const [y, n] of Object.entries(years)) assert.ok(n <= 50, `${y}年度 ${n}単位`);
  for (const [x, y] of MODEL.exclusive) assert.ok(!(placements[x] && placements[y]), `${x} と ${y}`);
  const before = Object.fromEntries(Object.entries(placements).filter(([, t]) => t < placements['t-a']));
  assert.equal(sum(by(before, 'req')), 38); assert.ok(sum(by(before, 'sel3')) >= 22); assert.ok(sum(by(before, 'sel2')) >= 1);
  assert.ok(sum(by(before, 'sci')) >= 12); assert.ok(placements['t-b'] > placements['t-a']);
}

test('配当表の合計が、便覧の要件と合う', () => {
  assert.deepEqual([sum(by(COURSES, 'req')), by(COURSES, 'req').length], [38, 28]);
  for (const c of MODEL.categories.filter(c => c.id !== 'l2c')) assert.ok(sum(by(COURSES, c.id)) >= c.min, c.name);
  assert.equal(MODEL.categories.some(c => c.max < c.min), false);
});

test('科目・規則・研究分野の参照が切れていない', () => {
  for (const id of [...MODEL.mandatory.flat(), ...MODEL.exclusive.flat(), ...MODEL.atLeast.flatMap(x => x.courseIds), ...LABS.flatMap(l => l.teaches), ...Object.values(STARTER).flat()]) assert.ok(COURSES[id], id);
  for (const id of [MODEL.thesis.ruleId, ...MODEL.categories.map(c => c.ruleId), ...MODEL.groups.map(g => g.ruleId), ...MODEL.atLeast.map(x => x.ruleId)]) assert.ok(RULES[id], id);
  for (const [id, r] of Object.entries(RULES)) { assert.ok(r.page || r.source, id); assert.ok(!r.source || SOURCES[r.source], id); assert.ok(!r.question || (r.todo && r.answers), id); }
  for (const c of Object.values(COURSES)) { assert.ok(!c.apply || APPLY_WAYS[c.apply], c.id); assert.ok(c.slots.every(s => s.day >= 0 && s.day <= 4 && s.period >= 1 && s.period <= 5), c.id); assert.ok(c.halves.length || c.notOpen, c.id); }
});

for (const [start, state] of Object.entries(made)) test(`${start} から始める計画は、便覧の条件をすべて満たす`, () => {
  assert.ok(state);
  check(state.placements, Number(start.slice(0, 4)));
  assert.equal(planWorks(world, state), true);
});

test('2027年前期から始めると、1年次の必修から並び、2031年3月に卒業する', () => {
  assert.equal(graduationTerm(world, plan), '2030b');
  for (const [id] of MODEL.mandatory) assert.equal(Number(plan.placements[id].slice(0, 4)) - 2026, COURSES[id].year, id);
});

test('別の案も条件を満たし、必修を動かさない', () => {
  const starred = applyStars(world, ['l-ecoenv', 'g-1', 'p-modern']);
  for (const p of PLAN_PRESETS) {
    const r = buildPlan(starred, plan, p.weights, false, true);
    assert.equal(r.feasible, true, p.name);
    check(r.state.placements, 2027);
    for (const [id] of MODEL.mandatory) assert.equal(r.state.placements[id], plan.placements[id], id);
  }
});

test('1科目外すと、足りないものを言い当てる', () => {
  assert.deepEqual(progress(world, removeCourse(plan, 'b-cell1')).missingMandatory, [['b-cell1']]);
  const noLab = ['x-chem1', 'x-chem2'].reduce(removeCourse, plan);
  assert.equal(progress(world, noLab).atLeast[0].short, 2);
  assert.equal(assess(world, noLab).verdict, 'short');
  const noSea = removeCourse(plan, 's-sea1');
  assert.equal(progress(world, noSea).rows.find(r => r.categoryId === 'sel2').short, 1);
  assert.ok(planIssues(world, noSea).some(i => i.kind === 'thesis'));
  assert.equal(planWorks(world, repairPlan(world, noSea).state), true);
});

test('学期を終えて不合格があっても、残りを組み直せる', () => {
  const ids = Object.keys(plan.placements).filter(id => plan.placements[id] === '2027a');
  const next = closeTerm(plan, Object.fromEntries(ids.map(id => [id, id === 'b-cell1' ? 'failed' : id === 'm-li1' ? 'dropped' : 'passed'])));
  assert.equal(next.currentTerm, '2027b');
  assert.equal(next.results.some(r => r.courseId === 'm-li1'), false);
  assert.equal(planWorks(world, next), false);
  const fixed = repairPlan(world, next);
  assert.equal(planWorks(world, fixed.state), true);
  assert.ok(fixed.state.placements['b-cell1'] > '2027b');
});

test('前に取った科目を入れると計画から外れ、消すと戻せる', () => {
  const some = setEarlier(plan, ['e-ca1', 'b-cell1']);
  assert.equal(some.placements['e-ca1'], undefined);
  assert.equal(progress(world, some).total.earned, 1.5);
  assert.equal(planWorks(world, some), true);
  assert.equal(setEarlier(some, []).results.length, 0);
});

test('1年次の科目を遅れて受ける人にだけ、再履修の確認を最初に出す', () => {
  assert.equal(openQuestions(world, plan, RULES, {})[0].ruleId, 'R-retake');
  assert.equal(openQuestions(world, made['2025a'], RULES, {}).some(q => q.ruleId === 'R-retake'), false);
  assert.equal(isRetake(plan), true);
});

test('教務の回答は、規則の計算に反映される', () => {
  const over = { ...plan, placements: { ...plan.placements, 'g-1': '2027a', 'g-2': '2027a', 'p-m1': '2027a', 'p-m2': '2027a' } };
  assert.ok(planIssues(world, over).some(i => i.kind === 'cap'));
  assert.ok(!planIssues(applyAnswers(world, RULES, { 'R-cap': 'other' }), over).some(i => i.kind === 'cap'));
  const early = { ...plan, placements: { ...plan.placements, 'l-marine': '2027b' } };
  assert.ok(planIssues(world, early).some(i => i.kind === 'tooEarly'));
  assert.ok(!planIssues(applyAnswers(world, RULES, { 'R-year': 'other' }), early).some(i => i.kind === 'tooEarly'));
});

test('臨海実習を最後の機会に落とすと、特別研究が遅れる', () => {
  const late = { ...plan, currentTerm: '2029b', results: [], placements: { ...plan.placements, 's-sea1': '2029b' } };
  const done = { ...late, results: Object.entries(late.placements).filter(([, t]) => t < '2029b').map(([courseId, term]) => ({ courseId, term, outcome: 'passed' })), placements: Object.fromEntries(Object.entries(late.placements).filter(([, t]) => t >= '2029b')) };
  assert.equal(dropScenario(world, done, 's-sea1').kind, 'delay');
});
