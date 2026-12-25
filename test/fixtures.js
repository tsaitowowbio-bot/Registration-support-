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

/**
 * 総当たりできる大きさで、実在の便覧に合わせた項目（クォーター、年次、年度の上限、group、exclusive、
 * atLeast、着手条件の内訳、hold）を組み合わせた問題。総当たりが速く終わるように科目は少なくする。
 */
export function extendedProblem(seed) {
  const rnd = seeded(seed * 7919);
  const int = (n) => Math.floor(rnd() * n);
  const chance = (p) => rnd() < p;
  const currentTerm = chance(0.5) ? '2026b' : '2026a';
  const terms = currentTerm === '2026b' ? ['2026b', '2027a', '2027b'] : ['2026a', '2026b', '2027a'];
  const n = 5 + int(2);
  const cell = () => ({ day: int(2), period: 1 + int(2), ...(chance(0.6) ? { q: 1 + int(2) } : {}) });
  const courses = [];
  for (let i = 0; i < n; i++) {
    const extra = {
      halves: chance(0.05) ? [] : chance(0.5) ? ['a', 'b'] : [chance(0.5) ? 'a' : 'b'],
      slots: chance(0.15) ? [] : chance(0.2) ? [cell(), cell()] : [cell()],
      hours: 1 + int(5),
      interest: int(10) / 10,
    };
    if (chance(0.25)) extra.year = 2 + int(2);
    if (i > 0 && chance(0.2)) extra.prereqs = [`c${int(i)}`];
    courses.push(course(`c${i}`, ['x', 'y', 'z'][int(3)], 1 + int(3), extra));
  }
  // p0 は合格済み、p1 は落とした科目。
  const results = [];
  const term = currentTerm === '2026b' ? '2026a' : '2025b';
  if (chance(0.6)) {
    courses.push(course('p0', ['x', 'y'][int(2)], 1 + int(2)));
    results.push({ courseId: 'p0', term, outcome: 'passed' });
  }
  if (chance(0.35)) {
    courses.push(course('p1', 'x', 1 + int(3)));
    results.push({ courseId: 'p1', term, outcome: 'failed' });
  }

  const mandatory = [['c0']];
  if (chance(0.4)) mandatory.push(['c1', 'c2']);
  const model = {
    totalMin: 4 + int(6),
    cap: 4 + int(5),
    categories: [
      { id: 'x', name: 'x', min: int(3), ruleId: 'R' },
      { id: 'y', name: 'y', min: int(3), ruleId: 'R' },
      { id: 'z', name: 'z', min: 0, max: 2 + int(4), ruleId: 'R' },
    ],
    mandatory,
    thesis: { courseIds: [] },
  };
  if (chance(0.6)) model.capYear = 5 + int(8);
  if (chance(0.6)) {
    const min = 2 + int(4);
    model.groups = [{ id: 'g', name: 'g', categoryIds: ['y', 'z'], min, max: min + int(2), ruleId: 'R' }];
  }
  if (chance(0.6)) model.exclusive = [['c1', 'c2'], ...(chance(0.5) ? [['c3', 'p0']] : [['c3', 'c4']])];
  if (chance(0.5)) {
    model.atLeast = [{ id: 'l', name: 'l', courseIds: ['c3', 'c4', 'c5', 'p0'], minCredits: 1 + int(4), ruleId: 'R' }];
  }
  if (chance(0.6)) {
    const id = `c${n - 1}`;
    mandatory.push([id]);
    model.thesis = { courseIds: [id] };
    if (chance(0.5)) model.thesis.minCredits = 1 + int(5);
    if (chance(0.5)) model.thesis.minByCategory = { x: 1 + int(3) };
    if (model.groups && chance(0.5)) model.thesis.minByGroup = { g: 1 + int(3) };
    if (chance(0.3)) model.thesis.categoryIds = ['x', 'y'];
  }

  const placements = {};
  for (const c of courses) if (chance(0.25)) placements[c.id] = terms[int(3)];
  const capOverride = chance(0.15) ? { 2026: 10 + int(5) } : {};
  const extra = { entryYear: 2025, currentTerm, results, placements, capOverride };
  if (chance(0.25)) extra.firstYear = 2026;
  const pick = () => (chance(0.5) ? 0 : 1);
  const weights = { interest: pick(), balance: pick(), days: pick(), stay: [0, 0, 0.5, 100][int(4)] };
  const options = { terms, weights };
  if (chance(0.5)) {
    options.hold = courses
      .filter((c) => c.halves.includes(placements[c.id]?.slice(4)) && chance(0.7))
      .map((c) => c.id);
  }
  return { world: world(courses, model), state: state(extra), options };
}

/**
 * 実際の学科と同じくらいの大きさの問題（4年8学期、約110科目）。
 * 必修は配当の学年・学期で取れば重ならないように曜限を割り振るので、解が必ずある。
 */
export function realSizeProblem(seed = 1) {
  const rnd = seeded(seed);
  const int = (n) => Math.floor(rnd() * n);
  const used = new Map(); // 学年・学期・クォーターごとに、必修が使った曜限の数
  const freeSlot = (year, half, q) => {
    const key = `${year}${half}${q}`;
    const n = used.get(key) ?? 0;
    used.set(key, n + 1);
    return { day: n % 5, period: 1 + Math.floor(n / 5), q };
  };
  const courses = [];
  const mandatory = [];
  const add = (id, categoryId, credits, year, half, slots, extra = {}) => courses.push(course(id, categoryId, credits, {
    year, halves: [half], slots, hours: 1 + int(3), interest: int(100) / 100, ...extra,
  }));
  // 必修。1単位以下は1クォーター、2単位は学期の通し。
  const must = (prefix, categoryId, credits, count, yearOfNth) => {
    for (let n = 0; n < count; n++) {
      const [year, half] = yearOfNth(n);
      let slots;
      if (credits > 1) {
        const first = freeSlot(year, half, 1);
        freeSlot(year, half, 2);
        slots = [{ day: first.day, period: first.period }];
      } else {
        slots = [freeSlot(year, half, 1 + (n % 2))];
      }
      add(`${prefix}${n}`, categoryId, credits, year, half, slots);
      mandatory.push([`${prefix}${n}`]);
    }
  };
  const halfOf = (n) => (n % 4 < 2 ? 'a' : 'b');
  must('eng', 'lang', 0.5, 16, (n) => [n < 8 ? 1 : 2, halfOf(n)]);
  must('pe', 'lang', 0.5, 4, (n) => [1, halfOf(n)]);
  must('base', 'base', 1, 18, (n) => [n < 12 ? 1 : 2, halfOf(n)]);
  must('lec', 'req', 1, 12, (n) => [n < 6 ? 2 : 3, halfOf(n)]);
  must('lab', 'req', 2, 6, (n) => [n < 3 ? 2 : 3, halfOf(n)]);
  // 選択。曜限は適当に散らす。
  const anySlot = (credits) => {
    const s = { day: int(5), period: 1 + int(5) };
    return [credits > 1 ? s : { ...s, q: 1 + int(2) }];
  };
  const elective = (prefix, categoryId, count, credits, year) => {
    for (let n = 0; n < count; n++) {
      const c = credits(n);
      add(`${prefix}${n}`, categoryId, c, year(n), n % 2 ? 'b' : 'a', anySlot(c));
    }
  };
  elective('opt', 'base', 6, () => 1, (n) => 1 + (n % 2));
  elective('hum', 'hum', 16, () => 1, () => 1);
  elective('oth', 'oth', 6, () => 1, () => 1);
  elective('sel', 'sel', 30, (n) => (n % 3 === 0 ? 1 : 2), (n) => 2 + (n % 3));
  for (const [n, half] of [[1, 'a'], [2, 'b']]) {
    add(`thesis${n}`, 'req', 8, 4, half, [], { hours: 12, prereqs: n === 2 ? ['thesis1'] : [] });
    mandatory.push([`thesis${n}`]);
  }
  const w = world(courses, {
    totalMin: 124,
    cap: 28,
    capYear: 50,
    categories: [
      { id: 'hum', min: 8, max: 12 }, { id: 'oth', min: 0, max: 4 }, { id: 'lang', min: 8 },
      { id: 'base', min: 22 }, { id: 'req', min: 40 }, { id: 'sel', min: 30 },
    ].map((c) => ({ name: c.id, ruleId: 'R', ...c })),
    groups: [{ id: 'kyoyo', name: 'kyoyo', categoryIds: ['hum', 'oth'], min: 12, max: 12, ruleId: 'R' }],
    mandatory,
    exclusive: [['hum0', 'oth0'], ['sel1', 'sel4'], ['sel2', 'sel5']],
    atLeast: [{ id: 'adv', name: 'adv', courseIds: ['sel1', 'sel4', 'sel7', 'sel10', 'sel13'], minCredits: 4, ruleId: 'R' }],
    thesis: {
      courseIds: ['thesis1', 'thesis2'], minCredits: 86,
      minByCategory: { lang: 8, base: 22, sel: 16 }, minByGroup: { kyoyo: 12 },
    },
  });
  return {
    world: w,
    state: state({ entryYear: 2025, currentTerm: '2025a' }),
    options: {
      terms: ['2025a', '2025b', '2026a', '2026b', '2027a', '2027b', '2028a', '2028b'],
      weights: { interest: 1, balance: 1, days: 1 },
    },
  };
}
