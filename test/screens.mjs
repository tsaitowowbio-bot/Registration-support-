/* 作った index.html を実際のブラウザで操作して確かめる。Playwright が必要: npm run test:screens */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';

const require = createRequire(`${execSync('npm root -g').toString().trim()}/`);
const { chromium } = require('playwright');
const url = new URL('../index.html', import.meta.url).href;
const ROUTES = ['home', 'progress', 'plan', 'plan/compare', 'plan/if', 'timetable', 'timetable/2027a', 'courses', 'courses/past', 'course/gen', 'course/mola', 'course/lab1', 'course/c-prac', 'teachers', 'teachers/class', 'teacher/t1', 'teacher/t5', 'questions', 'settings', 'settings/official', 'feedback', 'feedback/R-047', 'feedback/handbook', 'more', 'nope', 'course/toString', 'teacher/x'];

const browser = await chromium.launch();
let failed = 0;
const waiting = [];
const check = (...args) => waiting.push(args);
async function runCheck([name, viewport, run]) {
  const context = await browser.newContext({ viewport, acceptDownloads: true });
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const page = await context.newPage();
  page.setDefaultTimeout(30000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  const go = async r => { await page.goto(`${url}#${r}`); await page.waitForFunction(() => !document.body.innerText.includes('計算しています')); };
  const title = () => page.locator('.answer h1 span:last-child').innerText();
  try { await go('home'); await run({ page, go, title }); assert.deepEqual(errors, []); console.log(`ok   ${name}`); }
  catch (e) { failed++; console.log(`FAIL ${name}\n     ${e.message}`); }
  await context.close();
}
const PC = { width: 1280, height: 860 }, PHONE = { width: 390, height: 844 };

for (const [label, size] of [['PC', PC], ['スマホ', PHONE], ['小さいスマホ', { width: 340, height: 640 }]])
  check(`${label}：全画面がエラーなしで出て、横にはみ出さず、強調ボタンは1つまで`, size, async ({ page, go }) => {
    for (const r of ROUTES) {
      await go(r);
      assert.equal(await page.locator('#page h1').count(), 1, r);
      assert.ok(await page.locator('#page .btn.pri').count() <= 1 || r.startsWith('course/lab1'), `${r} 強調ボタン`);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${r} 横はみ出し`);
      assert.ok(!/undefined|NaN|\[object/.test(await page.locator('body').innerText()), `${r} 値の抜け`);
    }
  });

for (const [label, size] of [['PC', PC], ['スマホ', PHONE]]) {
  check(`${label}：重なりを直すと判定が変わり、元に戻せて、再読み込みしても残る`, size, async ({ page, go, title }) => {
    assert.match(await title(), /木曜2限.*重なって/);
    await page.click('#page .btn.pri');
    await page.click('[data-act=keep] >> nth=0');
    assert.equal(await title(), '登録できます');
    await go('progress');
    assert.match(await title(), /2028年3月に卒業できます/);
    await page.click('[data-act=undo]');
    assert.match(await title(), /このままでは履修できません/);
    await go('timetable'); await page.click('[data-act=keep] >> nth=0'); await page.reload();
    assert.equal(await title(), '登録できます');
  });

  check(`${label}：必修を外すと卒業の判定が変わり、足し直すと戻る`, size, async ({ page, go, title }) => {
    await go('timetable'); await page.click('[data-act=keep] >> nth=0');
    await go('plan'); await page.click('.board [data-arg=gen]'); await page.click('#sheet [data-act=remove]');
    assert.match(await title(), /卒業の条件に届きません/);
    assert.match(await page.locator('.answer p').last().innerText(), /遺伝学/);
    await go('timetable'); await page.click('[data-arg="2026b,1,3"]'); await page.click('#sheet [data-arg="gen,2026b"]');
    assert.equal(await title(), '登録できます');
  });
}

check('公式の単位と食い違うと、卒業の判定を止める', PC, async ({ page, go, title }) => {
  await go('timetable'); await page.click('[data-act=keep] >> nth=0');
  await go('settings'); await page.fill('#o-sel', '10'); await page.fill('#o-free', '8'); await page.click('[data-act=official]');
  await go('progress');
  assert.match(await title(), /公式の単位とアプリの計算が合いません/);
  assert.ok(!(await page.locator('#page').innerText()).includes('に卒業できます'));
  await page.click('#page .btn.pri');
  assert.match(await page.locator('#sheet').innerText(), /生命倫理学/);
  await go('home'); assert.match(await title(), /公式の単位/);
});

check('照合していない便覧では、判定に「参考」と付ける', PC, async ({ page, go }) => {
  await go('timetable'); await page.click('[data-act=keep] >> nth=0');
  await go('progress'); assert.ok(!(await page.locator('.answer').innerText()).includes('参考'));
  await go('settings'); await page.selectOption('[data-change=demoVerify]', '1');
  await go('progress'); assert.match(await page.locator('.answer').innerText(), /参考/);
});

check('別の案に切り替えると、計画が変わり要件も満たす', PC, async ({ page, go, title }) => {
  await go('plan/compare'); await page.click('input[value=interest]');
  assert.match(await page.locator('#page').innerText(), /「関心を優先」に変えると/);
  await page.click('[data-act=adoptCompare]');
  assert.match(await title(), /卒業できます/);
  await page.click('[data-act=undo]'); assert.match(await title(), /このままでは/);
  await page.click('details summary'); await page.fill('#w-days', '10'); await page.click('[data-act=custom]');
  await page.waitForFunction(() => document.body.innerText.includes('「自分の重みで」'));
});

check('もしも：落とす・資格・休学の試算が出る。休学は計画に反映できない', PC, async ({ page, go }) => {
  await go('plan/if');
  assert.match(await page.locator('.sec h2').first().innerText(), /3科目は、落とすと卒業が延びます/);
  await page.click('[data-act=drop][data-arg=gen]'); assert.match(await page.locator('#sheet').innerText(), /2029年3月に延びます/); await page.keyboard.press('Escape');
  await page.click('[data-act=cert][data-arg=teacher]'); assert.equal(await page.locator('#sheet [data-act=adoptSheet]').count(), 1); await page.click('#sheet .x');
  await page.selectOption('#away', { index: 1 }); await page.click('[data-act=away]');
  const text = await page.locator('#sheet').innerText();
  assert.match(text, /判定ではありません/); assert.match(text, /特別研究Ⅰ/); assert.equal(await page.locator('#sheet [data-act=adoptSheet]').count(), 0);
});

check('振り返りを記録すると、これからの時間の見込みが変わる', PC, async ({ page, go }) => {
  const before = async () => { await go('course/gen'); return page.locator('.kv').first().innerText(); };
  const a = await before();
  for (const id of ['cell', 'mol0', 'physio', 'plant', 'taxon']) { await go(`course/${id}`); await page.fill('#r-hours', '8'); await page.click('[data-act=reflect]'); }
  assert.notEqual(await before(), a);
  await go('course/cell'); await page.fill('#r-hours', '-1'); await page.click('[data-act=reflect]');
  assert.match(await page.locator('#toast').innerText(), /0から60/);
});

check('手入力は文字のまま表示し、書き出して戻せる。壊れたファイルは断る', PC, async ({ page, go }) => {
  await go('settings'); await page.click('details summary');
  await page.fill('#m-name', '<img src=x onerror=alert(1)>'); await page.fill('#m-credits', '2'); await page.click('[data-act=addManual]');
  assert.match(await page.locator('#toast').innerText(), /教務に確認した内容/);
  await page.fill('#m-basis', '窓口で確認'); await page.click('[data-act=addManual]');
  assert.equal(await page.locator('#page img').count(), 0);
  assert.match(await page.locator('#manual').innerText(), /<img src=x/);
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=export]')]);
  const path = await file.path();
  await page.click('[data-act=reset]'); assert.ok(!(await page.locator('#manual').innerText()).includes('<img'));
  await page.setInputFiles('[data-change=import]', { name: 'a.json', mimeType: 'application/json', buffer: readFileSync(path) });
  await page.waitForFunction(() => document.querySelector('#manual').innerText.includes('<img'));
  const broken = JSON.parse(readFileSync(path, 'utf8')); broken.plan.placements.unknown = '2026b';
  for (const body of ['{', '{}', JSON.stringify(broken)]) {
    await page.setInputFiles('[data-change=import]', { name: 'b.json', mimeType: 'application/json', buffer: Buffer.from(body) });
    await page.waitForFunction(() => document.querySelector('#toast').innerText.includes('読み込めませんでした'));
  }
});

check('上限を超えると止め、許可を入れると通る', PC, async ({ page, go, title }) => {
  await go('timetable'); await page.click('[data-act=keep] >> nth=0');
  for (const [slot, id] of [['2026b,0,2', 'weather'], ['2026b,2,2', 'ip'], ['2026b,4,2', 'genome'], ['2026b,4,3', 'signal']]) { await page.click(`[data-arg="${slot}"]`); await page.click(`#sheet [data-arg="${id},2026b"]`); }
  assert.match(await title(), /履修上限を1単位超えています/);
  await go('settings'); await page.fill('#c-cap', '26'); await page.click('[data-act=cap]');
  await go('timetable'); assert.equal(await title(), '登録できます');
});

check('抽選の代わりに入れ替え、カレンダーを保存し、質問文をコピーできる', PC, async ({ page, go, title }) => {
  await go('timetable'); await page.click('[data-act=keep] >> nth=0'); await page.click('[data-act=swap]');
  assert.equal(await title(), '登録できます');
  const [file] = await Promise.all([page.waitForEvent('download'), page.click('[data-act=ical]')]);
  const ics = readFileSync(await file.path(), 'utf8');
  assert.match(ics, /SUMMARY:細胞生物学演習 発表/); assert.ok(!ics.includes('分子生物学演習 発表'));
  await go('questions'); await page.click('[data-act=copy]');
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /100単位以上/);
  await page.click('[data-act=asked]'); await go('home'); assert.equal(await title(), '急いでやることはありません');
});

check('科目を探して並べ替えられる', PC, async ({ page, go }) => {
  await go('courses'); await page.locator('#f-q').pressSequentially('生物学');
  assert.equal(await page.inputValue('#f-q'), '生物学');
  assert.ok((await page.locator('#page .rows .t').allInnerTexts()).every(t => t.includes('生物学')));
  await page.fill('#f-q', 'ない科目'); assert.match(await page.locator('#page').innerText(), /当てはまる科目がありません/);
});

/* 4つずつ並べて実行する。結果は互いに影響しない（ブラウザの保存領域は別々） */
await Promise.all(Array.from({ length: 4 }, async () => { while (waiting.length) await runCheck(waiting.shift()); }));
await browser.close();
console.log(failed ? `${failed}件 失敗` : 'すべて成功');
process.exit(failed ? 1 : 0);
