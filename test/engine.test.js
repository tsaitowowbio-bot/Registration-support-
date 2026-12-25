import test from 'node:test';
import assert from 'node:assert/strict';
import * as E from '../src/engine.js';
import { MODEL, COURSES, DEMO } from './demo/data.js';
import { course, slot, world, state, passed, failed, smallProblem, largeProblem, extendedProblem, realSizeProblem } from './fixtures.js';

const cats = (...rows) => rows.map(([id, min, max]) => ({ id, name: id, min, max, ruleId: 'R' }));
const noWeights = { interest: 0, balance: 0, days: 0 };
const two = ['2026a', '2026b'];
const solve = (w, s, extra = {}) => E.solve(w, s, { terms: two, weights: noWeights, ...extra });
const freeze = (o) => {
  if (o && typeof o === 'object') Object.values(o).forEach(freeze);
  return Object.freeze(o);
};

/* ---------- 学期 ---------- */

test('terms: order, labels and graduation month', () => {
  assert.equal(E.nextTerm('2026a'), '2026b');
  assert.equal(E.nextTerm('2026b'), '2027a');
  assert.deepEqual(E.termRange('2026b', '2027b'), ['2026b', '2027a', '2027b']);
  assert.deepEqual(E.termRange('2027a', '2027a'), ['2027a']);
  assert.deepEqual(E.termRange('2027a', '2026b'), []);
  assert.equal(E.gradeLabel('2026b', 2024), '3年後期');
  assert.equal(E.gradeLabel('2028a', 2024), '5年前期');
  assert.deepEqual(E.graduationMonth('2027a'), { year: 2027, month: 9 });
  assert.deepEqual(E.graduationMonth('2027b'), { year: 2028, month: 3 });
});

/* ---------- 単位と突き合わせ ---------- */

test('earnedByCategory counts each passed course once, and nothing failed, unposted or outside categories', () => {
  const w = world([course('a', 'x', 2), course('b', 'x', 3), course('c', 'y', 1), course('k', null, 2)]);
  const s = state({
    results: [passed('a', '2025a'), passed('a', '2025b'), failed('b'), passed('k')],
    manual: [{ id: 'm', name: 'm', credits: 4, categoryId: 'y' }],
  });
  assert.deepEqual(E.earnedByCategory(w, s), { x: 2, y: 0 });
});

test('reconcile is empty without official data and lists only differing categories with it', () => {
  const w = world([course('a', 'x', 2), course('c', 'y', 1)]);
  const results = [passed('a'), passed('c')];
  assert.deepEqual(E.reconcile(w, state({ results })), []);
  assert.deepEqual(E.reconcile(w, state({ results, official: { credits: { x: 4, y: 1 } } })),
    [{ categoryId: 'x', official: 4, own: 2, diff: -2 }]);
});

test('posted manual credits move to the earned side and are not counted twice', () => {
  const w = world([course('a', 'x', 2)]);
  const entry = { id: 'm', name: 'm', credits: 3, categoryId: 'x' };
  const posted = state({ results: [passed('a')], manual: [{ ...entry, posted: true }], official: { credits: { x: 5, y: 0 } } });
  assert.deepEqual(E.earnedByCategory(w, posted), { x: 5, y: 0 });
  assert.deepEqual(E.reconcile(w, posted), []);
  const after = E.progress(w, posted);
  assert.deepEqual([after.rows[0].earned, after.rows[0].manual, after.total.counted], [5, 0, 5]);

  const pending = { ...posted, manual: [entry], official: { credits: { x: 2, y: 0 } } };
  assert.deepEqual(E.earnedByCategory(w, pending), { x: 2, y: 0 });
  const before = E.progress(w, pending);
  assert.deepEqual([before.rows[0].earned, before.rows[0].manual, before.total.counted], [2, 3, 5]);
});

test('mismatchCandidates lists moves that shrink both gaps, exact moves first', () => {
  const w = world([course('a', 'x', 3), course('b', 'x', 2), course('c', 'x', 4)],
    { categories: cats(['x', 0], ['z', 0]) });
  // 自前 x=9 z=0、公式 x=7 z=2。b は両方の差が 0、a は ±1 が残る、c は差が縮まない。
  const s = state({ results: [passed('a'), passed('b'), passed('c')], official: { credits: { x: 7, z: 2 } } });
  assert.deepEqual(E.mismatchCandidates(w, s),
    [{ courseId: 'b', from: 'x', to: 'z' }, { courseId: 'a', from: 'x', to: 'z' }]);
  assert.deepEqual(E.mismatchCandidates(w, { ...s, official: null }), []);
});

/* ---------- 時間 ---------- */

const hoursWorld = world([
  course('h1', 'x', 2, { hours: 2 }), course('h2', 'x', 2, { hours: 4 }), course('h3', 'x', 2, { hours: 5 }),
  course('h4', 'x', 2, { hours: 1 }), course('u', 'x', 2, { hours: 4 }),
  course('z1', 'x', 1, { hours: 0 }), course('z2', 'x', 1, { hours: 0 }), course('z3', 'x', 1, { hours: 0 }),
]);

test('calibration needs three records and then takes the median ratio', () => {
  const short = { h1: { hours: 3 }, h2: { hours: 4 } };
  assert.deepEqual(E.calibration(hoursWorld, state({ reflections: short })), { factor: 1, count: 2 });
  const three = { ...short, h3: { hours: 10 } };
  assert.deepEqual(E.calibration(hoursWorld, state({ reflections: three })), { factor: 1.5, count: 3 });
  const four = { ...three, h4: { hours: 3 } };
  assert.deepEqual(E.calibration(hoursWorld, state({ reflections: four })), { factor: 1.75, count: 4 });
  const zeros = { z1: { hours: 1 }, z2: { hours: 1 }, z3: { hours: 1 } };
  assert.deepEqual(E.calibration(hoursWorld, state({ reflections: zeros })), { factor: 1, count: 3 });
  const s = state({ reflections: three });
  assert.equal(E.courseHours(hoursWorld, s, 'h1'), 3);
  assert.equal(E.courseHours(hoursWorld, s, 'u'), 6);
});

test('termHours uses results for the past (failures included) and placements from now on', () => {
  const s = state({
    results: [passed('h1', '2025a'), failed('h2', '2025a'), passed('h3', '2025b')],
    placements: { u: '2026a', h4: '2026a' },
  });
  assert.equal(E.termHours(hoursWorld, s, '2025a'), 6);
  assert.equal(E.termHours(hoursWorld, s, '2026a'), 5);
  assert.deepEqual(E.pastHoursRange(hoursWorld, s), { min: 5, max: 6 });
  assert.equal(E.pastHoursRange(hoursWorld, state()), null);
});

test('termCredits skips courses outside the cap; termDays skips intensive courses', () => {
  const w = world([
    course('a', 'x', 2, { slots: [slot(0, 1), slot(0, 2), slot(2, 1)] }),
    course('i', 'x', 1),
    course('k', null, 2, { countsTowardCap: false, slots: [slot(4, 5)] }),
  ]);
  const s = state({ placements: { a: '2026a', i: '2026a', k: '2026a' } });
  assert.equal(E.termCredits(w, s, '2026a'), 3);
  assert.equal(E.termDays(w, s, '2026a'), 3);
  assert.equal(E.termDays(w, s, '2026b'), 0);
});

/* ---------- 計画の問題 ---------- */

test('planIssues reports one conflict per shared period, in the same term only', () => {
  const w = world([
    course('b', 'x', 2, { slots: [slot(2, 3), slot(2, 4)] }),
    course('a', 'x', 2, { slots: [slot(2, 3), slot(2, 4)] }),
  ]);
  assert.deepEqual(E.planIssues(w, state({ placements: { a: '2026a', b: '2026a' } })), [
    { kind: 'conflict', term: '2026a', day: 2, period: 3, quarters: [1, 2], courseIds: ['a', 'b'] },
    { kind: 'conflict', term: '2026a', day: 2, period: 4, quarters: [1, 2], courseIds: ['a', 'b'] },
  ]);
  assert.deepEqual(E.planIssues(w, state({ placements: { a: '2026a', b: '2026b' } })), []);
});

test('planIssues applies the cap override', () => {
  const w = world([course('a', 'x', 3), course('b', 'x', 3)], { cap: 4 });
  const placements = { a: '2026a', b: '2026a' };
  assert.deepEqual(E.planIssues(w, state({ placements })), [{ kind: 'cap', term: '2026a', credits: 6, cap: 4 }]);
  assert.deepEqual(E.planIssues(w, state({ placements, capOverride: { '2026a': 6 } })), []);
});

test('planIssues: offered half, strictly earlier prerequisites, repeats, ordered by term', () => {
  const w = world([course('p', 'x', 2), course('q', 'x', 2, { prereqs: ['p'] }), course('r', 'x', 2, { halves: ['b'] })]);
  const same = state({ placements: { q: '2027a', p: '2027a', r: '2026a' } });
  assert.deepEqual(E.planIssues(w, same), [
    { kind: 'notOffered', term: '2026a', courseId: 'r' },
    { kind: 'prereq', term: '2027a', courseId: 'q', missing: ['p'] },
  ]);
  assert.deepEqual(E.planIssues(w, state({ placements: { p: '2026a', q: '2026b', r: '2026b' } })), []);
  assert.deepEqual(E.planIssues(w, state({ results: [passed('p')], placements: { q: '2026a' } })), []);
  assert.deepEqual(E.planIssues(w, state({ results: [passed('p')], placements: { p: '2026a' } })),
    [{ kind: 'repeat', term: '2026a', courseId: 'p' }]);
});

const thesisWorld = world(
  [course('m', 'x', 2), course('o', 'x', 2), course('th', 'x', 4)],
  { mandatory: [['m'], ['th']], thesis: { courseIds: ['th'], minCredits: 6 } });

test('thesis condition: not enough credits by the end of the previous term', () => {
  const s = state({ placements: { m: '2026a', th: '2026b', o: '2026b' } });
  assert.deepEqual(E.planIssues(thesisWorld, s),
    [{ kind: 'thesis', term: '2026b', credits: 2, minCredits: 6, missing: [], shortfalls: [] }]);
  const enough = { ...s, results: [passed('o')], manual: [{ id: 'z', name: 'z', credits: 2, categoryId: 'x' }],
    placements: { m: '2026a', th: '2026b' } };
  assert.deepEqual(E.planIssues(thesisWorld, enough), []);
});

test('thesis condition: a missing mandatory course blocks it even with enough credits', () => {
  const s = state({
    manual: [{ id: 'z', name: 'z', credits: 8, categoryId: 'x' }],
    placements: { m: '2026b', th: '2026b' },
  });
  assert.deepEqual(E.planIssues(thesisWorld, s),
    [{ kind: 'thesis', term: '2026b', credits: 8, minCredits: 6, missing: [['m']], shortfalls: [] }]);
  assert.deepEqual(E.planIssues(thesisWorld, { ...s, placements: { m: '2026a', th: '2026b' } }), []);
});

test('thesis.categoryIds limits what counts toward the thesis start condition', () => {
  const courses = [course('a', 'x', 2), course('b', 'y', 4), course('c', 'x', 2), course('th', 'x', 4)];
  const thesis = { courseIds: ['th'], minCredits: 4 };
  const all = world(courses, { thesis });
  const onlyX = world(courses, { thesis: { ...thesis, categoryIds: ['x'] } });
  const s = state({ placements: { a: '2026a', b: '2026a', th: '2026b' } });
  assert.deepEqual(E.planIssues(all, s), []);
  assert.deepEqual(E.planIssues(onlyX, s),
    [{ kind: 'thesis', term: '2026b', credits: 2, minCredits: 4, missing: [], shortfalls: [] }]);
  assert.equal(E.creditsBeforeTerm(all, s, '2026b'), 6);
  assert.equal(E.creditsBeforeTerm(onlyX, s, '2026b'), 2);

  // b は数えないので、卒業研究の前に a と c の両方が要る。
  const forced = ['th', 'b'];
  const r = solve(onlyX, state(), { forced });
  assert.equal(r.feasible, true);
  assert.deepEqual([r.placements.a, r.placements.c, r.placements.th], ['2026a', '2026a', '2026b']);
  const early = E.earliestPlan(onlyX, state(), { from: '2026a', latest: '2027b', weights: noWeights, forced });
  assert.equal(early.graduation, '2026b');
  assert.deepEqual(E.planIssues(onlyX, early.state), []);
});

test('creditsBeforeTerm counts earlier terms only, up to each category maximum', () => {
  const w = world([course('a', 'x', 2), course('b', 'x', 2), course('c', 'y', 3)],
    { categories: cats(['x', 0, 5], ['y', 0]) });
  const s = state({
    results: [passed('a')], placements: { a: '2026a', b: '2026a', c: '2026b' },
    manual: [{ id: 'm', name: 'm', credits: 2, categoryId: 'x' }],
  });
  assert.equal(E.creditsBeforeTerm(w, s, '2026a'), 4);
  assert.equal(E.creditsBeforeTerm(w, s, '2026b'), 5);
  assert.equal(E.creditsBeforeTerm(w, s, '2027a'), 8);
});

/* ---------- 進み具合と判定 ---------- */

const progressWorld = world(
  [course('p1', 'x', 4), course('p2', 'x', 4), course('n1', 'y', 2), course('n2', 'y', 2)],
  { totalMin: 12, categories: cats(['x', 4, 6], ['y', 4]) });

test('progress drops credits above a category maximum and separates done, planned and short', () => {
  const s = state({
    results: [passed('p1'), passed('p2')], placements: { n1: '2026a', p1: '2026a' },
    manual: [{ id: 'z', name: 'z', credits: 1, categoryId: 'y' }],
  });
  const p = E.progress(progressWorld, s);
  assert.equal(p.basis, 'own');
  assert.deepEqual(p.rows, [
    { categoryId: 'x', min: 4, max: 6, earned: 8, manual: 0, planned: 0, counted: 6, short: 0, status: 'done' },
    { categoryId: 'y', min: 4, max: undefined, earned: 0, manual: 1, planned: 2, counted: 3, short: 1, status: 'short' },
  ]);
  assert.deepEqual(p.total, { earned: 8, manual: 1, planned: 2, counted: 9, min: 12, short: 3 });
  const more = E.progress(progressWorld, { ...s, placements: { n1: '2026a', n2: '2026b' } });
  assert.equal(more.rows[1].status, 'planned');
  assert.equal(more.total.short, 1);
});

test('progress takes earned credits from the official record when there is one', () => {
  const s = state({ results: [passed('p1')], official: { credits: { x: 2, y: 4 } } });
  const p = E.progress(progressWorld, s);
  assert.equal(p.basis, 'official');
  assert.deepEqual(p.rows.map((r) => r.earned), [2, 4]);
});

test('a one-of mandatory group is satisfied by any one of its courses', () => {
  const w = world([course('s1', 'x', 2), course('s2', 'x', 2)], { mandatory: [['s1', 's2']] });
  assert.deepEqual(E.progress(w, state()).missingMandatory, [['s1', 's2']]);
  assert.deepEqual(E.progress(w, state({ placements: { s2: '2026a' } })).missingMandatory, []);
  assert.deepEqual(E.progress(w, state({ results: [failed('s2')] })).missingMandatory, [['s1', 's2']]);
  assert.deepEqual(E.progress(w, state({ results: [passed('s1')] })).missingMandatory, []);
});

test('only one course of a one-of group adds planned credits: the earliest, then by id', () => {
  const w = world([course('s2', 'y', 2), course('s1', 'x', 2), course('th', 'x', 2)],
    { mandatory: [['s2', 's1']], thesis: { courseIds: ['th'], minCredits: 0 } });
  const planned = (extra) => E.progress(w, state(extra)).rows.map((r) => r.planned);
  assert.deepEqual(planned({ placements: { s1: '2026b', s2: '2026a' } }), [0, 2]);
  assert.deepEqual(planned({ placements: { s1: '2026a', s2: '2026a' } }), [2, 0]);
  assert.deepEqual(planned({ results: [passed('s1')], placements: { s2: '2026a' } }), [0, 0]);
  assert.deepEqual(planned({ results: [failed('s1')], placements: { s2: '2026a' } }), [0, 2]);
  const s = state({ placements: { s1: '2026a', s2: '2026a', th: '2026b' } });
  assert.equal(E.creditsBeforeTerm(w, s, '2026b'), 2);
  assert.equal(E.progress(w, s).total.planned, 4);
});

test('assess picks the first matching verdict', () => {
  const clash = { slots: [slot(0, 1)] };
  const w = world([course('a', 'x', 2, clash), course('b', 'x', 2, clash)], { totalMin: 4 });
  const verdict = (extra) => E.assess(w, state(extra)).verdict;
  assert.equal(verdict({ results: [passed('a')], official: { credits: { x: 4, y: 0 } } }), 'mismatch');
  assert.equal(verdict({ placements: { a: '2026a' } }), 'short');
  assert.equal(verdict({ placements: { a: '2026a', b: '2026a' } }), 'issues');
  assert.equal(verdict({ placements: { a: '2026a', b: '2026b' } }), 'meets');
  assert.equal(verdict({ results: [passed('a'), passed('b')] }), 'complete');
});

test('graduationTerm is the last planned term, or the term before now', () => {
  const w = world([course('a', 'x', 2), course('b', 'x', 2)]);
  assert.equal(E.graduationTerm(w, state()), '2025b');
  assert.equal(E.graduationTerm(w, state({ placements: { a: '2027b', b: '2026a' } })), '2027b');
});

test('planMetrics averages electives only and finds the heaviest term', () => {
  const w = world([
    course('m', 'x', 2, { interest: 1 }),
    course('e1', 'x', 2, { interest: 0.4, hours: 2, slots: [slot(0, 1)] }),
    course('e2', 'x', 1, { interest: 0.7, hours: 3, slots: [slot(0, 2), slot(1, 1)] }),
    course('k', null, 2, { interest: 0, countsTowardCap: false, slots: [slot(4, 5)] }),
  ], { mandatory: [['m']] });
  const r = E.planMetrics(w, state({ placements: { m: '2026a', e1: '2026a', e2: '2026b', k: '2026a' } }));
  assert.ok(Math.abs(r.interest - 0.5) < 1e-9);
  assert.deepEqual(r.peak, { term: '2026a', hours: 4 });
  assert.deepEqual(r.days, { '2026a': 2, '2026b': 2 });
  assert.deepEqual(r.credits, { '2026a': 4, '2026b': 1 });
  assert.deepEqual(E.planMetrics(w, state()), { interest: 0, peak: null, days: {}, credits: {} });
});

/* ---------- 自動作成 ---------- */

test('solve separates clashing courses, and reports infeasible instead of throwing', () => {
  const clash = { slots: [slot(0, 1)] };
  const w = world([course('a', 'x', 2, clash), course('b', 'x', 2, clash)], { totalMin: 4 });
  const ok = solve(w, state());
  assert.equal(ok.feasible, true);
  assert.deepEqual(Object.values(ok.placements).sort(), ['2026a', '2026b']);
  assert.deepEqual(ok.state.placements, ok.placements);
  const no = solve(w, state(), { terms: ['2026a'] });
  assert.equal(no.feasible, false);
  assert.equal(Object.keys(no.placements).length, 1);
});

test('solve takes one course of a one-of group, and a second one never fills a shortfall', () => {
  const courses = [course('s1', 'x', 2), course('s2', 'x', 2), course('e', 'x', 2)];
  const one = solve(world(courses, { totalMin: 4, mandatory: [['s1', 's2']] }), state());
  assert.equal(one.feasible, true);
  assert.deepEqual(Object.keys(one.placements).sort(), ['e', 's1']);
  const only = solve(world(courses.slice(0, 2), { totalMin: 4, mandatory: [['s1', 's2']] }), state());
  assert.equal(only.feasible, false);
});

test('solve respects prerequisites, the cap and the offered half', () => {
  const chain = world([course('p', 'x', 2), course('q', 'x', 2, { prereqs: ['p'] })], { mandatory: [['q']] });
  assert.deepEqual(solve(chain, state()).placements, { p: '2026a', q: '2026b' });
  const short = solve(chain, state(), { terms: ['2026a'] });
  assert.equal(short.feasible, false);
  assert.deepEqual(E.planIssues(chain, short.state), []);

  const capped = world([course('a', 'x', 2), course('b', 'x', 2), course('c', 'x', 2, { halves: ['a'] })],
    { cap: 4, mandatory: [['a'], ['b'], ['c']] });
  const r = solve(capped, state());
  assert.equal(r.feasible, true);
  assert.equal(r.placements.c, '2026a');
  assert.deepEqual(E.planIssues(capped, r.state), []);
});

test('solve starts the thesis only after the other mandatory courses', () => {
  const r = solve(thesisWorld, state({ manual: [{ id: 'z', name: 'z', credits: 4, categoryId: 'x' }] }));
  assert.equal(r.feasible, true);
  assert.deepEqual(r.placements, { m: '2026a', th: '2026b' });
});

test('solve keeps locked terms and terms outside the list, and counts them', () => {
  const w = world([course('a', 'x', 2), course('z', 'x', 2)], { totalMin: 2 });
  const locked = solve(w, state({ placements: { z: '2026a' } }), { locked: ['2026a'] });
  assert.deepEqual(locked.placements, { z: '2026a' });
  const outside = solve(w, state({ placements: { z: '2027a' } }));
  assert.deepEqual(outside.placements, { z: '2027a' });
  assert.equal(outside.feasible, true);

  const chain = world([course('p', 'x', 2), course('q', 'x', 2, { prereqs: ['p'] })], { mandatory: [['q']] });
  const after = solve(chain, state({ placements: { p: '2026a' } }), { terms: ['2026b'] });
  assert.deepEqual(after.placements, { p: '2026a', q: '2026b' });
  assert.equal(after.feasible, true);
});

test('solve includes forced courses and leaves excluded ones out', () => {
  const w = world([course('a', 'x', 2), course('b', 'x', 2)], { totalMin: 2 });
  assert.deepEqual(Object.keys(solve(w, state()).placements), ['a']);
  assert.deepEqual(Object.keys(solve(w, state(), { exclude: ['a'] }).placements), ['b']);
  const forced = solve(w, state(), { forced: ['b'] });
  assert.equal(forced.feasible, true);
  assert.deepEqual(Object.keys(forced.placements), ['b']);
  assert.equal(solve(w, state(), { exclude: ['a', 'b'] }).feasible, false);
  assert.equal(solve(w, state({ results: [passed('b')] }), { forced: ['b'] }).feasible, false);
});

test('solve never re-places a course failed this term into the same term', () => {
  const w = world([course('m', 'x', 2)], { mandatory: [['m']] });
  const s = E.afterFailing(w, state({ placements: { m: '2026a' } }), 'm');
  assert.deepEqual(solve(w, s).placements, { m: '2026b' });
  assert.equal(solve(w, s, { terms: ['2026a'] }).feasible, false);
});

test('a non-zero weight moves the result, a zero weight does not', () => {
  const make = (i1, i2) => world([course('a', 'x', 2, { interest: i1 }), course('b', 'x', 2, { interest: i2 })], { totalMin: 2 });
  const pick = (w, interest) => Object.keys(solve(w, state(), { weights: { ...noWeights, interest } }).placements);
  assert.deepEqual(pick(make(0.1, 0.9), 1), ['b']);
  assert.deepEqual(pick(make(0.9, 0.1), 1), ['a']);
  assert.deepEqual(pick(make(0.1, 0.9), 0), pick(make(0.9, 0.1), 0));

  const heavy = world([course('a', 'x', 2, { hours: 5 }), course('b', 'x', 2, { hours: 5 })], { totalMin: 4 });
  assert.deepEqual(Object.values(solve(heavy, state()).placements), ['2026a', '2026a']);
  const spread = solve(heavy, state(), { weights: { ...noWeights, balance: 1 } });
  assert.deepEqual(Object.values(spread.placements).sort(), ['2026a', '2026b']);

  const commute = world([
    course('m', 'x', 2, { slots: [slot(1, 1)] }),
    course('far', 'x', 2, { slots: [slot(0, 1)] }),
    course('near', 'x', 2, { slots: [slot(1, 2)] }),
  ], { totalMin: 4, mandatory: [['m']] });
  const r = solve(commute, state(), { terms: ['2026a'], weights: { ...noWeights, days: 1 } });
  assert.deepEqual(Object.keys(r.placements).sort(), ['m', 'near']);
});

test('a dominant stay weight changes only what has to change', () => {
  const w = world([course('a', 'x', 2), course('b', 'x', 2)], { totalMin: 2 });
  const s = state({ placements: { a: '2026b', b: '2026b' } });
  const stay = { ...noWeights, stay: 10 };
  assert.deepEqual(solve(w, s, { weights: stay }).placements, { a: '2026b', b: '2026b' });
  assert.equal(Object.keys(solve(w, s).placements).length, 1);

  const need = world([course('a', 'x', 2), course('m', 'x', 2, { halves: ['b'] })], { mandatory: [['m']] });
  const repaired = solve(need, state({ placements: { a: '2026b' } }), { weights: stay });
  assert.deepEqual(repaired.placements, { a: '2026b', m: '2026b' });
});

test('earliestPlan is delayed by a failed mandatory course, further by a blocked term', () => {
  const w = world([course('m', 'x', 2, { halves: ['a'] })], { mandatory: [['m']] });
  const before = state({ placements: { m: '2026a' } });
  const options = { from: '2026a', latest: '2028b', weights: noWeights };
  assert.equal(E.earliestPlan(w, before, options).graduation, '2026a');
  const failedState = E.afterFailing(w, before, 'm');
  const after = E.earliestPlan(w, failedState, options);
  assert.equal(after.graduation, '2027a');
  assert.deepEqual(after.placements, { m: '2027a' });
  assert.equal(E.earliestPlan(w, failedState, { ...options, blocked: ['2027a'] }).graduation, '2028a');
  assert.equal(E.earliestPlan(w, failedState, { ...options, latest: '2026b' }), null);
});

test('earliestPlan rebuilds unlocked later terms but honours locked ones', () => {
  const w = world([course('a', 'x', 2), course('z', 'x', 2)], { totalMin: 2 });
  const s = state({ placements: { z: '2027a' } });
  const options = { from: '2026a', latest: '2028b', weights: noWeights };
  const free = E.earliestPlan(w, s, options);
  assert.equal(free.graduation, '2026a');
  assert.ok(Object.values(free.placements).every((t) => t === '2026a'));
  const locked = E.earliestPlan(w, s, { ...options, locked: ['2027a'] });
  assert.equal(locked.graduation, '2027a');
  assert.deepEqual(locked.placements, { z: '2027a' });
});

/* ---------- もしものとき ---------- */

test('afterFailing records the failure and removes only that placement', () => {
  const w = world([course('a', 'x', 2), course('b', 'x', 2)]);
  const s = freeze(state({ placements: { a: '2026a', b: '2026a' } }));
  const next = E.afterFailing(w, s, 'a');
  assert.deepEqual(next.placements, { b: '2026a' });
  assert.deepEqual(next.results, [{ courseId: 'a', term: '2026a', outcome: 'failed' }]);
  assert.equal(E.termCredits(w, next, '2026a'), 4);
});

const lotteryCourses = [
  course('L', 'x', 2, { lottery: true, slots: [slot(0, 1)] }),
  course('G', 'x', 2, { interest: 0.1 }),
  course('H', 'x', 1, { interest: 0.9 }),
  course('K', 'x', 2, { interest: 0.5 }),
  course('clash', 'x', 2, { slots: [slot(1, 1)] }),
  course('done', 'x', 2),
  course('other', 'y', 2),
  course('autumn', 'x', 2, { halves: ['b'] }),
  course('busy', 'y', 2, { slots: [slot(1, 1)] }),
];

test('lotteryFallbacks offers same-category courses that add no issue, best verdict first', () => {
  const w = world(lotteryCourses, { totalMin: 4 });
  const s = state({ results: [passed('done')], placements: { L: '2026a', busy: '2026a' } });
  // done 2 + busy 2 = 4。どの代わりでも足りるので、関心の高い順になる。
  assert.deepEqual(E.lotteryFallbacks(w, s, 'L').map((r) => r.courseId), ['H', 'K', 'G']);
  const strict = world(lotteryCourses, { totalMin: 6 });
  assert.deepEqual(E.lotteryFallbacks(strict, s, 'L'), [
    { courseId: 'K', verdict: 'meets' }, { courseId: 'G', verdict: 'meets' }, { courseId: 'H', verdict: 'short' },
  ]);
  assert.deepEqual(E.lotteryFallbacks(w, s, 'G'), []);
});

test('lotteryFallbacks puts the one-of partner first', () => {
  const w = world(lotteryCourses, { mandatory: [['L', 'G']] });
  const s = state({ results: [passed('done')], placements: { L: '2026a', busy: '2026a' } });
  assert.deepEqual(E.lotteryFallbacks(w, s, 'L').map((r) => [r.courseId, r.verdict]),
    [['G', 'meets'], ['H', 'short'], ['K', 'short']]);
});

test('diffPlacements lists added, removed and moved', () => {
  assert.deepEqual(E.diffPlacements({ a: '2026a', b: '2026a', c: '2026a' }, { b: '2026b', c: '2026a', d: '2027a' }), {
    added: [{ courseId: 'd', term: '2027a' }],
    removed: [{ courseId: 'a', term: '2026a' }],
    moved: [{ courseId: 'b', from: '2026a', to: '2026b' }],
  });
});

/* ---------- 全体の性質 ---------- */

test('no function mutates its inputs, and the same input gives the same output', () => {
  const w = freeze(world(lotteryCourses, { totalMin: 6, mandatory: [['L', 'G']] }));
  const s = freeze(state({
    results: [passed('done')], placements: { L: '2026a' }, official: { credits: { x: 0, y: 2 } },
    reflections: { done: { hours: 1 } },
  }));
  const options = freeze({ terms: two, weights: { interest: 1, balance: 1, days: 1, stay: 1 }, locked: [], forced: ['K'], exclude: ['H'] });
  const run = () => [
    E.earnedByCategory(w, s), E.reconcile(w, s), E.mismatchCandidates(w, s), E.calibration(w, s),
    E.pastHoursRange(w, s), E.planIssues(w, s), E.progress(w, s), E.assess(w, s), E.planMetrics(w, s),
    E.creditsBeforeTerm(w, s, '2026b'),
    E.solve(w, s, options),
    E.earliestPlan(w, s, freeze({ from: '2026a', latest: '2027b', weights: options.weights, blocked: ['2026b'] })),
    E.afterFailing(w, s, 'L'), E.lotteryFallbacks(w, s, 'L'),
  ];
  assert.deepEqual(run(), run());
});

/* ---------- 総当たりとの一致 ---------- */

// 約束事の目的を、公開関数の値から組み立て直す。小さいほど良い。
function objective(w, s, options, placements) {
  const { interest: wi, balance: wb, days: wd, stay: ws = 0 } = options.weights;
  const m = E.planMetrics(w, { ...s, placements });
  const d = E.diffPlacements(s.placements, placements);
  const changes = d.added.length + d.removed.length + d.moved.length;
  const dominant = ws > wi + wb + wd;
  const creditsOf = (p) => Object.keys(p).reduce((sum, id) => sum + w.courses[id].credits, 0);
  const units = ws > 0 && !dominant ? Math.max(creditsOf(placements), creditsOf(s.placements)) : creditsOf(placements);
  const extra = w.model.mandatory.reduce((n, g) => n + Math.max(0, g.filter((id) => id in placements).length - 1), 0);
  const days = Object.values(m.days).reduce((a, b) => a + b, 0);
  const taste = (wb * (m.peak?.hours ?? 0)) / 20 + (wd * days) / (5 * options.terms.length) - wi * m.interest
    + (dominant ? 0 : (ws * changes) / 20);
  return [dominant ? changes : 0, units, extra, taste];
}

const compare = (a, b) => {
  const k = a.findIndex((v, i) => Math.abs(v - b[i]) > 1e-9);
  return k < 0 ? 0 : Math.sign(a[k] - b[k]);
};

const passedIds = (s) => new Set(s.results.filter((r) => r.outcome === 'passed').map((r) => r.courseId));

function bruteForce(w, s, options) {
  // 合格済みの科目は置くと repeat になるので試さない。hold の科目は今の学期のまま動かさない。
  const done = passedIds(s);
  const held = (options.hold ?? []).filter((id) => options.terms.includes(s.placements[id]) && !done.has(id));
  const ids = Object.keys(w.courses).filter((id) => !done.has(id) && !held.includes(id));
  const placements = Object.fromEntries(held.map((id) => [id, s.placements[id]]));
  let best = null;
  const visit = (i) => {
    if (i === ids.length) {
      const { verdict } = E.assess(w, { ...s, placements });
      if (verdict !== 'meets' && verdict !== 'complete') return;
      const value = objective(w, s, options, placements);
      if (!best || compare(value, best) < 0) best = value;
      return;
    }
    visit(i + 1);
    for (const term of options.terms) {
      if (!w.courses[ids[i]].halves.includes(term.slice(4))) continue;
      placements[ids[i]] = term;
      visit(i + 1);
      delete placements[ids[i]];
    }
  };
  visit(0);
  return best;
}

test('solve matches brute force on small problems (feasibility and objective)', () => {
  let feasible = 0;
  let infeasible = 0;
  // 473 と 554 は、1科目ずつの揺さぶりだけでは最適に届きにくかった問題。
  for (const seed of [...Array.from({ length: 40 }, (_, i) => i + 1), 473, 554]) {
    const { world: w, state: s, options } = smallProblem(seed);
    const best = bruteForce(w, s, options);
    const found = E.solve(w, s, options);
    assert.equal(found.feasible, best !== null, `seed ${seed}`);
    if (best) {
      feasible++;
      assert.equal(compare(objective(w, s, options, found.placements), best), 0, `seed ${seed}`);
    } else infeasible++;
  }
  assert.ok(feasible > 10 && infeasible > 5, `${feasible} / ${infeasible}`);
});

test('solve handles 40 courses over six terms within 300 ms', () => {
  const { world: w, state: s, options } = largeProblem(1);
  assert.equal(Object.keys(w.courses).length, 40);
  const start = performance.now();
  const r = E.solve(w, s, options);
  const ms = performance.now() - start;
  assert.equal(r.feasible, true);
  assert.deepEqual(E.planIssues(w, r.state), []);
  assert.ok(ms < 300, `${ms} ms`);
});

/* ---------- 実在の便覧に合わせた拡張 ---------- */

const q = (day, period, quarter) => ({ day, period, q: quarter });

test('quarters: the same period clashes only in a shared quarter, and both quarters of one pair are one issue', () => {
  const w = world([
    course('a', 'x', 1, { slots: [q(0, 1, 1)] }),
    course('b', 'x', 1, { slots: [q(0, 1, 2)] }),
    course('c', 'x', 2, { slots: [slot(0, 1)] }),
    course('d', 'x', 2, { slots: [slot(1, 1)] }),
    course('e', 'x', 2, { slots: [slot(1, 1)] }),
    course('f', 'x', 2, { slots: [q(2, 1, 1), q(3, 2, 2)] }),
  ]);
  const issues = (...ids) => E.planIssues(w, state({ placements: Object.fromEntries(ids.map((id) => [id, '2026a'])) }));
  const clash = (day, quarters, courseIds) => ({ kind: 'conflict', term: '2026a', day, period: 1, quarters, courseIds });
  assert.deepEqual(issues('a', 'b', 'f'), []);
  assert.deepEqual(issues('a', 'c'), [clash(0, [1], ['a', 'c'])]);
  assert.deepEqual(issues('a', 'b', 'c'), [clash(0, [1], ['a', 'c']), clash(0, [2], ['b', 'c'])]);
  assert.deepEqual(issues('d', 'e'), [clash(1, [1, 2], ['d', 'e'])]);
  assert.equal(E.termDays(w, state({ placements: { f: '2026a', a: '2026a' } }), '2026a'), 3);
});

test('quarters: solve shares a period between quarters and separates real clashes', () => {
  const w = world([
    course('a', 'x', 1, { slots: [q(0, 1, 1)] }),
    course('b', 'x', 1, { slots: [q(0, 1, 2)] }),
    course('c', 'x', 2, { slots: [slot(0, 1)] }),
  ], { mandatory: [['a'], ['b'], ['c']] });
  const r = solve(w, state());
  assert.equal(r.feasible, true);
  assert.equal(r.placements.a, r.placements.b);
  assert.notEqual(r.placements.c, r.placements.a);
  assert.equal(solve(w, state(), { terms: ['2026a'] }).feasible, false);
});

test('study year: courses wait for their year, counted from firstYear', () => {
  const w = world([course('a', 'x', 2, { year: 2 })], { mandatory: [['a']] });
  const s = state({ entryYear: 2025, placements: { a: '2026a' } });
  assert.equal(E.studyYear(s, '2026b'), 2);
  assert.deepEqual(E.planIssues(w, s), []);
  const back = { ...s, firstYear: 2026 };
  assert.equal(E.studyYear(back, '2026b'), 1);
  assert.deepEqual(E.planIssues(w, back), [{ kind: 'tooEarly', term: '2026a', courseId: 'a', year: 2 }]);
  const terms = ['2026a', '2026b', '2027a'];
  assert.deepEqual(solve(w, back, { terms }).placements, { a: '2027a' });
  assert.equal(solve(w, back).feasible, false);
});

const yearWorld = world(
  [course('a', 'x', 2), course('b', 'x', 2), course('c', 'x', 2), course('old', 'x', 3), course('lost', 'x', 1),
    course('cert', null, 4, { countsTowardCap: false })],
  { capYear: 8 });

test('capYear counts both halves, including failed and passed results of the first half', () => {
  const s = state({
    currentTerm: '2026b',
    results: [passed('old', '2026a'), failed('lost', '2026a'), passed('cert', '2026a'), passed('a', '2025b')],
    placements: { b: '2026b', c: '2026b' },
  });
  assert.equal(E.yearCredits(yearWorld, s, 2026), 8);
  assert.deepEqual(E.planIssues(yearWorld, s), []);
  const lower = { ...yearWorld, model: { ...yearWorld.model, capYear: 7 } };
  assert.deepEqual(E.planIssues(lower, s), [{ kind: 'capYear', term: '2026b', year: 2026, credits: 8, cap: 7 }]);
  assert.deepEqual(E.planIssues(lower, { ...s, capOverride: { 2026: 8 } }), []);
});

test('capYear reports the last planned term of the year, and solve keeps each year under it', () => {
  const tight = { ...yearWorld, model: { ...yearWorld.model, capYear: 4, mandatory: [['a'], ['b'], ['c']] } };
  const s = state({ placements: { a: '2026a', b: '2026a', c: '2026b' } });
  assert.deepEqual(E.planIssues(tight, s), [{ kind: 'capYear', term: '2026b', year: 2026, credits: 6, cap: 4 }]);
  const r = solve(tight, state(), { terms: ['2026a', '2026b', '2027a'] });
  assert.equal(r.feasible, true);
  assert.deepEqual([E.yearCredits(tight, r.state, 2026), E.yearCredits(tight, r.state, 2027)], [4, 2]);
  assert.equal(solve(tight, state()).feasible, false);
});

test('capYear: a year already over the cap by past results takes nothing, not even courses outside the cap', () => {
  const w = world([course('old', 'x', 6), course('k', null, 2, { countsTowardCap: false })],
    { capYear: 4, mandatory: [['k']] });
  const s = state({ currentTerm: '2026b', results: [passed('old', '2026a')] });
  const r = solve(w, s, { terms: ['2026b', '2027a'] });
  assert.equal(r.feasible, true);
  assert.deepEqual(r.placements, { k: '2027a' });
});

const groupWorld = world(
  [course('h1', 'h', 4), course('h2', 'h', 4), course('o1', 'o', 2), course('o2', 'o', 2), course('s', 's', 4)],
  {
    totalMin: 14, categories: cats(['h', 2], ['o', 0, 4], ['s', 0]),
    groups: [{ id: 'g', name: 'g', categoryIds: ['h', 'o'], min: 10, max: 10, ruleId: 'R' }],
  });

test('groups clamp the combined credits and a shortfall makes the verdict short', () => {
  const over = state({ results: [passed('h1'), passed('h2'), passed('o1'), passed('o2')] });
  const p = E.progress(groupWorld, over);
  assert.deepEqual(p.groups, [{ groupId: 'g', min: 10, max: 10, counted: 10, raw: 12, short: 0 }]);
  assert.deepEqual([p.total.earned, p.total.counted, p.total.short], [12, 10, 4]);
  assert.equal(E.assess(groupWorld, over).verdict, 'short');
  const under = E.progress(groupWorld, state({ results: [passed('h1'), passed('o1'), passed('s')] }));
  assert.deepEqual(under.groups, [{ groupId: 'g', min: 10, max: 10, counted: 6, raw: 6, short: 4 }]);
  const noTotal = { ...groupWorld, model: { ...groupWorld.model, totalMin: 0 } };
  assert.equal(E.assess(noTotal, state({ results: [passed('h1'), passed('o1')] })).verdict, 'short');

  const r = solve(groupWorld, state());
  assert.equal(r.feasible, true);
  assert.ok('s' in r.placements);
  assert.equal(E.progress(groupWorld, r.state).groups[0].counted, 10);
  assert.deepEqual(E.progress(world([course('a', 'x', 2)]), state()).groups, []);
});

const rivalWorld = world(
  [course('a', 'x', 2), course('b', 'x', 3), course('c', 'x', 2)],
  { exclusive: [['a', 'b']] });

test('exclusive: only one of the set counts, passed first, then the earlier term, then the id', () => {
  const both = state({ results: [passed('a'), passed('b')] });
  assert.deepEqual(E.earnedByCategory(rivalWorld, both), { x: 3, y: 0 });
  assert.deepEqual(E.planIssues(rivalWorld, both), []);
  // 数えていない a は、区分違いの候補にしない。
  assert.deepEqual(E.mismatchCandidates(rivalWorld, { ...both, official: { credits: { x: 1, y: 2 } } }),
    [{ courseId: 'b', from: 'x', to: 'y' }]);

  const later = state({ placements: { a: '2026b', b: '2026a' } });
  assert.deepEqual(E.planIssues(rivalWorld, later),
    [{ kind: 'exclusive', term: '2026b', courseId: 'a', with: 'b' }]);
  assert.equal(E.progress(rivalWorld, later).total.counted, 3);
  assert.equal(E.creditsBeforeTerm(rivalWorld, later, '2027a'), 3);
  assert.deepEqual(E.planIssues(rivalWorld, state({ placements: { a: '2026a', b: '2026a' } })),
    [{ kind: 'exclusive', term: '2026a', courseId: 'b', with: 'a' }]);

  const withPassed = state({ results: [passed('a')], placements: { b: '2026a' } });
  assert.deepEqual(E.planIssues(rivalWorld, withPassed),
    [{ kind: 'exclusive', term: '2026a', courseId: 'b', with: 'a' }]);
  assert.equal(E.progress(rivalWorld, withPassed).total.counted, 2);
  const official = { ...withPassed, official: { credits: { x: 2, y: 0 } } };
  assert.equal(E.progress(rivalWorld, official).total.counted, 2);
});

test('exclusive: solve never takes the second course, whether the first is passed or planned', () => {
  const need = { ...rivalWorld, model: { ...rivalWorld.model, totalMin: 5 } };
  const planned = solve(need, state());
  assert.equal(planned.feasible, true);
  assert.deepEqual(Object.keys(planned.placements).sort(), ['b', 'c']);
  const after = solve(need, state({ results: [passed('b')] }));
  assert.deepEqual(Object.keys(after.placements), ['c']);
  assert.equal(solve(need, state({ results: [passed('b')] }), { forced: ['a'] }).feasible, false);
  const six = { ...rivalWorld, model: { ...rivalWorld.model, totalMin: 6 } };
  assert.equal(solve(six, state()).feasible, false);
});

const listWorld = world(
  [course('a', 'x', 1), course('b', 'x', 2), course('c', 'x', 2), course('d', 'x', 2)],
  { exclusive: [['a', 'b']], atLeast: [{ id: 'l', name: 'l', courseIds: ['a', 'c'], minCredits: 3, ruleId: 'R' }] });

test('atLeast counts listed courses but not the ones exclusive drops', () => {
  const list = (s) => E.progress(listWorld, s).atLeast;
  assert.deepEqual(list(state({ results: [passed('a'), passed('c')] })),
    [{ id: 'l', minCredits: 3, credits: 3, short: 0 }]);
  const dropped = state({ results: [passed('a'), passed('b'), passed('c')] });
  assert.deepEqual(list(dropped), [{ id: 'l', minCredits: 3, credits: 2, short: 1 }]);
  assert.equal(E.assess(listWorld, dropped).verdict, 'short');

  const ok = solve(listWorld, state());
  assert.equal(ok.feasible, true);
  assert.deepEqual(Object.keys(ok.placements).sort(), ['a', 'c']);
  assert.equal(solve(listWorld, state({ results: [passed('b')] })).feasible, false);
});

test('atLeast also counts courses that belong to no category, and solve picks them', () => {
  const w = world([course('k', null, 2), course('a', 'x', 2)],
    { atLeast: [{ id: 'l', name: 'l', courseIds: ['k'], minCredits: 2, ruleId: 'R' }] });
  assert.deepEqual(Object.keys(solve(w, state()).placements), ['k']);
});

const gateWorld = world(
  [course('a', 'x', 2), course('b', 'y', 2), course('c', 'z', 2), course('th', 'x', 4)],
  {
    categories: cats(['x', 0], ['y', 0], ['z', 0]),
    groups: [{ id: 'g', name: 'g', categoryIds: ['y', 'z'], min: 0, max: 3, ruleId: 'R' }],
    thesis: { courseIds: ['th'], minByCategory: { x: 2 }, minByGroup: { g: 3 } },
  });

test('thesis shortfalls by category and group, with minCredits left out', () => {
  const s = state({ placements: { b: '2026a', th: '2026b' } });
  assert.deepEqual(E.planIssues(gateWorld, s), [{
    kind: 'thesis', term: '2026b', credits: 2, minCredits: 0, missing: [],
    shortfalls: [{ categoryId: 'x', credits: 0, min: 2 }, { groupId: 'g', credits: 2, min: 3 }],
  }]);
  const enough = state({ placements: { a: '2026a', b: '2026a', c: '2026a', th: '2026b' } });
  assert.deepEqual(E.planIssues(gateWorld, enough), []);
  // group の上限を超える分は、着手条件の合計にも数えない。
  assert.equal(E.creditsBeforeTerm(gateWorld, enough, '2026b'), 5);

  const r = solve(gateWorld, state(), { forced: ['th'] });
  assert.equal(r.feasible, true);
  assert.equal(r.placements.th, '2026b');
  assert.deepEqual(E.planIssues(gateWorld, r.state), []);
  const early = E.earliestPlan(gateWorld, state(), { from: '2026a', latest: '2027b', weights: noWeights, forced: ['th'] });
  assert.equal(early.graduation, '2026b');
});

test('a course with no offered half is never planned', () => {
  const w = world([course('gone', 'x', 2, { halves: [] }), course('a', 'x', 2)], { totalMin: 2 });
  assert.deepEqual(Object.keys(solve(w, state()).placements), ['a']);
  assert.equal(solve(w, state(), { forced: ['gone'] }).feasible, false);
});

test('lotteryFallbacks works under capYear, study years and exclusive', () => {
  const w = world([
    course('L', 'x', 2), course('same', 'x', 2), course('more', 'x', 3), course('later', 'x', 2, { year: 4 }),
    course('pair', 'x', 2), course('early', 'x', 2),
  ], { capYear: 4, exclusive: [['L', 'pair'], ['early', 'same2']] });
  // L を外すと、年度で計画のある最後の学期は 2026a にずれる。
  const s = state({ placements: { early: '2026a', L: '2026b' } });
  assert.deepEqual(E.lotteryFallbacks(w, s, 'L').map((r) => r.courseId), ['pair', 'same']);
  const over = state({ results: [failed('more', '2026a')], currentTerm: '2026b', placements: { L: '2026b' } });
  assert.deepEqual(E.lotteryFallbacks(w, over, 'L').map((r) => r.courseId), []);
});

test('hold keeps a placed course where it is while the others move', () => {
  const clash = { slots: [slot(0, 1)] };
  const w = world([course('m', 'x', 2, clash), course('o', 'x', 2, clash)], { mandatory: [['m'], ['o']] });
  const s = state({ placements: { m: '2026b', o: '2026b' } });
  assert.deepEqual(solve(w, s, { hold: ['m'] }).placements, { o: '2026a', m: '2026b' });
  assert.deepEqual(solve(w, s, { hold: ['o'] }).placements, { m: '2026a', o: '2026b' });
  const stuck = solve(w, s, { hold: ['m', 'o'] });
  assert.equal(stuck.feasible, false);
  assert.deepEqual(stuck.placements, s.placements);
});

test('hold is ignored without a usable placement', () => {
  const w = world([course('m', 'x', 2), course('p', 'x', 2)], { mandatory: [['m']] });
  assert.deepEqual(solve(w, state(), { hold: ['m', 'nothing'] }).placements, { m: '2026a' });
  const done = state({ results: [passed('p')], placements: { p: '2026a' } });
  assert.deepEqual(solve(w, done, { hold: ['p'] }).placements, { m: '2026a' });
  const lost = state({ results: [failed('m', '2026a')], placements: { m: '2026a' } });
  assert.deepEqual(solve(w, lost, { hold: ['m'] }).placements, { m: '2026b' });
});

test('earliestPlan passes hold through and cannot finish before a held course', () => {
  const w = world([course('m', 'x', 2), course('o', 'x', 2)], { totalMin: 4, mandatory: [['m']] });
  const s = state({ placements: { m: '2027a' } });
  const options = { from: '2026a', latest: '2028b', weights: noWeights, hold: ['m'] };
  const r = E.earliestPlan(w, s, options);
  assert.equal(r.graduation, '2027a');
  assert.equal(r.placements.m, '2027a');
  assert.equal(E.earliestPlan(w, s, { ...options, latest: '2026b' }), null);
  assert.equal(E.earliestPlan(w, s, { ...options, blocked: ['2027a'] }).graduation, '2026a');
});

// 組み合わせた問題のうち、その項目が入っているものを数える。
const extensions = {
  quarters: ({ world: w }) => Object.values(w.courses).some((c) => c.slots.some((x) => x.q)),
  year: ({ world: w }) => Object.values(w.courses).some((c) => c.year),
  capYear: ({ world: w }) => w.model.capYear !== undefined,
  groups: ({ world: w }) => w.model.groups !== undefined,
  exclusive: ({ world: w }) => w.model.exclusive !== undefined,
  atLeast: ({ world: w }) => w.model.atLeast !== undefined,
  thesisByCategory: ({ world: w }) => w.model.thesis.minByCategory !== undefined,
  thesisByGroup: ({ world: w }) => w.model.thesis.minByGroup !== undefined,
  hold: ({ options }) => Boolean(options.hold?.length),
};

test('solve matches brute force when the new fields are combined', () => {
  let feasible = 0;
  let infeasible = 0;
  const seen = Object.fromEntries(Object.keys(extensions).map((key) => [key, 0]));
  for (let seed = 1; seed <= 100; seed++) {
    const problem = extendedProblem(seed);
    const { world: w, state: s, options } = problem;
    for (const key of Object.keys(seen)) if (extensions[key](problem)) seen[key]++;
    const best = bruteForce(w, s, options);
    const found = E.solve(w, s, options);
    assert.equal(found.feasible, best !== null, `seed ${seed}`);

    // 早期の打ち切り（どうやっても無理という判断）を通るのは earliestPlan だけ。
    const done = passedIds(s);
    const lastHeld = (options.hold ?? []).filter((id) => !done.has(id)).map((id) => s.placements[id]).sort().at(-1) ?? '';
    const end = options.terms.find((t) => t >= lastHeld
      && bruteForce(w, s, { ...options, terms: options.terms.filter((x) => x <= t) }));
    const early = E.earliestPlan(w, s,
      { from: s.currentTerm, latest: options.terms.at(-1), weights: options.weights, hold: options.hold });
    assert.equal(early?.graduation, end, `seed ${seed}`);

    if (!found.feasible) {
      infeasible++;
      continue;
    }
    feasible++;
    assert.deepEqual(E.planIssues(w, found.state), [], `seed ${seed}`);
    assert.ok(['meets', 'complete'].includes(E.assess(w, found.state).verdict), `seed ${seed}`);
    assert.equal(compare(objective(w, s, options, found.placements), best), 0, `seed ${seed}`);
  }
  assert.ok(feasible > 25 && infeasible > 25, `${feasible} / ${infeasible}`);
  for (const [key, count] of Object.entries(seen)) assert.ok(count >= 10, `${key} ${count}`);
});

test('solve handles a department-sized problem: about 110 courses over 8 terms', (t) => {
  const { world: w, state: s, options } = realSizeProblem();
  assert.ok(Object.keys(w.courses).length >= 110);
  const timed = (label, run) => {
    const start = performance.now();
    const out = run();
    const ms = performance.now() - start;
    t.diagnostic(`${label}: ${ms.toFixed(0)} ms`);
    assert.ok(ms < 1000, `${label} ${ms} ms`);
    return out;
  };
  const r = timed('solve', () => E.solve(w, s, options));
  assert.equal(r.feasible, true);
  assert.deepEqual(E.planIssues(w, r.state), []);
  assert.equal(E.assess(w, r.state).verdict, 'meets');

  const lost = Object.keys(r.placements).find((id) => r.placements[id] === '2025a' && id.startsWith('base'));
  const after = E.afterFailing(w, r.state, lost);
  const fixed = timed('repair', () => E.solve(w, after, { ...options, weights: { ...noWeights, stay: 1 } }));
  assert.equal(fixed.feasible, true);
  assert.deepEqual(E.planIssues(w, fixed.state), []);

  const early = timed('earliestPlan (up to 12 terms)',
    () => E.earliestPlan(w, s, { from: '2025a', latest: '2030b', weights: options.weights }));
  assert.equal(early.graduation, '2028b');
});

/* ---------- デモデータ ---------- */

const demo = { model: MODEL, courses: COURSES };
const DEMO_STATE = DEMO.state;
const stayOnly = { ...noWeights, stay: 1 };
const thesisMoves = [
  { courseId: 'thesis1', from: '2027a', to: '2028a' },
  { courseId: 'thesis2', from: '2027b', to: '2028b' },
];

// 遺伝学は後期だけの必修。落とすと次は 2027b、卒研はその後の 2028a と 2028b になる。
// デモの計画には今学期に eco と phil の時限の重なりがあるので、どちらか一方だけが外れる。
function checkRepair(before, plan) {
  const d = E.diffPlacements(before.placements, plan.placements);
  assert.deepEqual(d.added, [{ courseId: 'gen', term: '2027b' }]);
  assert.deepEqual(d.moved, thesisMoves);
  assert.equal(d.removed.length, 1);
  assert.ok(['eco', 'phil'].includes(d.removed[0].courseId));
  assert.deepEqual(E.planIssues(demo, plan.state), []);
}

test('demo: stay-dominant repair after failing gen changes only what it must', () => {
  const s = E.afterFailing(demo, DEMO_STATE, 'gen');
  const r = E.solve(demo, s, { terms: E.termRange('2026b', '2028b'), weights: stayOnly });
  assert.equal(r.feasible, true);
  checkRepair(s, r);
  const early = E.earliestPlan(demo, s, { from: '2026b', latest: '2029b', weights: stayOnly });
  assert.equal(early.graduation, '2028b');
  assert.deepEqual(E.graduationMonth(early.graduation), { year: 2029, month: 3 });
  checkRepair(s, early);
});

test('demo: a clash in a term that is not being planned stays and keeps the plan infeasible', () => {
  const s = E.afterFailing(demo, DEMO_STATE, 'gen');
  const r = E.solve(demo, s, { terms: E.termRange('2027a', '2028b'), weights: stayOnly });
  assert.equal(r.feasible, false);
  assert.equal(r.placements.eco, '2026b');
  assert.equal(r.placements.phil, '2026b');
});

test('demo: without the failure the earliest graduation is the end of 2027b', () => {
  const r = E.earliestPlan(demo, DEMO_STATE, { from: '2026b', latest: '2029b', weights: stayOnly });
  assert.equal(r.graduation, '2027b');
});

test('demo: solve over three terms is feasible within 300 ms', () => {
  const start = performance.now();
  const r = E.solve(demo, DEMO_STATE, {
    terms: E.termRange('2026b', '2027b'), weights: { interest: 1, balance: 1, days: 1 },
  });
  const ms = performance.now() - start;
  assert.equal(r.feasible, true);
  assert.deepEqual(E.planIssues(demo, r.state), []);
  assert.ok(ms < 300, `${ms} ms`);
});
