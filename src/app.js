/* 画面。判定や数値は engine.js と advice.js の結果だけを使い、ここでは文章と見た目を作る。 */
import {
  assess, calibration, courseHours, creditsBeforeTerm, earnedByCategory, gradeLabel, graduationMonth, graduationTerm,
  lotteryFallbacks, nextTerm, pastHoursRange, planIssues, planMetrics, progress, reconcile, termCredits, termDays, termHours, termRange, yearCredits,
} from './engine.js';
import {
  alternativesOf, applyAnswers, applyStars, awayScenario, buildPlan, certScenario, closeTerm, conflictOptions, dropScenario, enoughCredits, firstPlan, includeCourses,
  lotteryAtRisk, mismatchCause, newIssuesIfPlaced, openQuestions, pendingThreat, placeCourse, PLAN_PRESETS, planTerms, planWorks,
  removeCourse, repairPlan, setEarlier, startState, todoList, upcomingDates,
} from './advice.js';
import {
  APPLY_WAYS, CERTIFICATIONS, CONTACT, COURSES, DEMO, EQUIVALENTS, EXCEPTIONS, HOURS_FROM_SYLLABUS, isRetake, LABS, MODEL, OUTSIDE,
  RULES, SCHEDULE, SOURCES, STARTER, TEACHERS, UNSURE_CATEGORY, VERIFICATION,
} from './data.js';

const BASE_WORLD = { model: MODEL, courses: COURSES, equivalents: EQUIVALENTS };
const DAYS = ['月', '火', '水', '木', '金'];
const STORE_KEY = DEMO ? 'risyu-plan-3-demo' : 'risyu-plan-3';
const HANDBOOK_NAME = MODEL.handbook ?? SOURCES.handbook.name;

/* ---------- 今日と学期 ---------- */

const pad = n => String(n).padStart(2, '0');
const localIso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const todayIso = () => DEMO?.today ?? localIso(new Date());
/** その日が入る学期。4〜9月が前期、10〜3月が後期 */
function termOf(iso) {
  const [y, m] = iso.split('-').map(Number);
  return m >= 4 && m <= 9 ? `${y}a` : m >= 10 ? `${y}b` : `${y - 1}b`;
}
const scheduleOf = term => SCHEDULE[term.slice(-1)];
/** 日程が発表されている学期か。違う年度の日程は、参考としてだけ見せる */
const isScheduled = term => Number(term.slice(0, 4)) === SCHEDULE.year;

/* ---------- 保存する状態 ---------- */

/** plan が null の間は、はじめの設定の画面だけを出す */
const freshDoc = () => ({ version: 3, plan: DEMO ? structuredClone(DEMO.state) : null, asked: {}, stars: [], checked: [], verification: DEMO?.verification ?? null });
const worldOf = d => applyStars(applyAnswers(BASE_WORLD, RULES, d.asked), d.stars);
let doc = loadDoc();
let world = worldOf(doc);
let undoDoc = null;
let view = { compareId: null, lockCurrent: false, custom: { interest: 5, balance: 5, days: 5 }, quarter: 1, filter: { q: '', cat: '', sort: HOURS_FROM_SYLLABUS ? 'interest' : 'year' } };

function loadDoc() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY));
    return saved && checkDoc(saved) === null ? saved : freshDoc();
  } catch { return freshDoc(); }
}

/** 読み込んだデータの形を確かめる。問題があれば理由を、なければ null を返す */
function checkDoc(d) {
  if (d?.version !== 3 || !d.plan || typeof d.plan !== 'object') return 'この画面で書き出したファイルではありません';
  const p = d.plan;
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!Array.isArray(p.results) || !Array.isArray(p.manual) || ![p.placements, p.reflections, p.capOverride, d.asked].every(isMap)) return '必要な項目が欠けています';
  if (p.entryYear !== MODEL.entryYear || !(d.verification === null || Object.hasOwn(VERIFICATION, d.verification))) return 'この学科・年度のデータではありません';
  if (p.firstYear !== undefined && !(Number.isInteger(p.firstYear) && p.firstYear >= p.entryYear && p.firstYear < p.entryYear + 10)) return '受け始める年度が正しくありません';
  if (![d.stars, d.checked].every(Array.isArray) || !d.checked.every(id => Object.hasOwn(RULES, id))) return '必要な項目が欠けています';
  const ids = [...p.results.map(r => r?.courseId), ...Object.keys(p.placements), ...Object.keys(p.reflections), ...d.stars];
  if (ids.some(id => typeof id !== 'string' || !Object.hasOwn(COURSES, id))) return '知らない科目が含まれています';
  const terms = [p.currentTerm, ...Object.values(p.placements), ...p.results.map(r => r.term), ...(p.official ? [p.official.asOf] : [])];
  if (!terms.every(t => typeof t === 'string' && /^20\d{2}[ab]$/.test(t)) || !Object.keys(p.capOverride).every(t => /^20\d{2}[ab]?$/.test(t))) return '学期の書き方が違います';
  if (!p.results.every(r => r.outcome === 'passed' || r.outcome === 'failed')) return '成績の書き方が違います';
  const catIds = MODEL.categories.map(c => c.id);
  const isAmount = (n, max) => typeof n === 'number' && n >= 0 && n <= max;
  if (!p.manual.every(m => isMap(m) && isAmount(m.credits, 60) && catIds.includes(m.categoryId) && [m.id, m.name, m.basis].every(x => typeof x === 'string'))) return '手入力の単位が正しくありません';
  if (p.official && !catIds.every(id => isAmount(p.official.credits?.[id], 200))) return '公式の単位が正しくありません';
  if (!Object.values(p.reflections).every(r => isAmount(r?.hours, 60))) return '記録した時間が正しくありません';
  if (!Object.values(p.capOverride).every(n => isAmount(n, 60))) return '履修上限が正しくありません';
  if (!Object.entries(d.asked).every(([id, a]) => Object.hasOwn(RULES, id) && ['waiting', 'same', 'other'].includes(a))) return '教務の回答が正しくありません';
  return null;
}

function save() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(doc)); return true; } catch { return false; }
}

function setDoc(next) {
  doc = next;
  world = worldOf(doc);
}

/** 変更を1か所で確定する。どの変更も、結果の一言と「元に戻す」が付く */
function commit(change, message) {
  undoDoc = doc;
  setDoc({ ...doc, ...change });
  const saved = save();
  closeSheet();
  render();
  toast(message + (saved ? '' : '（この端末には保存できませんでした）'), true);
}
const commitPlan = (plan, message) => commit({ plan }, message);
/** 便覧との照合の段階。見本では切り替えられ、本物では自分で照合したルールの数で決まる */
const level = () => DEMO ? doc.verification : Object.keys(RULES).every(id => doc.checked.includes(id)) ? 2 : 1;

/* ---------- 文章の部品 ---------- */

const h = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const termName = t => `${t.slice(0, 4)}年${t.endsWith('a') ? '前期' : '後期'}`;
const termGrade = t => gradeLabel(t, doc.plan.firstYear ?? doc.plan.entryYear);
const courseName = id => COURSES[id].name;
const names = ids => ids.map(id => `「${courseName(id)}」`).join('');
const groupName = group => group.length > 1 ? `${names(group)}のどちらか` : names(group);
const catOf = id => MODEL.categories.find(c => c.id === id);
const catName = id => id === null ? '資格課程' : catOf(id).name;
const groupOf = id => (MODEL.groups ?? []).find(g => g.categoryIds.includes(id));
const hours = n => `${Number(n.toFixed(1))}時間`;
const gradDate = t => { const g = graduationMonth(t); return `${g.year}年${g.month}月`; };
/** 前期の前半は第1、後期の後半は第4クォーター */
const quarterText = (half, q) => `第${(half === 'a' ? 0 : 2) + q}クォーター`;
const halfText = c => c.halves.map(x => x === 'a' ? '前期' : '後期').join('と') || '開講なし';
const quarterOf = c => c.slots[0]?.q ? ` ${quarterText(c.halves[0], c.slots[0].q)}` : '';
const slotText = c => c.slots.length ? `${DAYS[c.slots[0].day]}${c.slots.map(x => x.period).join('・')}${quarterOf(c)}` : c.intensive ? `集中・${c.intensive}` : '時間割なし';
const shortName = id => COURSES[id].short ?? COURSES[id].name;
const thesisName = MODEL.thesis.name;
const sourceOf = r => SOURCES[r.source ?? 'handbook'] ?? { name: HANDBOOK_NAME };
const sourceText = r => `${sourceOf(r).name}${r.page ? ` p.${r.page}` : ''}`;
const sourceLink = r => sourceOf(r).url ? `<a href="${sourceOf(r).url}" target="_blank" rel="noopener">${sourceText(r)}</a>` : sourceText(r);
/** 「基礎1」「基礎2」のように続く科目を1つにまとめる。返すのは { label, ids } の列 */
function mergePairs(ids) {
  const merged = new Map();
  for (const id of ids) {
    const name = COURSES[id].options ? COURSES[id].name : shortName(id);
    const [, stem, digit] = COURSES[id].options ? [] : name.match(/^(.*\D)([1-4])$/) ?? [];
    const key = digit ? `${stem}#` : id;
    if (!merged.has(key)) merged.set(key, { stem: stem ?? name, digits: [], ids: [] });
    const m = merged.get(key);
    m.ids.push(id);
    if (digit) m.digits.push(digit);
  }
  return [...merged.values()].map(m => ({ label: m.stem + m.digits.sort().join('・'), ids: m.ids }));
}
const creditsOf = ids => ids.reduce((sum, id) => sum + COURSES[id].credits, 0);
const coursesIn = term => Object.keys(doc.plan.placements).filter(id => doc.plan.placements[id] === term);
/** 1週間のコマ数。クォーター科目は半分に数えて、学期の平均にする */
const weeklySlots = term => coursesIn(term).flatMap(id => COURSES[id].slots).reduce((sum, x) => sum + (x.q ? .5 : 1), 0);
/** 計画の「今の学期」が、もう始まっているか */
const isRunning = () => termOf(todayIso()) >= doc.plan.currentTerm;
const thisTerm = () => termOf(todayIso()) === doc.plan.currentTerm ? '今学期' : termName(doc.plan.currentTerm);
const deadlineText = term => {
  const register = scheduleOf(term).register;
  return isScheduled(term) ? `履修登録の締切は${dateText(register[1])}です。` : `履修登録は、${SCHEDULE.year}年度は${spanText(register)}でした。今回の日程は、大学の案内で確かめてください。`;
};
const teacherOf = c => c.teacherId ? TEACHERS[c.teacherId].name : c.teacherText ?? '';
const dayText = iso => { const [, m, d] = iso.split('-').map(Number); return `${m}月${d}日`; };
const spanText = ([from, to]) => `${dayText(from)}〜${from.slice(0, 7) === to.slice(0, 7) ? `${Number(to.slice(8))}日` : dayText(to)}`;
const dateText = iso => { const [y, m, d] = iso.split('-').map(Number); return `${m}月${d}日（${'日月火水木金土'[new Date(Date.UTC(y, m - 1, d)).getUTCDay()]}）`; };
const passedTerm = id => doc.plan.results.find(r => r.courseId === id && r.outcome === 'passed')?.term;
const isMandatory = id => MODEL.mandatory.some(g => g.includes(id));
const mandatoryText = id => { const others = alternativesOf(world, id); return others.length ? `${names([id, ...others])}のどちらか1つが必修` : '必修'; };

const ICONS = {
  home: '<path d="M4 11l8-7 8 7v9h-5v-6H9v6H4z"/>',
  progress: '<circle cx="12" cy="12" r="8.5"/><path d="M8.5 12.2l2.5 2.5 4.6-5"/>',
  plan: '<path d="M4 6h6v5H4zM4 15h6v5H4zM14 6h6v5h-6zM14 15h6v5h-6z"/>',
  timetable: '<path d="M4 6h16v14H4zM4 10h16M9 10v10M15 10v10M8 3v3M16 3v3"/>',
  more: '<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
};
const icon = n => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n]}</svg>`;

/** 画面の先頭に置く「問い」と「答え」。tone: ok / warn / bad / info */
const answer = ({ q, tone, title, body = '', acts = '' }) => `<header class="answer ${tone}"><p class="q">${q}</p>
  <h1><span class="mark" aria-hidden="true">${{ ok: '✓', warn: '!', bad: '×', info: 'i' }[tone]}</span><span>${title}</span></h1>
  ${body ? `<p>${body}</p>` : ''}${acts ? `<div class="acts">${acts}</div>` : ''}</header>`;
const section = (title, body, note = '', side = '') => `<section class="sec"><div class="head"><h2>${title}</h2>${side}</div>${note ? `<p class="sub">${note}</p>` : ''}${body}</section>`;
const btn = (label, act, arg = '', cls = '') => `<button class="btn ${cls}" data-act="${act}" data-arg="${h(arg)}">${label}</button>`;
const goBtn = (label, to, cls = '') => `<a class="btn ${cls}" href="#${to}">${label}</a>`;
const rowLink = (to, main, small = '', right = '', key = '') => `<li><a class="row" href="#${to}">${key ? `<span class="k">${key}</span>` : ''}<span class="t">${main}${small ? `<small>${small}</small>` : ''}</span>${right ? `<span class="r">${right}</span>` : ''}<span class="chev"></span></a></li>`;
const tabs = (items, current) => `<nav class="tabs">${items.map(([to, label]) => `<a href="#${to}" class="${to === current ? 'on' : ''}" ${to === current ? 'aria-current="page"' : ''}>${label}</a>`).join('')}</nav>`;

function issueText(i) {
  const c = i.courseId ? names([i.courseId]) : '';
  const missing = () => [
    ...i.missing.length ? [`必修の${i.missing.length > 3 ? `${i.missing.length}科目` : i.missing.map(groupName).join('、')}`] : [],
    ...(i.shortfalls ?? []).filter(s => !i.missing.some(g => COURSES[g[0]].categoryId === s.categoryId)).map(s => `${s.groupId ? MODEL.groups.find(g => g.id === s.groupId).name : catName(s.categoryId)}のあと${s.min - s.credits}単位`),
  ];
  return {
    conflict: () => `${termName(i.term)}の${DAYS[i.day]}曜${i.period}限${i.quarters?.length === 1 ? `（${quarterText(i.term.slice(-1), i.quarters[0])}）` : ''}で、${names(i.courseIds)}が重なっています`,
    cap: () => `${termName(i.term)}が${i.credits}単位で、履修上限の${i.cap}単位を超えています`,
    capYear: () => `${i.year}年度が${i.credits}単位で、1年の履修上限の${i.cap}単位を超えています`,
    notOffered: () => `${c}は、${i.term.endsWith('a') ? '前期' : '後期'}には開講していません`,
    tooEarly: () => `${c}は${i.year}年次の科目なので、${termName(i.term)}にはまだ取れません`,
    prereq: () => `${termName(i.term)}の${c}より前に、${names([i.missing].flat())}の修得が必要です`,
    repeat: () => `${c}はもう修得しています。計画から外してください`,
    exclusive: () => `${c}と${names([i.with].flat())}は、どちらか一方しか卒業単位に数えません`,
    thesis: () => missing().length
      ? `${termName(i.term)}の${thesisName}より前に、${missing().join('、')}を修得する必要があります`
      : `${termName(i.term)}に${thesisName}を始めるには、その前に${i.minCredits}単位が必要です。今の計画では${i.credits}単位です`,
  }[i.kind]();
}

function shortText(p) {
  const lost = id => p.missingMandatory.filter(g => COURSES[g[0]].categoryId === id).reduce((sum, g) => sum + COURSES[g[0]].credits, 0);
  const parts = [
    ...p.rows.filter(r => r.short > lost(r.categoryId)).map(r => `${catName(r.categoryId)}があと${r.short}単位`),
    ...p.groups.filter(g => g.short > 0).map(g => `${MODEL.groups.find(x => x.id === g.groupId).name}があと${g.short}単位`),
    ...p.atLeast.filter(x => x.short > 0).map(x => `${MODEL.atLeast.find(y => y.id === x.id).name}があと${x.short}単位`),
  ];
  if (p.missingMandatory.length) parts.push(`必修の${p.missingMandatory.map(groupName).join('、')}が計画に入っていません`);
  if (!parts.length && p.total.short) parts.push(`区分ごとの条件は足りていますが、合計があと${p.total.short}単位足りません`);
  return `${parts.join('。')}。`.replace(/。。$/, '。');
}

/** 公式の単位と合わない間は、卒業に関わる試算をすべて止める */
const isBlocked = a => a.mismatches.length > 0;
const BLOCKED_NOTE = '公式の単位とアプリの計算が合わないので、卒業に関わる試算を止めています。';
const blockedNote = `<p>${BLOCKED_NOTE}</p><div class="acts">${goBtn('合わない区分を見る', 'progress')}</div>`;

const threat = plan => pendingThreat(world, plan, RULES, doc.asked);
/** 卒業時期に付ける条件。教務の回答待ちや、照合前の便覧のときだけ付く */
const condition = plan => threat(plan) ? '教務の回答しだい' : level() === 1 ? '参考' : '';

/** どの画面でも同じ言葉で判定を伝える */
function verdict(a, plan) {
  const p = a.progress;
  const reference = level() === 1 ? '<br>規則は便覧から自動で読み取ったもので、まだ照合していないため、この結果は参考です。' : '';
  if (isBlocked(a)) {
    const list = a.mismatches.map(m => `${catName(m.categoryId)}は公式${m.official}・アプリ${m.own}`).join('、');
    return { tone: 'bad', title: '公式の単位とアプリの計算が合いません', body: `${list}。原因が分かるまで、卒業できるかどうかは判定しません。` };
  }
  if (a.verdict === 'short') return { tone: 'bad', title: 'この計画では、卒業の条件に届きません', body: shortText(p) + reference };
  if (a.verdict === 'issues') return { tone: 'warn', title: '単位は足りますが、このままでは履修できません', body: a.issues.map(issueText).join('。<br>') + '。' + reference };
  const surplus = p.total.counted - p.total.min;
  const room = `必要な${p.total.min}単位に対して${p.total.counted}単位。${surplus === 0 ? '余りはないので、1科目でも落とすと足りなくなります。' : `余裕は${surplus}単位です。`}${OUTSIDE ? 'ほかに4年以上の在学が必要です。' : ''}`;
  if (a.verdict === 'complete') return { tone: level() === 1 ? 'info' : 'ok', title: '卒業に必要な単位は、もう揃っています', body: room + reference };
  const when = `${gradDate(graduationTerm(world, plan))}に卒業できます`;
  const q = threat(plan);
  if (q) return { tone: 'warn', title: `教務の回答しだいで、${when}`, body: `${threatText(q)}${room}${reference}`, act: goBtn(q.answer ? '回答を入れる' : '教務に確認する', 'questions', 'pri') };
  return { tone: level() === 1 ? 'info' : 'ok', title: `計画どおりに取れば、${when}`, body: room + reference };
}
const threatText = q => `${RULES[q.ruleId].todo.body}「${RULES[q.ruleId].answers.other}」が正しいときは、${q.problem ? issueText(q.problem) : '卒業の条件に届きません'}。`;

/** 変更した直後の一言 */
function effect(plan) {
  const a = assess(world, plan);
  if (isBlocked(a)) return '公式の単位との不一致が残っています';
  if (a.verdict === 'short') return '卒業の条件に届きません';
  if (a.verdict === 'issues') return `直すところが${a.issues.length}件あります`;
  const surplus = a.progress.total.counted - a.progress.total.min;
  const notes = [surplus ? `余裕${surplus}単位` : '単位はちょうど', condition(plan)].filter(Boolean);
  return `卒業できます（${notes.join('、')}）`;
}

/** 計画の違い。同じ学期の動きは1行にまとめる */
function diffHtml(diff) {
  const lines = (label, list, where) => {
    const byPlace = new Map();
    for (const x of list) byPlace.set(where(x), [...(byPlace.get(where(x)) ?? []), x]);
    return [...byPlace].sort(([x], [y]) => x.localeCompare(y)).map(([place, items], n) => `<div><span>${n ? '' : label}</span><p><b>${place}</b>　${mergePairs(items.map(x => x.courseId)).map(m => m.label).join('、')}</p></div>`).join('');
  };
  const out = lines('足す', diff.added, x => termName(x.term)) + lines('移す', diff.moved, x => `${termName(x.from)} → ${termName(x.to)}`) + lines('外す', diff.removed, x => termName(x.term));
  return out ? `<div class="diff">${out}</div>` : '<p class="sub">入れ替わる科目はありません。</p>';
}
const diffCount = d => d.added.length + d.removed.length + d.moved.length;

/* ---------- 時間のかかる計算（画面を出したあとに1つずつ進める） ---------- */

const jobs = new Map();
let jobTimer = 0;
let pageIsWaiting = false;
const planKey = plan => JSON.stringify([doc.asked, doc.stars, plan.placements, plan.results, plan.manual, plan.official, plan.reflections, plan.capOverride]);

/** 計算済みなら結果を、まだなら undefined を返して順番に計算する */
function later(name, run) {
  const key = `${name}|${planKey(doc.plan)}`;
  if (!jobs.has(key)) jobs.set(key, { run });
  const job = jobs.get(key);
  if (!('value' in job)) {
    pageIsWaiting = true;
    if (!jobTimer) jobTimer = setTimeout(runJobs, 30);
  }
  return job.value;
}
function runJobs() {
  jobTimer = 0;
  if (!doc.plan) return;
  const current = planKey(doc.plan);
  const until = performance.now() + 60;
  for (const [key, job] of jobs) {
    if (!key.endsWith(`|${current}`)) { jobs.delete(key); continue; }
    if ('value' in job) continue;
    job.value = job.run();
    if (performance.now() > until) break;
  }
  if ([...jobs.values()].some(j => !('value' in j))) jobTimer = setTimeout(runJobs, 0);
  if (pageIsWaiting) renderPage();
}

const currentCourses = () => Object.keys(doc.plan.placements).filter(id => doc.plan.placements[id] === doc.plan.currentTerm);
const currentCredits = () => currentCourses().filter(id => COURSES[id].categoryId !== null);
/** 今学期の科目を1つずつ落とした場合の結果。計算中のものは result が undefined */
const dropResults = () => { const plan = doc.plan; return currentCredits().map(id => ({ id, result: later(`drop:${id}`, () => dropScenario(world, plan, id)) })); };
const isSerious = r => r.kind === 'delay' || r.kind === 'impossible';
/** 「落としたら」を一覧で見せられないときの理由。見せられるなら null */
function dropsUnavailable(a, drops) {
  if (isBlocked(a)) return `<p>${BLOCKED_NOTE}</p>`;
  if (!drops.length) return '<p>今学期の科目がありません。</p>';
  if (drops.some(d => d.result?.kind === 'unknown')) return '<p>今の計画は卒業の条件に届いていないので、比べられません。先に計画を直してください。</p>';
  return null;
}

/* ---------- ホーム ---------- */

const TODO_VIEW = {
  mismatch: t => ({ tone: 'bad', title: '公式の単位とアプリの計算が合いません', body: `${t.mismatches.map(m => catName(m.categoryId)).join('と')}で差があります。先に原因を確かめましょう。`, to: 'progress', label: '合わない区分を見る' }),
  issue: t => ({
    tone: t.now ? 'bad' : 'warn', title: issueText(t.issue).replace(t.now && t.issue.kind === 'conflict' ? `${termName(t.issue.term)}の` : '', ''),
    body: t.now ? deadlineText(t.issue.term) : 'まだ先の学期なので、今のうちに計画を直せます。',
    to: ['conflict', 'cap', 'capYear'].includes(t.issue.kind) ? `timetable/${t.issue.term}` : 'plan', label: '直す',
  }),
  short: t => ({ tone: 'bad', title: '計画どおりに取っても、卒業の条件に届きません', body: shortText(t.progress), to: 'plan', label: '計画に科目を足す' }),
  question: t => {
    const { todo } = RULES[t.question.ruleId];
    return { tone: 'warn', title: todo.title, body: t.question.threatens ? threatText(t.question) : `${todo.body}教務に確認してください。`, to: 'questions', label: '質問の文面を見る' };
  },
  waiting: t => ({ tone: t.matters ? 'warn' : 'info', title: `教務の回答を待っている質問が${t.count}件あります`, body: `${t.matters ? '答えによって、計画を直す必要があります。' : ''}回答が来たら入力してください。計算に反映します。`, to: 'questions', label: '回答を入れる' }),
  lottery: t => ({ tone: 'warn', title: `${names([t.courseId])}の抽選に外れたときの代わりがありません`, to: `timetable/${doc.plan.currentTerm}`, label: '時間割を見る' }),
  questions: t => ({ tone: 'info', title: `便覧のあいまいな点が${t.count}件あります`, body: '答えがどちらでも、今の計画は変わりません。', to: 'questions', label: '見る' }),
};

function homePage() {
  const plan = doc.plan;
  const a = assess(world, plan);
  const ended = termOf(todayIso()) > plan.currentTerm;
  const todos = [
    ...(ended ? [{ tone: 'warn', title: `${termName(plan.currentTerm)}の結果を入れてください`, body: '合格した科目を記録すると、残りの計画を実際の単位で確かめられます。', to: `timetable/${plan.currentTerm}`, label: '結果を入れる' }] : []),
    ...todoList(world, plan, RULES, doc.asked).map(t => TODO_VIEW[t.kind](t)),
    ...(level() === 1 && !DEMO ? [{ tone: 'info', title: `読み取った規則を、便覧と見比べてください（残り${uncheckedRules().length}件）`, body: '見比べるまで、卒業の判定は参考として表示します。', to: 'check', label: '見比べる' }] : []),
  ];
  const [first, ...rest] = todos;
  const top = first
    ? answer({ q: 'いま、やること', tone: first.tone, title: first.title, body: first.body, acts: goBtn(first.label, first.to, 'pri') })
    : answer({ q: 'いま、やること', tone: 'ok', title: '急いでやることはありません', body: '計画に問題はなく、確認待ちの項目もありません。' });
  const p = a.progress;
  const good = a.verdict === 'meets' || a.verdict === 'complete';
  const credits = termCredits(world, plan, plan.currentTerm);
  const now = todayIso();
  const weekday = new Date(`${now}T00:00:00Z`).getUTCDay() - 1;
  const inQuarter = s => !s.q || (isScheduled(plan.currentTerm) && now >= scheduleOf(plan.currentTerm).quarters[s.q - 1][0] && now <= scheduleOf(plan.currentTerm).quarters[s.q - 1][1]);
  const isToday = s => s.day === weekday && inQuarter(s);
  const today = currentCourses().map(id => COURSES[id]).filter(c => c.slots.some(isToday)).sort((x, y) => x.slots[0].period - y.slots[0].period);
  const drops = good || a.verdict === 'issues' ? dropResults() : [];
  const unavailable = good || a.verdict === 'issues' ? dropsUnavailable(a, drops) : '';
  const serious = drops.filter(d => d.result && isSerious(d.result));
  const dropList = unavailable ?? (drops.some(d => !d.result) ? '<p class="sub">計算しています…</p>'
    : serious.length ? `<ul class="rows">${serious.map(d => rowLink(`course/${d.id}`, courseName(d.id), dropText(d.result))).join('')}</ul>`
      : '<p>ありません。どの科目を1つ落としても、計画の入れ替えで間に合います。</p>');
  return top
    + (rest.length ? section(`そのあとに${rest.length}件`, `<ul class="rows">${rest.map(t => rowLink(t.to, t.title)).join('')}</ul>`) : '')
    + `<dl class="facts">
        <div><dt>卒業の見込み</dt><dd>${good ? gradDate(graduationTerm(world, plan)) : '未定'} <small>${good ? condition(plan) : '計画を直すと決まります'}</small></dd></div>
        <div><dt>修得した単位</dt><dd class="num">${p.total.earned + p.total.manual}<small> / ${p.total.min}単位</small></dd></div>
        <div><dt>${thisTerm()}の登録</dt><dd class="num">${credits}<small> / 上限${h(plan.capOverride[plan.currentTerm] ?? MODEL.cap)}単位</small></dd></div>
      </dl>`
    + (dropList ? section(`${thisTerm()}、落とすと卒業が延びる科目`, dropList) : '')
    + (termOf(now) !== plan.currentTerm || (!today.length && !isScheduled(plan.currentTerm)) ? '' : section(`今日の授業（${dateText(now)}）`, today.length
      ? `<ul class="rows">${today.map(c => rowLink(`course/${c.id}`, c.name, h(teacherOf(c)), '', `${c.slots.map(s => s.period).join('・')}限`)).join('')}</ul>` : '<p class="sub">今日の授業はありません。</p>'));
}

function dropText(r) {
  return {
    none: () => '計画を変えなくても間に合います',
    replan: () => `${diffCount(r.diff)}科目を組み替えれば、卒業は${gradDate(r.graduation)}のままです`,
    early: () => `${diffCount(r.diff)}科目を組み替えると、卒業は${gradDate(r.graduation)}になります`,
    reach: () => `組み直すと、最短で${gradDate(r.graduation)}に卒業できます`,
    unknown: () => '今の計画が卒業の条件に届いていないので、比べられません',
    delay: () => `卒業が${gradDate(r.before)}から${gradDate(r.graduation)}に延びます`,
    impossible: () => '組み直せる計画が見つかりません。教務学生係に相談してください',
  }[r.kind]();
}

/* ---------- 卒業進捗 ---------- */

function progressPage() {
  const plan = doc.plan;
  const a = assess(world, plan);
  const p = a.progress;
  const wrong = new Set(a.mismatches.map(m => m.categoryId));
  const v = verdict(a, plan);
  const noMandatory = new Set(p.missingMandatory.map(g => COURSES[g[0]].categoryId));
  const focus = a.mismatches.length ? btn('原因を調べる', 'category', a.mismatches.at(0).categoryId, 'pri')
    : a.verdict === 'short' ? goBtn('計画に科目を足す', 'plan', 'pri')
      : a.issues.length ? goBtn('直す', ['conflict', 'cap', 'capYear'].includes(a.issues[0].kind) ? `timetable/${a.issues[0].term}` : 'plan', 'pri') : v.act ?? '';
  const bar = (label, key, r, state, tone) => {
    const max = Math.max(r.min, r.counted, 1);
    const have = r.earned + r.manual;
    return `<li><button class="prog ${tone}" data-act="category" data-arg="${key}">
      <span>${label}</span><span class="bar" aria-hidden="true"><i style="width:${Math.min(100, r.counted / max * 100)}%"></i><i style="width:${Math.min(100, have / max * 100)}%"></i></span>
      <span class="r num">${have} / ${r.min}</span><span class="st">${state}</span><span class="chev"></span></button></li>`;
  };
  const row = r => {
    const lack = r.short > 0 || wrong.has(r.categoryId) || noMandatory.has(r.categoryId);
    const state = wrong.has(r.categoryId) ? '<span class="flag bad">× 公式と違う</span>' : r.short ? `<span class="flag bad">× あと${r.short}単位</span>` : noMandatory.has(r.categoryId) ? '<span class="flag bad">× 必修が抜けている</span>' : r.status === 'done' ? '✓ 修得済み' : '計画で足りる';
    return bar(catName(r.categoryId), r.categoryId, r, state, `${r.status === 'done' && !lack ? 'done' : ''} ${lack ? 'lack' : ''}`);
  };
  const groupRow = g => {
    const def = MODEL.groups.find(x => x.id === g.groupId);
    const rows = p.rows.filter(r => def.categoryIds.includes(r.categoryId));
    const total = { min: g.min, counted: g.counted, earned: rows.reduce((n, r) => n + r.earned, 0), manual: rows.reduce((n, r) => n + r.manual, 0) };
    const lacks = [...rows.filter(r => r.short > 0).map(r => `${catName(r.categoryId)}があと${r.short}単位`), ...(g.short > 0 ? [`合わせてあと${g.short}単位`] : [])];
    const differ = rows.some(r => wrong.has(r.categoryId));
    const done = !lacks.length && !differ && total.earned + total.manual >= g.min;
    return bar(def.name, g.groupId, total, differ ? '<span class="flag bad">× 公式と違う</span>' : lacks.length ? `<span class="flag bad">× ${lacks[0]}</span>` : done ? '✓ 修得済み' : '計画で足りる', done ? 'done' : lacks.length || differ ? 'lack' : '');
  };
  const single = p.rows.filter(r => !groupOf(r.categoryId));
  const optional = single.filter(r => r.min === 0 && !wrong.has(r.categoryId));
  const basis = p.basis === 'official' ? `大学が発行した単位修得状況（${termName(plan.official.asOf)}まで）をもとにしています。` : '公式の単位がまだ入力されていないので、アプリの計算をもとにしています。';
  return answer({ q: 'このまま卒業できる？', ...v, acts: focus })
    + section('区分ごとの単位', `<ul class="rows">${single.filter(r => !optional.includes(r)).map(row).join('')}${p.groups.map(groupRow).join('')}</ul><p class="key"><span><i style="background:var(--brand)"></i>修得済み</span><span><i style="background:#a9c0f2"></i>これからの計画</span></p>
        ${optional.length ? `<details style="margin-top:12px"><summary>取らなくてもよい区分（${optional.length}）</summary><ul class="rows" style="margin-top:8px">${optional.map(r => `<li><button class="row" data-act="category" data-arg="${r.categoryId}"><span class="t">${catName(r.categoryId)}<small>${catOf(r.categoryId).max}単位まで数える</small></span><span class="r num">${r.counted}単位</span><span class="chev"></span></button></li>`).join('')}</ul></details>` : ''}`, `${basis}区分を押すと、内訳と便覧の出典が見られます。`)
    + section('単位のほかに必要なこと', `<ul class="rows">${thesisRow(a)}${p.atLeast.map(x => {
      const def = MODEL.atLeast.find(y => y.id === x.id);
      return `<li><button class="row" data-act="rule" data-arg="${def.ruleId}"><span class="t">${def.name}を、合わせて${def.minCredits}単位以上<small>計画も入れて${x.credits}単位</small></span><span class="r">${x.short > 0 ? `<span class="flag bad">× あと${x.short}単位</span>` : '計画で足りる'}</span><span class="chev"></span></button></li>`;
    }).join('')}${OUTSIDE ? `<li><button class="row" data-act="rule" data-arg="R-stay"><span class="t">4年以上の在学<small>${OUTSIDE}この計画だけだと、${termName(plan.results.map(r => r.term).concat(plan.currentTerm).sort()[0])}から${stayTerms(plan)}学期です</small></span><span class="r">自分で確かめる</span><span class="chev"></span></button></li>` : ''}</ul>`);
}

function stayTerms(plan) {
  const used = [...plan.results.map(r => r.term), plan.currentTerm, ...Object.values(plan.placements)].sort();
  return termRange(used[0], used.at(-1)).length;
}

function thesisRow(a) {
  const { thesis } = MODEL;
  const start = thesis.courseIds.map(id => doc.plan.placements[id]).filter(Boolean).sort()[0];
  if (!start) return `<li><div class="row">${thesisName}が、まだ計画に入っていません</div></li>`;
  const issue = a.issues.find(i => i.kind === 'thesis');
  const need = thesis.minCredits ? `始める前に${thesis.minCredits}単位` : `${thesisName}を始める条件`;
  const detail = `${termName(start)}から始める計画です。${thesis.minCredits ? `その前に${creditsBeforeTerm(world, doc.plan, start)}単位になる見込みです` : issue ? issueText(issue) : RULES[thesis.ruleId].value === '始められないとみなしています' ? 'その前に、教養・外国語・共通専門基礎の必要な単位と、専門の必修38・Ⅱ類1・Ⅲ類22単位が要ります' : ''}${thesis.minCredits && issue?.missing.length ? `。先に${issue.missing.map(groupName).join('、')}の修得が必要です` : ''}`;
  const pending = threat(doc.plan)?.ruleId === thesis.ruleId;
  return `<li><button class="row" data-act="rule" data-arg="${thesis.ruleId}"><span class="t">${need}<small>${detail}</small></span><span class="r">${issue ? '<span class="flag bad">× 始められない</span>' : pending ? '<span class="flag">! 回答しだい</span>' : '始められる'}</span><span class="chev"></span></button></li>`;
}

/** 区分を合わせた条件の内訳 */
function groupSheet(group) {
  const p = progress(world, doc.plan);
  const part = id => { const r = p.rows.find(x => x.categoryId === id); const c = catOf(id); return `<li><button class="row" data-act="category" data-arg="${id}"><span class="t">${c.name}<small>${c.min}〜${c.max}単位</small></span><span class="r num">${r.counted}単位</span><span class="chev"></span></button></li>`; };
  openSheet(group.name, `<p>合わせて${group.min}単位が必要です。</p><ul class="rows">${group.categoryIds.map(part).join('')}</ul>${ruleBody(group.ruleId)}`);
}

function categorySheet(id) {
  const group = (MODEL.groups ?? []).find(g => g.id === id);
  if (group) return groupSheet(group);
  const plan = doc.plan;
  const p = progress(world, plan);
  const r = p.rows.find(x => x.categoryId === id);
  const cat = catOf(id);
  const own = earnedByCategory(world, plan)[id];
  const mine = plan.results.filter(x => x.outcome === 'passed' && COURSES[x.courseId].categoryId === id).map(x => x.courseId);
  const next = Object.keys(plan.placements).filter(x => COURSES[x].categoryId === id && !passedTerm(x));
  const cause = mismatchCause(world, plan, id);
  const known = cause.kind === 'course' ? cause.courses.find(c => UNSURE_CATEGORY[c.courseId]?.between.includes(c.from) && UNSURE_CATEGORY[c.courseId].between.includes(c.to)) : null;
  const manual = plan.manual.filter(m => m.categoryId === id && !m.posted);
  const over = r.earned + r.manual + r.planned - r.counted;
  const list = ids => mergePairs(ids).map(m => `${m.label}（${creditsOf(m.ids)}）`).join('、') || 'なし';
  openSheet(cat.name, `
    ${cause.kind === 'none' ? '' : `<div><h3>公式は${plan.official.credits[id]}単位、アプリの計算は${own}単位です</h3>${causeHtml(cause, known)}</div>`}
    <dl class="kv"><dt>必要</dt><dd>${cat.min}単位以上${cat.max ? `（${cat.max}単位まで卒業単位に数える）` : ''}</dd>
      <dt>修得済み</dt><dd>${r.earned}単位${r.manual ? `と、手入力${r.manual}単位` : ''}</dd><dt>計画</dt><dd>${r.planned}単位</dd>
      ${over > 0 ? `<dt>数えない分</dt><dd>上限を超える${over}単位は、卒業単位に入りません</dd>` : ''}</dl>
    <div><h3>修得済みの科目</h3><p>${list(mine)}</p>${manual.map(m => `<p>手入力：${h(m.name)}（${m.credits}）</p>`).join('')}</div>
    <div><h3>これから取る科目</h3><p>${list(next)}</p></div>${ruleBody(cat.ruleId)}`);
}

function causeHtml(cause, known) {
  if (cause.kind === 'manual') return `<p>手で入れた「${h(cause.manual.name)}」の${cause.manual.credits}単位が、公式の単位に入ったとみると、差の説明がつきます。</p><div class="acts">${btn('公式に入ったことにする', 'posted', cause.manual.id, 'pri')}${goBtn('公式の単位を確かめる', 'settings/official')}</div>`;
  if (cause.kind === 'unknown') return `<p>1科目の数え方の違いでは説明できません。成績の取り込み漏れや、公式の単位の入れ間違いがないか確かめてください。</p><div class="acts">${goBtn('公式の単位を確かめる', 'settings/official', 'pri')}</div>`;
  const c = known ?? cause.courses[0];
  const where = `アプリは「${catName(c.from)}」、大学は「${catName(c.to)}」に数えていると`;
  return known
    ? `<p>${names([c.courseId])}を、${where}、差の説明がつきます。この科目は、便覧の配当表（p.${UNSURE_CATEGORY[c.courseId].page}）で両方の区分に載っています。</p><div class="acts">${btn('教務への質問文を作る', 'askMismatch', c.courseId, 'pri')}${goBtn('公式の単位を確かめる', 'settings/official')}</div>`
    : `<p>次のどれか1科目を、${where}、差の説明がつきます。${cause.courses.slice(0, 6).map(x => courseName(x.courseId)).join('、')}。</p><div class="acts">${goBtn('公式の単位を確かめる', 'settings/official', 'pri')}</div>`;
}

const isChecked = id => doc.checked.includes(id);
const uncheckedRules = () => Object.keys(RULES).filter(id => !isChecked(id));
const confidenceText = c => c >= 0.9 ? '確か' : c >= 0.7 ? 'ほぼ確か' : '不確か';
function ruleBody(id) {
  const r = RULES[id];
  return `<div><h3>${r.source === 'guide' ? '大学の案内' : '便覧の記述'}</h3><p class="quote">${r.text}</p><p class="sub">${sourceLink(r)}　読み取り：${confidenceText(r.confidence)}（${r.confidence.toFixed(2)}）　${isChecked(id) ? 'あなたが照合済み' : r.approved ? '人が照合済み' : 'まだ照合していません'}</p>
    ${DEMO ? `<p><a href="#feedback/${id}">読み取りの誤りを報告する</a></p>` : ''}</div>`;
}
function ruleSheet(id) {
  const r = RULES[id];
  const given = doc.asked[id];
  const choice = (key, label) => `<li><button class="row" data-act="answerRule" data-arg="${id},${key}"><span class="t">${label}</span>${(given ?? '') === key ? '<span class="r">✓ 今の状態</span>' : ''}</button></li>`;
  openSheet(r.title, r.question
    ? `<p>${given === 'same' || given === 'other' ? `教務の回答：${r.answers[given]}` : r.value}</p><div><h3>教務の回答を入れる</h3><ul class="rows">${choice('same', r.answers.same)}${choice('other', r.answers.other)}${choice('waiting', '質問して、回答を待っている')}${choice('', 'まだ聞いていない')}</ul></div>${ruleBody(id)}`
    : `<p>${r.value}</p>${ruleBody(id)}`);
  if (!DEMO) sheet.querySelector('.sheet').insertAdjacentHTML('beforeend', `<div class="acts">${isChecked(id) ? btn('照合を取り消す', 'uncheck', id) : btn('便覧と同じだった', 'check', id, 'pri')}${goBtn('違っていた', `feedback/${id}`)}</div>`);
}

/* ---------- 履修計画 ---------- */

const PLAN_TABS = [['plan', '計画を見る・直す'], ['plan/compare', '別の案と比べる'], ['plan/if', 'もしも']];

function planPage(tab) {
  const current = tab ? `plan/${tab}` : 'plan';
  const a = assess(world, doc.plan);
  const v = verdict(a, doc.plan);
  return answer({ q: 'この計画で大丈夫？', ...v, acts: tab ? '' : isBlocked(a) ? goBtn('合わない区分を見る', 'progress', 'pri') : ['short', 'issues'].includes(a.verdict) ? btn('直した案を見る', 'repair', '', 'pri') : v.act ?? '' })
    + tabs(PLAN_TABS, current)
    + (tab && isBlocked(a) ? section('試算を止めています', blockedNote) : tab === 'compare' ? compareView() : tab === 'if' ? ifView(a) : planView(a));
}

function planView(a) {
  const terms = planTerms(doc.plan);
  const bad = id => a.issues.some(i => i.courseId === id || i.courseIds?.includes(id));
  if (!HOURS_FROM_SYLLABUS) return termList(a, terms, bad);
  const column = t => {
    const ids = Object.keys(doc.plan.placements).filter(id => doc.plan.placements[id] === t).sort((x, y) => isMandatory(y) - isMandatory(x) || COURSES[y].credits - COURSES[x].credits);
    return `<div><h3>${termName(t)}<span class="num">${termCredits(world, doc.plan, t)}単位</span></h3><ul class="rows">
      ${ids.map(id => `<li><button class="row" data-act="course" data-arg="${id}"><span class="t">${courseName(id)}${bad(id) ? ' <span class="flag">!</span>' : ''}</span><span class="r sub num">${COURSES[id].credits}</span></button></li>`).join('')}
      <li><button class="row sub" data-act="pick" data-arg="${t}">＋ 科目を足す</button></li></ul></div>`;
  };
  return loadSection(terms) + section('学期ごとの科目', `<div class="board">${terms.map(column).join('')}</div>`, '科目を押すと、別の学期へ移したり、外したりできます。');
}

/** 学期を1行ずつ並べ、押すと科目が開く。シラバスがなく勉強時間を見積もれないので、単位とコマ数で忙しさを示す */
function termList(a, terms, bad) {
  const plan = doc.plan;
  const load = terms.map(t => ({ t, credits: termCredits(world, plan, t), slots: weeklySlots(t), cap: plan.capOverride[t] ?? MODEL.cap }));
  const top = Math.max(...load.map(x => Math.max(x.credits, x.cap)));
  const busiest = load.reduce((x, y) => y.slots > x.slots ? y : x);
  const item = ({ t, credits, slots, cap }) => {
    const ids = coursesIn(t).sort((x, y) => isMandatory(y) - isMandatory(x) || COURSES[y].credits - COURSES[x].credits);
    const groups = mergePairs(ids);
    const wrong = ids.some(bad) || a.issues.some(i => i.term === t);
    return `<details class="term" ${wrong ? 'open' : ''}><summary><span><b>${termGrade(t)}</b><small>${termName(t)}</small></span>
        <span class="track" aria-hidden="true"><i class="${credits > cap ? 'over' : ''}" style="width:${credits / top * 100}%"></i><u style="left:${cap / top * 100}%"></u></span>
        <span class="r num">${credits}単位<small>${slots ? `週${slots}コマ` : '研究が中心'}</small></span>${wrong ? '<span class="flag">!</span>' : ''}</summary>
      <ul class="rows">${groups.map(m => `<li><button class="row" data-act="course" data-arg="${m.ids.join(',')}"><span class="t">${m.label}${m.ids.some(bad) ? ' <span class="flag">!</span>' : ''}</span>${m.ids.some(isMandatory) ? '<span class="sub">必修</span>' : ''}<span class="r sub num">${creditsOf(m.ids)}</span></button></li>`).join('')}
      <li><button class="row sub" data-act="pick" data-arg="${t}">＋ 科目を足す</button></li></ul></details>`;
  };
  return section(busiest.slots ? `授業が一番多いのは${termGrade(busiest.t)}で、週${busiest.slots}コマです` : '学期ごとの科目', `<div class="terms">${load.map(item).join('')}</div>
      <p class="key"><span><i style="background:#2a78d6"></i>登録する単位</span><span><i class="m"></i>1学期の上限（${MODEL.cap}単位）</span></p>`, '学期を押すと科目が開きます。科目を押すと、別の学期へ移したり、外したりできます。');
}

/** 学期の負担。過去の自分の範囲と比べるブレットグラフ（帯と線の意味は凡例に書く） */
function loadSection(terms) {
  const plan = doc.plan;
  const past = pastHoursRange(world, plan);
  const rows = terms.map(t => {
    const ids = Object.keys(plan.placements).filter(id => plan.placements[id] === t);
    const heavy = ids.map(id => ({ id, h: courseHours(world, plan, id) })).sort((x, y) => y.h - x.h).slice(0, 2);
    return { t, value: termHours(world, plan, t), heavy };
  });
  const top = Math.max(5, Math.ceil(Math.max(past?.max ?? 0, ...rows.map(r => r.value)) / 5) * 5);
  const x = v => `${v / top * 100}%`;
  const over = past ? rows.filter(r => r.value > past.max + 0.5) : [];
  const say = r => {
    if (!past) return '';
    if (r.value > past.max + 0.5) return `<span class="flag">! これまでより週${hours(r.value - past.max)}多い</span>`;
    return r.value < past.min ? 'これまでより少ない' : 'これまでと同じくらい';
  };
  const title = !past ? '授業外の学習時間' : over.length ? `${over.map(r => termName(r.t)).join('と')}は、これまでで一番忙しくなります` : 'どの学期も、これまでにこなした忙しさの範囲です';
  const { factor, count } = calibration(world, plan);
  const basis = count >= 3 ? `あなたが記録した${count}科目の実際の時間に合わせて、シラバスからの推定を${factor.toFixed(2)}倍にしています。` : 'シラバスからの推定です。受講した科目の時間を3つ以上記録すると、あなたに合わせて補正します。';
  const body = `<div class="load">${rows.map(r => `<div><b>${termName(r.t)}</b></div>
      <div class="track" role="img" aria-label="${termName(r.t)}は週${hours(r.value)}">${past ? `<span class="band" style="left:${x(past.min)};width:${x(past.max - past.min)}"></span>` : ''}<span class="val ${over.includes(r) ? 'over' : ''}" style="width:${x(r.value)}"></span>${past ? `<span class="max" style="left:${x(past.max)}"></span>` : ''}</div>
      <div class="say"><b class="num">週${hours(r.value)}</b>　${say(r)}<div class="sub">${r.heavy.map(c => `${courseName(c.id)} ${hours(c.h)}`).join('、')}</div></div>`).join('')}
      <div class="pad"></div><div class="axis num">${[0, top / 2, top].map(v => `<span style="left:${x(v)}">${v}${v === top ? '時間/週' : ''}</span>`).join('')}</div><div class="pad"></div></div>
      ${past ? `<p class="key"><span><i></i>これまでの学期の範囲（週${hours(past.min)}〜${hours(past.max)}）</span><span><i class="m"></i>これまでで一番忙しかった学期</span></p>` : ''}`;
  return section(title, body, `授業の外で勉強する時間の見込み。${basis}`);
}

function compareView() {
  const plan = doc.plan;
  const lock = view.lockCurrent;
  const terms = planTerms(plan);
  const customKey = JSON.stringify(view.custom);
  const presets = [...PLAN_PRESETS.filter(p => HOURS_FROM_SYLLABUS || doc.stars.length || p.id !== 'interest').map(p => HOURS_FROM_SYLLABUS || p.id !== 'interest' ? p : { ...p, name: '気になる科目を優先' }), ...(view.useCustom ? [{ id: 'custom', name: '自分の重みで', weights: view.custom, key: customKey }] : [])];
  const list = presets.map(p => ({ ...p, plan: later(`plan:${p.id}:${p.key ?? ''}:${lock}`, () => buildPlan(world, plan, p.weights, lock, !HOURS_FROM_SYLLABUS)) }));
  const starred = placements => doc.stars.filter(id => placements[id] || passedTerm(id)).length;
  const [interestHead, busyHead] = HOURS_FROM_SYLLABUS ? ['関心との一致', '一番忙しい学期'] : ['気になる科目', '一番多い学期'];
  const heaviest = m => Object.entries(m.credits).reduce((x, y) => y[1] > x[1] ? y : x);
  const showInterest = HOURS_FROM_SYLLABUS || doc.stars.length > 0;
  const long = terms.length > 4;
  const daysText = m => { const d = terms.map(t => m.days[t] ?? 0); return long ? `平均${(d.reduce((x, y) => x + y, 0) / d.length).toFixed(1)}日` : `${d.join('・')}日`; };
  const cells = (m, placements) => `${showInterest ? `<td class="r num" data-l="${interestHead}">${HOURS_FROM_SYLLABUS ? `${Math.round(m.interest * 100)}%` : `${starred(placements)} / ${doc.stars.length}`}</td>` : ''}<td class="r num" data-l="${busyHead}">${!HOURS_FROM_SYLLABUS ? `${heaviest(m)[1]}単位<div class="sub">${termName(heaviest(m)[0])}</div>` : m.peak ? `週${hours(m.peak.hours)}<div class="sub">${termName(m.peak.term)}</div>` : ''}</td><td class="r num" data-l="週の通学日">${daysText(m)}</td>`;
  const pick = (id, name, note) => `<td><label class="pick"><input type="radio" name="cmp" data-change="compare" value="${id}" ${view.compareId === id || (!view.compareId && id === '') ? 'checked' : ''}><span><b>${name}</b><div class="sub">${note}</div></span></label></td>`;
  const chosen = list.find(p => p.id === view.compareId);
  const now = `<tr class="${chosen ? '' : 'on'}">${pick('', '今の計画', planWorks(world, plan) ? '要件を満たす' : '<span class="flag">! 直すところがあります</span>')}${cells(planMetrics(world, plan), plan.placements)}</tr>`;
  const others = list.map(p => !p.plan ? `<tr>${pick(p.id, p.name, '計算しています…')}${showInterest ? '<td></td>' : ''}<td></td><td></td></tr>`
    : `<tr class="${chosen === p ? 'on' : ''}">${pick(p.id, p.name, !p.plan.feasible ? '<span class="flag">! 要件を満たす案がありません</span>' : diffCount(p.plan.diff) ? `今と${diffCount(p.plan.diff)}科目違う` : '今の計画と同じ')}${cells(p.plan.metrics, p.plan.placements)}</tr>`).join('');
  return section('重視することを変えて比べる', `<table class="cmp"><thead><tr><th>案</th>${showInterest ? `<th class="r">${interestHead}</th>` : ''}<th class="r">${busyHead}</th><th class="r">週の通学日</th></tr></thead><tbody>${now}${others}</tbody></table>
      <p class="sub" style="margin-top:8px">${long ? '' : `通学日は${terms.map(termName).join('・')}の順です。`}最適とは限りませんが、どの案も卒業要件と時間割の重なりを確かめています。${HOURS_FROM_SYLLABUS ? '' : '必修は、今の学期から動かしません。'}${HOURS_FROM_SYLLABUS || doc.stars.length ? '' : '<a href="#courses">科目</a>に「気になる」の印を付けると、その科目を優先した案も作れます。'}</p>
      <p style="margin-top:12px"><label><input type="checkbox" data-change="lock" ${lock ? 'checked' : ''}> ${thisTerm()}の科目は変えない</label></p>`)
    + (chosen?.plan ? section(chosen.plan.feasible ? `「${chosen.name}」に変えると` : `「${chosen.name}」は、要件を満たせません`, `${chosen.plan.feasible ? diffHtml(chosen.plan.diff) : `<p>${lock ? `「${thisTerm()}の科目は変えない」を外すと、見つかることがあります。` : '科目を足すか、学期を延ばす必要があります。'}</p>`}
        ${chosen.plan.feasible && diffCount(chosen.plan.diff) ? `<div class="acts">${btn('この案に切り替える', 'adoptCompare', chosen.id, 'pri')}</div>` : ''}`) : '')
    + `<section class="sec"><details ${view.useCustom ? 'open' : ''}><summary>重視する度合いを自分で決める</summary><div class="form" style="margin-top:12px">
        ${[['interest', '関心のある科目を増やす'], ['balance', '忙しい学期をつくらない'], ['days', '通学日を減らす']].map(([k, label]) => `<label class="field"><span>${label}</span><input type="range" min="0" max="10" value="${view.custom[k]}" id="w-${k}"></label>`).join('')}
        <div>${btn('この重みで案を作る', 'custom')}</div></div></details></section>`;
}

function ifView(a) {
  const drops = dropResults();
  const unavailable = dropsUnavailable(a, drops);
  const order = r => r ? ['impossible', 'delay', 'early', 'replan', 'none'].indexOf(r.kind) : 9;
  drops.sort((x, y) => order(x.result) - order(y.result));
  const serious = drops.filter(d => d.result && isSerious(d.result)).length;
  const dropRow = ({ id, result: r }) => `<li><button class="row" data-act="drop" data-arg="${id}" ${r ? '' : 'disabled'}><span class="t">${courseName(id)}<small>${r ? dropText(r) : '計算しています…'}</small></span>${r && isSerious(r) ? '<span class="flag bad">! 延びる</span>' : ''}<span class="chev"></span></button></li>`;
  const dropTitle = unavailable || drops.some(d => !d.result) ? `${thisTerm()}の科目を落としたら` : serious ? `${thisTerm()}の${serious}科目は、落とすと卒業が延びます` : `${thisTerm()}のどの科目を1つ落としても、卒業は延びません`;
  /** 科目が多いときは、卒業が延びるものだけを並べ、残りは畳む */
  const folded = () => {
    const kinds = [['組み替えれば、卒業の時期は変わらない', d => d.result && !isSerious(d.result) && d.result.kind !== 'none'], ['計画を変えなくても間に合う', d => d.result?.kind === 'none']];
    const bad = drops.filter(d => d.result && isSerious(d.result));
    return `${drops.some(d => !d.result) ? '<p class="sub">計算しています…</p>' : ''}${bad.length ? `<ul class="rows">${bad.map(dropRow).join('')}</ul>` : ''}${kinds.map(([label, test]) => [label, drops.filter(test)]).filter(([, list]) => list.length).map(([label, list]) => `<details class="fold"><summary>${label}（${list.length}科目）</summary><ul class="rows">${list.map(dropRow).join('')}</ul></details>`).join('')}`;
  };
  return section(dropTitle, unavailable ?? (drops.length > 12 ? folded() : `<ul class="rows">${drops.map(dropRow).join('')}</ul>`),
    unavailable ? '' : `1科目だけ落とした場合の試算です。押すと、組み替える科目が見られます。${a.issues.length ? '今ある重なりは、直したものとして試算しました。' : ''}`)
    + (CERTIFICATIONS.length ? section('資格課程を足したら', `<ul class="rows">${CERTIFICATIONS.map(c => `<li><button class="row" data-act="cert" data-arg="${c.id}"><span class="t">${c.name}<small>${c.courseIds.length}科目。卒業単位と履修上限には数えません</small></span><span class="chev"></span></button></li>`).join('')}</ul>`) : '')
    + section('休学や留学をしたら（参考）', `<div class="form"><label class="field"><span>大学に通わない期間</span><select id="away">${awayOptions().map(o => `<option value="${o.terms.join(',')}">${o.label}</option>`).join('')}</select></label><div>${btn('試算する', 'away')}</div></div>`, '学期をずらした場合の試算だけをします。認められるかどうかと、留学先の単位の扱いは、教務学生係に確認してください。');
}
function awayOptions() {
  const [, a, b, ...rest] = planTerms(doc.plan);
  const next = b ?? rest[0];
  return [a && { label: `${termName(a)}の半年`, terms: [a] }, a && next && { label: `${termName(a)}から1年`, terms: [a, next] }, next && { label: `${termName(next)}の半年`, terms: [next] }].filter(Boolean);
}

const renameText = id => `${EQUIVALENTS[id].fromYear}年度からは、「${courseName(id)}」の代わりに「${EQUIVALENTS[id].name}」を履修します（便覧 p.${EQUIVALENTS[id].page}）。`;

function scenarioSheet(title, r, note = '', adopt = null) {
  if (r.kind === 'impossible') return openSheet(title, `<p>条件を満たす計画が見つかりませんでした。教務学生係に相談してください。</p>${note}`);
  const peak = r.state && planMetrics(world, r.state).peak;
  const when = {
    none: () => `卒業は${gradDate(r.graduation)}のままです。`, replan: () => `卒業は${gradDate(r.graduation)}のままです。`,
    delay: () => `卒業は${gradDate(r.before)}から${gradDate(r.graduation)}に延びます。`, early: () => `卒業は${gradDate(r.before)}から${gradDate(r.graduation)}に早まります。`,
    reach: () => `この案なら、${gradDate(r.graduation)}に卒業できます。`,
  }[r.kind]();
  const pending = r.state && threat(r.state);
  const renamed = (r.renamed ?? []).map(renameText).join('');
  openSheet(title, `<div><p><b>${when}</b></p>${pending ? `<p>ただし、${threatText(pending)}</p>` : ''}</div>
    ${r.kind === 'none' ? '<p>残りの計画だけで、卒業の条件を満たします。</p>' : `<div><h3>計画の変更</h3>${diffHtml(r.diff)}</div>`}${renamed ? `<p>${renamed}</p>` : ''}
    ${peak && HOURS_FROM_SYLLABUS ? `<p class="sub">一番忙しい学期は${termName(peak.term)}で、週${hours(peak.hours)}になります。</p>` : ''}${note}
    ${adopt ? `<div class="acts">${btn('この計画に切り替える', 'adoptSheet', '', 'pri')}</div>` : ''}`);
  sheetPlan = adopt;
}

/* ---------- 時間割 ---------- */

function timetablePage(arg) {
  const plan = doc.plan;
  const terms = planTerms(plan);
  const term = terms.includes(arg) ? arg : plan.currentTerm;
  const now = term === plan.currentTerm;
  const issues = planIssues(world, plan).filter(i => i.term === term);
  const clash = issues.find(i => i.kind === 'conflict');
  const ids = Object.keys(plan.placements).filter(id => plan.placements[id] === term);
  const q = now ? `${termName(term)}、このまま登録できる？` : `${termName(term)}は、この時間割で大丈夫？`;
  let top;
  if (clash) {
    const options = conflictOptions(world, plan, clash);
    const blocked = reconcile(world, plan).length > 0;
    const say = o => blocked ? '公式の単位と合わないので、卒業への影響は判定できません' : o.works && o.issuesLeft === 0 ? `卒業の条件は${o.surplus ? `${o.surplus}単位の余裕で` : 'ちょうど'}満たします` : o.works ? `ほかに直すところが${o.issuesLeft}件残ります` : `${o.missingMandatory.length ? '必修が' : '単位が'}足りなくなります`;
    top = answer({ q, tone: 'bad', title: `${DAYS[clash.day]}曜${clash.period}限${clash.quarters.length === 1 ? `（${quarterText(term.slice(-1), clash.quarters[0])}）` : ''}で、${clash.courseIds.length}科目が重なっています`, body: `${now ? deadlineText(term) : ''}どれを残しますか。` })
      + `<ul class="rows" style="margin-top:16px">${options.map((o, n) => `<li><div class="row"><span class="t"><b>${courseName(o.keepId)}を残す</b><small>${o.dropped.map(courseName).join('、')}を外します。${say(o)}</small></span>${btn('こちらを残す', 'keep', JSON.stringify([term, clash.day, clash.period, clash.quarters[0], o.keepId]), n === 0 ? 'pri' : '')}</div></li>`).join('')}</ul>`;
  } else if (issues.length) top = answer({ q, tone: 'bad', title: ['cap', 'capYear'].includes(issues[0].kind) ? `${issues[0].kind === 'cap' ? '' : '1年の'}履修上限を${issues[0].credits - issues[0].cap}単位超えています` : issueText(issues[0]), body: ['cap', 'capYear'].includes(issues[0].kind) ? '科目を外すか、別の学期へ移してください。上限を超える許可を受けている場合は、「データと設定」で入力できます。' : issues.slice(1).map(issueText).join('。') });
  else if (!ids.length) top = answer({ q, tone: 'info', title: 'この学期の科目は、まだありません', body: '空いているマスを押すと、その時間の科目を選べます。' });
  else top = answer({ q, tone: 'ok', title: now && isScheduled(term) ? '登録できます' : '重なりも上限超えもありません', body: isScheduled(term) ? `${now ? deadlineText(term) : ''}登録そのものは、大学のシステムで行ってください。` : `曜限は${SCHEDULE.year}年度と同じと仮定しています。時間割が発表されたら、見比べてください。` });

  const half = term.slice(-1);
  const byQuarter = ids.some(id => COURSES[id].slots.some(s => s.q));
  const quarter = byQuarter ? view.quarter : null;
  const at = (day, period) => ids.filter(id => COURSES[id].slots.some(s => s.day === day && s.period === period && (!s.q || !quarter || s.q === quarter)));
  const cell = (day, period) => {
    const list = at(day, period);
    if (!list.length) return `<button class="cell" data-act="pickSlot" data-arg="${term},${day},${period}${quarter ? `,${quarter}` : ''}" aria-label="${DAYS[day]}曜${period}限に科目を足す">＋</button>`;
    return `<div class="cell ${list.length > 1 ? 'clash' : ''}">${list.map(id => `<button class="crs" data-act="course" data-arg="${id}">${isMandatory(id) ? '<b>必修</b>' : ''}${shortName(id)}</button>`).join('')}</div>`;
  };
  const loose = ids.filter(id => !COURSES[id].slots.length);
  const lottery = ids.filter(id => COURSES[id].lottery);
  const dates = now ? upcomingDates(world, plan, todayIso()) : [];
  const switcher = !byQuarter ? '' : `<div class="seg" role="group" aria-label="クォーター">${[1, 2].map(n => `<button data-act="quarter" data-arg="${n}" aria-pressed="${n === quarter}">${quarterText(half, n)}${issues.some(i => i.kind === 'conflict' && i.quarters.length === 1 && i.quarters[0] === n) ? ' <span class="flag">!</span>' : ''}</button>`).join('')}</div>`;
  const cap = h(plan.capOverride[term] ?? MODEL.cap);
  return top + (terms.length > 1 ? tabs(terms.map(t => [`timetable/${t}`, termName(t)]), `timetable/${term}`) : '')
    + section(`${termCredits(world, plan, term)}単位、週${termDays(world, plan, term)}日の通学`, `${switcher}<div class="grid"><span></span>${DAYS.map(d => `<span class="h">${d}</span>`).join('')}${[1, 2, 3, 4, 5].map(p => `<span class="h num">${p}</span>${DAYS.map((_, d) => cell(d, p)).join('')}`).join('')}</div>
        ${loose.length ? `<p style="margin-top:12px">時間割のない科目：${loose.map(id => `<button class="link" data-act="course" data-arg="${id}">${courseName(id)}${COURSES[id].intensive ? `（${COURSES[id].intensive}）` : ''}</button>`).join('、')}</p>` : ''}`,
      `履修上限は${cap}単位。空いているマスを押すと、その時間の科目を選べます。`, `<button class="link" data-act="pick" data-arg="${term}">科目を探して足す</button>`)
    + applySection(term, ids)
    + lottery.map(id => {
      const backs = lotteryFallbacks(world, plan, id).slice(0, 3);
      const safe = planWorks(world, removeCourse(plan, id)) && !reconcile(world, plan).length;
      return section(`${names([id])}の抽選に外れたら`, safe ? '<p>代わりを入れなくても、卒業の条件は満たします。</p>' : backs.length ? `<ul class="rows">${backs.map((b, n) => `<li><button class="row" data-act="swap" data-arg="${id},${b.courseId}"><span class="t">${courseName(b.courseId)}${n === 0 ? 'に入れ替える' : 'でも代えられます'}<small>${slotText(COURSES[b.courseId])}。${b.verdict === 'meets' || b.verdict === 'complete' ? '卒業の条件は満たします' : b.verdict === 'issues' ? '時間割は、ほかに直すところが残ります' : b.verdict === 'mismatch' ? '公式の単位との不一致は残ります' : '単位が足りなくなります'}</small></span><span class="chev"></span></button></li>`).join('')}</ul>` : '<p>同じ条件で代わりになる科目がありません。早めに教務学生係に相談してください。</p>', COURSES[id].quota ? `定員は${COURSES[id].quota}人です。` : '');
    }).join('')
    + (dates.length ? section(`締切と試験が${dates.length}件`, `<ul class="rows">${dates.slice(0, 5).map(d => `<li><div class="row"><span class="k num" style="min-width:8em">${dateText(d.date)}</span><span class="t">${courseName(d.courseId)}<small>${d.title}</small></span></div></li>`).join('')}</ul>${dates.length > 5 ? `<p class="sub" style="margin-top:8px">ほかに${dates.length - 5}件。カレンダーには全部入ります。</p>` : ''}`, '', '<button class="link" data-act="ical">カレンダー用のファイルを保存</button>') : '')
    + (now && isRunning() ? section('この学期が終わったら', `<p>成績が出たら結果を入れて、次の学期に進みます。</p><div class="acts">${btn('結果を入れる', 'closeTerm', '', termOf(todayIso()) > term && !issues.length ? 'pri' : '')}</div>`) : '');
}

/** 科目ごとの申し込み方。大学が登録してくれるかどうかは、教務の回答があればそれに従う */
function wayOf(c) {
  const way = APPLY_WAYS[c.apply];
  if (!way) return 'self';
  return way.retake && isRetake(doc.plan) && doc.asked['R-retake'] !== 'other' ? c.retakeWay ?? way.retake : c.apply;
}
function applySection(term, ids) {
  if (!Object.keys(APPLY_WAYS).length || !ids.length) return '';
  const schedule = scheduleOf(term);
  const when = { lottery: schedule.lottery, lottery2: schedule.lottery2, self: schedule.register };
  const ways = ['lottery', 'form', 'self', 'lottery2', 'auto'].map(key => ({ key, ids: ids.filter(id => COURSES[id].categoryId !== 'sel1' && wayOf(COURSES[id]) === key) })).filter(w => w.ids.length);
  if (!ways.length) return '';
  const row = w => `<li><details><summary class="row"><span class="t">${APPLY_WAYS[w.key].name}<small>${when[w.key] ? `${isScheduled(term) ? '' : `${SCHEDULE.year}年度は`}${spanText(when[w.key])}` : APPLY_WAYS[w.key].note}</small></span><span class="r num">${w.ids.length}科目</span></summary>
      <div class="detail">${when[w.key] ? `<p>${APPLY_WAYS[w.key].note}</p>` : ''}<p>${mergePairs(w.ids).map(m => m.label).join('、')}</p></div></details></li>`;
  const lottery = ways.find(w => w.key === 'lottery');
  return section(lottery ? `${lottery.ids.length}科目は、${term.endsWith('a') ? '学期が始まる前の3月' : '9月'}に抽選があります` : '申し込み方', `<ul class="rows">${ways.map(row).join('')}</ul>`, `申し込み方ごとの科目です。${isScheduled(term) ? '' : '日程は年度で変わるので、大学の案内で確かめてください。'}`);
}

/* ---------- 科目 ---------- */

/** arg は科目ID。「基礎1・2」のように続く科目は、コンマでつないで一緒に動かす */
function courseSheet(arg) {
  const ids = arg.split(',');
  const [id] = ids;
  const c = COURSES[id];
  const plan = doc.plan;
  const term = plan.placements[id];
  const others = planTerms(plan).filter(t => t !== term && ids.every(x => COURSES[x].halves.includes(t.slice(-1))));
  const move = t => {
    const added = newIssuesIfPlaced(world, plan, ids, t);
    return { bad: added.length > 0, html: `<li><button class="row" data-act="place" data-arg="${arg},${t}"><span class="t">${term ? `${termName(t)}へ移す` : `${termName(t)}に入れる`}${added.length ? `<small>${added.slice(0, 2).map(issueText).join('。')}</small>` : ''}</span>${added.length ? '<span class="flag">! 問題が増える</span>' : ''}</button></li>` };
  };
  const moves = others.map(move);
  const fine = moves.filter(m => !m.bad), poor = moves.filter(m => m.bad);
  openSheet(mergePairs(ids)[0].label, `<dl class="kv"><dt>区分</dt><dd>${catName(c.categoryId)}、${creditsOf(ids)}単位${isMandatory(id) ? `（${ids.length > 1 ? '必修' : mandatoryText(id)}）` : ''}</dd><dt>時間</dt><dd>${ids.map(x => slotText(COURSES[x])).join('<br>')}</dd>${HOURS_FROM_SYLLABUS ? `<dt>授業外</dt><dd>週${hours(courseHours(world, plan, id))}の見込み</dd>` : ''}</dl>
    ${fine.length ? `<ul class="rows">${fine.map(m => m.html).join('')}</ul>` : ''}${poor.length ? fine.length ? `<details><summary>問題が増える学期（${poor.length}）</summary><ul class="rows" style="margin-top:8px">${poor.map(m => m.html).join('')}</ul></details>` : `<ul class="rows">${poor.map(m => m.html).join('')}</ul>` : ''}
    ${moves.length ? '' : c.notOpen ? `<p>${c.notOpen}</p>` : term ? '<p class="sub">今の計画の範囲では、ほかに開講する学期がありません。</p>' : ''}
    <div class="acts">${ids.map(x => goBtn(ids.length > 1 ? `${shortName(x)}を見る` : '科目を詳しく見る', `course/${x}`)).join('')}${term ? btn('計画から外す', 'remove', arg, 'bad') : ''}</div>`);
}

function pickSheet(term, slot = null) {
  const plan = doc.plan;
  const target = term || planTerms(plan).at(-1);
  const free = Object.values(COURSES).filter(c => !c.past && c.categoryId !== null && !plan.placements[c.id] && !passedTerm(c.id) && c.halves.includes(target.slice(-1)) && (!slot || c.slots.some(s => s.day === slot.day && s.period === slot.period && (!slot.q || !s.q || s.q === slot.q))));
  const p = progress(world, plan);
  const lacking = new Set(p.rows.filter(r => r.short > 0).map(r => r.categoryId));
  const list = free.map(c => ({ c, added: newIssuesIfPlaced(world, plan, c.id, target) }))
    .sort((a, b) => a.added.length - b.added.length || lacking.has(b.c.categoryId) - lacking.has(a.c.categoryId) || world.courses[b.c.id].interest - world.courses[a.c.id].interest || (a.c.year ?? 1) - (b.c.year ?? 1));
  const row = ({ c, added }) => `<li><button class="row" data-act="place" data-arg="${c.id},${target}"><span class="t">${c.name}<small>${catName(c.categoryId)}・${c.credits}単位・${slotText(c)}${HOURS_FROM_SYLLABUS ? `・関心${Math.round(c.interest * 100)}%` : doc.stars.includes(c.id) ? '・★気になる' : ''}${added.length ? `<br>${added.map(issueText).join('。')}` : ''}</small></span>${added.length ? '<span class="flag">!</span>' : lacking.has(c.categoryId) ? '<span class="sub">不足を補う</span>' : ''}</button></li>`;
  openSheet(slot ? `${termName(target)} ${DAYS[slot.day]}曜${slot.period}限${slot.q ? `（${quarterText(target.slice(-1), slot.q)}）` : ''}に足す` : `${termName(target)}に足す`, list.length ? `<ul class="rows">${list.map(row).join('')}</ul>` : '<p>この時間に足せる科目は、登録されていません。</p>');
}

function coursesPage(tab) {
  const f = view.filter;
  const past = tab === 'past';
  const list = Object.values(COURSES).filter(c => c.categoryId !== null && (past ? passedTerm(c.id) : !passedTerm(c.id) && !c.past))
    .filter(c => (!f.q || c.name.includes(f.q) || teacherOf(c).includes(f.q)) && (!f.cat || c.categoryId === f.cat))
    .sort((a, b) => past ? passedTerm(b.id).localeCompare(passedTerm(a.id)) : f.sort === 'hours' ? a.hours - b.hours : f.sort === 'year' ? (a.year ?? 1) - (b.year ?? 1) : world.courses[b.id].interest - world.courses[a.id].interest);
  const recorded = Object.keys(doc.plan.reflections).length;
  const small = c => past ? `${termName(passedTerm(c.id))}・${catName(c.categoryId)}・${c.credits}単位` : `${catName(c.categoryId)}・${c.credits}単位・${c.notOpen ? '今は開講なし' : HOURS_FROM_SYLLABUS ? `${halfText(c)} ${slotText(c)}・週${hours(courseHours(world, doc.plan, c.id))}` : `${c.year}年${halfText(c)} ${slotText(c)}`}`;
  const right = c => past ? (doc.plan.reflections[c.id] ? `週${hours(doc.plan.reflections[c.id].hours)}` : '<span class="sub">未記録</span>') : doc.plan.placements[c.id] ? `<span class="sub">${termName(doc.plan.placements[c.id])}に計画</span>` : HOURS_FROM_SYLLABUS ? `関心${Math.round(c.interest * 100)}%` : '';
  const orders = HOURS_FROM_SYLLABUS ? [['interest', '関心に近い順'], ['hours', '時間が短い順']] : [['year', '年次の順'], ['interest', '気になる科目を先に']];
  if (past && !HOURS_FROM_SYLLABUS) return answer({ q: 'もう取った科目は？', tone: 'info', title: `${list.length}科目を修得しています`, body: '学期が終わったら、時間割の画面で結果を入れます。', acts: btn('修得した科目を入れる', 'earlier') })
    + tabs([['courses', 'これから取れる'], ['courses/past', '修得済み']], 'courses/past') + `<ul class="rows" style="margin-top:12px">${list.map(c => rowLink(`course/${c.id}`, c.name, small(c))).join('')}</ul>`;
  return answer(past
    ? { q: '受けた授業は、どれくらい大変だった？', tone: 'info', title: `${recorded}科目の時間を記録しています`, body: '科目を開いて実際にかかった時間を記録すると、これからの忙しさの見込みがあなたに合います。' }
    : { q: 'どの科目を取る？', tone: 'info', title: `これから取れる科目は${list.length}件です`, body: !HOURS_FROM_SYLLABUS ? '科目を開いて「気になる」の印を付けると、その科目を優先した計画を作れます。' : f.sort === 'hours' ? '授業外の時間が短い順に並べています。' : 'ノートから読み取った関心に近い順に並べています。' })
    + tabs([['courses', 'これから取れる'], ['courses/past', '修得済み']], past ? 'courses/past' : 'courses')
    + `<div class="filters"><input type="search" id="f-q" data-input="q" value="${h(f.q)}" placeholder="科目名・教員名" aria-label="科目名か教員名で探す">
      <select data-change="cat" aria-label="区分"><option value="">すべての区分</option>${MODEL.categories.map(c => `<option value="${c.id}" ${f.cat === c.id ? 'selected' : ''}>${c.name}</option>`).join('')}</select>
      ${past ? '' : `<select data-change="sort" aria-label="並び順">${orders.map(([k, label]) => `<option value="${k}" ${f.sort === k ? 'selected' : ''}>${label}</option>`).join('')}</select>`}</div>
      ${!HOURS_FROM_SYLLABUS && !f.q && !f.cat ? `<ul class="rows">${MODEL.categories.map(cat => {
        const inside = list.filter(c => c.categoryId === cat.id);
        const planned = inside.filter(c => doc.plan.placements[c.id]).length;
        return inside.length ? `<li><button class="row" data-act="openCategory" data-arg="${cat.id}"><span class="t">${cat.name}<small>${inside.length}科目${!planned ? '' : planned === inside.length ? '。すべて計画に入っています' : `。${planned}科目は計画に入っています`}</small></span><span class="chev"></span></button></li>` : '';
      }).join('')}</ul>` : `<ul class="rows">${list.map(c => rowLink(`course/${c.id}`, `${doc.stars.includes(c.id) ? '★ ' : ''}${c.name}`, small(c), right(c))).join('') || '<li><p class="row">当てはまる科目がありません。</p></li>'}</ul>`}`;
}

function coursePage(id) {
  if (!Object.hasOwn(COURSES, id)) return notFound();
  const c = COURSES[id];
  const plan = doc.plan;
  const term = plan.placements[id];
  const done = passedTerm(id);
  const isNow = term === plan.currentTerm;
  const blocked = reconcile(world, plan).length > 0;
  const drop = isNow && !blocked && c.categoryId !== null ? later(`drop:${id}`, () => dropScenario(world, plan, id)) : null;
  const role = isMandatory(id) ? `${mandatoryText(id)}です` : c.categoryId === null ? '資格課程の科目です。卒業単位には数えません' : `${catName(c.categoryId)}の${c.credits}単位になります`;
  const top = done
    ? answer({ q: c.name, tone: 'ok', title: `${termName(done)}に修得しました`, body: `${role}。` })
    : answer({
      q: c.name, tone: drop && isSerious(drop) ? 'warn' : 'info',
      title: term ? `${termName(term)}に取る計画です` : c.notOpen ? '今は開講されていません' : 'まだ計画に入れていません',
      body: `${role}。${c.notOpen ?? ''}${drop ? `落とした場合：${dropText(drop)}。` : isNow && !blocked && c.categoryId !== null ? '落とした場合を計算しています…' : ''}${term && EQUIVALENTS[id] && Number(term.slice(0, 4)) >= EQUIVALENTS[id].fromYear ? renameText(id) : ''}`,
      acts: (c.notOpen ? '' : btn(term ? '学期を変える・外す' : '計画に入れる', 'course', id, term ? '' : 'pri')) + (HOURS_FROM_SYLLABUS || isMandatory(id) ? '' : `<button class="btn" data-act="star" data-arg="${id}" aria-pressed="${doc.stars.includes(id)}">${doc.stars.includes(id) ? '★ 気になる' : '☆ 気になる'}</button>`),
    });
  const r = plan.reflections[id];
  const { factor, count } = calibration(world, plan);
  const reflect = done && HOURS_FROM_SYLLABUS ? section(r ? `実際は週${hours(r.hours)}でした` : '実際にかかった時間を記録する', `<div class="form"><label class="field"><span>授業の外で勉強した時間（1週間あたり）</span><input type="number" id="r-hours" min="0" max="60" step="0.5" value="${r ? r.hours : ''}"></label>
      <label class="field"><span>ひとこと（任意）</span><input type="text" id="r-note" value="${h(r?.note)}"></label><div>${btn('記録する', 'reflect', id, 'pri')}</div></div>`, `シラバスからの推定は週${hours(c.hours)}でした。`) : '';
  if (c.past) return top + reflect;
  const grade = Object.entries(c.grading ?? {});
  return top + reflect + section('授業のこと', `<dl class="kv">${c.notOpen ? '' : `<dt>時間</dt><dd>${c.year ? `${c.year}年次から　` : ''}${halfText(c)}　${slotText(c)}</dd>`}${teacherOf(c) ? `<dt>担当</dt><dd>${c.teacherId ? `<a href="#teacher/${c.teacherId}">${teacherOf(c)}</a>` : teacherOf(c)}</dd>` : ''}
      ${Object.keys(APPLY_WAYS).length && !c.notOpen && c.categoryId !== 'sel1' ? `<dt>申し込み</dt><dd>${APPLY_WAYS[wayOf(c)].name}<div class="sub">${APPLY_WAYS[wayOf(c)].note}</div></dd>` : ''}
      ${c.options ? `<dt>選べる科目</dt><dd>${c.options}<div class="sub">${SCHEDULE.year}年度にこの時間で開かれたもの</div></dd>` : ''}
      ${c.code ? `<dt>時間割コード</dt><dd class="num">${c.code}<span class="sub">（${SCHEDULE.year}年度）</span></dd>` : ''}
      ${c.memo || c.corrected ? `<dt>注意</dt><dd>${c.memo ?? ''}${c.corrected ?? ''}</dd>` : ''}
      ${grade.length ? `<dt>評価</dt><dd>${grade.map(([k, v]) => `${k} ${v}%`).join('、')}</dd>` : ''}
      ${HOURS_FROM_SYLLABUS ? `<dt>授業外</dt><dd>週${hours(courseHours(world, plan, id))}の見込み<div class="sub">${count >= 3 && !r ? `推定の${hours(c.hours)}を、あなたの記録${count}科目に合わせて${factor.toFixed(2)}倍` : 'シラバスからの推定'}</div></dd>` : ''}
      ${c.prereqs?.length ? `<dt>先に必要</dt><dd>${c.prereqs.map(x => `${courseName(x)}${passedTerm(x) ? '（修得済み）' : '（まだ）'}`).join('、')}</dd>` : ''}
      ${c.lottery ? `<dt>抽選</dt><dd>あり${c.quota ? `（定員${c.quota}人）` : ''}</dd>` : ''}</dl>`, c.notOpen || HOURS_FROM_SYLLABUS ? '' : `${SCHEDULE.year}年度の時間割によります。評価の方法や課題の量は、シラバスで確かめてください。`)
    + (c.changes ? section(`去年から${c.changes.length}点変わりました`, `<ul class="rows">${c.changes.map(x => `<li><div class="row">${x}</div></li>`).join('')}</ul>`) : '')
    + (c.dates ? section('締切と試験', `<ul class="rows">${c.dates.map(([d, t]) => `<li><div class="row"><span class="k num" style="min-width:8em">${dateText(d)}</span><span class="t">${t}</span></div></li>`).join('')}</ul>`) : '')
    + (c.weeks ? section('授業の内容とノート', `<ul class="rows">${c.weeks.map((w, n) => `<li><div class="row"><span class="k num">第${n + 1}回</span><span class="t">${w}</span>${c.notes?.includes(n + 1) ? '<span class="sub">ノートあり</span>' : ''}</div></li>`).join('')}</ul>`) : '');
}

/* ---------- 教員 ---------- */

/** 便覧に載っている研究分野と教員。関心との近さは、ノートの取り込みができるまで計算しない */
function labsPage() {
  const planned = l => l.teaches.filter(id => doc.plan.placements[id] || passedTerm(id)).length;
  return answer({ q: `${thesisName}は、どこでやる？`, tone: 'info', title: `${MODEL.dept}には${LABS.length}つの研究分野があります`, body: '担当の授業を先に受けておくと、研究の内容と先生の教え方が分かります。' })
    + section('研究分野と、授業で会える科目', `<ul class="rows">${LABS.map(l => `<li><details><summary class="row"><span class="t"><b>${l.field}</b><small>${l.topic}</small></span><span class="r sub">授業${l.teaches.length}のうち${planned(l)}を計画</span></summary>
        <div class="detail"><p>${l.people}</p><ul class="rows">${l.teaches.map(id => rowLink(`course/${id}`, courseName(id), slotText(COURSES[id]), doc.plan.placements[id] ? `<span class="sub">${termName(doc.plan.placements[id])}</span>` : '')).join('')}</ul></div></details></li>`).join('')}</ul>`, `教員は${sourceText({ page: 121 })}、担当の授業は${SCHEDULE.year}年度の時間割によります。異動などで変わることがあります。`);
}

function teachersPage(tab) {
  if (LABS.length) return labsPage();
  const forClass = tab === 'class';
  const list = Object.entries(TEACHERS).sort(([, a], [, b]) => b.similarity - a.similarity);
  const top = list[0][1];
  const teaches = id => Object.values(COURSES).filter(c => c.teacherId === id);
  return answer(forClass
    ? { q: '授業の進め方は、どの先生が合う？', tone: 'info', title: '評価の付け方で比べられます', body: '研究の業績と授業の良し悪しは別のものなので、ここには研究の情報を出しません。' }
    : { q: '卒業研究は、どの先生が合う？', tone: 'info', title: `${top.name}先生の研究が、あなたの関心に一番近いです`, body: `${top.matchedFrom}などに出てくる言葉と、研究テーマの近さで並べています。` })
    + tabs([['teachers', '研究で選ぶ'], ['teachers/class', '授業で選ぶ']], forClass ? 'teachers/class' : 'teachers')
    + `<ul class="rows" style="margin-top:12px">${list.map(([id, t]) => forClass
      ? rowLink(`teacher/${id}`, t.name, teaches(id).slice(0, 4).map(c => `${c.name}：${Object.entries(c.grading).map(([k, v]) => `${k}${v}`).join('・')}`).join('<br>'))
      : rowLink(`teacher/${id}`, `${t.name}　<span class="sub">${t.title}・${t.field}</span>`, `${t.matched.length ? `あなたの関心と重なる言葉：${t.matched.join('、')}` : '関心と重なる言葉は見つかっていません'}${t.identity < 0.7 ? '<br><span class="flag">! 別の人の業績が混ざっているおそれ</span>' : ''}`, `<span class="num">${Math.round(t.similarity * 100)}%</span>`)).join('')}</ul>`;
}

function teacherPage(id) {
  if (!Object.hasOwn(TEACHERS, id)) return notFound();
  const t = TEACHERS[id];
  const open = t.prepares.filter(x => !passedTerm(x));
  const missing = open.filter(x => !doc.plan.placements[x]);
  return answer({
    q: `${t.name}（${t.title}・${t.field}）`, tone: t.identity < 0.7 ? 'warn' : 'info',
    title: t.identity < 0.7 ? '同姓同名の別の人と混ざっているかもしれません' : missing.length ? `授業で会える科目が、あと${missing.length}つ計画に入っていません` : '授業で会える科目は、すべて計画に入っています',
    body: t.identity < 0.7 ? `${t.identifiedBy}で本人とみなしています。大学の教員紹介で確かめてください。` : '研究室を選ぶ前に授業を受けておくと、研究の内容と先生の教え方が分かります。',
    acts: missing.length && !reconcile(world, doc.plan).length ? btn('計画に入れるとどうなるか見る', 'reach', id, t.identity < 0.7 ? '' : 'pri') : '',
  })
    + section('授業で会える科目', `<ul class="rows">${open.map(x => rowLink(`course/${x}`, courseName(x), slotText(COURSES[x]), doc.plan.placements[x] ? `${termName(doc.plan.placements[x])}に計画` : '<span class="sub">計画にない</span>')).join('')}</ul>`)
    + section('研究', `<p>${t.summary}</p><dl class="kv" style="margin-top:12px"><dt>キーワード</dt><dd>${t.keywords.map(k => t.matched.includes(k) ? `<b>${k}</b>` : k).join('、')}${t.matched.length ? `<div class="sub">太字は、${t.matchedFrom}と重なる言葉</div>` : ''}</dd>
      <dt>科研費</dt><dd>${t.grant ?? '見つかっていません'}</dd><dt>過去の卒論</dt><dd>${t.theses.join('<br>') || '公開されていません'}</dd><dt>本人の確認</dt><dd>${t.identifiedBy}<span class="sub">（確からしさ ${t.identity.toFixed(2)}）</span></dd></dl>`);
}

/* ---------- 教務に確認 ---------- */

const greeting = `${MODEL.faculty}${MODEL.dept}、${MODEL.entryYear}年度入学の者です。履修計画について、学生便覧の記載を確認させてください。`;
function questionsPage() {
  const qs = openQuestions(world, doc.plan, RULES, doc.asked);
  const open = qs.filter(q => !q.answer);
  const waiting = qs.filter(q => q.answer === 'waiting');
  const urgent = open.filter(q => q.matters);
  const effectText = q => q.threatens ? `「${RULES[q.ruleId].answers.other}」が正しいと、${q.problem ? issueText(q.problem) : '卒業の条件に届きません'}` : q.now ? '受け始める前に確かめてください' : q.helps ? '答えによって、今の計画の問題が解けます' : '答えがどちらでも、今の計画は変わりません';
  const state = q => q.answer === 'waiting' ? `回答待ち。${effectText(q)}` : q.answer ? `回答：${RULES[q.ruleId].answers[q.answer]}。計算に反映しています` : effectText(q);
  const text = `${greeting}\n\n${open.map((q, n) => `${n + 1}. ${RULES[q.ruleId].question}（${sourceText(RULES[q.ruleId])}）`).join('\n\n')}\n\nよろしくお願いいたします。`;
  const q = '教務に確認することは？';
  const top = urgent.length ? { tone: 'warn', title: urgent.some(x => x.now) ? `先に確かめたいことが${urgent.length}件あります` : `答えで計画が変わる質問が${urgent.length}件あります`, body: `${RULES[urgent[0].ruleId].title}。${effectText(urgent[0])}。` }
    : open.length ? { tone: 'info', title: `急がない質問が${open.length}件あります`, body: '答えがどちらでも、今の計画は変わりません。' }
      : waiting.length ? { tone: waiting.some(x => x.matters) ? 'warn' : 'info', title: `${waiting.length}件の回答を待っています`, body: '回答が来たら、下の質問を押して入れてください。計画の計算に反映します。' }
        : { tone: 'ok', title: '確認することは残っていません', body: '教務の回答は、計算に反映しています。' };
  return answer({ q, ...top })
    + section('便覧だけでは決められないこと', `<ul class="rows">${qs.map(x => `<li><button class="row" data-act="rule" data-arg="${x.ruleId}"><span class="t">${RULES[x.ruleId].title}<small>${state(x)}</small></span>${x.matters && !x.answer ? '<span class="flag">! 先に確認</span>' : ''}<span class="chev"></span></button></li>`).join('')}</ul>`, '質問を押すと、教務の回答を入れられます。')
    + (open.length ? section('質問の文面', `<textarea id="ask" aria-label="質問の文面">${h(text)}</textarea><div class="acts">${btn('文面をコピー', 'copy', 'ask', 'pri')}${btn('質問済みにする', 'asked')}</div>`, `${CONTACT}の窓口やメールで、そのまま使えます。`) : '')
    + section('アプリでは判断しないこと', `<p>${EXCEPTIONS.join('、')}は、個別の事情で答えが変わります。教務学生係に相談し、決まった内容を<a href="#settings/manual">手入力</a>してください。</p>`);
}

/* ---------- データと設定 ---------- */

function settingsPage(focus) {
  const plan = doc.plan;
  const o = plan.official;
  const v = VERIFICATION[level()];
  const caps = [...planTerms(plan).map(t => [t, termName(t), MODEL.cap]), ...(MODEL.capYear ? [...new Set(planTerms(plan).map(t => t.slice(0, 4)))].map(y => [y, `${y}年度の合計`, MODEL.capYear]) : [])];
  const years = Array.from({ length: Number(plan.currentTerm.slice(0, 4)) - plan.entryYear + 1 }, (_, i) => plan.entryYear + i);
  return answer({ q: 'データは、どこにある？', tone: 'info', title: 'あなたの成績と計画は、このブラウザの中だけにあります', body: '外には送りません。ブラウザのデータを消すと一緒に消えるので、ときどき書き出しておいてください。', acts: btn('ファイルに書き出す', 'export', '', 'pri') + '<label class="btn">ファイルから戻す<input type="file" class="vh" data-change="import" accept="application/json,.json"></label>' })
    + `<div id="official">${section('公式の単位', `<details class="fold" ${DEMO || o || focus === 'official' ? 'open' : ''}><summary>単位を入れる</summary><div class="form" style="max-width:none"><div class="nums">${MODEL.categories.map(c => `<label class="field"><span>${c.name}</span><input type="number" min="0" max="200" step="0.5" id="o-${c.id}" value="${o?.credits[c.id] ?? ''}"></label>`).join('')}</div><div>${btn('照らし合わせる', 'official')}</div></div></details>`, `大学の「単位修得状況」にある、${termName(o?.asOf ?? lastTerm(plan))}までの区分別の単位を入れます。アプリの計算と違えば、卒業の判定を止めて知らせます。`)}</div>`
    + `<div id="manual">${section('手で入れる単位', `${plan.manual.length ? `<ul class="rows">${plan.manual.map(m => `<li><div class="row"><span class="t">${h(m.name)}<small>${catName(m.categoryId)}に${m.credits}単位。${h(m.basis)}${m.posted ? '。公式に反映済み' : ''}</small></span>${btn('削除', 'delManual', m.id)}</div></li>`).join('')}</ul>` : ''}
        <details style="margin-top:12px"><summary>追加する</summary><div class="form" style="margin-top:12px"><label class="field"><span>科目名</span><input type="text" id="m-name"></label><label class="field"><span>単位</span><input type="number" id="m-credits" min="0.5" max="60" step="0.5"></label>
        <label class="field"><span>数える区分</span><select id="m-cat">${MODEL.categories.map(c => `<option value="${c.id}">${c.name}</option>`).join('')}</select></label><label class="field"><span>教務に確認した内容</span><input type="text" id="m-basis"></label><div>${btn('追加する', 'addManual')}</div></div></details>`, '他学部や留学先など、教務学生係に認められた単位です。公式の単位にまだ入っていないものだけを入れてください。')}</div>`
    + section('履修上限を超える許可', `<details class="fold" ${DEMO || Object.keys(plan.capOverride).length ? 'open' : ''}><summary>許可された上限を入れる</summary><div class="form"><label class="field"><span>対象</span><select id="c-term">${caps.map(([key, label, cap]) => `<option value="${key}">${label}（今は${h(plan.capOverride[key] ?? cap)}単位）</option>`).join('')}</select></label><label class="field"><span>認められた上限（単位）</span><input type="number" id="c-cap" min="${MODEL.cap}" max="60"></label><div>${btn('反映する', 'cap')}</div></div></details>`, '許可を受けた場合だけ入れてください。')
    + (DEMO ? '' : section('もう修得した科目', `<div class="acts" style="margin-top:4px">${btn('修得した科目を選ぶ', 'earlier')}</div>`, `${termName(plan.currentTerm)}より前に単位を取った科目があれば、ここで入れます。`)
      + (years.length > 1 ? section('年次の数え方', `<div class="form"><label class="field"><span>1年次とみなす年度</span><select data-change="firstYear">${years.map(y => `<option value="${y}" ${y === (plan.firstYear ?? plan.entryYear) ? 'selected' : ''}>${y}年度</option>`).join('')}</select></label></div>`, '科目を何年次から取れるかの計算に使います。途中で休学した場合の数え方は、教務学生係に確認してください。') : ''))
    + section('使っている便覧', `<dl class="kv"><dt>学科・年度</dt><dd>${MODEL.faculty}${MODEL.dept}・${MODEL.entryYear}年度入学</dd><dt>もとの資料</dt><dd>${Object.keys(SOURCES).length ? Object.values(SOURCES).map(x => `<a href="${x.url}" target="_blank" rel="noopener">${x.name}</a>`).join('<br>') : HANDBOOK_NAME}</dd><dt>照合</dt><dd>${v.name}<div class="sub">${v.note}</div>${DEMO ? '' : '<a href="#check">規則を見比べる</a>'}</dd></dl>
        <p class="sub" style="margin-top:12px">ほかの学科・年度はまだ使えません。<a href="#feedback/handbook">便覧を提供する</a>と、対応の順番待ちに入ります。</p>`)
    + (!DEMO ? section('はじめからやり直す', `<div>${btn('計画と設定を消す', 'reset', '', 'bad')}</div>`, '先にファイルへ書き出しておくと、あとで戻せます。') : section('試作版の切り替え', `<div class="form"><label class="field"><span>公式の単位</span><select data-change="demoOfficial"><option value="">選ぶと切り替わります</option><option value="match">アプリの計算と合う例</option><option value="differ">合わない例</option></select></label>
        <label class="field"><span>便覧の照合</span><select data-change="demoVerify">${Object.entries(VERIFICATION).map(([k, x]) => `<option value="${k}" ${Number(k) === doc.verification ? 'selected' : ''}>${x.name}</option>`).join('')}</select></label><div>${btn('最初の状態に戻す', 'reset', '', 'bad')}</div></div>`))
    + (focus ? `<span id="jump" data-to="${h(focus)}"></span>` : '');
}

/** 計画の「今の学期」の1つ前。公式の単位は、ここまでのものを入れてもらう */
const lastTerm = plan => termOf(plan.currentTerm.endsWith('a') ? `${Number(plan.currentTerm.slice(0, 4)) - 1}-10-01` : `${plan.currentTerm.slice(0, 4)}-04-01`);

/** 読み取った規則を1つずつ便覧と見比べる。全部済むと、判定から「参考」が外れる */
function checkPage() {
  const left = uncheckedRules();
  const row = id => `<li><button class="row" data-act="rule" data-arg="${id}"><span class="k num">${RULES[id].page ? `p.${RULES[id].page}` : '案内'}</span><span class="t">${RULES[id].title}<small>${RULES[id].value}</small></span><span class="r">${isChecked(id) ? '✓' : ''}</span><span class="chev"></span></button></li>`;
  const ids = Object.keys(RULES).sort((x, y) => (RULES[x].page ?? 999) - (RULES[y].page ?? 999));
  return answer({ q: '読み取った規則は、便覧と同じ？', tone: left.length ? 'info' : 'ok', title: left.length ? `あと${left.length}件、見比べてください` : 'すべて見比べました', body: left.length ? '便覧を開いて、同じことが書かれているか確かめます。全部済むまで、卒業の判定は参考として表示します。' : '卒業の判定から「参考」を外しました。大学の公式な判定ではないので、最後は教務で確かめてください。', acts: left.length ? `<a class="btn pri" href="${SOURCES.handbook?.url}" target="_blank" rel="noopener">便覧を開く</a>` : '' })
    + section('規則の一覧', `<ul class="rows">${ids.map(row).join('')}</ul>`, 'ページの番号は、便覧の下に印刷されている番号です。');
}

/* ---------- はじめの設定 ---------- */

function setupPage() {
  const current = termOf(todayIso());
  const suggested = nextTerm(current);
  const terms = termRange(`${MODEL.entryYear}a`, nextTerm(suggested));
  return answer({ q: `${MODEL.faculty}${MODEL.dept}・${MODEL.entryYear}年度入学の履修計画`, tone: 'info', title: '1年次の科目は、いつから受けますか？', body: '休学などで遅れて始める場合は、実際に受け始める学期を選んでください。選ぶと、卒業までの計画のたたき台を作ります。' })
    + `<div class="form" style="margin-top:28px"><label class="field"><span>受け始める学期</span><select id="start">${terms.map(t => `<option value="${t}" ${t === suggested ? 'selected' : ''}>${termName(t)}${t === `${MODEL.entryYear}a` ? '（入学したとき）' : t === suggested ? '（次の学期）' : ''}</option>`).join('')}</select></label>
      <div class="acts" style="margin-top:4px">${btn('計画を作る', 'start', '', 'pri')}<label class="btn">書き出したファイルから戻す<input type="file" class="vh" data-change="import" accept="application/json,.json"></label></div></div>
      <p class="sub" style="margin-top:28px">入力した内容は、このブラウザの中だけに保存します。ほかの学科と入学年度は、まだ使えません。</p>`;
}

function feedbackPage(arg) {
  const rule = Object.hasOwn(RULES, arg ?? '') ? RULES[arg] : null;
  const body = rule
    ? `種類：便覧の読み取りの誤り\n学科・年度：${MODEL.dept}・${MODEL.entryYear}年度\nルール：${arg} ${rule.title}（${sourceText(rule)}）\n今の値：${rule.value}\n正しいと思う値：\n根拠（ページの写真を添付）：`
    : arg === 'handbook' ? '種類：便覧の提供\n学部・学科：\n入学年度：\nファイル：（添付）' : '種類：不具合・要望\n画面：\n内容：';
  return answer({ q: '報告する', tone: 'info', title: rule ? '根拠のページがあると、すぐ直せます' : '気づいたことを教えてください', body: '試作版では送信できません。文面をコピーして使ってください。' })
    + section('報告の文面', `<textarea id="fb" aria-label="報告の文面">${h(body)}</textarea><div class="acts">${btn('文面をコピー', 'copy', 'fb', 'pri')}</div>`);
}

const morePage = () => `<header class="answer"><h1>その他</h1></header><ul class="rows">${SUB_NAV.map(([to, label]) => rowLink(to, label, '', to === 'questions' ? questionCount() : '')).join('')}</ul>`;
const notFound = () => answer({ q: 'ページ', tone: 'warn', title: '見つかりませんでした', acts: goBtn('ホームへ', 'home', 'pri') });

/* ---------- 骨組み ---------- */

const MAIN_NAV = [['home', 'ホーム'], ['progress', '卒業進捗'], ['plan', '履修計画'], ['timetable', '時間割']];
const SUB_NAV = [['courses', '科目'], ['teachers', LABS.length ? '研究分野' : '教員'], ['questions', '教務に確認'], ...(DEMO ? [] : [['check', '便覧と見比べる']]), ['settings', 'データと設定'], ['feedback', '報告する']];
const SECTION_OF = { course: 'courses', teacher: 'teachers' };
const PAGES = {
  home: homePage, progress: progressPage, plan: planPage, timetable: timetablePage, courses: coursesPage, course: coursePage,
  teachers: teachersPage, teacher: teacherPage, questions: questionsPage, settings: settingsPage, feedback: feedbackPage, check: checkPage, more: morePage,
};
const route = () => { const [page, arg] = location.hash.slice(1).split('/'); return { page: Object.hasOwn(PAGES, page) ? page : 'home', arg }; };
const questionCount = () => openQuestions(world, doc.plan, RULES, doc.asked).filter(q => !q.answer).length || '';

function renderNav() {
  document.body.classList.toggle('setup', !doc.plan);
  if (!doc.plan) return;
  const at = SECTION_OF[route().page] ?? route().page;
  const a = assess(world, doc.plan);
  const alert = { progress: ['mismatch', 'short'].includes(a.verdict), timetable: a.issues.some(i => ['conflict', 'cap', 'capYear'].includes(i.kind)), plan: a.issues.some(i => !['conflict', 'cap', 'capYear'].includes(i.kind)) };
  const link = ([to, label], extra) => `<a href="#${to}" class="${at === to ? 'on' : ''}" ${at === to ? 'aria-current="page"' : ''}>${extra}${label}${alert[to] ? '<span class="dot"><span class="vh">直すところがあります</span></span>' : to === 'questions' ? `<span class="cnt">${questionCount()}</span>` : ''}</a>`;
  document.getElementById('side').innerHTML = `<p class="name">履修計画支援</p><p class="who">${MODEL.dept}・${MODEL.entryYear}年度入学<br>${DEMO ? '' : `${termName(doc.plan.currentTerm)}：`}${termGrade(doc.plan.currentTerm)}</p>${MAIN_NAV.map(n => link(n, icon(n[0]))).join('')}<hr>${SUB_NAV.map(n => link(n, '')).join('')}`;
  const inMore = !MAIN_NAV.some(([to]) => to === at);
  document.getElementById('bottom').innerHTML = MAIN_NAV.map(n => link(n, icon(n[0]))).join('') + `<a href="#more" class="${inMore ? 'on' : ''}">${icon('more')}その他</a>`;
}

function renderPage() {
  const { page, arg } = route();
  const el = document.getElementById('page');
  const focused = el.contains(document.activeElement) ? document.activeElement : null;
  const keep = focused && (focused.id ? `#${focused.id}` : focused.dataset.act ? `[data-act="${focused.dataset.act}"][data-arg="${CSS.escape(focused.dataset.arg ?? '')}"]` : focused.dataset.change && focused.type !== 'radio' ? `[data-change="${focused.dataset.change}"]` : focused.type === 'radio' ? `input[value="${focused.value}"]` : null);
  const caret = focused?.type === 'search' ? focused.selectionStart : null;
  const typed = Object.fromEntries([...el.querySelectorAll('input[id],textarea[id],select[id]')].filter(x => x.dataset.touched).map(x => [x.id, x.value]));
  const openDetails = [...el.querySelectorAll('details')].map(d => d.open);
  const samePage = el.dataset.route === location.hash;
  pageIsWaiting = false;
  el.innerHTML = doc.plan ? PAGES[page](arg) : setupPage();
  el.dataset.route = location.hash;
  document.title = `${el.querySelector('h1 span:last-child')?.textContent ?? 'その他'}｜履修計画支援`;
  if (!samePage) return;
  el.querySelectorAll('details').forEach((d, i) => { d.open ||= openDetails[i]; });
  for (const [id, value] of Object.entries(typed)) { const x = document.getElementById(id); if (x) { x.value = value; x.dataset.touched = '1'; } }
  const back = keep && el.querySelector(keep);
  back?.focus({ preventScroll: true });
  if (back && caret !== null) back.setSelectionRange(caret, caret);
}
/** 確定した入力欄を含むフォーム。描き直すとき、ここ以外の入力途中の値は残す */
let submitted = null;
function render() {
  submitted?.querySelectorAll('[data-touched]').forEach(x => delete x.dataset.touched);
  submitted = null;
  const hadFocus = document.getElementById('page').contains(document.activeElement) || sheet.open;
  renderPage();
  renderNav();
  if (hadFocus && document.activeElement === document.body) focusTitle();
}
function focusTitle() {
  const title = document.querySelector('#page h1');
  title.tabIndex = -1;
  title.focus({ preventScroll: true });
}

const sheet = document.getElementById('sheet');
let sheetPlan = null;
const toastEl = document.getElementById('toast');
function openSheet(title, body) {
  sheetPlan = null;
  document.body.append(toastEl);
  sheet.innerHTML = `<div class="sheet"><header><h2 id="sheet-title">${title}</h2><button class="x" data-act="close" aria-label="閉じる">×</button></header>${body}</div>`;
  if (!sheet.open) sheet.showModal();
  sheet.scrollTop = 0;
}
function closeSheet() { if (sheet.open) sheet.close(); document.body.append(toastEl); }
sheet.addEventListener('close', () => document.body.append(toastEl));

let toastTimer = 0;
function toast(message, undo = false) {
  if (sheet.open) sheet.append(toastEl);
  toastEl.innerHTML = `<span>${h(message)}</span>${undo ? '<button data-act="undo">元に戻す</button>' : ''}`;
  toastEl.classList.add('on');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toastEl.classList.remove('on'), undo ? 8000 : 3500);
}

const num = id => { const raw = document.getElementById(id).value.trim(); return raw === '' ? NaN : Number(raw); };
const text = id => document.getElementById(id).value.trim();

function download(name, type, body) {
  const url = URL.createObjectURL(new Blob([body], { type }));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function icalText() {
  const events = upcomingDates(world, doc.plan, todayIso()).map(d => {
    const day = d.date.replaceAll('-', '');
    const end = new Date(`${d.date}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    return ['BEGIN:VEVENT', `UID:${d.courseId}-${day}@risyu-plan`, `DTSTAMP:${todayIso().replaceAll('-', '')}T000000Z`, `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${end.toISOString().slice(0, 10).replaceAll('-', '')}`, `SUMMARY:${courseName(d.courseId)} ${d.title}`, 'END:VEVENT'].join('\r\n');
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//risyu-plan//JP', ...events, 'END:VCALENDAR', ''].join('\r\n');
}

/* ---------- 操作 ---------- */

const titleOf = ids => mergePairs(ids).map(m => m.label).join('、');

const ACTIONS = {
  close: closeSheet,
  undo() { if (!undoDoc) return; setDoc(undoDoc); undoDoc = null; save(); render(); toast('元に戻しました'); },
  category: categorySheet,
  rule: ruleSheet,
  course: courseSheet,
  pick: term => pickSheet(term),
  pickSlot(arg) { const [term, day, period, q] = arg.split(','); pickSheet(term, { day: Number(day), period: Number(period), ...(q ? { q: Number(q) } : {}) }); },
  place(arg) {
    const ids = arg.split(',');
    const term = ids.pop();
    const next = ids.reduce((plan, id) => placeCourse(plan, id, term), doc.plan);
    commitPlan(next, `「${titleOf(ids)}」を${termName(term)}に入れました。${effect(next)}`);
  },
  remove(arg) { const ids = arg.split(','); const next = ids.reduce(removeCourse, doc.plan); commitPlan(next, `「${titleOf(ids)}」を外しました。${effect(next)}`); },
  openCategory(id) { view.filter.cat = id; render(); window.scrollTo(0, 0); },
  quarter(n) { view.quarter = Number(n); render(); },
  star(id) { const on = doc.stars.includes(id); commit({ stars: on ? doc.stars.filter(x => x !== id) : [...doc.stars, id] }, on ? '印を外しました' : '印を付けました。履修計画の「別の案と比べる」で、この科目を優先した案を作れます'); },
  check(id) { const checked = [...doc.checked, id]; commit({ checked }, checked.length === Object.keys(RULES).length ? 'すべて見比べました' : '記録しました'); },
  uncheck(id) { commit({ checked: doc.checked.filter(x => x !== id) }, '取り消しました'); },
  start() {
    const state = startState(MODEL.entryYear, document.getElementById('start').value);
    const plan = firstPlan(world, state, STARTER);
    if (location.hash !== '#home') history.replaceState(null, '', '#home');
    commit({ plan: plan ?? state }, plan ? 'たたき台の計画を作りました。科目は自由に入れ替えられます' : '条件を満たす計画を作れませんでした。科目を1つずつ入れてください');
    undoDoc = null;
    toast(plan ? 'たたき台の計画を作りました。科目は自由に入れ替えられます' : '条件を満たす計画を作れませんでした。科目を1つずつ入れてください');
    focusTitle();
  },
  closeTerm() {
    const ids = currentCourses();
    const pick = m => `<li><label class="row"><span class="t">${m.label}</span><select data-result="${m.ids.join(',')}" style="width:auto"><option value="passed">合格</option><option value="failed">不合格</option><option value="dropped">取らなかった</option></select></label></li>`;
    openSheet(`${termName(doc.plan.currentTerm)}の結果`, `<ul class="rows">${ids.map(id => ({ label: shortName(id), ids: [id] })).map(pick).join('')}</ul><div class="acts">${btn('記録して次の学期へ', 'saveTerm', '', 'pri')}</div>`);
  },
  saveTerm() {
    const outcomes = Object.fromEntries([...sheet.querySelectorAll('[data-result]')].map(x => [x.dataset.result, x.value]));
    const next = closeTerm(doc.plan, outcomes);
    commitPlan(next, `${termName(next.currentTerm)}に進みました。${effect(next)}`);
  },
  earlier() {
    const box = c => `<label class="check"><input type="checkbox" value="${c.id}" ${passedTerm(c.id) ? 'checked' : ''}> ${c.options ? c.name : shortName(c.id)}</label>`;
    openSheet('もう修得した科目', `<p>合格した科目に印を付けてください。計画からは外れます。</p>${MODEL.categories.map(cat => {
      const list = Object.values(COURSES).filter(c => c.categoryId === cat.id);
      return list.length ? `<details ${list.some(c => passedTerm(c.id)) ? 'open' : ''}><summary>${cat.name}</summary><div class="checks">${list.map(box).join('')}</div></details>` : '';
    }).join('')}<div class="acts">${btn('記録する', 'saveEarlier', '', 'pri')}</div>`);
  },
  saveEarlier() { const next = setEarlier(doc.plan, [...sheet.querySelectorAll('.checks input:checked')].map(x => x.value)); commitPlan(next, `記録しました。${effect(next)}`); },
  keep(arg) {
    const [term, day, period, quarter, keepId] = JSON.parse(arg);
    const issue = planIssues(world, doc.plan).find(i => i.kind === 'conflict' && i.term === term && i.day === day && i.period === period && i.quarters.includes(quarter));
    const option = issue && conflictOptions(world, doc.plan, issue).find(o => o.keepId === keepId);
    if (option) commitPlan(option.state, `${names(option.dropped)}を外しました。${effect(option.state)}`);
  },
  swap(arg) {
    const [from, to] = arg.split(',');
    const next = placeCourse(removeCourse(doc.plan, from), to, doc.plan.placements[from]);
    commitPlan(next, `「${courseName(from)}」を「${courseName(to)}」に入れ替えました。${effect(next)}`);
  },
  adoptCompare(id) {
    const preset = PLAN_PRESETS.find(p => p.id === id) ?? { name: '自分の重みで', weights: view.custom };
    const made = buildPlan(world, doc.plan, preset.weights, view.lockCurrent, !HOURS_FROM_SYLLABUS);
    view.compareId = null;
    commitPlan(made.state, `「${preset.name}」の案に切り替えました。${effect(made.state)}`);
  },
  adoptSheet() { if (sheetPlan) commitPlan(sheetPlan, `計画を切り替えました。${effect(sheetPlan)}`); },
  custom() { view.custom = { interest: num('w-interest'), balance: num('w-balance'), days: num('w-days') }; view.useCustom = true; view.compareId = 'custom'; render(); },
  drop(id) { scenarioSheet(`「${courseName(id)}」を落としたら`, dropScenario(world, doc.plan, id)); },
  cert(id) { const c = CERTIFICATIONS.find(x => x.id === id); const r = certScenario(world, doc.plan, c.courseIds); scenarioSheet(`${c.name}を足したら`, r, '', r.state); },
  away() {
    const r = awayScenario(world, doc.plan, document.getElementById('away').value.split(','));
    scenarioSheet('通わない学期があると（参考）', r, '<p>卒業できるかどうかの判定ではありません。制度と単位の扱いは、教務学生係に確認してください。</p>');
  },
  reach(id) { const r = includeCourses(world, doc.plan, TEACHERS[id].prepares); if (r.kind === 'impossible') openSheet(`${TEACHERS[id].name}先生の授業を入れると`, '<p>卒業の条件や時間割と両立する計画が見つかりませんでした。1科目ずつ、科目の画面から試してください。</p>'); else scenarioSheet(`${TEACHERS[id].name}先生の授業を入れると`, r, '', r.state); },
  askMismatch(id) {
    openSheet('教務への質問文', `<textarea id="ask-one" aria-label="質問の文面">${h(`${MODEL.faculty}${MODEL.dept}、${MODEL.entryYear}年度入学の者です。「${courseName(id)}」の単位は、卒業要件のどの区分に算入されますか。単位修得状況と、便覧の授業科目配当表の読み取りが一致しないため、確認させてください。`)}</textarea><div class="acts">${btn('文面をコピー', 'copy', 'ask-one', 'pri')}</div>`);
  },
  async copy(id) {
    const field = document.getElementById(id);
    try { await navigator.clipboard.writeText(field.value); toast('コピーしました'); } catch { field.select(); toast('コピーできませんでした。選択した文面を、手でコピーしてください'); }
  },
  asked() { const open = openQuestions(world, doc.plan, RULES, doc.asked).filter(q => !q.answer); commit({ asked: { ...doc.asked, ...Object.fromEntries(open.map(q => [q.ruleId, 'waiting'])) } }, '質問済みにしました。回答が来たら入れてください'); },
  answerRule(arg) {
    const [id, value] = arg.split(',');
    const asked = { ...doc.asked };
    if (value) asked[id] = value; else delete asked[id];
    commit({ asked }, value === 'same' || value === 'other' ? '回答を計算に反映しました' : '更新しました');
    if (value === 'same' || value === 'other') toast(`回答を計算に反映しました。${effect(doc.plan)}`, true);
  },
  repair() { const r = repairPlan(world, doc.plan); scenarioSheet('卒業できるように直した案', r, r.kind === 'impossible' ? '' : '<p class="sub">今の計画を、なるべく残しています。</p>', r.state); },
  posted(id) { const next = { ...doc.plan, manual: doc.plan.manual.map(m => m.id === id ? { ...m, posted: true } : m) }; commitPlan(next, `公式に入った単位として扱います。${effect(next)}`); },
  reflect(id) {
    const value = num('r-hours');
    if (!(value >= 0 && value <= 60)) return toast('時間は、0から60の数字で入れてください');
    const next = { ...doc.plan, reflections: { ...doc.plan.reflections, [id]: { hours: value, note: text('r-note') } } };
    const { factor, count } = calibration(world, next);
    commitPlan(next, count >= 3 ? `記録しました。これからの見込みは、推定の${factor.toFixed(2)}倍で計算します` : `記録しました。あと${3 - count}科目で、見込みの補正が始まります`);
  },
  official() {
    const credits = Object.fromEntries(MODEL.categories.map(c => [c.id, num(`o-${c.id}`)]));
    if (!Object.values(credits).every(v => v >= 0 && v <= 200)) return toast('すべての区分に、単位数を入れてください');
    const next = { ...doc.plan, official: { asOf: lastTerm(doc.plan), credits } };
    const n = assess(world, next).mismatches.length;
    commitPlan(next, n ? `${n}つの区分で、アプリの計算と合いません` : 'アプリの計算と、すべて一致しました');
  },
  addManual() {
    const credits = num('m-credits');
    if (!text('m-name') || !(credits > 0 && credits <= 60)) return toast('科目名と単位数を入れてください');
    if (!text('m-basis')) return toast('教務に確認した内容を入れてください');
    const n = 1 + Math.max(0, ...doc.plan.manual.map(m => Number(m.id.slice(1)) || 0));
    const next = { ...doc.plan, manual: [...doc.plan.manual, { id: `m${n}`, name: text('m-name'), credits, categoryId: document.getElementById('m-cat').value, basis: text('m-basis') }] };
    commitPlan(next, `追加しました。${effect(next)}`);
  },
  delManual(id) { const next = { ...doc.plan, manual: doc.plan.manual.filter(m => m.id !== id) }; commitPlan(next, `削除しました。${effect(next)}`); },
  cap() {
    const value = num('c-cap');
    const target = document.getElementById('c-term').value;
    const min = target.length === 4 ? MODEL.capYear : MODEL.cap;
    if (!(value >= min && value <= 60)) return toast(`${min}から60の数字で入れてください`);
    commitPlan({ ...doc.plan, capOverride: { ...doc.plan.capOverride, [target]: value } }, `${target.length === 4 ? `${target}年度` : termName(target)}の上限を${value}単位にしました`);
  },
  export() { download('履修計画.json', 'application/json', JSON.stringify(doc, null, 2)); toast('書き出しました'); },
  ical() { download('締切と試験.ics', 'text/calendar', icalText()); toast('カレンダー用のファイルを保存しました'); },
  reset() { view.compareId = null; submitted = document.getElementById('page'); commit(freshDoc(), '最初の状態に戻しました'); },
};

const CHANGES = {
  compare(el) { view.compareId = el.value || null; render(); },
  lock(el) { view.lockCurrent = el.checked; render(); },
  cat(el) { view.filter.cat = el.value; render(); },
  sort(el) { view.filter.sort = el.value; render(); },
  demoOfficial(el) {
    if (!el.value) return;
    submitted = document.getElementById('page');
    const credits = el.value === 'differ' ? DEMO.mismatching : DEMO.state.official.credits;
    commitPlan({ ...doc.plan, official: { asOf: '2026a', credits: { ...credits } } }, '公式の単位を切り替えました');
  },
  demoVerify(el) { commit({ verification: Number(el.value) }, `便覧の照合を「${VERIFICATION[el.value].name}」にしました`); },
  firstYear(el) { const next = { ...doc.plan, firstYear: Number(el.value) }; commitPlan(next, `${el.value}年度を1年次とみなします。${effect(next)}`); },
  async import(el) {
    let data;
    try { data = JSON.parse(await el.files[0].text()); } catch { return toast('読み込めませんでした。書き出したファイルを選んでください'); }
    const problem = checkDoc(data);
    if (problem) return toast(`読み込めませんでした。${problem}`);
    submitted = document.getElementById('page');
    commit(data, '読み込みました');
  },
};

document.addEventListener('click', e => {
  if (e.target === sheet) return closeSheet();
  const el = e.target.closest('[data-act]');
  if (el) { submitted = el.closest('.form'); ACTIONS[el.dataset.act](el.dataset.arg); }
  else if (e.target.closest('#sheet a')) closeSheet();
});
document.addEventListener('change', e => { const el = e.target.closest('[data-change]'); if (el) CHANGES[el.dataset.change](el); });
document.addEventListener('input', e => {
  e.target.dataset.touched = '1';
  if (e.target.dataset.input !== 'q' || e.isComposing) return;
  view.filter.q = e.target.value.trim();
  renderPage();
});
document.addEventListener('compositionend', e => { if (e.target.dataset.input === 'q') { view.filter.q = e.target.value.trim(); renderPage(); } });
window.addEventListener('hashchange', () => {
  closeSheet();
  render();
  const jump = document.getElementById('jump')?.dataset.to;
  const target = jump && document.getElementById(jump);
  if (target) target.scrollIntoView(); else window.scrollTo(0, 0);
  focusTitle();
});
window.addEventListener('storage', e => {
  if (e.key !== STORE_KEY) return;
  setDoc(loadDoc());
  undoDoc = null;
  closeSheet();
  render();
  toast('ほかのタブでの変更を反映しました');
});
render();
