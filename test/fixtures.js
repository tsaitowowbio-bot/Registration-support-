// テスト用のデータと道具。架空の小さな世界を手で組み立てる。

export const course = (id, categoryId, credits, extra = {}) => ({
  id, name: id, categoryId, credits, halves: ['a', 'b'], slots: [], hours: 1, interest: 0.5, ...extra,
});

export const slot = (day, period) => ({ day, period });

export const world = (courses, model = {}) => ({
  model: {
    totalMin: 0, cap: 20,
    categories: [{ id: 'x', name: 'x', min: 0, ruleId: 'R' }, { id: 'y', name: 'y', min: 0, ruleId: 'R' }],
    mandatory: [], thesis: { courseIds: [], minCredits: 0 },
    ...model,
  },
  courses: Object.fromEntries(courses.map((c) => [c.id, c])),
});

export const state = (extra = {}) => ({
  entryYear: 2024, currentTerm: '2026a', results: [], placements: {}, official: null,
  manual: [], reflections: {}, capOverride: {}, ...extra,
});

export const passed = (courseId, term = '2025b') => ({ courseId, term, outcome: 'passed' });
export const failed = (courseId, term = '2025b') => ({ courseId, term, outcome: 'failed' });

// 種を固定した疑似乱数。同じ種からは同じ問題ができる。
function seeded(seed) {
  let x = seed >>> 0;
  return () => {
    x = (x + 0x6d2b79f5) >>> 0;
    let t = Math.imul(x ^ (x >>> 15), x | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** 総当たりできる大きさの問題（科目 6〜courseMax、3学期）。 */
export function smallProblem(seed, courseMax = 7) {
  const rnd = seeded(seed);
  const int = (n) => Math.floor(rnd() * n);
  const n = 6 + int(courseMax - 5);
  const terms = ['2026a', '2026b', '2027a'];
  const courses = [];
  for (let i = 0; i < n; i++) {
    const extra = {
      halves: rnd() < 0.5 ? ['a', 'b'] : [rnd() < 0.5 ? 'a' : 'b'],
      slots: rnd() < 0.8 ? [slot(int(3), 1 + int(2))] : [],
      hours: 1 + int(5),
      interest: int(10) / 10,
    };
    if (i > 0 && rnd() < 0.25) extra.prereqs = [`c${int(i)}`];
    courses.push(course(`c${i}`, rnd() < 0.5 ? 'x' : 'y', 1 + int(3), extra));
  }
  const mandatory = [['c0']];
  if (rnd() < 0.6) mandatory.push(['c1', 'c2']);
  const thesis = { courseIds: [], minCredits: 0 };
  if (rnd() < 0.5) {
    const id = `c${n - 1}`;
    mandatory.push([id]);
    thesis.courseIds = [id];
    thesis.minCredits = 2 + int(5);
  }
  const w = world(courses, {
    totalMin: 5 + int(7),
    cap: 4 + int(5),
    categories: [
      { id: 'x', name: 'x', min: int(5), ruleId: 'R' },
      { id: 'y', name: 'y', min: int(4), max: 4 + int(5), ruleId: 'R' },
    ],
    mandatory,
    thesis,
  });
  // 乱数は使わず、種で振り分ける（他の問題の中身を変えないため）。
  if (seed % 3 === 0) w.model.thesis.categoryIds = ['x'];
  const manual = seed % 4 === 0 ? [{ id: 'm', name: 'm', credits: 2, categoryId: 'x', posted: seed % 8 === 0 }] : [];
  const placements = {};
  for (const c of courses) if (rnd() < 0.3) placements[c.id] = terms[int(3)];
  const pick = () => (rnd() < 0.5 ? 0 : 1);
  const weights = { interest: pick(), balance: pick(), days: pick(), stay: [0, 0, 0.5, 100][int(4)] };
  return { world: w, state: state({ placements, manual }), options: { terms, weights } };
}

/** 約40科目・6学期の大きな問題。時間の計測に使う。 */
export function largeProblem(seed) {
  const rnd = seeded(seed);
  const int = (n) => Math.floor(rnd() * n);
  const terms = ['2026a', '2026b', '2027a', '2027b', '2028a', '2028b'];
  const cats = ['p', 'q', 'r'];
  const courses = [];
  for (let i = 0; i < 38; i++) {
    const extra = {
      halves: i % 5 === 0 ? ['a', 'b'] : [i % 2 ? 'a' : 'b'],
      slots: i % 7 === 0 ? [] : [slot(int(5), 1 + int(5))],
      hours: 1 + int(4),
      interest: int(100) / 100,
    };
    if (i >= 12 && i % 4 === 0) extra.prereqs = [`k${i - 10}`];
    courses.push(course(`k${i}`, cats[i % 3], 2, extra));
  }
  const thesisExtra = { slots: [], hours: 12 };
  courses.push(course('t1', 'p', 4, thesisExtra), course('t2', 'p', 4, { ...thesisExtra, prereqs: ['t1'] }));
  const w = world(courses, {
    totalMin: 60,
    cap: 16,
    categories: cats.map((id) => ({ id, name: id, min: 16, ruleId: 'R' })),
    mandatory: [['k0'], ['k1'], ['k2'], ['k3'], ['k12'], ['k16'], ['k5', 'k6'], ['t1'], ['t2']],
    thesis: { courseIds: ['t1', 't2'], minCredits: 40 },
  });
  return { world: w, state: state(), options: { terms, weights: { interest: 1, balance: 1, days: 1 } } };
}
