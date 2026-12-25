/* 画面。判定や数値は engine.js と advice.js の結果だけを使い、ここでは文章と見た目を作る。 */
import {
  assess, calibration, courseHours, creditsBeforeTerm, earnedByCategory, gradeLabel, graduationMonth, graduationTerm,
  lotteryFallbacks, pastHoursRange, planIssues, planMetrics, progress, reconcile, termCredits, termDays, termHours,
} from './engine.js';
import {
  alternativesOf, applyAnswers, awayScenario, buildPlan, certScenario, conflictOptions, dropScenario, includeCourses,
  lotteryAtRisk, mismatchCause, newIssuesIfPlaced, openQuestions, pendingThreat, placeCourse, PLAN_PRESETS, planTerms, planWorks,
  removeCourse, repairPlan, todoList, upcomingDates,
} from './advice.js';
import {
  CERTIFICATIONS, COURSES, DEMO_STATE, DEMO_TODAY, EQUIVALENTS, EXCEPTIONS, MODEL, OFFICIAL_MISMATCHING,
  REGISTRATION_DEADLINE, RULES, TEACHERS, UNSURE_CATEGORY, VERIFICATION,
} from './data.js';

const BASE_WORLD = { model: MODEL, courses: COURSES, equivalents: EQUIVALENTS };
const DAYS = ['月', '火', '水', '木', '金'];
const STORE_KEY = 'risyu-plan-2';

/* ---------- 保存する状態 ---------- */

const freshDoc = () => ({ version: 2, plan: structuredClone(DEMO_STATE), asked: {}, verification: 3 });
let doc = loadDoc();
let world = applyAnswers(BASE_WORLD, doc.asked);
let undoDoc = null;
let view = { compareId: null, lockCurrent: false, custom: { interest: 5, balance: 5, days: 5 }, filter: { q: '', cat: '', sort: 'interest' } };

function loadDoc() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORE_KEY));
    return saved && checkDoc(saved) === null ? saved : freshDoc();
  } catch { return freshDoc(); }
}

/** 読み込んだデータの形を確かめる。問題があれば理由を、なければ null を返す */
function checkDoc(d) {
  if (d?.version !== 2 || !d.plan || typeof d.plan !== 'object') return 'この画面で書き出したファイルではありません';
  const p = d.plan;
  const isMap = v => v !== null && typeof v === 'object' && !Array.isArray(v);
  if (!Array.isArray(p.results) || !Array.isArray(p.manual) || ![p.placements, p.reflections, p.capOverride, d.asked].every(isMap)) return '必要な項目が欠けています';
  if (!Number.isInteger(d.verification) || !Object.hasOwn(VERIFICATION, d.verification) || p.entryYear !== MODEL.entryYear) return 'この学科・年度のデータではありません';
  const ids = [...p.results.map(r => r?.courseId), ...Object.keys(p.placements), ...Object.keys(p.reflections)];
  if (ids.some(id => typeof id !== 'string' || !Object.hasOwn(COURSES, id))) return '知らない科目が含まれています';
  const terms = [p.currentTerm, ...Object.values(p.placements), ...p.results.map(r => r.term), ...Object.keys(p.capOverride), ...(p.official ? [p.official.asOf] : [])];
  if (!terms.every(t => typeof t === 'string' && /^20\d{2}[ab]$/.test(t))) return '学期の書き方が違います';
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
  world = applyAnswers(BASE_WORLD, doc.asked);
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

/* ---------- 文章の部品 ---------- */

const h = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const termName = t => `${t.slice(0, 4)}年${t.endsWith('a') ? '前期' : '後期'}`;
const termGrade = t => gradeLabel(t, doc.plan.entryYear);
const courseName = id => COURSES[id].name;
const names = ids => ids.map(id => `「${courseName(id)}」`).join('');
const groupName = group => group.length > 1 ? `${names(group)}のどちらか` : names(group);
const catOf = id => MODEL.categories.find(c => c.id === id);
const catName = id => id === null ? '資格課程' : catOf(id).name;
const hours = n => `${Number(n.toFixed(1))}時間`;
const gradDate = t => { const g = graduationMonth(t); return `${g.year}年${g.month}月`; };
const slotText = c => c.slots.length ? `${DAYS[c.slots[0].day]}${c.slots.map(x => x.period).join('・')}` : c.intensive ? `集中 ${c.intensive}` : '時間割なし';
const teacherOf = c => c.teacherId ? TEACHERS[c.teacherId].name : c.teacherText ?? '';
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
  return {
    conflict: () => `${termName(i.term)}の${DAYS[i.day]}曜${i.period}限で、${names(i.courseIds)}が重なっています`,
    cap: () => `${termName(i.term)}が${i.credits}単位で、履修上限の${i.cap}単位を超えています`,
    notOffered: () => `${c}は、${i.term.endsWith('a') ? '前期' : '後期'}には開講していません`,
    prereq: () => `${termName(i.term)}の${c}より前に、${names([i.missing].flat())}の修得が必要です`,
    repeat: () => `${c}はもう修得しています。計画から外してください`,
    thesis: () => i.missing.length
      ? `${termName(i.term)}の卒業研究より前に、${i.missing.map(groupName).join('、')}を修得する必要があります`
      : `${termName(i.term)}に卒業研究を始めるには、その前に${i.minCredits}単位が必要です。今の計画では${i.credits}単位です`,
  }[i.kind]();
}

function shortText(p) {
  const parts = p.rows.filter(r => r.short > 0).map(r => `${catName(r.categoryId)}があと${r.short}単位`);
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
const condition = plan => threat(plan) ? '教務の回答しだい' : doc.verification === 1 ? '参考' : '';

/** どの画面でも同じ言葉で判定を伝える */
function verdict(a, plan) {
  const p = a.progress;
  const reference = doc.verification === 1 ? '<br>便覧の読み取りをまだ誰も照合していないので、この結果は参考です。' : '';
  if (isBlocked(a)) {
    const list = a.mismatches.map(m => `${catName(m.categoryId)}は公式${m.official}・アプリ${m.own}`).join('、');
    return { tone: 'bad', title: '公式の単位とアプリの計算が合いません', body: `${list}。原因が分かるまで、卒業できるかどうかは判定しません。` };
  }
  if (a.verdict === 'short') return { tone: 'bad', title: 'この計画では、卒業の条件に届きません', body: shortText(p) + reference };
  if (a.verdict === 'issues') return { tone: 'warn', title: '単位は足りますが、このままでは履修できません', body: a.issues.map(issueText).join('。<br>') + '。' + reference };
  const surplus = p.total.counted - p.total.min;
  const room = `必要な${p.total.min}単位に対して${p.total.counted}単位。${surplus === 0 ? '余りはないので、1科目でも落とすと足りなくなります。' : `余裕は${surplus}単位です。`}`;
  if (a.verdict === 'complete') return { tone: doc.verification === 1 ? 'info' : 'ok', title: '卒業に必要な単位は、もう揃っています', body: room + reference };
  const when = `${gradDate(graduationTerm(world, plan))}に卒業できます`;
  const q = threat(plan);
  if (q) return { tone: 'warn', title: `教務の回答しだいで、${when}`, body: `${threatText(q)}${room}${reference}`, act: goBtn(q.answer ? '回答を入れる' : '教務に確認する', 'questions', 'pri') };
  return { tone: doc.verification === 1 ? 'info' : 'ok', title: `計画どおりに取れば、${when}`, body: room + reference };
}
const threatText = q => `卒業研究を始める条件の「${q.minCredits}単位」に教養と外国語を含む、とみなした結果です。含まない場合は${q.credits}単位で、始められません。`;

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

function diffHtml(diff) {
  const line = (label, list, text) => list.length ? `<div><span>${label}</span><p>${list.map(text).join('、')}</p></div>` : '';
  const out = line('足す', diff.added, x => `${courseName(x.courseId)}（${termName(x.term)}）`)
    + line('移す', diff.moved, x => `${courseName(x.courseId)}（${termName(x.from)} → ${termName(x.to)}）`)
    + line('外す', diff.removed, x => `${courseName(x.courseId)}（${termName(x.term)}）`);
  return out ? `<div class="diff">${out}</div>` : '<p class="sub">入れ替わる科目はありません。</p>';
}
const diffCount = d => d.added.length + d.removed.length + d.moved.length;

/* ---------- 時間のかかる計算（画面を出したあとに1つずつ進める） ---------- */

const jobs = new Map();
let jobTimer = 0;
let pageIsWaiting = false;
const planKey = plan => JSON.stringify([doc.asked, plan.placements, plan.results, plan.manual, plan.official, plan.reflections, plan.capOverride]);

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
    body: t.now ? `履修登録の締切は${REGISTRATION_DEADLINE}です。` : 'まだ先の学期なので、今のうちに計画を直せます。',
    to: t.issue.kind === 'conflict' || t.issue.kind === 'cap' ? `timetable/${t.issue.term}` : 'plan', label: '直す',
  }),
  short: t => ({ tone: 'bad', title: '計画どおりに取っても、卒業の条件に届きません', body: shortText(t.progress), to: 'plan', label: '計画に科目を足す' }),
  question: t => ({ ...QUESTION_VIEW[t.question.ruleId](t.question), tone: 'warn', to: 'questions', label: '質問の文面を見る' }),
  waiting: t => ({ tone: t.matters ? 'warn' : 'info', title: `教務の回答を待っている質問が${t.count}件あります`, body: `${t.matters ? '答えによって、計画を直す必要があります。' : ''}回答が来たら入力してください。計算に反映します。`, to: 'questions', label: '回答を入れる' }),
  lottery: t => ({ tone: 'warn', title: `${names([t.courseId])}の抽選に外れたときの代わりがありません`, to: `timetable/${doc.plan.currentTerm}`, label: '時間割を見る' }),
  questions: t => ({ tone: 'info', title: `便覧のあいまいな点が${t.count}件あります`, body: '答えがどちらでも、今の計画は変わりません。', to: 'questions', label: '見る' }),
};

const QUESTION_VIEW = {
  'R-047': q => ({ title: '教務に確認しないと、卒業研究を始められるか決まりません', body: threatText(q) }),
  'R-052': () => ({ title: '集中講義が履修上限に入らないなら、今の計画で足ります', body: '便覧からは読み取れないので、入るとみなして計算しています。教務に確認してください。' }),
  'R-058': () => ({ title: '他学科の科目で、専門選択を補えるかもしれません', body: '数えられる単位の上限が便覧から読み取れないので、数えずに計算しています。教務に確認してください。' }),
};

function homePage() {
  const plan = doc.plan;
  const a = assess(world, plan);
  const todos = todoList(world, plan, RULES, doc.asked).map(t => TODO_VIEW[t.kind](t));
  const [first, ...rest] = todos;
  const top = first
    ? answer({ q: 'いま、やること', tone: first.tone, title: first.title, body: first.body, acts: goBtn(first.label, first.to, 'pri') })
    : answer({ q: 'いま、やること', tone: 'ok', title: '急いでやることはありません', body: '計画に問題はなく、確認待ちの項目もありません。' });
  const p = a.progress;
  const good = a.verdict === 'meets' || a.verdict === 'complete';
  const credits = termCredits(world, plan, plan.currentTerm);
  const today = currentCourses().map(id => COURSES[id]).filter(c => c.slots.some(s => s.day === DEMO_TODAY.day)).sort((x, y) => x.slots[0].period - y.slots[0].period);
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
        <div><dt>今学期の登録</dt><dd class="num">${credits}<small> / 上限${h(plan.capOverride[plan.currentTerm] ?? MODEL.cap)}単位</small></dd></div>
      </dl>`
    + (dropList ? section('今学期、落とすと卒業が延びる科目', dropList) : '')
    + section(`今日の授業（${DEMO_TODAY.label.slice(5)}）`, today.length
      ? `<ul class="rows">${today.map(c => rowLink(`course/${c.id}`, c.name, h(teacherOf(c)), '', `${c.slots.map(s => s.period).join('・')}限`)).join('')}</ul>` : '<p class="sub">今日の授業はありません。</p>');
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
      : a.issues.length ? goBtn('直す', ['conflict', 'cap'].includes(a.issues[0].kind) ? `timetable/${a.issues[0].term}` : 'plan', 'pri') : v.act ?? '';
  const row = r => {
    const max = Math.max(r.min, r.counted);
    const have = r.earned + r.manual;
    const lack = r.short > 0 || wrong.has(r.categoryId) || noMandatory.has(r.categoryId);
    const state = wrong.has(r.categoryId) ? '<span class="flag bad">× 公式と違う</span>' : r.short ? `<span class="flag bad">× あと${r.short}単位</span>` : noMandatory.has(r.categoryId) ? '<span class="flag bad">× 必修が抜けている</span>' : r.status === 'done' ? '✓ 修得済み' : '計画どおりで足りる';
    return `<li><button class="prog ${r.status === 'done' && !lack ? 'done' : ''} ${lack ? 'lack' : ''}" data-act="category" data-arg="${r.categoryId}">
      <span>${catName(r.categoryId)}</span><span class="bar" aria-hidden="true"><i style="width:${Math.min(100, r.counted / max * 100)}%"></i><i style="width:${Math.min(100, have / max * 100)}%"></i></span>
      <span class="r num">${have} / ${r.min}</span><span class="st">${state}</span><span class="chev"></span></button></li>`;
  };
  const start = MODEL.thesis.courseIds.map(id => plan.placements[id]).filter(Boolean).sort()[0];
  const before = start && creditsBeforeTerm(world, plan, start);
  const thesisIssue = a.issues.find(i => i.kind === 'thesis');
  const basis = p.basis === 'official' ? `大学が発行した単位修得状況（${termName(plan.official.asOf)}まで）をもとにしています。` : '公式の単位がまだ入力されていないので、アプリの計算をもとにしています。';
  return answer({ q: 'このまま卒業できる？', ...v, acts: focus })
    + section('区分ごとの単位', `<ul class="rows">${p.rows.map(row).join('')}</ul><p class="key"><span><i style="background:var(--brand)"></i>修得済み</span><span><i style="background:#a9c0f2"></i>これからの計画</span></p>`, `${basis}区分を押すと、内訳と便覧の出典が見られます。`)
    + section('卒業研究を始める条件', start
      ? `<ul class="rows"><li><button class="row" data-act="rule" data-arg="R-047"><span class="t">始める前に${MODEL.thesis.minCredits}単位<small>${termName(start)}から始める計画です。その前に${before}単位になる見込みです${thesisIssue?.missing.length ? `。先に${thesisIssue.missing.map(groupName).join('、')}の修得が必要です` : ''}</small></span><span class="r">${thesisIssue ? '<span class="flag bad">× 始められない</span>' : threat(plan) ? '<span class="flag">! 回答しだい</span>' : '始められる'}</span><span class="chev"></span></button></li></ul>`
      : '<p>卒業研究が、まだ計画に入っていません。</p>');
}

function categorySheet(id) {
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
  const list = ids => ids.map(x => `${courseName(x)}（${COURSES[x].credits}）`).join('、') || 'なし';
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

const confidenceText = c => c >= 0.9 ? '確か' : c >= 0.7 ? 'ほぼ確か' : '不確か';
function ruleBody(id) {
  const r = RULES[id];
  return `<div><h3>便覧の記述</h3><p class="quote">${r.text}</p><p class="sub">${MODEL.handbook} p.${r.page}　読み取り：${confidenceText(r.confidence)}（${r.confidence.toFixed(2)}）　${r.approved ? '人が照合済み' : '照合できていません'}</p>
    <p><a href="#feedback/${id}">読み取りの誤りを報告する</a></p></div>`;
}
function ruleSheet(id) {
  const r = RULES[id];
  const given = doc.asked[id];
  const choice = (key, label) => `<li><button class="row" data-act="answerRule" data-arg="${id},${key}"><span class="t">${label}</span>${(given ?? '') === key ? '<span class="r">✓ 今の状態</span>' : ''}</button></li>`;
  openSheet(r.title, r.question
    ? `<p>${given === 'same' || given === 'other' ? `教務の回答：${r.answers[given]}` : r.value}</p><div><h3>教務の回答を入れる</h3><ul class="rows">${choice('same', r.answers.same)}${choice('other', r.answers.other)}${choice('waiting', '質問して、回答を待っている')}${choice('', 'まだ聞いていない')}</ul></div>${ruleBody(id)}`
    : `<p>${r.value}</p>${ruleBody(id)}`);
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
  const column = t => {
    const ids = Object.keys(doc.plan.placements).filter(id => doc.plan.placements[id] === t).sort((x, y) => isMandatory(y) - isMandatory(x) || COURSES[y].credits - COURSES[x].credits);
    return `<div><h3>${termName(t)}<span class="num">${termCredits(world, doc.plan, t)}単位</span></h3><ul class="rows">
      ${ids.map(id => `<li><button class="row" data-act="course" data-arg="${id}"><span class="t">${courseName(id)}${bad(id) ? ' <span class="flag">!</span>' : ''}</span><span class="r sub num">${COURSES[id].credits}</span></button></li>`).join('')}
      <li><button class="row sub" data-act="pick" data-arg="${t}">＋ 科目を足す</button></li></ul></div>`;
  };
  return loadSection(terms) + section('学期ごとの科目', `<div class="board">${terms.map(column).join('')}</div>`, '科目を押すと、別の学期へ移したり、外したりできます。');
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
  const presets = [...PLAN_PRESETS, ...(view.useCustom ? [{ id: 'custom', name: '自分の重みで', weights: view.custom, key: customKey }] : [])];
  const list = presets.map(p => ({ ...p, plan: later(`plan:${p.id}:${p.key ?? ''}:${lock}`, () => buildPlan(world, plan, p.weights, lock)) }));
  const cells = m => `<td class="r num" data-l="関心との一致">${Math.round(m.interest * 100)}%</td><td class="r num" data-l="一番忙しい学期">${m.peak ? `週${hours(m.peak.hours)}<div class="sub">${termName(m.peak.term)}</div>` : ''}</td><td class="r num" data-l="週の通学日">${terms.map(t => m.days[t] ?? 0).join('・')}日</td>`;
  const pick = (id, name, note) => `<td><label class="pick"><input type="radio" name="cmp" data-change="compare" value="${id}" ${view.compareId === id || (!view.compareId && id === '') ? 'checked' : ''}><span><b>${name}</b><div class="sub">${note}</div></span></label></td>`;
  const chosen = list.find(p => p.id === view.compareId);
  const now = `<tr class="${chosen ? '' : 'on'}">${pick('', '今の計画', planWorks(world, plan) ? '要件を満たす' : '<span class="flag">! 直すところがあります</span>')}${cells(planMetrics(world, plan))}</tr>`;
  const others = list.map(p => !p.plan ? `<tr>${pick(p.id, p.name, '計算しています…')}<td></td><td></td><td></td></tr>`
    : `<tr class="${chosen === p ? 'on' : ''}">${pick(p.id, p.name, !p.plan.feasible ? '<span class="flag">! 要件を満たす案がありません</span>' : diffCount(p.plan.diff) ? `今と${diffCount(p.plan.diff)}科目違う` : '今の計画と同じ')}${cells(p.plan.metrics)}</tr>`).join('');
  return section('重視することを変えて比べる', `<table class="cmp"><thead><tr><th>案</th><th class="r">関心との一致</th><th class="r">一番忙しい学期</th><th class="r">週の通学日</th></tr></thead><tbody>${now}${others}</tbody></table>
      <p class="sub" style="margin-top:8px">通学日は${terms.map(termName).join('・')}の順です。最適とは限りませんが、どの案も卒業要件と時間割の重なりを確かめています。</p>
      <p style="margin-top:12px"><label><input type="checkbox" data-change="lock" ${lock ? 'checked' : ''}> 今学期の科目は変えない</label></p>`)
    + (chosen?.plan ? section(chosen.plan.feasible ? `「${chosen.name}」に変えると` : `「${chosen.name}」は、要件を満たせません`, `${chosen.plan.feasible ? diffHtml(chosen.plan.diff) : `<p>${lock ? '「今学期の科目は変えない」を外すと、見つかることがあります。' : '科目を足すか、学期を延ばす必要があります。'}</p>`}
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
  const dropTitle = unavailable || drops.some(d => !d.result) ? '今学期の科目を落としたら' : serious ? `今学期の${serious}科目は、落とすと卒業が延びます` : '今学期のどの科目を1つ落としても、卒業は延びません';
  return section(dropTitle, unavailable ?? `<ul class="rows">${drops.map(dropRow).join('')}</ul>`,
    unavailable ? '' : `1科目だけ落とした場合の試算です。押すと、組み替える科目が見られます。${a.issues.length ? '今ある重なりは、直したものとして試算しました。' : ''}`)
    + section('資格課程を足したら', `<ul class="rows">${CERTIFICATIONS.map(c => `<li><button class="row" data-act="cert" data-arg="${c.id}"><span class="t">${c.name}<small>${c.courseIds.length}科目。卒業単位と履修上限には数えません</small></span><span class="chev"></span></button></li>`).join('')}</ul>`)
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
    ${peak ? `<p class="sub">一番忙しい学期は${termName(peak.term)}で、週${hours(peak.hours)}になります。</p>` : ''}${note}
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
    top = answer({ q, tone: 'bad', title: `${DAYS[clash.day]}曜${clash.period}限で、${clash.courseIds.length}科目が重なっています`, body: now ? `登録の締切は${REGISTRATION_DEADLINE}です。どれを残しますか。` : 'どれを残しますか。' })
      + `<ul class="rows" style="margin-top:16px">${options.map((o, n) => `<li><div class="row"><span class="t"><b>${courseName(o.keepId)}を残す</b><small>${o.dropped.map(courseName).join('、')}を外します。${say(o)}</small></span>${btn('こちらを残す', 'keep', JSON.stringify([term, clash.day, clash.period, o.keepId]), n === 0 ? 'pri' : '')}</div></li>`).join('')}</ul>`;
  } else if (issues.length) top = answer({ q, tone: 'bad', title: issues[0].kind === 'cap' ? `履修上限を${issues[0].credits - issues[0].cap}単位超えています` : issueText(issues[0]), body: issues[0].kind === 'cap' ? '科目を外すか、別の学期へ移してください。上限を超える許可を受けている場合は、「データと設定」で入力できます。' : issues.slice(1).map(issueText).join('。') });
  else if (!ids.length) top = answer({ q, tone: 'info', title: 'この学期の科目は、まだありません', body: '空いているマスを押すと、その時間の科目を選べます。' });
  else top = answer({ q, tone: 'ok', title: now ? '登録できます' : '重なりも上限超えもありません', body: now ? `登録の締切は${REGISTRATION_DEADLINE}です。登録そのものは、大学のシステムで行ってください。` : '開講時間は年度で変わることがあります。' });

  const at = (day, period) => ids.filter(id => COURSES[id].slots.some(s => s.day === day && s.period === period));
  const cell = (day, period) => {
    const list = at(day, period);
    if (!list.length) return `<button class="cell" data-act="pickSlot" data-arg="${term},${day},${period}" aria-label="${DAYS[day]}曜${period}限に科目を足す">＋</button>`;
    return `<div class="cell ${list.length > 1 ? 'clash' : ''}">${list.map(id => `<button class="crs" data-act="course" data-arg="${id}">${isMandatory(id) ? '<b>必修</b>' : ''}${courseName(id)}</button>`).join('')}</div>`;
  };
  const loose = ids.filter(id => !COURSES[id].slots.length);
  const lottery = ids.filter(id => COURSES[id].lottery);
  const dates = now ? upcomingDates(world, plan, DEMO_TODAY.iso) : [];
  const cap = h(plan.capOverride[term] ?? MODEL.cap);
  return top + (terms.length > 1 ? tabs(terms.map(t => [`timetable/${t}`, termName(t)]), `timetable/${term}`) : '')
    + section(`${termCredits(world, plan, term)}単位、週${termDays(world, plan, term)}日の通学`, `<div class="grid"><span></span>${DAYS.map(d => `<span class="h">${d}</span>`).join('')}${[1, 2, 3, 4, 5].map(p => `<span class="h num">${p}</span>${DAYS.map((_, d) => cell(d, p)).join('')}`).join('')}</div>
        ${loose.length ? `<p style="margin-top:12px">時間割のない科目：${loose.map(id => `<button class="link" data-act="course" data-arg="${id}">${courseName(id)}${COURSES[id].intensive ? `（${COURSES[id].intensive}）` : ''}</button>`).join('、')}</p>` : ''}`,
      `履修上限は${cap}単位。空いているマスを押すと、その時間の科目を選べます。`, `<button class="link" data-act="pick" data-arg="${term}">科目を探して足す</button>`)
    + lottery.map(id => {
      const backs = lotteryFallbacks(world, plan, id).slice(0, 3);
      const safe = planWorks(world, removeCourse(plan, id)) && !reconcile(world, plan).length;
      return section(`${names([id])}の抽選に外れたら`, safe ? '<p>代わりを入れなくても、卒業の条件は満たします。</p>' : backs.length ? `<ul class="rows">${backs.map((b, n) => `<li><button class="row" data-act="swap" data-arg="${id},${b.courseId}"><span class="t">${courseName(b.courseId)}${n === 0 ? 'に入れ替える' : 'でも代えられます'}<small>${slotText(COURSES[b.courseId])}。${b.verdict === 'meets' || b.verdict === 'complete' ? '卒業の条件は満たします' : b.verdict === 'issues' ? '時間割は、ほかに直すところが残ります' : b.verdict === 'mismatch' ? '公式の単位との不一致は残ります' : '単位が足りなくなります'}</small></span><span class="chev"></span></button></li>`).join('')}</ul>` : '<p>同じ条件で代わりになる科目がありません。早めに教務学生係に相談してください。</p>', COURSES[id].quota ? `定員は${COURSES[id].quota}人です。` : '');
    }).join('')
    + (dates.length ? section(`締切と試験が${dates.length}件`, `<ul class="rows">${dates.slice(0, 5).map(d => `<li><div class="row"><span class="k num" style="min-width:8em">${dateText(d.date)}</span><span class="t">${courseName(d.courseId)}<small>${d.title}</small></span></div></li>`).join('')}</ul>${dates.length > 5 ? `<p class="sub" style="margin-top:8px">ほかに${dates.length - 5}件。カレンダーには全部入ります。</p>` : ''}`, '', '<button class="link" data-act="ical">カレンダー用のファイルを保存</button>') : '');
}

/* ---------- 科目 ---------- */

function courseSheet(id) {
  const c = COURSES[id];
  const plan = doc.plan;
  const term = plan.placements[id];
  const others = planTerms(plan).filter(t => t !== term && c.halves.includes(t.slice(-1)));
  const move = t => {
    const added = newIssuesIfPlaced(world, plan, id, t);
    return `<li><button class="row" data-act="place" data-arg="${id},${t}"><span class="t">${term ? `${termName(t)}へ移す` : `${termName(t)}に入れる`}${added.length ? `<small>${added.map(issueText).join('。')}</small>` : ''}</span>${added.length ? '<span class="flag">! 問題が増える</span>' : ''}</button></li>`;
  };
  openSheet(c.name, `<dl class="kv"><dt>区分</dt><dd>${catName(c.categoryId)}、${c.credits}単位${isMandatory(id) ? `（${mandatoryText(id)}）` : ''}</dd><dt>時間</dt><dd>${slotText(c)}</dd><dt>授業外</dt><dd>週${hours(courseHours(world, plan, id))}の見込み</dd></dl>
    ${others.length ? `<ul class="rows">${others.map(move).join('')}</ul>` : term ? '<p class="sub">今の計画の範囲では、ほかに開講する学期がありません。</p>' : ''}
    <div class="acts">${goBtn('科目を詳しく見る', `course/${id}`)}${term ? btn('計画から外す', 'remove', id, 'bad') : ''}</div>`);
}

function pickSheet(term, slot = null) {
  const plan = doc.plan;
  const target = term || planTerms(plan).at(-1);
  const free = Object.values(COURSES).filter(c => !c.past && c.categoryId !== null && !plan.placements[c.id] && !passedTerm(c.id) && c.halves.includes(target.slice(-1)) && (!slot || c.slots.some(s => s.day === slot.day && s.period === slot.period)));
  const p = progress(world, plan);
  const lacking = new Set(p.rows.filter(r => r.short > 0).map(r => r.categoryId));
  const list = free.map(c => ({ c, added: newIssuesIfPlaced(world, plan, c.id, target) }))
    .sort((a, b) => a.added.length - b.added.length || lacking.has(b.c.categoryId) - lacking.has(a.c.categoryId) || b.c.interest - a.c.interest);
  const row = ({ c, added }) => `<li><button class="row" data-act="place" data-arg="${c.id},${target}"><span class="t">${c.name}<small>${catName(c.categoryId)}・${c.credits}単位・${slotText(c)}・関心${Math.round(c.interest * 100)}%${added.length ? `<br>${added.map(issueText).join('。')}` : ''}</small></span>${added.length ? '<span class="flag">!</span>' : lacking.has(c.categoryId) ? '<span class="sub">不足を補う</span>' : ''}</button></li>`;
  openSheet(slot ? `${termName(target)} ${DAYS[slot.day]}曜${slot.period}限に足す` : `${termName(target)}に足す`, list.length ? `<ul class="rows">${list.map(row).join('')}</ul>` : '<p>この時間に足せる科目は、登録されていません。</p>');
}

function coursesPage(tab) {
  const f = view.filter;
  const past = tab === 'past';
  const list = Object.values(COURSES).filter(c => c.categoryId !== null && (past ? passedTerm(c.id) : !passedTerm(c.id) && !c.past))
    .filter(c => (!f.q || c.name.includes(f.q) || teacherOf(c).includes(f.q)) && (!f.cat || c.categoryId === f.cat))
    .sort((a, b) => past ? passedTerm(b.id).localeCompare(passedTerm(a.id)) : f.sort === 'hours' ? a.hours - b.hours : b.interest - a.interest);
  const recorded = Object.keys(doc.plan.reflections).length;
  const small = c => past ? `${termName(passedTerm(c.id))}・${catName(c.categoryId)}・${c.credits}単位` : `${catName(c.categoryId)}・${c.credits}単位・${c.halves.map(x => x === 'a' ? '前期' : '後期').join('と')} ${slotText(c)}・週${hours(courseHours(world, doc.plan, c.id))}`;
  const right = c => past ? (doc.plan.reflections[c.id] ? `週${hours(doc.plan.reflections[c.id].hours)}` : '<span class="sub">未記録</span>') : doc.plan.placements[c.id] ? `<span class="sub">${termName(doc.plan.placements[c.id])}に計画</span>` : `関心${Math.round(c.interest * 100)}%`;
  return answer(past
    ? { q: '受けた授業は、どれくらい大変だった？', tone: 'info', title: `${recorded}科目の時間を記録しています`, body: '科目を開いて実際にかかった時間を記録すると、これからの忙しさの見込みがあなたに合います。' }
    : { q: 'どの科目を取る？', tone: 'info', title: `これから取れる科目は${list.length}件です`, body: f.sort === 'hours' ? '授業外の時間が短い順に並べています。' : 'ノートから読み取った関心に近い順に並べています。' })
    + tabs([['courses', 'これから取れる'], ['courses/past', '修得済み']], past ? 'courses/past' : 'courses')
    + `<div class="filters"><input type="search" id="f-q" data-input="q" value="${h(f.q)}" placeholder="科目名・教員名" aria-label="科目名か教員名で探す">
      <select data-change="cat" aria-label="区分"><option value="">すべての区分</option>${MODEL.categories.map(c => `<option value="${c.id}" ${f.cat === c.id ? 'selected' : ''}>${c.name}</option>`).join('')}</select>
      ${past ? '' : `<select data-change="sort" aria-label="並び順"><option value="interest">関心に近い順</option><option value="hours" ${f.sort === 'hours' ? 'selected' : ''}>時間が短い順</option></select>`}</div>
      <ul class="rows">${list.map(c => rowLink(`course/${c.id}`, c.name, small(c), right(c))).join('') || '<li><p class="row">当てはまる科目がありません。</p></li>'}</ul>`;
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
      title: term ? `${termName(term)}に取る計画です` : 'まだ計画に入れていません',
      body: `${role}。${drop ? `落とした場合：${dropText(drop)}。` : isNow && !blocked && c.categoryId !== null ? '落とした場合を計算しています…' : ''}${term && EQUIVALENTS[id] && Number(term.slice(0, 4)) >= EQUIVALENTS[id].fromYear ? renameText(id) : ''}`,
      acts: btn(term ? '学期を変える・外す' : '計画に入れる', 'course', id, term ? '' : 'pri'),
    });
  const r = plan.reflections[id];
  const { factor, count } = calibration(world, plan);
  const reflect = done ? section(r ? `実際は週${hours(r.hours)}でした` : '実際にかかった時間を記録する', `<div class="form"><label class="field"><span>授業の外で勉強した時間（1週間あたり）</span><input type="number" id="r-hours" min="0" max="60" step="0.5" value="${r ? r.hours : ''}"></label>
      <label class="field"><span>ひとこと（任意）</span><input type="text" id="r-note" value="${h(r?.note)}"></label><div>${btn('記録する', 'reflect', id, 'pri')}</div></div>`, `シラバスからの推定は週${hours(c.hours)}でした。`) : '';
  if (c.past) return top + reflect;
  const grade = Object.entries(c.grading ?? {});
  return top + reflect + section('授業のこと', `<dl class="kv"><dt>時間</dt><dd>${c.halves.map(x => x === 'a' ? '前期' : '後期').join('と')}　${slotText(c)}</dd><dt>担当</dt><dd>${c.teacherId ? `<a href="#teacher/${c.teacherId}">${teacherOf(c)}</a>` : teacherOf(c)}</dd>
      ${grade.length ? `<dt>評価</dt><dd>${grade.map(([k, v]) => `${k} ${v}%`).join('、')}</dd>` : ''}
      <dt>授業外</dt><dd>週${hours(courseHours(world, plan, id))}の見込み<div class="sub">${count >= 3 && !r ? `推定の${hours(c.hours)}を、あなたの記録${count}科目に合わせて${factor.toFixed(2)}倍` : 'シラバスからの推定'}</div></dd>
      ${c.prereqs?.length ? `<dt>先に必要</dt><dd>${c.prereqs.map(x => `${courseName(x)}${passedTerm(x) ? '（修得済み）' : '（まだ）'}`).join('、')}</dd>` : ''}
      ${c.lottery ? `<dt>抽選</dt><dd>あり${c.quota ? `（定員${c.quota}人）` : ''}</dd>` : ''}</dl>`)
    + (c.changes ? section(`去年から${c.changes.length}点変わりました`, `<ul class="rows">${c.changes.map(x => `<li><div class="row">${x}</div></li>`).join('')}</ul>`) : '')
    + (c.dates ? section('締切と試験', `<ul class="rows">${c.dates.map(([d, t]) => `<li><div class="row"><span class="k num" style="min-width:8em">${dateText(d)}</span><span class="t">${t}</span></div></li>`).join('')}</ul>`) : '')
    + (c.weeks ? section('授業の内容とノート', `<ul class="rows">${c.weeks.map((w, n) => `<li><div class="row"><span class="k num">第${n + 1}回</span><span class="t">${w}</span>${c.notes?.includes(n + 1) ? '<span class="sub">ノートあり</span>' : ''}</div></li>`).join('')}</ul>`) : '');
}

/* ---------- 教員 ---------- */

function teachersPage(tab) {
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
  const effectText = q => q.threatens ? `含まない場合、${termName(q.start)}の卒業研究の前に${q.credits}単位しかなく、始められません` : q.helps ? '答えによって、今の計画の問題が解けます' : '答えがどちらでも、今の計画は変わりません';
  const state = q => q.answer === 'waiting' ? `回答待ち。${effectText(q)}` : q.answer ? `回答：${RULES[q.ruleId].answers[q.answer]}。計算に反映しています` : effectText(q);
  const text = `${greeting}\n\n${open.map((q, n) => `${n + 1}. ${RULES[q.ruleId].question}（${RULES[q.ruleId].page}ページ）`).join('\n\n')}\n\nよろしくお願いいたします。`;
  const q = '教務に確認することは？';
  const top = urgent.length ? { tone: 'warn', title: `答えで計画が変わる質問が${urgent.length}件あります`, body: `${RULES[urgent[0].ruleId].title}。${effectText(urgent[0])}。` }
    : open.length ? { tone: 'info', title: `急がない質問が${open.length}件あります`, body: '答えがどちらでも、今の計画は変わりません。' }
      : waiting.length ? { tone: waiting.some(x => x.matters) ? 'warn' : 'info', title: `${waiting.length}件の回答を待っています`, body: '回答が来たら、下の質問を押して入れてください。計画の計算に反映します。' }
        : { tone: 'ok', title: '確認することは残っていません', body: '教務の回答は、計算に反映しています。' };
  return answer({ q, ...top })
    + section('便覧だけでは決められないこと', `<ul class="rows">${qs.map(x => `<li><button class="row" data-act="rule" data-arg="${x.ruleId}"><span class="t">${RULES[x.ruleId].title}<small>${state(x)}</small></span>${x.matters && !x.answer ? '<span class="flag">! 先に確認</span>' : ''}<span class="chev"></span></button></li>`).join('')}</ul>`, '質問を押すと、教務の回答を入れられます。')
    + (open.length ? section('質問の文面', `<textarea id="ask" aria-label="質問の文面">${h(text)}</textarea><div class="acts">${btn('文面をコピー', 'copy', 'ask', 'pri')}${btn('質問済みにする', 'asked')}</div>`, '教務学生係の窓口やメールで、そのまま使えます。') : '')
    + section('アプリでは判断しないこと', `<p>${EXCEPTIONS.join('、')}は、個別の事情で答えが変わります。教務学生係に相談し、決まった内容を<a href="#settings/manual">手入力</a>してください。</p>`);
}

/* ---------- データと設定 ---------- */

function settingsPage(focus) {
  const plan = doc.plan;
  const o = plan.official;
  const v = VERIFICATION[doc.verification];
  const caps = planTerms(plan);
  return answer({ q: 'データは、どこにある？', tone: 'info', title: 'あなたの成績と計画は、このブラウザの中だけにあります', body: '外には送りません。ブラウザのデータを消すと一緒に消えるので、ときどき書き出しておいてください。', acts: btn('ファイルに書き出す', 'export', '', 'pri') + '<label class="btn">ファイルから戻す<input type="file" class="vh" data-change="import" accept="application/json,.json"></label>' })
    + `<div id="official">${section('公式の単位', `<div class="form" style="max-width:none"><div class="nums">${MODEL.categories.map(c => `<label class="field"><span>${c.name}</span><input type="number" min="0" max="200" step="1" id="o-${c.id}" value="${o?.credits[c.id] ?? ''}"></label>`).join('')}</div><div>${btn('照らし合わせる', 'official')}</div></div>`, `大学の「単位修得状況」にある、${termName(o?.asOf ?? '2026a')}までの区分別の単位を入れます。アプリの計算と違えば、卒業の判定を止めて知らせます。`)}</div>`
    + `<div id="manual">${section('手で入れる単位', `${plan.manual.length ? `<ul class="rows">${plan.manual.map(m => `<li><div class="row"><span class="t">${h(m.name)}<small>${catName(m.categoryId)}に${m.credits}単位。${h(m.basis)}${m.posted ? '。公式に反映済み' : ''}</small></span>${btn('削除', 'delManual', m.id)}</div></li>`).join('')}</ul>` : ''}
        <details style="margin-top:12px"><summary>追加する</summary><div class="form" style="margin-top:12px"><label class="field"><span>科目名</span><input type="text" id="m-name"></label><label class="field"><span>単位</span><input type="number" id="m-credits" min="0.5" max="60" step="0.5"></label>
        <label class="field"><span>数える区分</span><select id="m-cat">${MODEL.categories.map(c => `<option value="${c.id}">${c.name}</option>`).join('')}</select></label><label class="field"><span>教務に確認した内容</span><input type="text" id="m-basis"></label><div>${btn('追加する', 'addManual')}</div></div></details>`, '他学部や留学先など、教務学生係に認められた単位です。公式の単位にまだ入っていないものだけを入れてください。')}</div>`
    + section('履修上限を超える許可', `<div class="form"><label class="field"><span>学期</span><select id="c-term">${caps.map(t => `<option value="${t}">${termName(t)}（今は${h(plan.capOverride[t] ?? MODEL.cap)}単位）</option>`).join('')}</select></label><label class="field"><span>認められた上限（単位）</span><input type="number" id="c-cap" min="${MODEL.cap}" max="60"></label><div>${btn('反映する', 'cap')}</div></div>`, '許可を受けた場合だけ入れてください。')
    + section('使っている便覧', `<dl class="kv"><dt>学科・年度</dt><dd>${MODEL.faculty}${MODEL.dept}・${MODEL.entryYear}年度入学</dd><dt>もとの資料</dt><dd>${MODEL.handbook}</dd><dt>照合</dt><dd>${v.name}<div class="sub">${v.note}</div></dd></dl>
        <p class="sub" style="margin-top:12px">ほかの学科・年度はまだ使えません。<a href="#feedback/handbook">便覧を提供する</a>と、対応の順番待ちに入ります。</p>`)
    + section('試作版の切り替え', `<div class="form"><label class="field"><span>公式の単位</span><select data-change="demoOfficial"><option value="">選ぶと切り替わります</option><option value="match">アプリの計算と合う例</option><option value="differ">合わない例</option></select></label>
        <label class="field"><span>便覧の照合</span><select data-change="demoVerify">${Object.entries(VERIFICATION).map(([k, x]) => `<option value="${k}" ${Number(k) === doc.verification ? 'selected' : ''}>${x.name}</option>`).join('')}</select></label><div>${btn('最初の状態に戻す', 'reset', '', 'bad')}</div></div>`)
    + (focus ? `<span id="jump" data-to="${h(focus)}"></span>` : '');
}

function feedbackPage(arg) {
  const rule = Object.hasOwn(RULES, arg ?? '') ? RULES[arg] : null;
  const body = rule
    ? `種類：便覧の読み取りの誤り\n学科・年度：${MODEL.dept}・${MODEL.entryYear}年度\nルール：${arg} ${rule.title}（p.${rule.page}）\n今の値：${rule.value}\n正しいと思う値：\n根拠（ページの写真を添付）：`
    : arg === 'handbook' ? '種類：便覧の提供\n学部・学科：\n入学年度：\nファイル：（添付）' : '種類：不具合・要望\n画面：\n内容：';
  return answer({ q: '報告する', tone: 'info', title: rule ? '根拠のページがあると、すぐ直せます' : '気づいたことを教えてください', body: '試作版では送信できません。文面をコピーして使ってください。' })
    + section('報告の文面', `<textarea id="fb" aria-label="報告の文面">${h(body)}</textarea><div class="acts">${btn('文面をコピー', 'copy', 'fb', 'pri')}</div>`);
}

const morePage = () => `<header class="answer"><h1>その他</h1></header><ul class="rows">${SUB_NAV.map(([to, label]) => rowLink(to, label, '', to === 'questions' ? questionCount() : '')).join('')}</ul>`;
const notFound = () => answer({ q: 'ページ', tone: 'warn', title: '見つかりませんでした', acts: goBtn('ホームへ', 'home', 'pri') });

/* ---------- 骨組み ---------- */

const MAIN_NAV = [['home', 'ホーム'], ['progress', '卒業進捗'], ['plan', '履修計画'], ['timetable', '時間割']];
const SUB_NAV = [['courses', '科目'], ['teachers', '教員'], ['questions', '教務に確認'], ['settings', 'データと設定'], ['feedback', '報告する']];
const SECTION_OF = { course: 'courses', teacher: 'teachers' };
const PAGES = {
  home: homePage, progress: progressPage, plan: planPage, timetable: timetablePage, courses: coursesPage, course: coursePage,
  teachers: teachersPage, teacher: teacherPage, questions: questionsPage, settings: settingsPage, feedback: feedbackPage, more: morePage,
};
const route = () => { const [page, arg] = location.hash.slice(1).split('/'); return { page: Object.hasOwn(PAGES, page) ? page : 'home', arg }; };
const questionCount = () => openQuestions(world, doc.plan, RULES, doc.asked).filter(q => !q.answer).length || '';

function renderNav() {
  const at = SECTION_OF[route().page] ?? route().page;
  const a = assess(world, doc.plan);
  const alert = { progress: ['mismatch', 'short'].includes(a.verdict), timetable: a.issues.some(i => ['conflict', 'cap'].includes(i.kind)), plan: a.issues.some(i => !['conflict', 'cap'].includes(i.kind)) };
  const link = ([to, label], extra) => `<a href="#${to}" class="${at === to ? 'on' : ''}" ${at === to ? 'aria-current="page"' : ''}>${extra}${label}${alert[to] ? '<span class="dot"><span class="vh">直すところがあります</span></span>' : to === 'questions' ? `<span class="cnt">${questionCount()}</span>` : ''}</a>`;
  document.getElementById('side').innerHTML = `<p class="name">履修計画支援</p><p class="who">${MODEL.dept}・${MODEL.entryYear}年度入学<br>${termGrade(doc.plan.currentTerm)}</p>${MAIN_NAV.map(n => link(n, icon(n[0]))).join('')}<hr>${SUB_NAV.map(n => link(n, '')).join('')}`;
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
  el.innerHTML = PAGES[page](arg);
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
  const events = upcomingDates(world, doc.plan, DEMO_TODAY.iso).map(d => {
    const day = d.date.replaceAll('-', '');
    const end = new Date(`${d.date}T00:00:00Z`);
    end.setUTCDate(end.getUTCDate() + 1);
    return ['BEGIN:VEVENT', `UID:${d.courseId}-${day}@risyu-plan`, `DTSTAMP:${DEMO_TODAY.iso.replaceAll('-', '')}T000000Z`, `DTSTART;VALUE=DATE:${day}`, `DTEND;VALUE=DATE:${end.toISOString().slice(0, 10).replaceAll('-', '')}`, `SUMMARY:${courseName(d.courseId)} ${d.title}`, 'END:VEVENT'].join('\r\n');
  });
  return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//risyu-plan//JP', ...events, 'END:VCALENDAR', ''].join('\r\n');
}

/* ---------- 操作 ---------- */

const ACTIONS = {
  close: closeSheet,
  undo() { if (!undoDoc) return; setDoc(undoDoc); undoDoc = null; save(); render(); toast('元に戻しました'); },
  category: categorySheet,
  rule: ruleSheet,
  course: courseSheet,
  pick: term => pickSheet(term),
  pickSlot(arg) { const [term, day, period] = arg.split(','); pickSheet(term, { day: Number(day), period: Number(period) }); },
  place(arg) { const [id, term] = arg.split(','); const next = placeCourse(doc.plan, id, term); commitPlan(next, `「${courseName(id)}」を${termName(term)}に入れました。${effect(next)}`); },
  remove(id) { const next = removeCourse(doc.plan, id); commitPlan(next, `「${courseName(id)}」を外しました。${effect(next)}`); },
  keep(arg) {
    const [term, day, period, keepId] = JSON.parse(arg);
    const issue = planIssues(world, doc.plan).find(i => i.kind === 'conflict' && i.term === term && i.day === day && i.period === period);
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
    const made = buildPlan(world, doc.plan, preset.weights, view.lockCurrent);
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
    const next = { ...doc.plan, official: { asOf: doc.plan.official?.asOf ?? '2026a', credits } };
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
    if (!(value >= MODEL.cap && value <= 60)) return toast(`${MODEL.cap}から60の数字で入れてください`);
    const term = document.getElementById('c-term').value;
    commitPlan({ ...doc.plan, capOverride: { ...doc.plan.capOverride, [term]: value } }, `${termName(term)}の上限を${value}単位にしました`);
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
    const credits = el.value === 'differ' ? OFFICIAL_MISMATCHING : DEMO_STATE.official.credits;
    commitPlan({ ...doc.plan, official: { asOf: '2026a', credits: { ...credits } } }, '公式の単位を切り替えました');
  },
  demoVerify(el) { commit({ verification: Number(el.value) }, `便覧の照合を「${VERIFICATION[el.value].name}」にしました`); },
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
