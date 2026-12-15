# wzry-bp 交接说明（给接手的 agent）

> 目的：你读完就能独立开工，不需要回头问原作者。
> 结论先给：**最新代码提交 `464b727` 与远端同步；工作区有一批未提交改动（复盘流水线拆分、最小 CI、P0 藏招、P4 移动端），191 项测试全绿、`npm run build` 通过。动手前必读第 4 节（算法口径）与第 6 节（工作规矩），然后从第 8 节挑活干。**

---

## 1. 这是什么

王者荣耀 KPL 征召（BP）模拟器，本地跑的 Web 应用。两个人轮流禁选，或者让 AI 接管一方；BP 结束后生成一份带数据依据的阵容复盘。

| 项 | 值 |
|---|---|
| 位置 | `/Users/lwl/Documents/wzry-bp`（目录名就叫 wzry-bp，代码直接铺在根目录） |
| 仓库 | `https://github.com/lwl-ManchesterCity/wzry-bp.git`，分支 `main` |
| 最新代码提交 | `464b727`，与 `origin/main` 同步；工作区有未提交改动，见第 2 节 |
| 技术栈 | Vue 3 + TS + Vite（前端）／Express（`server/`）／Vitest |
| Node | 需要 ≥ 22.9（启动用了 `--env-file-if-exists`），本机实测 `v22.23.1` |
| 规模 | 215 个文件（210 已跟踪 + 5 个新增未提交），源码约 7100 行（src/server/shared，不含 data/*.json、测试与 CSS），133 英雄 + 133 头像，16 个测试文件 / 191 项测试 |

**跑起来：**

```bash
cd /Users/lwl/Documents/wzry-bp
npm install          # node_modules 已就绪，通常不用重装
npm run dev          # 同时起 vite(5190) 和 API(3001)
npm test             # 191 项单元测试，约 3 秒
npm run build        # vue-tsc -b && vite build，含类型检查
```

**密钥**：`.env` 里有 `DEEPSEEK_API_KEY` / `DEEPSEEK_BASE_URL` / `DEEPSEEK_MODEL` / `PORT`，已被 `.gitignore` 挡住。没有密钥时 BP 照常能玩，AI 对手会自动退回本地规则引擎代打；只有复盘的模型解释会降级。**绝不把 key 写进给原作者的命令行**（他会整行粘回来），探测时自己从 `.env` 读。

**只有三个接口**，全在 `server/index.mjs`：`GET /api/health`（:74）、`POST /api/ai-draft`（AI 禁选一手，:235）、`POST /api/review`（复盘，:398）。

**⚠️ 关于路径的一条重要提醒**：这个项目早前从 `/Users/lwl/WorkBuddy/2026-11-06-14-35-48` 整体迁过来（同卷 `mv`，git 历史完整）。任何指向 `WorkBuddy/2026-11-06-14-35-48` 的路径或记忆**都是旧的**，一律以 `/Users/lwl/Documents/wzry-bp` 为准。不要在两处同时开发。

---

## 2. 当前状态：先看这一节

- 最新代码提交 `464b727` 已推送，与 `origin/main` 一致。**工作区有一批未提交改动（2026-12-15，等作者确认）**：
  - **复盘流水线拆成纯函数**：新增 `server/review-pipeline.mjs`（`parseModelJson` / `normalizeReview` / `buildMatchupBlock` / `buildSynergyBlock` / `collectFactKeys` / `buildSynergyBasis` + `runReviewPipeline` 串起 normalize → repair → consistency），`index.mjs` 843→513 行。搬迁前后逐字节比对一致（函数体逐行相同 + 真实分析输入输出全等），新增 `tests/review-pipeline.test.ts` 22 项。
  - **最小 CI**：`.github/workflows/ci.yml`，push / PR 到 main 跑 `npm ci` + `npm test` + `npm run build`（Node 22）。
  - **P0 藏招（思路排期）**：`shared/styles.mjs` 的 `planSeriesStyles` + `server/style-ranking.mjs` 的 `measureStyleRanking`；最强体系留到最后一局，界面在 AI 理由行显示「藏招 · 留「X」到第 N 局」（见第 4 节⑫）。英雄层「留人」按实测结论仍不做。
  - **P4 移动端**：≤900px 切单列（双方阵容条压成一行、英雄池随页面滚动、确认栏吸底、复盘弹窗铺满），390×844 与 820×1180 实测无横向溢出。
  - 顺手修：`AiCandidatePanel` 的 prop `style` 改名 `aiStyle`（Vue 保留属性会走 normalizeStyle，见第 5 节）。
- 上一批（`1fae20d`，已推送）：
  - 重置面板清理：`新建系列赛` / `重开本局` 后清空 AI 理由、思路与候选池；`resetCurrentGame` 返回是否真的清空。
  - 双人巅峰对决撤销后把 `peakSide` 交回被撤那一手的一方，不再停在已选满的对面。
  - 复盘「AI 选人历史」补上候选的五人方案 / 禁用收益与「选中第 N、分差」摘要。
  - localStorage 不可写时顶栏提示「记录未保存」；存档校验补局号连续性与巅峰局标记。
  - `smoke-ai` 默认改打 5190（源码），`smoke-ui` 复盘检查先展开依据折叠层。
- 更早一批（`7b07265`）：P1 BO7 人机完整路径、P3 系列赛持久化、P2 复盘 AI 逐手历史（见第 4 节⑪）。
- 基线绿（2026-12-15 实跑，不是沿用旧结论）：`npm test` → **16 个测试文件、191 项全过**；`npm run build` → 通过。`npm run test:ui` / `test:ai` 也通过（默认打 5190）。
- 最近三批工作：`7b07265` BO7 人机完整路径 + 系列赛持久化 + 复盘 AI 逐手历史；`1fae20d` 见上；`464b727` 文档同步。

**改任何东西之前先记住这两条命令：`npm test` 和 `npm run build`。改完必须都绿，绿了才算完。**

开发服务固定跑在 **5190 / 3001**（`vite.config.ts` 里 `port: 5190, strictPort: true`）。本机端口归属：5173=分类分级项目、5188=nba-draft、5174=3D街道、5178=xd-vuln-shield，**都不要占**。如果你要动端口或重启，先 `lsof -nP -iTCP:5190 -sTCP:LISTEN` 看清是谁占着。

**环境坑（踩过）**：`dev:server` 用 `node --watch` 会自动重载，但**改完代码要确认跑着的进程真的加载了新代码**——曾出现监听进程是改代码前那一秒起的、跑的还是旧逻辑。验证方式：看 live 响应里有没有你新加的字段（如复盘的 `repairs`）。必要时按 PID 认归属、只杀挡路的旧进程再重启。

---

## 3. 架构：一条硬分界线

这个项目最核心的设计约定：**程序算事实，大模型只负责解释。**

```
shared/            前后端共用纯函数（无 DOM、无 Node API）
  lanes.mjs        五路整体求解 solveLineup（主路100/副路55/第三路30/未列出6）＋ laneFit
  styles.mjs       六种执教思路 + 按系列赛序号轮转 + planSeriesStyles 系列赛排期 + seededUnit 抖动
        ↓
server/            所有"算"的部分
  index.mjs          唯一入口：三接口 + 数据装载 + prompt + 调流水线   513 行
  synergy.mjs        组合协同推导 + 阵容结构聚合 deriveCombos/analyzeTeam/summarizeStructure
  matchup.mjs        五轴对局模型 + 逐路对位
  composition.mjs    体系闭环度（七环节）+ 胜利路径 + 版本强度策略 + 复盘一致性校验/纠正   503 行
  meta-strength.mjs  版本强度（出场×胜率 → 0-100 分，T0-T3）
  team-planner.mjs   整队规划：束搜索构造五人阵容 + 打分 + planPicks/planBans   479 行
  ai-draft.mjs       AI 单步禁选：evaluate/rank 调 team-planner 定名次，再交给模型   426 行
  candidate-view.mjs 把 AI 候选池转成界面可读结构（排序/去重/标注命中）
  review-pipeline.mjs 复盘流水线与事实块拼装（纯函数，可单测）：parseModelJson / normalizeReview / buildMatchupBlock / collectFactKeys / runReviewPipeline   378 行
  style-ranking.mjs  思路上限实测：全英雄池最佳五人整队分排序，决定系列赛排期里的「最强体系」   15 行
        ↓
src/               前端
  composables/useDraft.ts    BP 主状态机（系列赛种子、思路序号持久化、分路手动排布、整份系列赛存档）
  composables/useAiTurn.ts   AI 回合驱动（从 App.vue 拆出，逐手记录 AI 决策）
  engine/series-storage.ts   系列赛本机存档：版本化 + 解析校验（损坏按新系列赛处理）
  components/ReviewModal.vue 复盘弹窗（结论→对位→依据折叠 三层 + 八维雷达 + AI 逐手历史）  665 行
  components/RadarChart.vue  八维雷达图（百分位归一、蓝红叠加）
  components/AiCandidatePanel.vue AI 候选池可视化（从 App.vue 拆出）
  components/LineupBoard.vue 分路拖拽面板（主路/副路/补位标签）
```

**关键行号（省得你全文翻，2026-12-15 实测）：**

| 位置 | 干什么 |
|---|---|
| `server/review-pipeline.mjs:200` `buildMatchupBlock()` | 把分析结果拼成给模型的事实块，每块带 `factKey` |
| `server/review-pipeline.mjs:352` `collectFactKeys()` | 白名单：模型只能引用这里面的编号 |
| `server/review-pipeline.mjs:117` `runReviewPipeline()` | 复盘流水线：`normalizeReview` → `repairReviewConsistency`（硬纠正）→ `checkVerdictConsistency`（软标记） |
| `server/index.mjs:235` `/api/ai-draft` | AI 禁选，systemPrompt 在 :337 |
| `server/index.mjs:398` `/api/review` | 复盘主流程，systemPrompt 在 :430 |
| `server/synergy.mjs:363` `summarizeStructure()` | 阵容结构聚合，所有阈值的数据源 |
| `server/composition.mjs:247` `judgeComposition()` | 七环节判定，返回 `{passed, total, tier, checks, missing, paths}` |
| `server/composition.mjs:122` `judgeWinPaths()` | 三条胜利路径判 open/contested/blocked |
| `server/composition.mjs:325` `metaUsagePolicy()` | 版本强度什么时候能影响胜负 |
| `server/composition.mjs:343` `compareComposition()` | 体系优先：`hint.active`（差≥2）盖过 `paths.side` |
| `server/composition.mjs:433` `repairReviewConsistency()` | 复盘硬约束自动纠正（见第 4 节⑨） |
| `server/team-planner.mjs:254` `buildLineups()` | 束搜索构造五人阵容（剪枝口径见第 4 节⑦） |
| `server/team-planner.mjs:365` `planPicks()` | 选人：先补全对手最佳应对再评我方（第 4 节⑧） |
| `server/team-planner.mjs:404` `planBans()` | 禁人：按对手整队损失排序 |
| `server/ai-draft.mjs:198` `evaluate()` | 单英雄评分，:216-220 锁定已选落位（第 4 节⑥） |
| `server/candidate-view.mjs:17` `toCandidateView()` | 候选池 → 前端展示结构 |

**factKey 白名单机制不要动。** 模型引用了白名单外的编号，前端会标「未引用事实」。这是让 AI 复盘不瞎编的核心手段——它逼模型只能说程序算出来的东西。

---

## 4. 已经定下来的算法口径（别随手推翻）

这些都是跟原作者来回争论、或实测标定后定的，每条背后都有具体事故。改之前先读第 5 节的坑。**新增阈值必须从真实分布取分位/实测扫描，不许拍数字。**

**① 五轴里只有团战轴带结构加减，其余四轴是求和归一化。**
`matchup.mjs`：`raw / (AXIS_MAX[key] * 5) * 100`。线上 / 小规模团战 / 支援 / 推进四轴把五个人属性加起来算总分；团战轴在求和之上再叠 `teamfightShape()` 的环节加减：有先手有人接火 +8、没人接火 −8，输出核心有保护 +6、没保护 −8，没有 front≥3 承伤点 −6，单一伤害类型 ≥4 人 −6。**完整七环节闭环判定只在 `composition.mjs`——不要靠调五轴权重或往 teamfightShape 塞环节解决体系问题，加不出来。**

**② 体系闭环度用「成立几个环节」，不用加权总分。**
七环节（承伤/先手/保护/伤害类型/强势期/成型协同/胜利路径），每项只判有或没有，`passed` 是计数不是分数。差 ≥2 个环节激活「体系优先」（`compareComposition` 的 `hint.active`），此时落后一方的线上优势只能写「局部领先」，不能判整体优势。

**③ 版本强度是条件性输入，不是权重项。**
`metaUsagePolicy(closureGap, sampleReady)`：体系差 ≥2，或任一方有效样本不足 3 人（`meta-strength.mjs` 的 `MIN_SAMPLE`，取自单侧样本数分布 p25/p50=3），`diagnosticOnly=true`，版本强度只能进强弱项说明，**不得进 keyFactors、不得改 verdict**；两条件都不触发才可作平手裁决。样本不足时 `compare()` 的 `leader` 一律 `even`。理由：版本强度本质是「哪些英雄进了能赢的阵容」的聚合，和闭环度量的是同一件事的不同层级，硬让聚合值否决本局直接测量是重复计算。

**④ 胜利路径分两层判：自己够不够格 → 对方解不解得掉。**
三条路：正面团战、推进拆塔、单抓分带。阈值是 133 英雄随机抽 5 人跑 2 万组取的分位：清线 p50=9/p75=10、推进 p50=6/p75=7、绕后 2 人 p50、机动均值 p50=1.8，门槛定在 p75 附近。

**⑤ 0 场英雄记「无样本」，不给低分。** 新英雄刚进池子也是 0 场，按弱处理会误伤阵容。

**⑥ 分路灵活指派 + 评估时锁定已选落位（`b840c07`）。**
服务端落位与排布面板**共用 `shared/lanes.mjs` 的 `solveLineup`**：多路英雄能走副路，不再被压成主路。`ai-draft.mjs:216-220` 的 `evaluate` 与 `team-planner.mjs` 的 `planBans` 在评估「再加一手」时，**先把已选英雄用 `fixed` 锁定在各自落位**，候选只能填剩下的空路。
事故：自由求解在同分 ties 下会把已选英雄挤去补位、把主路让给候选（如盾山+鲁班大师都是单游走，求解会把盾山挪去对抗路让鲁班大师占游走），导致满员路被误判「还能塞人」、禁人榜溜进对方根本不缺的英雄。锁定已选落位后，候选落在未列出路才算「补位」（`laneBlocked`）。

**⑦ 束搜索剪枝三件套（`team-planner.mjs`，均实测标定，别随手调）。**
- 副路桶锚点折扣 `SUB_LANE_ANCHOR_FACTOR = 0.8`（:30）：多路英雄在「非主路」候选桶里打折，否则主路是别处的英雄带满锚点挤占副路桶（实测打野桶 8 席曾被 6 个主路对抗路的英雄占满），剪掉该路主路专家。0.8 取自扫描：0.9 时专家仍被剪（engage gap 9.74），0.8 起存活（gap 0.13）。
- 协同权重 `COMBO_DEGREE_WEIGHT = 4`（:28）：完整评分每条强组合给 22 分，锚点若只给 deg×2 会低估协同拼图，让高 deg 的后羿/伽罗被单卡强度高的英雄剪掉。实测权重 2/3 时 engage 不同种子互有约 9.74 缺口，4 起所有思路×种子窄/宽缺口收敛到 ≤0。
- 「只扩展能填空着列出路的英雄」闸门（`buildLineups` 内）：先按 `solveLineup` 算出当前部分阵容占掉哪些路，候选的列出路与空路无交集＝必然补位（−48 罚分下进不了束），提前剪掉省去整队评分。这是灵活分路口径的闸门（不是旧的「主路被占就剪」），束搜索耗时减半。

**⑧ AI 选人先补全对手最佳应对（`planPicks`，`b840c07`）。**
对手只露出几手时，按残缺阵容评分会漏掉他后续最佳应对。复用 Ban 侧补全机器：`inferOpponentStyle` 推断对手体系 → `buildLineups` 补满五人 → 拿那套阵容评估我方整套。对手五手已齐则不再推演，直接按其现有阵容评分。

**⑨ 复盘硬约束自动纠正（`repairReviewConsistency`，`b840c07`）。**
流水线 `normalizeReview → repairReviewConsistency → checkVerdictConsistency`（`review-pipeline.mjs` 的 `runReviewPipeline`）。模型违反硬约束时**按程序事实自动改**，不再只挂标记：版本强度违反③时移出 keyFactors / 改写「版本占优」措辞；胜负倾向跟随体系提示（`closure.hint.active` 优先于 `paths.side`），必要时翻转并镜像百分比。`review.repairs` 记纠正项（前端绿色块），`checkVerdictConsistency` 的软标记只留**未自动纠正**的出入。

**⑩ 其它标定。**
- avoid 重复惩罚：pick 减 **26**（≈补位候选第 1/2 名 adjusted 分差的 p90，整队尺度；14 翻不过鬼谷子这类约 25 分领先），ban 减 4（`ai-draft.mjs:377`）。
- 八维雷达（`RadarChart.vue` + `ReviewModal.vue:110`）：底层量与 structure 同口径，**百分位严格小于（0 归 0）**，轴标签 0-100、原始值移入悬停，蓝红叠加放对位层。

**⑪ 巅峰对决选人权交接（2026-12-01 修复）。**
双方各自秘密选满 5 人。`useDraft.confirmHero` 在**先选满的一方**落子后把 `peakSide` 交给对方，AI 回合靠这个切换触发；否则人机执蓝时人类先选满，`peakSide` 停在人类、AI 永远轮不到，第 7 局卡死。配套：`/api/ai-draft` 在 `isPeak` 时 `oppPicks` 一律按空处理（秘密选人，不能拿对手已选算针对），界面在 `peakRevealed` 前不渲染 AI 候选面板。别把「先选满交权」改成只在 AI 侧切换。

**⑫ 系列赛思路排期（藏招，2026-12-15）。**
「最强体系」是量出来的，不是拍的：`server/style-ranking.mjs` 启动时用全英雄池量每种思路能凑出的最佳五人整队分（束搜索 width 12 / perLane 8，种子固定 `series-plan`，约 100ms），当前数据下 **运营推进 250.0 > 强开团 227.7 > 抓单切入 224.5 > 保核心 210.7 > 版本答案 204.1 > 针对性 190.1**（换种子只有最强一档分值微动，排序不变；测试里钉了最强/最弱，数据变了要重新量）。排期规则（`shared/styles.mjs` 的 `planSeriesStyles`）：BO1 不排期；最后一局（BO3/BO5 的决胜局、BO7 第 7 局巅峰对决）用最强体系；之前的常规局保持现有轮转顺序，轮转撞到最强体系就让位给还没用过的次强思路；相邻两局一定不同，最强体系在最后一局之前不出现（BO7 常规六局只有五种可用，必然有一种重复，取名次最高且不与上一局相同的）。响应里的 `seriesPlan` 让界面显示「藏招 · 留「X」到第 N 局」。**英雄层「留人」仍不做**：实测软罚首抢 0/18 变化、硬留核心 15/18 局阵容降级，没有胜负模型时代价无法用数据约束。

---

## 5. 真实踩过的坑（照着这个避）

| 现象 | 根因 | 正确做法 |
|---|---|---|
| 数据文件 diff 虚增 3200 行 | 用 `JSON.stringify` 重写过 JSON，数组炸成一行一个元素，`traits` 键序从「按分路分组」变成「按数值升序」 | **不要用 JSON.parse+stringify 改这两个文件**。`105`/`581` 这种数字字符串当对象键时 JS 强制按数值升序枚举，保不住原顺序。要改就文本级编辑，保持单行数组格式 |
| 团战判「被封死」判反了 | 最初写「对方前排厚 2 点即封死」，导致前排 6 打 8 的一方被判三条路全封、对手反而占优 | 按**同一套指标比通过数**，且和闭环度共用 `teamfightParts()` 一个函数 |
| 保护链模板误套到无位移射手 | 门槛太松，莱西奥被当成保护链受益者 | 收紧为 `peel≥2 + dps≥3 + 机动≤1`，另加「封挡接输出」（`peel≥3 + dps≥3`）单列 |
| 「保核心」思路选出双游走 | 思路分没按出场名额折算 | 思路分按该英雄在阵容里实际占位折算 |
| 禁人时误用选人加分 | 同一套 evaluate 两种情况复用 | 禁人时不计结构补强/补位加分，排序改 `impact*8 + adjusted*0.25` |
| 禁人禁到对方已满员路的英雄 | 自由求解同分 ties 把已选英雄挤去补位、让出主路（见第 4 节⑥） | 评估再加一手时锁定已选落位，候选只填空路 |
| 禁人面板同一套阵容显示成两条 | 名单顺序不同导致拼接 key 不同 | `planKeyOf` **先排序再拼**，再按 key 去重 |
| 同一对英雄两条协同串台 | `synergyNotes` 按英雄对匹配，一对多时错位 | 按**组合名**匹配 + 已用集合去重 |
| 元流之子先选占对抗路，司空震被丢弃 | 分路是「主路先到先得」 | 五路整体求解 `solveLineup` + 手动拖拽兜底 + 副路灵活指派（第 4 节⑥⑦） |
| 模型把内部编号写进正文 | prompt 只说「引用事实」，没说「别把编号念出来」 | 正文禁编号、编号只放 `factKeys`（`meta.`/`closure.` 也禁） |
| 版本强度算出来和直觉相反 | 以为某阵容版本占优，实算 58:74，因为对手拿了 T0 曹操(93)/沈梦溪(84) | 别用印象判断强弱，先跑分析脚本看 `scoreOf` 实际分值；0 场是「无样本」不是「弱」 |
| BO7 第 7 局人类先选满后卡死 | `peakSide` 只在 AI 选满后切回人类；人类先选满时没人交权，AI 永远轮不到 | 先选满的一方在 `confirmHero` 里交还选择权（第 4 节⑪） |
| 组件 prop 叫 `style` 时拿到 `undefined` | `style` 是 Vue 保留属性，编译器按样式走 `normalizeStyle`，`null` 变成 `undefined`，数组/字符串还会被改写；每次开局都有一条 dev 警告 | 组件 prop 不要叫 `style`（改成 `aiStyle`），其余保留名（`class`/`key`/`ref`）同理 |
| 改了代码 live 响应却没变 | `node --watch` 监听进程是改代码前起的，跑的还是旧逻辑 | 验证前确认进程真加载了新代码（看响应有没有新字段），必要时按 PID 重启 |

**环境坑：** 跑测试看到 exit code 143，那是主动 kill 旧进程的信号，不是测试失败。

---

## 6. 工作规矩（原作者明确要求过，硬的）

1. **不要主动 `git commit` / `git push`。** 改完本地验证，等人确认。授权是**按批**的：同一句「提交推送」=两者都做；没授权就只改本地。
2. **修一处跑一次测试。** 不要攒一堆改动最后一起跑，出问题定位不了。
3. **最小改动优先，不要重写。** 复杂度在数据口径和阈值标定上，不在代码结构上。看到不顺眼的文件结构先放着。
4. **新增阈值必须给依据。** 从真实分布取分位/实测扫描，不要拍数字，写进测试里。
5. **改数据 JSON 前先看第 5 节第一个坑。**
6. **前端改完要真的渲染看一眼。** 临时挂载组件 + 桩 fetch + 截图，验完删掉临时文件（原作者就是这么验的）。curl/JSON 通过 ≠ 功能验证通过。
7. **交付前 `npm test` 和 `npm run build` 必须都绿。**

---

## 7. 已知限制（不是 bug，是没做）

- 组合库与宏观七维是**按英雄机制人工标注**，不是官方数据。理解不同就改 JSON（注意第 5 节第一个坑）
- 赛季数据是快照，手动 `npm run stats:fetch` 才更新；出场不足 15 场参考价值有限
- 五轴分值是相对量，能横向比阵容，不能跨对局纵向比
- AI 是程序化权重（版本强度/组合协同/临场针对）+ 整队束搜索，不是真的战术板推演
- 「藏招」（思路排期）已做（见第 4 节⑫）；英雄层「留人」仍未做——没有胜负模型时代价无法用数据约束，见第 8 节
- 记录存在本机 localStorage（`wzry-bp-series-state`，约 5MB 上限）；换浏览器/清缓存会丢，跨设备仍靠导出 JSON
- 移动端（≤900px）已适配：单列、英雄池随页面滚动、确认栏吸底、复盘铺满；分路面板的拖拽换位在触屏上未做专门处理

> 注：旧版这里曾写「分路对位只按主路落位，副路不自动补位」——**已在 `b840c07` 修掉**，多路英雄现在会走副路（第 4 节⑥⑦），别再当限制处理。

---

## 8. 剩下的活（按价值排序）

**P0 · 藏招已做，留人待定。**
- **藏招（思路排期）**：2026-12-15 完成，见第 4 节⑫。实测思路上限排序，最强体系留到最后一局。
- **留人（英雄层）**：仍未做。2026-12-01 扫描了三种口径，结论是**没有系列赛比分/胜负模型时，「留人」的代价无法用数据约束**：
  1. 按「未来思路契合度增益最大」挑一人软罚 26：18 个（种子×局号）样本里首抢 **0/18** 变化，等于没实现；
  2. 从当前最优五人方案里挑未来更强的一人硬留：15/18 阵容变化，但前几局阵容质量明显下降（等于主动让局）；
  3. 最强体系核心五人软留：11/12 阵容变化，同样降质量。

  想做的话先补「每局胜负记录」（没有它，「关键局」和「该不该拼」无从判断），再谈罚分强度。别直接拍一个权重上线。

**P1 · BO7 人机完整路径。** 已修（2026-12-01，见第 2 节与第 4 节⑪），全 7 局实机跑通。

**P2 · 复盘弹窗补 AI 选人历史。** 已做（2026-12-01，见第 2 节），复盘底部逐手展开。

**P3 · 记录持久化。** 已做（2026-12-01，localStorage，见第 2 节）。

**P4 · 移动端适配。** 已做（2026-12-15）：≤900px 单列布局，390×844 / 820×1180 实测无横向溢出；触屏拖拽换位未专门处理。

**P6 · 复盘流水线可单测。** 已做（2026-12-15）：`server/review-pipeline.mjs` + `tests/review-pipeline.test.ts` 22 项，搬迁前后行为逐字节比对一致。

**P5（原作者暂缓，别擅自做）· 复盘结果缓存、版本措辞的语义检测。** 这两项讨论过但明确推迟，先放着。

**不建议做的：** 重写五轴模型（口径刚标定完）、换掉 factKey 机制（防幻觉核心）、给 AI 加「像人」的随机性（已做候选洗牌+同分抖动，再加不可复现）、随手调第 4 节⑦的剪枝常数。**不要**自己拍一个权重把复盘判定往「更悬殊」方向推——判定从 42:58 标到 60:40 是靠修正口径得来的，不是调系数。

---

## 9. `docs/` 的构成

`docs/NBA-DRAFT-HANDOFF.md`（别项目交接文档，误提交）已在 `b533ed1` 经确认删除；旧提交或旧记忆里若再提到它，一律当历史处理。

`docs/` 下另外 5 个 `.jpg` 是 README 实拍截图，**要留**：setup 开场 / draft BP 界面 / complete 完成页 / lineup 分路排布 / review 复盘弹窗。complete 与 review 的内容曾与图注互换，2026-11-13 重拍时已归位，别再换回去。

---

## 10. 一句话总结

**这是个「数据口径比代码结构重要」的项目。** 代码量不大，但每个阈值后面都有一局真实复盘的争论或一次实测扫描。你要改的是口径和展示，不是架构。动手前跑 `npm test` 确认 191 项绿，动手后跑同样的命令确认还是绿的，交付前 `npm run build` 也要绿。