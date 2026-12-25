# 計算エンジンの約束事（src/engine.js）

画面に出す判定と数字は、すべてここの純粋関数から作る。LLM・日付・DOM・乱数には触れない。
同じ入力には必ず同じ結果を返す。引数は書き換えない。文章は作らず、種類と数値だけを返す。

## 学期

`TermId` は `'2026a'`（前期）か `'2026b'`（後期）。文字列の大小が時間の前後と一致する。

- `nextTerm(term)`：次の学期。
- `termRange(from, to)`：両端を含む配列。
- `gradeLabel(term, entryYear)`：`'3年後期'`。4年を超えたら `'5年前期'` のように続ける。
- `graduationMonth(term)`：その学期の終わりに卒業する年月 `{year, month}`。前期は同年9月、後期は翌年3月。

## 共有データ `World`

```
World  { model: Model, courses: Record<CourseId, Course> }
Model  { totalMin, cap,                         // cap は1学期の履修上限（単位）
         categories: Category[],
         mandatory: CourseId[][],               // 必修。内側の配列は「この中から1つ」
         thesis: { courseIds: CourseId[], minCredits,
                   categoryIds?: CategoryId[] } } // 着手条件に数える区分。省略時はすべて
Category { id, name, min, max?, ruleId }         // max を超えた分は卒業単位に数えない
Course { id, name, categoryId | null,           // null は資格課程など、卒業単位に数えない科目
         credits, countsTowardCap?,             // 省略時 true
         halves: ('a'|'b')[],                   // 開講する学期
         slots: { day: 0..4, period: 1..5 }[],  // 空なら集中講義（重複も通学日も数えない）
         prereqs?: CourseId[], hours,           // hours は授業外学習の推定（時間/週）
         interest,                              // 0..1
         lottery?: boolean }
```

## 本人のデータ `State`

```
State { entryYear, currentTerm: TermId,
        results: { courseId, term, outcome: 'passed' | 'failed' }[],   // currentTerm より前
        placements: Record<CourseId, TermId>,                          // currentTerm 以後の計画
        official: { credits: Record<CategoryId, number> } | null,      // 大学発行の区分別単位
        manual: { id, name, credits, categoryId, posted? }[],          // 本人が入力した単位。posted は公式に反映済み
        reflections: Record<CourseId, { hours: number }>,              // 受講後に記録した実際の時間
        capOverride: Record<TermId, number> }                          // 個別に認められた上限
```

## 関数

- `earnedByCategory(world, state)` → `Record<CategoryId, number>`。合格した科目だけを数える自前計算。
  同じ科目に合格が複数あっても1回だけ数える。
  手動の単位は、posted のものだけを含める。
- `reconcile(world, state)` → `{ categoryId, official, own, diff }[]`。`diff = own - official`。差があるものだけ。
  `official` が null なら空配列。
- `mismatchCandidates(world, state)` → `{ courseId, from, to }[]`。
  `from` で自前が多く `to` で自前が少なく、その科目1つを移すと両方の差の絶対値が減るもの。
  移すと両方の差が 0 になるものを先に並べる。同順位は id 順。
- `creditsBeforeTerm(world, state, term)`：term が始まる前の単位の見込み。thesis の判定と同じ数え方
  （区分の max を超えた分と、下の「余分な必修」は数えない。thesis.categoryIds があればその区分だけ）。
  thesis の Issue の `credits` は、この値と必ず一致する。
- `calibration(world, state)` → `{ factor, count }`。記録した時間 ÷ 推定時間 の中央値。
  記録が3件未満か、推定が 0 の科目しかないときは factor 1（count は件数のまま）。
- `courseHours(world, state, courseId)`：記録があればその値、なければ 推定×factor。
- `termHours(world, state, term)`：その学期の科目の合計。過去は results（不合格も含む）、今後は placements。
- `pastHoursRange(world, state)` → `{ min, max } | null`。results のある学期ごとの合計から。
- `termCredits(world, state, term)`：CAP に数える単位（今後の学期）。
- `termDays(world, state, term)`：授業のある曜日の数。
- `planIssues(world, state)` → `Issue[]`。学期順。
  - `{ kind:'conflict', term, day, period, courseIds }`（1コマにつき1件）
  - `{ kind:'cap', term, credits, cap }`（capOverride があればそれを使う）
  - `{ kind:'notOffered', term, courseId }`
  - `{ kind:'prereq', term, courseId, missing }`（先修科目は、合格済みか、より前の学期に計画済みなら満たす）
  - `{ kind:'repeat', term, courseId }`（合格済みの科目を計画している）
  - `{ kind:'thesis', term, credits, minCredits, missing }`
    thesis.courseIds のうち最も早い学期について、その前の学期末の単位数（基準の修得単位＋手動＋それ以前の計画。
    categoryId が null の科目は除く）が minCredits 未満、または thesis 以外の必修グループが未履修なら出す。
    `missing` は未履修グループの配列（CourseId[][]）。
- `progress(world, state)` →
  `{ basis:'official'|'own', rows, total:{ earned, manual, planned, counted, min, short }, missingMandatory }`
  - 修得済みの値は official があれば official、なければ自前計算。
  - `rows[]`：`{ categoryId, min, max, earned, manual, planned, counted, short, status }`。
    `counted = min(earned+manual+planned, max ?? ∞)`、`short = max(0, min - counted)`。
    status は、earned だけで min 以上なら `'done'`、counted が min 以上なら `'planned'`、それ以外は `'short'`。
    合格済みの科目を計画していても planned には足さない。
  - manual は posted でないものだけ。posted は公式（または自前計算）の側に入っているため。
  - 余分な必修：「この中から1つ」のグループでは、計画の科目を2つ目以降は planned に足さない
    （グループの1科目に合格していれば、計画の分は足さない。複数を計画していれば、早い学期、次に id 順の1つだけ）。
    余りが卒業単位になるかは便覧から断定できないので、少ないほうで計算する。solve も同じ数え方をする。
  - `total.counted` は rows の counted の合計、`total.short = max(0, totalMin - counted)`。
  - `missingMandatory`：合格も計画もされていない必修グループ（CourseId[][]）。
- `assess(world, state)` → `{ verdict, progress, issues, mismatches }`。verdict は次の順で最初に当てはまるもの。
  `'mismatch'`（公式と不一致）→ `'short'`（単位か必修が不足）→ `'issues'`（足りるが計画が実行できない）→
  `'complete'`（計画がなくても要件を満たす）→ `'meets'`。
- `graduationTerm(world, state)`：計画の最後の学期（計画が空なら currentTerm の前の学期）。verdict は見ない。
- `planMetrics(world, state)` →
  `{ interest, peak:{ term, hours }|null, days: Record<TermId, number>, credits: Record<TermId, number> }`。
  interest は、必修と thesis と categoryId null を除く計画科目の、単位で重みづけした平均（なければ 0）。
- `solve(world, state, options)` → `{ placements, state, feasible }`
  - `options { terms: TermId[], weights:{ interest, balance, days, stay? }, locked?: TermId[], forced?: CourseId[], exclude?: CourseId[] }`
  - locked の学期は今の計画のまま動かさない。forced は必ずどこかの学期に入れる。exclude は新しく入れない。
  - feasible は「assess の verdict が 'meets' か 'complete'（mismatch は無視して判断）で、forced が全部入っている」。
  - `stay`（省略時 0）は、`state.placements` からの変更（追加・削除・移動）を少なくする重み。
    もしも の試算で使う。stay が他より十分大きいときは、必要な変更だけをした案になること。
  - `terms` に含まれない学期の計画は、そのまま残して単位・先修・重複の判断に使う。
  - feasible な案の中で、重みに応じて 関心を高く・最も重い学期を軽く・通学日を少なく する。
    必要以上に単位を増やさない。重み 0 の項目は結果に影響しない。
  - 学期は最大6つ、候補科目は約40。1回 300ms 以内。最適の保証はしないが、小さな問題では総当たりと一致すること。
- `earliestPlan(world, state, options)` →
  `{ graduation: TermId, placements, state } | null`。options は solve と同じで、terms の代わりに
  `from, latest, blocked?: TermId[]`。from から1学期ずつ終わりを延ばし、最初に feasible になった案を返す。
- `afterFailing(world, state, courseId)`：currentTerm のその科目を落とした State。
  results に failed を足し、placements から外す。その学期の残りの科目は placements に残す。
  （currentTerm に failed がある科目は、同じ学期に入れ直せない。solve もこれを守る。）
- `lotteryFallbacks(world, state, courseId)` → `{ courseId, verdict }[]`。
  抽選に落ちたときの代わり。同じ学期に開講し、同じ区分で、入れても planIssues が増えない未履修の科目。
  元の科目が「この中から1つ」の必修なら、同じグループの科目を先に並べる。次に verdict の良い順、関心の高い順。
  verdict は差し替えた後の assess の結果。
- `diffPlacements(before, after)` → `{ added:[{courseId, term}], removed:[{courseId, term}], moved:[{courseId, from, to}] }`。
