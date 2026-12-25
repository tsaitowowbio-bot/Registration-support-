/*
 * 操作テスト用のデータ。科目・教員・規則・数値はすべて架空で、実在の便覧とは関係ない。
 * シラバスやノートが揃ったあとの画面（負荷の見込み、関心、教員の研究）も、このデータで確かめる。
 */

export const SCHEDULE = { year: 2026, a: { register: ['2026-04-01', '2026-04-14'] }, b: { register: ['2026-10-01', '2026-10-14'], quarters: [['2026-10-01', '2027-02-09']] } };

/* ---------- 科目 ---------- */

/** 修得済みの科目: [id, 科目名, 区分, 単位, 授業外学習の推定（時間/週）] */
const PAST_COURSES = {
  '2024a': [
    ['bio1', '基礎生物学Ⅰ', 'base', 2, 2], ['chem1', '基礎化学Ⅰ', 'base', 2, 2], ['calc', '微分積分学', 'base', 2, 2.5],
    ['phi0', '哲学入門', 'hum', 2, 1], ['earth', '地球と環境', 'nat', 2, 1], ['space', '宇宙の科学', 'nat', 2, 1],
    ['en1a', '英語ⅠA', 'lang', 1, 1], ['en1b', '英語ⅠB', 'lang', 1, 1], ['de1a', 'ドイツ語ⅠA', 'lang', 1, 1], ['de1b', 'ドイツ語ⅠB', 'lang', 1, 1],
  ],
  '2024b': [
    ['bio2', '基礎生物学Ⅱ', 'base', 2, 2], ['chem2', '基礎化学Ⅱ', 'base', 2, 2], ['linalg', '線形代数', 'base', 2, 2.5], ['phys1', '基礎物理学Ⅰ', 'base', 2, 2],
    ['cell', '細胞生物学', 'req', 2, 2], ['psych', '心理学', 'hum', 2, 1], ['schist', '科学史', 'nat', 2, 1],
    ['en2a', '英語ⅡA', 'lang', 1, 1], ['en2b', '英語ⅡB', 'lang', 1, 1], ['de2a', 'ドイツ語ⅡA', 'lang', 1, 1], ['de2b', 'ドイツ語ⅡB', 'lang', 1, 1],
  ],
  '2025a': [
    ['phys2', '基礎物理学Ⅱ', 'base', 2, 2], ['statin', '統計学入門', 'base', 2, 2], ['info', '情報科学', 'base', 2, 1.5],
    ['biochem1', '生化学Ⅰ', 'req', 2, 2.5], ['lab0', '生物学基礎実験', 'req', 3, 3.5],
    ['law', '法学概論', 'hum', 2, 1], ['math', '数理の世界', 'nat', 2, 1], ['chemlab', '化学実験法', 'free', 2, 2],
  ],
  '2025b': [
    ['mol0', '分子生物学基礎', 'req', 2, 2.5], ['physio', '生理学', 'req', 2, 2], ['lab1', '生物学実験Ⅰ', 'req', 3, 4],
    ['biochem2', '生化学Ⅱ', 'sel', 2, 2.5], ['micro', '微生物学', 'sel', 2, 2],
    ['soc', '社会学', 'hum', 2, 1], ['health', '健康科学', 'nat', 2, 1], ['ds', 'データサイエンス基礎', 'free', 2, 1.5],
  ],
  '2026a': [
    ['ecoevo', '生態・進化学', 'req', 2, 2], ['taxon', '系統分類学', 'req', 2, 1.5], ['infolab', '生物情報実習', 'req', 3, 3.5], ['scieng', '科学英語', 'req', 2, 2],
    ['animal', '動物生理学', 'sel', 2, 2], ['plant', '植物生理学', 'sel', 2, 2], ['pchem', '生物物理化学', 'sel', 2, 2.5], ['bioeth', '生命倫理学', 'sel', 2, 1],
    ['geo', '地学概論', 'free', 2, 1],
  ],
};

const s = (day, ...periods) => periods.map(period => ({ day, period }));

/** これから履修できる科目 */
const OPEN_COURSES = [
  /* 必修 */
  { id: 'gen', name: '遺伝学', categoryId: 'req', credits: 2, halves: ['b'], slots: s(1, 3), hours: 2, interest: .58, teacherId: 't2', grading: { 試験: 70, レポート: 20, 出席: 10 }, prereqs: ['mol0'], dates: [['2026-12-01', '中間試験'], ['2027-02-02', '期末試験']] },
  { id: 'lab2', name: '生物学実験Ⅱ', categoryId: 'req', credits: 3, halves: ['b'], slots: s(2, 3, 4), hours: 4, interest: .5, teacherId: 't5', grading: { レポート: 80, 出席: 20 }, prereqs: ['lab1'], dates: [['2026-11-11', 'レポート1 締切'], ['2026-12-16', 'レポート2 締切'], ['2027-01-27', '最終レポート 締切']] },
  { id: 'semmol', name: '分子生物学演習', categoryId: 'req', credits: 2, halves: ['b'], slots: s(0, 3), hours: 3, interest: .62, teacherId: 't2', grading: { 発表: 60, レポート: 40 }, lottery: true, quota: 20, prereqs: ['mol0'], dates: [['2026-11-30', '発表'], ['2027-01-25', '最終レポート 締切']] },
  { id: 'semcell', name: '細胞生物学演習', categoryId: 'req', credits: 2, halves: ['b'], slots: s(0, 4), hours: 3, interest: .69, teacherId: 't1', grading: { 発表: 50, レポート: 50 }, prereqs: ['cell'], dates: [['2026-12-07', '発表'], ['2027-01-25', '最終レポート 締切']] },
  { id: 'thesis1', name: '卒業研究Ⅰ', categoryId: 'req', credits: 5, halves: ['a', 'b'], slots: [], hours: 12, interest: .9, teacherText: '指導教員', grading: { 研究: 100 } },
  { id: 'thesis2', name: '卒業研究Ⅱ', categoryId: 'req', credits: 5, halves: ['a', 'b'], slots: [], hours: 14, interest: .9, teacherText: '指導教員', grading: { 研究: 100 }, prereqs: ['thesis1'] },
  /* 専門選択（後期） */
  { id: 'dev', name: '発生生物学', categoryId: 'sel', credits: 2, halves: ['b'], slots: s(0, 1), hours: 2, interest: .86, teacherId: 't1', grading: { 試験: 60, レポート: 30, 出席: 10 }, prereqs: ['cell'], dates: [['2026-12-14', 'レポート 締切'], ['2027-02-01', '期末試験']],
    weeks: ['発生学の考え方', '受精と卵割', '原腸形成', '体軸の決定', '誘導とシグナル伝達', '器官形成', '再生'], notes: [4, 5] },
  { id: 'mola', name: '分子生物学A', categoryId: 'sel', credits: 2, halves: ['b'], slots: s(1, 2), hours: 2.5, interest: .71, teacherId: 't2', grading: { 試験: 60, レポート: 30, 出席: 10 }, prereqs: ['mol0'], dates: [['2026-11-06', '中間レポート 締切'], ['2026-12-08', '中間試験'], ['2027-02-02', '期末試験']],
    changes: ['担当教員：山本 → 高橋', '評価：試験 70% → 60%、レポート 20% → 30%', '授業計画：第11〜13回のテーマを差し替え'],
    weeks: ['ガイダンス・セントラルドグマ', 'DNA複製', '転写の基本機構', '転写制御因子', 'クロマチンと遺伝子発現', 'RNAプロセシング', '翻訳'], notes: [3, 5] },
  { id: 'biophys', name: '生物物理学', categoryId: 'sel', credits: 2, halves: ['b'], slots: s(2, 1), hours: 2.5, interest: .44, teacherId: 't4', grading: { 試験: 70, 小テスト: 30 }, prereqs: ['pchem'], dates: [['2027-01-27', '期末試験']] },
  { id: 'eco', name: '生態学', categoryId: 'sel', credits: 2, halves: ['b'], slots: s(3, 2), hours: 1.5, interest: .35, teacherId: 't5', grading: { レポート: 60, 発表: 30, 出席: 10 }, dates: [['2027-01-21', '最終レポート 締切']], changes: ['評価：期末試験を廃止し、レポートと発表に変更'] },
  { id: 'bioinf', name: 'バイオインフォマティクス', categoryId: 'sel', credits: 2, halves: ['b'], slots: s(3, 4), hours: 2.5, interest: .66, teacherId: 't4', grading: { レポート: 100 } },
  { id: 'genome', name: 'ゲノム科学', categoryId: 'sel', credits: 2, halves: ['b'], slots: s(4, 2), hours: 2, interest: .6, teacherId: 't2', grading: { 試験: 80, レポート: 20 } },
  { id: 'signal', name: '細胞シグナル論', categoryId: 'sel', credits: 2, halves: ['b'], slots: s(4, 3), hours: 2.5, interest: .83, teacherId: 't1', grading: { 試験: 50, レポート: 50 } },
  { id: 'marine', name: '臨海実習', categoryId: 'sel', credits: 1, halves: ['b'], slots: [], intensive: '2月・5日間', hours: .5, interest: .48, teacherId: 't5', grading: { レポート: 50, 出席: 50 } },
  /* 専門選択（前期） */
  { id: 'neuro', name: '神経生物学', categoryId: 'sel', credits: 2, halves: ['a'], slots: s(1, 2), hours: 2.5, interest: .77, teacherId: 't1', grading: { 試験: 60, レポート: 40 } },
  { id: 'immun', name: '免疫学', categoryId: 'sel', credits: 2, halves: ['a'], slots: s(2, 2), hours: 2.5, interest: .55, teacherId: 't2', grading: { 試験: 90, 出席: 10 } },
  { id: 'biostat', name: '生物統計学', categoryId: 'sel', credits: 2, halves: ['a'], slots: s(1, 3), hours: 2.5, interest: .6, teacherId: 't4', grading: { 試験: 50, 課題: 50 } },
  { id: 'imaging', name: 'バイオイメージング', categoryId: 'sel', credits: 2, halves: ['a'], slots: s(3, 3), hours: 2, interest: .8, teacherId: 't1', grading: { レポート: 100 } },
  { id: 'plantmol', name: '植物分子生理学', categoryId: 'sel', credits: 2, halves: ['a'], slots: s(4, 1), hours: 2, interest: .38, teacherId: 't5', grading: { 試験: 70, レポート: 30 } },
  { id: 'evo', name: '進化生物学', categoryId: 'sel', credits: 2, halves: ['b'], slots: s(1, 4), hours: 2, interest: .52, teacherId: 't5', grading: { 試験: 60, レポート: 40 } },
  /* 教養・外国語・自由選択 */
  { id: 'phil', name: '科学哲学', categoryId: 'hum', credits: 2, halves: ['b'], slots: s(3, 2), hours: 1, interest: .55, teacherText: '全学共通', grading: { レポート: 100 }, dates: [['2027-01-28', '期末レポート 締切']] },
  { id: 'sts', name: '科学技術社会論', categoryId: 'hum', credits: 2, halves: ['a'], slots: s(1, 4), hours: 1, interest: .5, teacherText: '全学共通', grading: { レポート: 70, 出席: 30 } },
  { id: 'anthro', name: '文化人類学', categoryId: 'hum', credits: 2, halves: ['a'], slots: s(4, 2), hours: 1, interest: .42, teacherText: '全学共通', grading: { 試験: 100 } },
  { id: 'weather', name: '気象学', categoryId: 'nat', credits: 2, halves: ['b'], slots: s(0, 2), hours: 1, interest: .3, teacherText: '全学共通', grading: { 試験: 100 } },
  { id: 'eng3', name: '英語演習Ⅲ', categoryId: 'lang', credits: 1, halves: ['b'], slots: s(4, 1), hours: 1, interest: .3, teacherText: '全学共通', grading: { 試験: 50, 出席: 50 }, dates: [['2027-01-29', '期末試験']] },
  { id: 'prog', name: 'プログラミング演習', categoryId: 'free', credits: 2, halves: ['a'], slots: s(2, 4), hours: 2.5, interest: .57, teacherText: '情報科学', grading: { 課題: 100 } },
  { id: 'ip', name: '知的財産入門', categoryId: 'free', credits: 2, halves: ['b'], slots: s(2, 2), hours: 1, interest: .25, teacherText: '産学連携', grading: { 試験: 100 } },
];

/** 資格課程の科目。卒業単位にも履修上限にも数えない（理学部の数え方） */
const CERT_COURSES = [
  { id: 'c-edu1', name: '教育原理', halves: ['a'], slots: s(0, 5), hours: 1.5, credits: 2 },
  { id: 'c-psy', name: '教育心理学', halves: ['b'], slots: s(1, 5), hours: 1.5, credits: 2 },
  { id: 'c-guide', name: '生徒指導論', halves: ['a'], slots: s(3, 5), hours: 1.5, credits: 2 },
  { id: 'c-sci1', name: '理科教育法Ⅰ', halves: ['a'], slots: s(2, 5), hours: 2, credits: 2 },
  { id: 'c-sci2', name: '理科教育法Ⅱ', halves: ['b'], slots: s(2, 5), hours: 2, credits: 2, prereqs: ['c-sci1'] },
  { id: 'c-prac', name: '教育実習', halves: ['a'], slots: [], hours: 8, credits: 5, prereqs: ['c-sci2'] },
  { id: 'm-intro', name: '博物館概論', halves: ['b'], slots: s(3, 5), hours: 1.5, credits: 2 },
  { id: 'm-mat', name: '博物館資料論', halves: ['a'], slots: s(4, 5), hours: 1.5, credits: 2 },
  { id: 'm-disp', name: '博物館展示論', halves: ['b'], slots: s(4, 5), hours: 1.5, credits: 2 },
  { id: 'm-prac', name: '博物館実習', halves: ['a'], slots: [], hours: 3, credits: 3, prereqs: ['m-intro'] },
].map(c => ({ ...c, categoryId: null, countsTowardCap: false, interest: 0, teacherText: '資格課程' }));

export const CERTIFICATIONS = [
  { id: 'teacher', name: '教職（中学・高校 理科）', courseIds: ['c-edu1', 'c-psy', 'c-guide', 'c-sci1', 'c-sci2', 'c-prac'] },
  { id: 'curator', name: '学芸員', courseIds: ['m-intro', 'm-mat', 'm-disp', 'm-prac'] },
];

const pastEntries = Object.entries(PAST_COURSES).flatMap(([term, rows]) =>
  rows.map(([id, name, categoryId, credits, hours]) => ({
    term,
    course: { id, name, categoryId, credits, hours, halves: [term.slice(-1)], slots: [], interest: .5, past: true },
  })));

export const COURSES = Object.fromEntries(
  [...pastEntries.map(e => e.course), ...OPEN_COURSES, ...CERT_COURSES].map(c => [c.id, c]));

/** 配当表で2つの区分に載っていて、どちらに数えるかの読み取りが不確かな科目 */
export const UNSURE_CATEGORY = { bioeth: { between: ['sel', 'free'], page: 58 } };

/* ---------- 要件モデル ---------- */

export const MODEL = {
  faculty: '理学部', dept: '生物学科', entryYear: 2024,
  handbook: '理学部 学生便覧 2024年度版',
  totalMin: 128,
  cap: 24,
  categories: [
    { id: 'base', name: '共通専門基礎', min: 20, max: 20, ruleId: 'R-011' },
    { id: 'req', name: '専門必修', min: 40, ruleId: 'R-012' },
    { id: 'sel', name: '専門選択', min: 24, ruleId: 'R-023' },
    { id: 'hum', name: '教養（人文・社会）', min: 8, max: 12, ruleId: 'R-031' },
    { id: 'nat', name: '教養（自然・総合）', min: 10, ruleId: 'R-032' },
    { id: 'lang', name: '外国語', min: 8, ruleId: 'R-040' },
    { id: 'free', name: '自由選択', min: 6, ruleId: 'R-041' },
  ],
  mandatory: [
    ['cell'], ['biochem1'], ['lab0'], ['mol0'], ['physio'], ['lab1'], ['ecoevo'], ['taxon'], ['infolab'], ['scieng'],
    ['gen'], ['lab2'], ['semmol', 'semcell'], ['thesis1'], ['thesis2'],
  ],
  thesis: { courseIds: ['thesis1', 'thesis2'], name: '卒業研究', ruleId: 'R-047', minCredits: 100 },
};

/** ルールの出典。question があるものは、書き方があいまいで教務への確認が必要 */
export const RULES = {
  'R-001': { title: '卒業に必要な単位の合計', page: 51, value: '128単位以上', text: '卒業に必要な単位数は、合計128単位以上とする。', confidence: .98, approved: true },
  'R-011': { title: '共通専門基礎', page: 52, value: '20単位', text: '共通専門基礎科目から20単位を修得すること。', confidence: .97, approved: true },
  'R-012': { title: '専門必修', page: 53, value: '40単位（卒業研究10単位を含む）', text: '専門必修科目40単位をすべて修得すること。演習は2科目のうち1科目を選択する。', confidence: .95, approved: true },
  'R-023': { title: '専門選択', page: 58, value: '24単位以上', text: '専門選択科目から24単位以上を修得すること。', confidence: .91, approved: true },
  'R-031': { title: '教養（人文・社会）', page: 59, value: '8単位以上、12単位まで算入', text: '人文系・社会系から8単位以上を修得すること。12単位を超えて修得した単位は、卒業に必要な単位に算入しない。', confidence: .93, approved: true },
  'R-032': { title: '教養（自然・総合）', page: 59, value: '10単位以上', text: '自然系・総合系から10単位以上を修得すること。', confidence: .94, approved: true },
  'R-040': { title: '外国語', page: 60, value: '8単位以上', text: '外国語科目から8単位以上を修得すること。', confidence: .96, approved: true },
  'R-041': { title: '自由選択', page: 60, value: '6単位以上', text: '上記以外に6単位以上を修得すること。', confidence: .9, approved: true },
  'R-050': { title: '1学期の履修上限', page: 60, value: '24単位', text: '1学期に履修登録できる単位数は、卒業要件に算入する授業科目について24単位を上限とする。', confidence: .95, approved: true },
  'R-047': { title: '卒業研究を始める条件の「100単位」に、教養と外国語を含むか', page: 61, value: '含むとみなして計算中', text: '卒業研究の履修には、100単位以上の修得を要する。', confidence: .55, approved: false,
    question: '卒業研究を始める条件の「100単位以上」は、教養科目と外国語を含む修得単位の合計でしょうか。',
    answers: { same: '含む', other: '含まない' },
    apply: base => ({ ...base, model: { ...base.model, thesis: { ...base.model.thesis, categoryIds: ['base', 'req', 'sel', 'free'] } } }),
    todo: { title: '教務に確認しないと、卒業研究を始められるか決まりません', body: '条件の「100単位」に教養と外国語を含む、とみなして計算しています。' } },
  'R-052': { title: '集中講義は、履修上限の対象か', page: 60, value: '対象とみなして計算中', text: '（集中講義の扱いについての注記が、訂正①で削除されている）', confidence: .58, approved: false,
    question: '集中講義（例：臨海実習）は、1学期の履修上限の計算に含まれますか。含まれる場合、どの学期に数えますか。',
    answers: { same: '対象に含む', other: '対象に含まない' },
    apply: base => ({ ...base, courses: Object.fromEntries(Object.entries(base.courses).map(([id, c]) => [id, c.intensive ? { ...c, countsTowardCap: false } : c])) }),
    todo: { title: '集中講義が履修上限に入らないなら、今の計画で足ります', body: '便覧からは読み取れないので、入るとみなして計算しています。' } },
  'R-058': { title: '他学科の専門科目を「専門選択」に数えられる上限', page: 58, value: '数えないものとして計算中', text: '他学科の専門科目は、学科が認めたものに限り専門選択に算入できる。', confidence: .48, approved: false,
    question: '他学科の専門科目を「専門選択」に算入できる単位数に上限はありますか。また「学科が認めたもの」の一覧はどこで確認できますか。',
    answers: { same: '数えられない', other: '数えられる（該当する単位は手入力）' }, helpsWhenShort: 'sel',
    todo: { title: '他学科の科目で、専門選択を補えるかもしれません', body: '数えられる単位の上限が便覧から読み取れないので、数えずに計算しています。' } },
};

export const VERIFICATION = {
  1: { name: '自動で読み取っただけ', note: 'まだ誰も便覧と照合していません。卒業の判定は参考です。' },
  2: { name: '1人が照合済み', note: '登録した人が、便覧のページと照合しました。' },
  3: { name: '複数人が照合済み', note: '同じ学科・年度の別の利用者が、独立に照合しました。' },
  4: { name: '公式の成績と一致済み', note: '実際の単位修得状況と、アプリの計算が一致しました。' },
};

/** 旧カリキュラムの科目を、その年度以降に履修するときの読み替え */
export const EQUIVALENTS = {
  thesis1: { fromYear: 2028, name: '特別研究Ⅰ', page: 88 },
  thesis2: { fromYear: 2028, name: '特別研究Ⅱ', page: 88 },
};

export const SOURCES = {};
export const APPLY_WAYS = {};
export const OUTSIDE = '';
export const HOURS_FROM_SYLLABUS = true;
export const LABS = [];
export const STARTER = {};
export const CONTACT = '教務学生係';
export const isRetake = () => false;

export const EXCEPTIONS = ['休学・復学', '留学（単位の認定を含む）', '早期卒業', '履修上限を超える履修', '他学部・他大学の単位の認定', '個別に認められた読み替え'];

/* ---------- 教員 ---------- */

export const TEACHERS = {
  t1: { name: '佐藤 由紀', title: '教授', field: '発生生物学', similarity: .81, identity: .95, identifiedBy: 'researchmap の ID と所属',
    keywords: ['形態形成', 'シグナル伝達', '発生', 'ゼブラフィッシュ', '器官形成'], matched: ['形態形成', 'シグナル伝達', '発生'], matchedFrom: 'ゼミノート 5月14日「Wntと体軸形成」',
    summary: '脊椎動物の器官形成で、細胞間シグナルが働く場所と時期を調べている。近年はイメージングと数理モデルを組み合わせている。',
    grant: '科研費 基盤研究(C) 2024–2026', theses: ['ゼブラフィッシュ鰭再生におけるFGFシグナル', '体節形成の振動子モデルの検証'], prepares: ['dev', 'signal', 'neuro'] },
  t2: { name: '高橋 健', title: '准教授', field: '分子生物学', similarity: .74, identity: .88, identifiedBy: '所属と論文の共著者（researchmap 未登録）',
    keywords: ['遺伝子発現', 'クロマチン', '転写制御', '酵母'], matched: ['遺伝子発現'], matchedFrom: '授業ノート「分子生物学基礎 第9回」',
    summary: '転写制御とクロマチン構造の関係を、出芽酵母で調べている。', grant: '科研費 若手研究 2023–2025', theses: [], prepares: ['mola', 'genome'] },
  t4: { name: '中村 誠', title: '教授', field: '生物物理学', similarity: .52, identity: .97, identifiedBy: 'researchmap の ID',
    keywords: ['分子モーター', '1分子計測', 'タンパク質構造'], matched: [], matchedFrom: '',
    summary: 'モータータンパク質が動く仕組みを、1分子計測で調べている。', grant: '科研費 基盤研究(B) 2022–2026', theses: ['キネシンの歩行速度と負荷の関係'], prepares: ['biophys', 'biostat'] },
  t5: { name: '小林 葵', title: '講師', field: '生態学', similarity: .31, identity: .62, identifiedBy: '所属のみ（同姓同名の候補が2人いる）',
    keywords: ['群集生態', '里山', '長期観測'], matched: [], matchedFrom: '',
    summary: '里山の植物群集が長い時間でどう変わるかを調べている。', grant: null, theses: ['ため池の水生植物群集の20年変化'], prepares: ['eco', 'evo'] },
};

/* ---------- 本人のデータ（最初の状態） ---------- */

const OFFICIAL_MATCHING = { base: 20, req: 23, sel: 12, hum: 8, nat: 10, lang: 8, free: 6 };
/** 公式では「生命倫理学」が自由選択に数えられている、という不一致の例 */
const OFFICIAL_MISMATCHING = { ...OFFICIAL_MATCHING, sel: 10, free: 8 };

const DEMO_STATE = {
  entryYear: 2024,
  currentTerm: '2026b',
  results: pastEntries.map(e => ({ courseId: e.course.id, term: e.term, outcome: 'passed' })),
  placements: {
    dev: '2026b', semmol: '2026b', mola: '2026b', gen: '2026b', biophys: '2026b', lab2: '2026b', eco: '2026b', phil: '2026b', eng3: '2026b', marine: '2026b',
    thesis1: '2027a', neuro: '2027a', immun: '2027a', biostat: '2027a', sts: '2027a',
    thesis2: '2027b', bioinf: '2027b', evo: '2027b',
  },
  official: { asOf: '2026a', credits: OFFICIAL_MATCHING },
  manual: [{ id: 'm1', name: '経済学入門（経済学部）', credits: 2, categoryId: 'free', basis: '教務学生係の窓口で、算入できると確認', date: '2025-10-02' }],
  reflections: {
    lab1: { hours: 5, note: 'レポートの考察に時間がかかった' }, biochem2: { hours: 2.5, note: '' }, micro: { hours: 2, note: '' },
    infolab: { hours: 4.5, note: 'コードの修正が多い' }, animal: { hours: 2.5, note: '' }, pchem: { hours: 3, note: '数式の復習が必要だった' },
    bioeth: { hours: 1, note: '' }, scieng: { hours: 2, note: '' },
  },
  capOverride: {},
};

export const DEMO = { today: '2026-10-13', state: DEMO_STATE, mismatching: OFFICIAL_MISMATCHING, verification: 3 };
