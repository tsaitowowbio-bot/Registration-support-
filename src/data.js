/*
 * 神戸大学理学部生物学科 2025年度入学者の規則・科目・時間割。
 * 公開資料から読み取ったもので、照合の状態は VERIFICATION に従って画面に出す。形は docs/engine-contract.md。
 * 曜限・担当・日程は2026年度の時間割による。ほかの年度は未発表なので、同じと仮定している。
 * 便覧の PDF と画像は大学の著作物なので置かない。出典はページ番号とハッシュで示す（docs/sources.md）。
 */

export const DEMO = null;

const HANDBOOK = 'https://www.sci.kobe-u.ac.jp/for-students/binran_2025/index.htm';
export const SOURCES = {
  handbook: { name: '理学部 学生便覧 2025年度版', url: HANDBOOK },
  school: { name: '神戸大学教学規則（学生便覧 2025年度版）', url: HANDBOOK },
  guide: { name: '教養教育院「履修案内」（2026年度）', url: 'https://www.iphe.kobe-u.ac.jp/general-education-courses/registration/' },
  timetable: { name: '理学部 授業時間割（2026年度）', url: 'https://www.sci.kobe-u.ac.jp/for-students/undergraduate.html' },
};

/** 履修登録の日程。年度が違う学期には「この年度はこうだった」と書いて使う */
export const SCHEDULE = {
  year: 2026,
  a: {
    register: ['2026-04-01', '2026-04-21'], quarters: [['2026-04-08', '2026-06-09'], ['2026-06-10', '2026-08-06']],
    lottery: ['2026-03-10', '2026-03-16'], lottery2: ['2026-05-07', '2026-05-11'],
  },
  b: {
    register: ['2026-09-28', '2026-10-15'], quarters: [['2026-10-01', '2026-12-01'], ['2026-12-02', '2027-02-09']],
    lottery: ['2026-09-08', '2026-09-11'],
  },
};

/** 申し込みの方法。retake は、入学した年度より後に1年次の科目を受ける人の場合 */
export const APPLY_WAYS = {
  auto: { name: '大学が登録する', retake: 'lottery', note: '自分での登録はいりません。' },
  lottery: { name: '抽選に申し込む', note: '履修登録より先に、うりぼーネットで抽選に申し込みます。外国語は、第10希望まで入れないと、すべて外れることがあります。' },
  lottery2: { name: '学期の途中の抽選に申し込む', note: '第2クォーターの教養科目は、5月に別の抽選があります。' },
  self: { name: '自分で履修登録する', note: '履修登録の期間に、うりぼーネットで登録します。' },
  form: { name: '事前の申込みと、履修登録をする', note: '実験は、それぞれのウェブページやフォームでの事前申込みも必要です。' },
};

/* ---------- 科目 ---------- */

const DAY = { 月: 0, 火: 1, 水: 2, 木: 3, 金: 4 };
/** '月2' '火34' '木1/1Q'（前半だけ）'木1/2Q'（後半だけ）を時間割のマスにする。/1Q /2Q は学期の中での前半・後半 */
function at(text) {
  return text.split(' ').filter(Boolean).flatMap(part => {
    const [cell, quarter] = part.split('/');
    return [...cell.slice(1)].map(p => ({ day: DAY[cell[0]], period: Number(p), ...(quarter ? { q: Number(quarter[0]) } : {}) }));
  });
}

/** [id, 科目名, 単位, 年次, 開講学期, 曜限, 担当, 時間割コード, 追加の項目] */
const COURSE_ROWS = {
  found: [
    ['f-liberal', '教養とは何か', 1, 1, 'ab', '', '佐藤 健', '1U7U1', { short: '教養とは何か', remote: true, apply: 'auto' }],
    ['f-multi', '多言語と多文化の世界', 1, 1, 'ab', '', '佐藤 健', '1U7U2', { remote: true, apply: 'auto' }],
    ['f-info', '情報基礎', 1, 1, 'ab', '月5/1Q', '', '1U861', { apply: 'auto', memo: '再履修の人向けのクラスです。新入生向けのクラスは、木曜3限でした。' }],
    ['f-ds', 'データサイエンス基礎学', 1, 1, 'a', '火5/2Q', '藤 博之', '2U120', { short: 'データ科学基礎', apply: 'auto', retakeWay: 'self', memo: '再履修の人は、抽選ではなく履修登録で申し込みます。オンラインで受けられるクラスもあります。' }],
  ],
  eng: [
    ['e-ca1', 'Academic English Communication A1', .5, 1, 'a', '月3/1Q', '', '', { short: '英語Com. A1' }],
    ['e-ca2', 'Academic English Communication A2', .5, 1, 'a', '月3/2Q', '', '', { short: '英語Com. A2' }],
    ['e-la1', 'Academic English Literacy A1', .5, 1, 'a', '水4/1Q', '', '', { short: '英語Lit. A1' }],
    ['e-la2', 'Academic English Literacy A2', .5, 1, 'a', '水4/2Q', '', '', { short: '英語Lit. A2' }],
    ['e-cb1', 'Academic English Communication B1', .5, 1, 'b', '月3/1Q', '', '', { short: '英語Com. B1' }],
    ['e-cb2', 'Academic English Communication B2', .5, 1, 'b', '月3/2Q', '', '', { short: '英語Com. B2' }],
    ['e-lb1', 'Academic English Literacy B1', .5, 1, 'b', '水4/1Q', '', '', { short: '英語Lit. B1' }],
    ['e-lb2', 'Academic English Literacy B2', .5, 1, 'b', '水4/2Q', '', '', { short: '英語Lit. B2' }],
  ],
  l2: [
    ['s-a1', '第二外国語 初級A1', .5, 1, 'a', '火1/1Q', '', '', { short: '第二外国語A1' }],
    ['s-a2', '第二外国語 初級A2', .5, 1, 'a', '火1/2Q', '', '', { short: '第二外国語A2' }],
    ['s-b1', '第二外国語 初級B1', .5, 1, 'a', '木2/1Q', '', '', { short: '第二外国語B1' }],
    ['s-b2', '第二外国語 初級B2', .5, 1, 'a', '木2/2Q', '', '', { short: '第二外国語B2' }],
    ['s-a3', '第二外国語 初級A3', .5, 1, 'b', '火2/1Q', '', '', { short: '第二外国語A3' }],
    ['s-a4', '第二外国語 初級A4', .5, 1, 'b', '火2/2Q', '', '', { short: '第二外国語A4' }],
    ['s-b3', '第二外国語 初級B3', .5, 1, 'b', '木2/1Q', '', '', { short: '第二外国語B3' }],
    ['s-b4', '第二外国語 初級B4', .5, 1, 'b', '木2/2Q', '', '', { short: '第二外国語B4' }],
  ],
  sport: [
    ['h-base', '健康・スポーツ科学実習基礎', 1, 1, 'a', '', '', '', { intensive: '曜日は抽選で決まる', apply: 'lottery' }],
    ['h-lecA', '健康・スポーツ科学講義A', 1, 1, 'b', '月4/1Q', '村山 留美子', '3U727', { apply: 'lottery' }],
    ['h-lecB', '健康・スポーツ科学講義B', 1, 1, 'b', '月4/1Q', '秋末 敏宏', '3U729', { apply: 'lottery' }],
  ],
  sci: [
    ['m-li1', '線形代数入門1', 1, 1, 'a', '木5/1Q', '桔梗 宏孝', '1U783'], ['m-li2', '線形代数入門2', 1, 1, 'a', '木5/2Q', '桔梗 宏孝', '2U783'],
    ['m-l1', '線形代数1', 1, 1, 'a', '木1/1Q', '', '1U733', { memo: '後期の木曜5限に、再履修のクラスもあります。' }], ['m-l2', '線形代数2', 1, 1, 'a', '木1/2Q', '', '2U733', { memo: '後期の木曜5限に、再履修のクラスもあります。' }],
    ['m-ci1', '微分積分入門1', 1, 1, 'a', '火2/1Q', '', '1U777', { memo: '後期の火曜5限にも開かれます。' }], ['m-ci2', '微分積分入門2', 1, 1, 'a', '火2/2Q', '', '2U777', { memo: '後期の火曜5限にも開かれます。' }],
    ['m-c1', '微分積分1', 1, 1, 'a', '火2/1Q', '', '1U759', { memo: '後期の火曜5限に、再履修のクラスもあります。' }], ['m-c2', '微分積分2', 1, 1, 'a', '火2/2Q', '', '2U759', { memo: '後期の火曜5限に、再履修のクラスもあります。' }],
    ['p-intro', '物理学入門', 1, 1, 'a', '火5/1Q', '松野 研', '1U796', { memo: '2026年度は「1年次生のみ対象」のクラスでした。' }],
    ['p-m1', '力学基礎1', 1, 1, 'a', '火4/1Q', '松野 研', '1U801'], ['p-m2', '力学基礎2', 1, 1, 'a', '火4/2Q', '松野 研', '2U801'],
    ['p-e1', '電磁気学基礎1', 1, 1, 'b', '火4/1Q', '谷 篤史', '3U796'], ['p-e2', '電磁気学基礎2', 1, 1, 'b', '火4/2Q', '谷 篤史', '4U796'],
    ['p-cont', '連続体力学基礎', 1, 1, 'b', '木4/1Q', '', '3U807', { corrected: '便覧の本文では2年前期ですが、訂正①で1年後期に直されています。' }],
    ['p-heat', '熱力学基礎', 1, 1, 'b', '木4/2Q', '', '4U807', { corrected: '便覧の本文では2年前期ですが、訂正①で1年後期に直されています。' }],
    ['c-i1', '基礎無機化学1', 1, 1, 'a', '水3/1Q', '', '1U824'], ['c-i2', '基礎無機化学2', 1, 1, 'a', '水3/2Q', '', '2U824'],
    ['c-o1', '基礎有機化学1', 1, 1, 'a', '火3/1Q', '', '1U831'], ['c-o2', '基礎有機化学2', 1, 1, 'a', '火3/2Q', '', '2U831'],
    ['g-1', '基礎地学1', 1, 1, 'a', '水1/1Q', '', '1U851'], ['g-2', '基礎地学2', 1, 1, 'a', '水1/2Q', '', '2U851'],
    ['c-p1', '基礎物理化学1', 1, 1, 'b', '水3/1Q', '和田 昭英', '3U823'], ['c-p2', '基礎物理化学2', 1, 1, 'b', '水3/2Q', '和田 昭英', '4U823'],
    ['i-1', '情報科学1', 1, 1, 'b', '水2/1Q', '西田 健志', '3U864'], ['i-2', '情報科学2', 1, 1, 'b', '水2/2Q', '西田 健志', '4U864'],
    ['x-phys0', '物理学実験基礎', 1, 2, 'a', '水34/1Q', '日比野 瑠央', '1U813', { apply: 'form' }],
    ['x-phys', '物理学実験', 2, 2, 'a', '水34', '日比野 瑠央・竹内 康雄', '1U815', { apply: 'form' }],
    ['x-chem1', '化学実験1', 1, 2, 'b', '火34/1Q', '高橋 一志', '3U828', { apply: 'form' }], ['x-chem2', '化学実験2', 1, 2, 'b', '火34/2Q', '高橋 一志', '4U828', { apply: 'form' }],
  ],
  other: [
    ['x-earthA', '地学実験A', 1, 1, 'b', '木34/1Q', '中村', '3S531', { apply: 'form' }], ['x-earthB', '地学実験B', 1, 1, 'b', '木34/2Q', '中村', '4S531', { apply: 'form' }],
    ['p-modern', '現代物理学', 2, 1, 'a', '木4', '伊藤 他', '1S257'],
  ],
  req: [
    ['b-sem', '初年次セミナー', 1, 1, 'a', '月2/1Q', '影山 他', '1S402'],
    ['b-cell1', '細胞生物学基礎1', 1, 1, 'a', '金1/1Q', '青沼', '1S409'], ['b-cell2', '細胞生物学基礎2', 1, 1, 'a', '金1/2Q', '武石', '2S409'],
    ['b-eco1', '生態学基礎1', 1, 1, 'a', '金2/1Q', '末次', '1S410'], ['b-eco2', '生態学基礎2', 1, 1, 'a', '金2/2Q', '辻', '2S410'],
    ['b-chem1', '生化学基礎1', 1, 1, 'b', '火1/1Q', '相原', '3S401'], ['b-chem2', '生化学基礎2', 1, 1, 'b', '火1/2Q', '塚本', '4S401'],
    ['b-evo1', '進化系統学基礎1', 1, 1, 'b', '金1/1Q', '上井', '3S405'], ['b-evo2', '進化系統学基礎2', 1, 1, 'b', '金1/2Q', '坂山', '4S405'],
    ['b-plant1', '植物生理学基礎1', 1, 1, 'b', '金2/1Q', '石崎・深城', '3S407'], ['b-plant2', '植物生理学基礎2', 1, 1, 'b', '金2/2Q', '深城・石崎', '4S407'],
    ['b-mol1', '分子生物学基礎1', 1, 2, 'a', '火2/1Q', '越智', '1S404'], ['b-mol2', '分子生物学基礎2', 1, 2, 'a', '火2/2Q', '横井', '2S404'],
    ['b-dev1', '発生遺伝学基礎1', 1, 2, 'a', '金2/1Q', '井上', '1S413'], ['b-dev2', '発生遺伝学基礎2', 1, 2, 'a', '金2/2Q', '井上', '2S413'],
    ['b-ani1', '動物生理学基礎1', 1, 2, 'a', '木1/1Q', '佐倉', '1S406'], ['b-ani2', '動物生理学基礎2', 1, 2, 'a', '木1/2Q', '森田', '2S406'],
    ['b-s1', '生物学演習Ⅰ', 2, 3, 'a', '月34', '影山 他', '1S426'], ['b-s2', '生物学演習Ⅱ', 2, 3, 'b', '月34', '影山 他', '3S426'],
    ['b-x1a', '生物学実験ⅠA', 2, 2, 'a', '火34', '影山 他', '1S421'], ['b-x1b', '生物学実験ⅠB', 2, 2, 'b', '木34', '各教員', '3S421'],
    ['b-x2a', '生物学実験ⅡA', 2, 3, 'a', '火34', '影山 他', '1S422'], ['b-x2b', '生物学実験ⅡB', 2, 3, 'a', '水34', '影山 他', '1S423'], ['b-x2c', '生物学実験ⅡC', 2, 3, 'a', '木34', '影山 他', '1S424'],
    ['b-x3a', '生物学実験ⅢA', 2, 3, 'b', '火34', '各教員', '3S422'], ['b-x3b', '生物学実験ⅢB', 2, 3, 'b', '水34', '各教員', '3S423'], ['b-x3c', '生物学実験ⅢC', 2, 3, 'b', '木34', '各教員', '3S424'],
    ['b-field1', '野外実習Ⅰ', 1, 1, 'a', '', '末次 他', '1S468', { intensive: '通年' }],
  ],
  sel1: [
    ['t-a', '特別研究A', 8, 4, 'a', '', '指導教員', '1S470', { intensive: '研究室' }],
    ['t-b', '特別研究B', 8, 4, 'b', '', '指導教員', '3S470', { intensive: '研究室', prereqs: ['t-a'] }],
  ],
  sel2: [
    ['s-sea1', '臨海実習Ⅰ', 1, 1, 'b', '', '上井 進也 他', '3S427', { intensive: '3月' }],
    ['s-sea2', '臨海実習Ⅱ', 1, 2, 'a', '', '上井 他', '1S427', { intensive: '夏' }],
  ],
  sel3: [
    ['l-marine', '海洋生物学', 2, 2, 'b', '水2', '上井・大沼', '3S402'],
    ['l-morph', '形態形成論', 2, 2, 'b', '金2', '井上', '3S403'],
    ['l-molevo', '分子進化系統学', 2, 2, 'b', '火1', '坂山', '3S404'],
    ['l-behav', '神経行動学', 2, 2, 'b', '火2', '佐倉', '3S412', { memo: '便覧の配当表では3年前期ですが、2026年度は2年後期に開講しました。' }],
    ['l-evoeco', '進化生態学', 2, 2, 'b', '木1', '末次', '3S408', { memo: '便覧の配当表では3年後期ですが、2026年度は2年生も対象でした。' }],
    ['l-molgen', '分子遺伝学', 2, 2, 'b', '木2', '影山', '3S409', { memo: '便覧の配当表では3年後期ですが、2026年度は2年生も対象でした。' }],
    ['l-plantdev', '植物分子発生学', 2, 3, 'a', '木2', '深城', '1S417'],
    ['l-neuro1', '神経生理学1', 1, 3, 'a', '月2/1Q', '森田', '1S411'], ['l-neuro2', '神経生理学2', 1, 3, 'a', '月2/2Q', '森田', '2S411'],
    ['l-plantgen', '植物ゲノム学', 2, 3, 'a', '月1', '石崎', '1S420'],
    ['l-signal', '分子シグナル伝達学', 2, 3, 'a', '火2', '塚本', '1S415'],
    ['l-genome', 'ゲノム動態学', 1, 3, 'a', '金1/2Q', '横井', '2S416'],
    ['l-regen', '特別講義 発生再生遺伝情報学', 2, 3, 'a', '水2', '越智', '1S444', { memo: '2025年度の便覧にはなく、2025年度入学の人には特別講義として開講されます。' }],
    ['l-info', '分子細胞情報学', 2, 3, 'b', '月2', '武石', '3S415'],
    ['l-plantenv', '植物環境適応論', 2, 3, 'b', '水1', '相原', '3S416'],
    ['l-ecosci', '生態科学', 2, 3, 'b', '火2', '奥田', '3S420'],
    ['l-symb', '共生細胞生物学', 1, 3, 'b', '火1/1Q', '大沼', '3S417'],
    ['l-beh', '行動生理学', 2, 3, 'b', '月1', '青沼', '3S419'],
    ['l-ecoenv', '生態環境論', 2, 3, 'b', '金1', '辻', '3S418'],
    ['l-intro1', '特別講義 生物学のすすめⅠ', 1, 1, 'a', '', '水本 公大', '1S440', { intensive: '夏', memo: '特別講義のテーマは年度で変わります。' }],
    ['l-field2', '野外実習Ⅱ', 1, 3, 'a', '', '坂山 他', '1S469', { intensive: '通年' }],
    ['l-mol', '分子生物学', 2, 3, '', '', '', '', { notOpen: '2026年度は開講されていません。便覧の配当は3年前期です。' }],
    ['l-moldev', '分子発生生物学', 2, 2, '', '', '', '', { notOpen: '2026年度は開講されていません。便覧の配当は2年後期です。' }],
    ['l-genefn', '遺伝情報機能論', 2, 3, '', '', '', '', { notOpen: '2026年度は開講されていません。便覧の配当は3年後期です。' }],
  ],
};

/** 教養科目は抽選で科目が決まるので、曜限の枠として計画する。[曜限, 開講学期, 2026年度に開かれた人文・社会系, 自然・総合系] */
const LIBERAL_CELLS = {
  am1: ['月1/1Q', 'a', '論理学、倫理学、文学A・B、言語科学A、芸術と文化A・B、日本史A、西洋史A、芸術史A、科学史A、科学技術と倫理', ''],
  aw1: ['水1/1Q', 'a', '法学B、政治学A、経済学B、地理学、文化人類学、現代社会論A、国家と法、現代の経済B', '国際協力の現状と課題A'],
  aw2: ['水2/1Q', 'a', '心理学A・B、論理学、教育学A・B、倫理学、政治と社会、教育と社会', '現代物理学が描く世界、身近な物理法則、カタチの自然学A、科学技術と社会A・C'],
  am2q: ['月2/2Q', 'a', '論理学、芸術と文化B、法学A、社会学、地理学、経営学、社会思想史、文化人類学、政治と社会、現代の経済B', '神戸大学史、科学技術と社会D'],
  aw2q: ['水2/2Q', 'a', '心理学A・B、論理学、教育学A・B、倫理学、教育と社会', '現代物理学が描く世界、身近な物理法則、カタチの自然学B、科学技術と社会B・D'],
  bm1: ['月1/1Q', 'b', '論理学、芸術と文化A・B、法学A・B、政治学A・B、経済学B、社会学、地理学、文化人類学、経済社会の発展', '生物資源と農業C'],
  bm2: ['月2/1Q', 'b', '哲学、心理学A・B、教育学A・B、文学B、言語科学A、アジア史A、社会生活と法', ''],
  bw1: ['水1/1Q', 'b', '哲学、心理学B、文学B、言語科学A、芸術と文化B、日本史A、西洋史A、法学A、政治と社会、社会生活と法、現代の経済A・B', ''],
  bm1q: ['月1/2Q', 'b', '論理学、教育学B、芸術と文化A・B、法学B、政治学B、社会学、地理学、文化人類学、経済社会の発展', '生物資源と農業D'],
  bm2q: ['月2/2Q', 'b', '哲学、心理学A・B、教育学A、文学B、言語科学A、アジア史B、社会生活と法', ''],
  bw1q: ['水1/2Q', 'b', '哲学、心理学B、文学B、言語科学A、芸術と文化B、日本史B、西洋史B、生活環境と技術、現代の経済A', ''],
};
const NATURE_CELLS = ['aw2', 'am2q', 'aw2q', 'bm1', 'bm1q'];
const quarterName = (half, cell) => `${(half === 'a' ? 0 : 2) + Number(cell.at(-2))}Q`;
const LIBERAL_COURSES = [
  ...[...Object.keys(LIBERAL_CELLS).map(c => [c, 1]), ['am2q', 2], ['aw2q', 2], ['bm2', 2]].map(([c, n]) => ['hum', c, n]),
  ...NATURE_CELLS.map(c => ['nat', c, 1]),
].map(([categoryId, cell, n]) => {
  const [slot, half, hum, nat] = LIBERAL_CELLS[cell];
  const group = categoryId === 'hum' ? '人文・社会' : '自然・総合';
  return {
    id: `k-${categoryId}-${cell}${n > 1 ? `-${n}` : ''}`, name: `教養（${group}）${slot.slice(0, 2)}・${quarterName(half, slot)}${n > 1 ? ` その${n}` : ''}`, short: `教養（${group}）`,
    categoryId, credits: 1, year: 1, halves: [half], slots: at(slot), apply: half === 'a' && slot.endsWith('2Q') ? 'lottery2' : 'lottery',
    options: categoryId === 'hum' ? hum : nat, hours: 2, interest: .5,
    memo: `どの科目になるかは抽選で決まります。${categoryId === 'nat' ? '生物学A〜Dなど、生物学科の卒業単位に入らない科目は除いてあります。' : ''}`,
  };
});

const LANGUAGE_MEMO = '再履修の人は、時間割にあるどのクラスにも申し込めます。ここでは理学部の枠の時間に仮置きしています。';
export const COURSES = Object.fromEntries([
  ...Object.entries(COURSE_ROWS).flatMap(([categoryId, rows]) => rows.map(([id, name, credits, year, halves, slots, teacherText, code, extra]) => ({
    id, name, categoryId, credits, year, halves: [...halves], slots: at(slots), teacherText, code,
    ...(categoryId === 'eng' || categoryId === 'l2' ? { apply: 'auto', memo: LANGUAGE_MEMO } : {}),
    hours: credits * 2, interest: .5, ...extra,
  }))),
  ...LIBERAL_COURSES,
].map(c => [c.id, c]));

/**
 * はじめの計画のたたき台に入れる選択科目と、その年次。必修は配当年次に置く。
 * 1と2が続く科目は組で入れ、特別研究の条件（Ⅲ類22単位）を3年のうちに満たすように選んだ。どれを勧めるという意味ではない。
 */
export const STARTER = {
  1: ['c-i1', 'c-i2', 'c-o1', 'c-o2', 'm-ci1', 'm-ci2', 'm-li1', 'm-li2', 'c-p1', 'c-p2', 'i-1', 'i-2', 'h-lecA', 's-sea1', 'k-hum-aw2', 'k-hum-am2q', 'k-hum-aw2q', 'k-hum-bm1', 'k-hum-bm2', 'k-hum-bw1', 'k-hum-bm1q', 'k-hum-bm2q', 'k-hum-bw1q'],
  2: ['g-1', 'g-2', 'x-chem1', 'x-chem2', 'k-hum-am2q-2', 'k-hum-aw2q-2', 'k-hum-bm2-2', 'l-marine', 'l-morph', 'l-molevo', 'l-behav', 'l-evoeco', 'l-molgen'],
  3: ['l-plantdev', 'l-neuro1', 'l-neuro2', 'l-plantgen', 'l-signal', 'l-genome', 'l-regen', 'l-beh', 'l-info', 'l-plantenv', 'l-ecosci'],
};

/* ---------- 要件 ---------- */

const idsOf = categoryId => COURSE_ROWS[categoryId].map(r => r[0]);

export const MODEL = {
  faculty: '理学部', dept: '生物学科', entryYear: 2025,
  totalMin: 124,
  cap: 28, capYear: 50,
  categories: [
    { id: 'req', name: '専門 必修', min: 38, ruleId: 'R-req' },
    { id: 'sel1', name: '専門 Ⅰ類（特別研究）', min: 16, max: 16, ruleId: 'R-sel1' },
    { id: 'sel2', name: '専門 Ⅱ類（臨海実習）', min: 1, max: 2, ruleId: 'R-sel2' },
    { id: 'sel3', name: '専門 Ⅲ類', min: 24, max: 31, ruleId: 'R-sel3' },
    { id: 'sci', name: '共通専門基礎', min: 12, max: 16, ruleId: 'R-sci' },
    { id: 'found', name: '教養 基盤系', min: 4, max: 4, ruleId: 'R-found' },
    { id: 'hum', name: '教養 人文・社会', min: 8, max: 12, ruleId: 'R-lib' },
    { id: 'nat', name: '教養 自然・総合', min: 0, max: 4, ruleId: 'R-lib' },
    { id: 'eng', name: '英語', min: 4, max: 4, ruleId: 'R-eng' },
    { id: 'l2', name: '第二外国語', min: 4, max: 4, ruleId: 'R-l2' },
    { id: 'l2c', name: '第二外国語 中級', min: 0, max: 1, ruleId: 'R-l2' },
    { id: 'sport', name: '健康・スポーツ', min: 0, max: 3, ruleId: 'R-sport' },
    { id: 'other', name: '他学科・他学部の専門', min: 0, max: 10, ruleId: 'R-other' },
  ],
  groups: [{ id: 'lib', name: '教養（人文・社会・自然・総合の合計）', categoryIds: ['hum', 'nat'], min: 12, max: 12, ruleId: 'R-lib' }],
  mandatory: [...idsOf('req'), ...idsOf('sel1'), ...idsOf('found'), ...idsOf('eng'), ...idsOf('l2')].map(id => [id]),
  exclusive: [['m-li1', 'm-l1'], ['m-li2', 'm-l2'], ['m-ci1', 'm-c1'], ['m-ci2', 'm-c2'], ['x-phys0', 'x-phys'], ['h-lecA', 'h-lecB']],
  atLeast: [{ id: 'lab', name: '物理・化学・地学の実験', courseIds: ['x-phys', 'x-chem1', 'x-chem2', 'x-earthA', 'x-earthB'], minCredits: 2, ruleId: 'R-lab' }],
  thesis: { courseIds: ['t-a', 't-b'], name: '特別研究', ruleId: 'R-thesis', minByCategory: { found: 4, eng: 4, l2: 4, sci: 12, req: 38, sel2: 1, sel3: 22 }, minByGroup: { lib: 12 } },
};

const withoutIntensiveCap = base => ({ ...base, courses: Object.fromEntries(Object.entries(base.courses).map(([id, c]) => [id, c.intensive && c.categoryId !== 'sel1' ? { ...c, countsTowardCap: false } : c])) });
const withoutYear = base => ({ ...base, courses: Object.fromEntries(Object.entries(base.courses).map(([id, c]) => [id, c.categoryId === 'sel1' ? c : { ...c, year: 1 }])) });
const looseThesis = base => ({ ...base, model: { ...base.model, thesis: { ...base.model.thesis, minByCategory: undefined, minByGroup: undefined } } });
export const isRetake = plan => (plan.firstYear ?? plan.entryYear) > plan.entryYear;

/**
 * ルールの出典。question があるものは、書き方があいまいで教務への確認が必要。
 * apply は、教務の回答が 'other' だったときの計算の変え方。
 */
export const RULES = {
  'R-total': { title: '卒業に必要な単位の合計', page: 73, value: '124単位', text: '別表第2 ニ 生物学科：合計 124', confidence: .98 },
  'R-found': { title: '教養 基盤系', page: 73, value: '4単位（4科目すべて）', text: '基盤系：別表第1イに掲げる授業科目 4', confidence: .97 },
  'R-lib': { title: '教養（人文・社会・自然・総合）', page: 73, value: '人文系・社会系8〜12単位と、自然系・総合系0〜4単位を合わせて12単位', text: '人文系・社会系 8〜12、自然系・総合系 0〜4、合わせて 12。生物学科除外科目を除く。除外科目は、物理学A・B、化学A・B、生物学A〜D、医学A・B、保健学A・B、健康科学A・B（p.60）', confidence: .95 },
  'R-eng': { title: '英語', page: 73, value: '4単位（8科目すべて）', text: '外国語第Ⅰ 4。B1・B2 は ACE クラスの B1・B2 で代えられる', confidence: .97 },
  'R-l2': { title: '第二外国語', page: 73, value: '初級4単位（8科目すべて）と、中級0〜1単位', text: 'ドイツ語・フランス語・中国語・ロシア語から1つを選ぶ。初級A1〜A4・B1〜B4 各0.5、中級C1・C2 0〜1。SA3・SA4・SB3・SB4 で A3・A4・B3・B4 に代えられる', confidence: .96 },
  'R-sport': { title: '健康・スポーツ科学', page: 73, value: '0〜3単位。必修ではない', text: '実習基礎 0又は1、実習1・2 0〜1、講義A・B 0又は1', confidence: .93 },
  'R-sci': { title: '共通専門基礎', page: 73, value: '12〜16単位', text: '共通専門基礎科目 選択必修科目 12〜16', confidence: .97 },
  'R-req': { title: '専門 必修', page: 73, value: '38単位（28科目すべて）', text: '専門科目 必修科目 38。科目は配当表の◎印（p.96–97）', confidence: .97 },
  'R-sel1': { title: '特別研究', page: 73, value: '16単位（A・B 各8）', text: '選択必修科目Ⅰ類 16又は8。特別研究は原則として16単位を修得すること（p.76）。8単位でよいのは早期卒業の場合', confidence: .94 },
  'R-sel2': { title: '臨海実習', page: 73, value: '1〜2単位', text: '選択必修科目Ⅱ類 1〜2。科目は臨海実習Ⅰ・Ⅱ（p.97）', confidence: .96 },
  'R-sel3': { title: '専門 Ⅲ類', page: 73, value: '24〜31単位', text: '選択必修科目Ⅲ類 24〜31。科目は配当表の☆印（p.97）', confidence: .96 },
  'R-other': { title: '他学科・他学部の専門', page: 73, value: '10単位まで。必修ではない', text: '本学部他学科専門科目と、生物学科が認める他学部専門科目 0〜10。共通専門基礎科目と教職科目は除く', confidence: .93 },
  'R-lab': { title: '物理・化学・地学の実験', page: 76, value: '合わせて2単位以上', text: '原則として、共通専門基礎科目の物理学実験、化学実験及び専門科目の地学実験から2単位以上を含めなければならない', confidence: .92 },
  'R-exclusive': { title: '両方は取れない科目', page: 68, value: '入門と本科目は、どちらか一方だけ', text: '線形代数入門1と線形代数1、線形代数入門2と線形代数2、微分積分入門1と微分積分1、微分積分入門2と微分積分2、物理学実験基礎と物理学実験', confidence: .94 },
  'R-course': { title: '科目の年次と単位', page: 96, value: '配当表のとおり（p.96–97）', text: '生物学科の授業科目配当表。連続体力学基礎と熱力学基礎は、訂正①で2年前期から1年後期に直されている', confidence: .93 },
  'R-stay': { title: '在学する年数', page: 9, source: 'school', value: '4年以上。休学した期間は数えない', text: '学部の修業年限は、4年とする（第22条）。休学期間は、在学年数に算入しない（第44条、p.12）', confidence: .97 },
  'R-retake': { title: '1年次の必修を、大学が登録してくれるか', page: null, source: 'guide', value: '登録してくれない（自分で抽選に申し込む）とみなしています', text: '新１年生とは、今年度入学した１年生を対象とします。昨年度以前の入学生で１年生の場合は「再履修生」扱いとなります。', confidence: .85,
    question: '2025年度入学で、休学のため1年次の科目をまだ受けていません。外国語と基盤系（教養とは何か、多言語と多文化の世界、情報基礎、データサイエンス基礎学）は、大学側で事前登録されますか。それとも、再履修生として自分で抽選に申し込むのでしょうか。',
    answers: { same: '自分で申し込む', other: '大学が登録する' }, matters: isRetake, onlyIf: isRetake,
    todo: { title: '外国語と基盤系の必修は、自分で抽選に申し込む必要がありそうです', body: '入学した年度より後に1年次の科目を受ける人は、大学の案内では「再履修生」の扱いです。新入生と違って自動では登録されません。' } },
  'R-thesis': { title: '特別研究を始める条件は、少し足りないだけでも始められないか', page: 76, value: '始められないとみなしています', text: '特別研究を履修するには原則として以下の単位をあらかじめ修得していなければならない。イ 教養科目及び共通専門基礎科目にかかわる必要修得単位。ロ 専門科目のうち、必修38単位、Ⅱ類から1単位、Ⅲ類から22単位', confidence: .72,
    question: '特別研究の履修条件は「原則として」とありますが、教養科目などの単位がわずかに足りない場合でも、4年次に特別研究を履修できることはありますか。', answers: { same: '始められない', other: '始められる場合がある' }, apply: looseThesis,
    todo: { title: '特別研究を始める条件の扱いで、計画が変わるかもしれません', body: '「原則として」と書かれているので、足りないと始められないとみなしています。' } },
  'R-cap': { title: '1学期の上限28単位は、必ず守るものか', page: 56, value: '1学期28単位、1年50単位を上限としています', text: '履修科目の登録の上限は、50単位とする。ただし、一学期間に登録できる履修科目は、原則として28単位までとする', confidence: .8,
    question: '履修登録の上限は年間50単位、1学期は「原則として28単位まで」とありますが、年間50単位以内であれば、1学期に28単位を超えて登録できる場合はありますか。', answers: { same: '超えられない', other: '年50単位以内なら超えられる' }, apply: base => ({ ...base, model: { ...base.model, cap: 50 } }),
    todo: { title: '1学期の上限の扱いで、計画の問題が解けるかもしれません', body: '「原則として28単位まで」とあるので、超えられないとみなしています。' } },
  'R-intensive': { title: '集中講義と通年の実習は、履修上限に数えるか', page: 78, value: '数えるとみなしています', text: 'ここでの履修登録とは卒業要件科目の履修登録のこととする（集中講義についての記述はない）', confidence: .7,
    question: '野外実習や臨海実習のような集中・通年の科目は、履修登録の上限（年50単位、1学期28単位）に含まれますか。通年の科目は、どちらの学期に数えますか。', answers: { same: '数える', other: '数えない' }, apply: withoutIntensiveCap,
    todo: { title: '集中講義が上限に入らないなら、今の計画で足ります', body: '便覧に書かれていないので、上限に数えるとみなしています。' } },
  'R-year': { title: '配当年次より早く、上の学年の科目を取れるか', page: 96, value: '取れないとみなしています', text: '配当表は年次ごとに授業科目を示す（早く取れるかどうかの記述はない）', confidence: .65,
    question: '休学していたため、入学からの年数と履修の進み具合がずれています。授業科目配当表の年次より早く、上の学年の科目を履修することはできますか。', answers: { same: '取れない', other: '取れる' }, apply: withoutYear,
    todo: { title: '上の学年の科目を早く取れるなら、計画の問題が解けるかもしれません', body: '便覧に書かれていないので、取れないとみなしています。' } },
};

export const VERIFICATION = {
  1: { name: '自動で読み取っただけ', note: 'まだ誰も便覧と照合していません。卒業の判定は参考です。' },
  2: { name: 'あなたが照合済み', note: 'あなたが、便覧のページと見比べました。' },
};

/** 計画の外にある条件。判定には入れず、必ず添えて伝える */
export const OUTSIDE = '単位のほかに、4年以上の在学が必要です。休学した期間は数えません。';
export const HOURS_FROM_SYLLABUS = false;
export const EQUIVALENTS = {};
export const UNSURE_CATEGORY = {};
export const CERTIFICATIONS = [];
export const TEACHERS = {};
export const EXCEPTIONS = ['休学・復学', '留学（単位の認定を含む）', '早期卒業', '履修上限を超える履修', '他学部・他大学の単位の認定', '入学前や休学前に取った単位の扱い', '教職・学芸員などの資格'];
export const CONTACT = '理学部教務学生係';

/** 生物学科の研究分野と教員（便覧 p.121）。teaches は2026年度の担当科目 */
export const LABS = [
  { area: '生体分子機構', field: '分子生理', topic: '動物の感覚機構及び運動機構の分子・細胞・個体レベルでの解析', people: '青沼 仁志、佐倉 緑、武石 明佳', teaches: ['b-cell1', 'b-cell2', 'b-ani1', 'l-behav', 'l-beh', 'l-info'] },
  { area: '生体分子機構', field: '細胞機能', topic: '植物の成長生理、発生と分化、環境応答に関する研究', people: '石﨑 公庸、深城 英弘、相原 悠介', teaches: ['b-plant1', 'b-plant2', 'b-chem1', 'l-plantdev', 'l-plantgen', 'l-plantenv'] },
  { area: '生体分子機構', field: '情報機構', topic: '生体内における情報伝達機構の解析', people: '宮本 昌明、森田 光洋、塚本 寿夫、柏﨑 隼', teaches: ['b-chem2', 'b-ani2', 'l-neuro1', 'l-neuro2', 'l-signal'] },
  { area: '生命情報伝達', field: '形質発現', topic: '生物における遺伝情報発現過程の分子レベルでの解析', people: '井上 邦夫、越智 陽城、松花 沙織', teaches: ['b-mol1', 'b-dev1', 'b-dev2', 'l-morph', 'l-regen'] },
  { area: '生命情報伝達', field: '遺伝情報', topic: '遺伝情報の維持・多様化を担う分子機構及びゲノム損傷応答を制御する細胞内情報伝達の解析', people: '菅澤 薫、横井 雅幸、酒井 恒、日下部 将之', teaches: ['b-mol2', 'l-genome'] },
  { area: '生命情報伝達', field: '遺伝子機能', topic: '細胞のがん化や細胞死、胚の初期発生等における遺伝子機能の解析', people: '影山 裕二、岩﨑 哲史', teaches: ['b-sem', 'l-molgen'] },
  { area: '生物多様性', field: '生態・種分化', topic: '生物多様性を生み出す機構としての種間相互作用や種分化、および生態系機能に関する研究', people: '奥田 昇、末次 健司、辻 かおる', teaches: ['b-eco1', 'b-eco2', 'l-evoeco', 'l-ecosci', 'l-ecoenv'] },
  { area: '生物多様性', field: '進化・系統', topic: '藻類の多様性と進化、系統分類、代謝生理、細胞構造、生態などに関する研究', people: '上井 進也、坂山 英俊、大沼 亮、星野 雅和', teaches: ['b-evo1', 'b-evo2', 'l-marine', 'l-molevo', 'l-symb', 's-sea1'] },
];
