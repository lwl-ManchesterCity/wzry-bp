# 王者荣耀 KPL 征召模拟器 · AI 教练算法开发规范（COACH_SPEC）

> 本规范可直接作为 Prompt 发给任意大模型（Claude / GPT / DeepSeek / Qwen / Kimi 等），让其独立编写一份纯 JS 的 BP 教练模块 `coaches/<model>/coach.js`。
> 所有参赛教练将在 **同一套权威裁判引擎（v4.2）** 下进行 BO5 / BO7 全局 BP 循环赛与玩家对战评测。

---

## 1. 任务目标

请你扮演一名 **王者荣耀 KPL 顶级主教练 + 算法工程师**，编写一个 **纯 JavaScript（ES Module）** 的 BP（Ban/Pick）决策模块：

- 输出单个文件：`coach.js`
- 必须导出工厂函数：`export function createCoach(context)`
- 必须在 **浏览器端与 Node.js 端通用**：
  - **禁止**使用 `node:fs`、`node:path`、网络请求（`fetch`）、第三方 npm 包或外部 API
  - **禁止**修改传入的 `draftState` 或 `context` 中的原始数据
  - 单步决策耗时须控制在 **150ms 以内**（纯同步函数，不要 `async`）
  - 严禁调用裁判引擎作弊（请基于对游戏与 BP 博弈的理解独立设计你的评分、搜索与博弈策略）

---

## 2. 模块导出与接口协议

```js
export function createCoach(context) {
  return {
    id: 'your-model-id',           // 唯一英文 ID，如 'claude-sonnet' / 'gpt-5' / 'deepseek-r1'
    name: '你的教练名称',            // 界面展示名，如 'Claude 战术教练'
    tagline: '一句话特色标签',       // ≤ 20 字，如 '双核联动 · 反制卡池 · 全局留牌'

    /**
     * 每一手 Ban 或 Pick 时调用（同步返回）
     * @param {DraftState} draftState
     * @returns {CoachDecision}
     */
    decide(draftState) {
      return {
        heroId,      // 必填：number，必须严格存在于 draftState.available 中！
        heroName,    // 可选：string，英雄中文名
        reason,      // 必填：string，简短中文理由（20–60 字），解释这一手为什么选/禁
        style: {     // 可选：本局执教思路标签
          key: 'custom',
          label: '强开冲阵',
          summary: '简短描述本局打法思路',
        },
        shortlist: [ // 可选：你评估的前 3–5 名候选，便于复盘透视
          {
            heroId: 128,
            name: '曹操',
            lane: '对抗路',
            score: 88.5,
            reasons: ['版本 T0 战边', '补齐前排与切入'],
            lineup: null,
            banImpact: null,
            banTarget: null,
          },
        ],
      }
    },
  }
}
```

---

## 3. 传入参数说明

### 3.1 `context`（初始化时传入一次，全量本地数据）

| 字段 | 类型与结构 |
|---|---|
| `heroes` | `Array<{ id: number, name: string, title: string, classId: number, laneIds: number[] }>`（全量 133 名英雄）<br>`classId`：`1` 战士 / `2` 法师 / `3` 坦克 / `4` 刺客 / `5` 射手 / `6` 辅助<br>`laneIds`：数组第 1 项为主路，后续为副路；`1` 对抗路 / `2` 打野 / `3` 中路 / `4` 发育路 / `5` 游走 |
| `heroMap` | `Map<number, Hero>`，按 `heroId` 快速查询英雄对象 |
| `synergy` | `{ traits, combos }`：<br>- `traits[String(id)]` = `[front, engage, peel, poke, burst, sustain, mobility, control, phase, damage]`<br>  前 8 项为 `0–3` 整数（前排/开团/保人/消耗/爆发/续航/机动/控制）；`phase` 为 `'early' \| 'mid' \| 'late'`；`damage` 为 `'phys' \| 'magic' \| 'true' \| 'mixed'`<br>- `combos`：`Array<{ ids: number[], name: string, tier: 'strong' \| 'conditional', mechanism: string }>`（精选强协同组合库，含 2025–2026 新英雄组合） |
| `macro` | `{ traits }`：<br>- `traits[String(id)]` = `[dps, aoe, waveclear, siege, flank, lanePressure, controlResist]`（均 `0–3`：持续输出/范围伤害/清线/推塔/绕后切入/对线压制/抗控） |
| `kplStats` | `{ heroes: { [id]: { name, job, lane, games, winRate } } }`（2026 KPL 年度总决赛职业数据快照；未登场时 `games = 0, winRate = null`） |
| `metaTiers` | `{ tierScores: { T0: 90, 'T0.5': 82, T1: 72, T2: 58, T3: 45, T4: 34 }, heroes: { [id]: { tier, tag } } }`（全量 133 英雄巅峰赛 1350+ 与社区梯度共识） |
| `counters` | `{ rules: Array<{ id, tag, tier: 'hard' \| 'soft', counters: number[], targets: number[], reason: string }> }`（19 组 KPL 核心机制克制表，如东皇/张良克高机动、伽罗破盾、庄周解控等） |

### 3.2 `draftState`（每一手决策时传入）

```ts
interface DraftState {
  settings: {
    mode: 'single' | 'global'   // single = 普通对局（无 Ban 直选）；global = KPL 全局 BP
    format: 1 | 3 | 5 | 7       // BO1 / BO3 / BO5 / BO7
    ruleset: 'kpl2026'          // KPL 2026：每方 5 Ban（2+3 分段），单局 20 手
  }
  currentGame: {
    number: number              // 当前第几局（从 1 开始）
    isPeak: boolean             // 是否为 BO7 第 7 局巅峰对决（无 Ban 盲选，双方不可见对方选人）
    actions: Array<{
      side: 'blue' | 'red'
      type: 'ban' | 'pick'
      heroId: number
    }>
  }
  previousGames: Array<{        // 前面已经打完的小局记录（用于全局 BP 英雄池规划与藏招）
    number: number
    actions: Array<{ side: 'blue' | 'red', type: 'ban' | 'pick', heroId: number }>
  }>
  available: number[]           // 当前合法可选 / 可禁的 heroId 列表（已自动过滤已选、已禁与全局已用）
  side: 'blue' | 'red'          // 当前轮到你操作的阵营
  type: 'ban' | 'pick'          // 当前操作类型
  seed: string                  // 系列赛随机种子（建议用确定性哈希做同分打散，不要 Math.random）
  seriesIndex: number           // 系列赛序号
}
```

---

## 4. 规则与裁判评分维度（供你制定执教策略）

你面对的是真实的 KPL 征召规则与多维裁判评估，优秀教练应同时兼顾：

1. **五路完整与阵容闭环（最重要）**：
   - 必须凑齐五路（对抗路 / 打野 / 中路 / 发育路 / 游走），避免撞路补位；多路摇摆英雄（`laneIds.length > 1`）可走副路。
   - 阵容需要兼顾：**前排承伤**（`front` 合计 ≥ 6）、**主动开团**（`engage >= 3`）、**后排保护**（有脆皮大核时需 `peel >= 2`）、**混伤结构**（避免 4+ 纯物理或纯法术）、**控制链**与**成型强协同**。
2. **经济分配与手长结构（化学反应）**：
   - 避免选出 4 个高吃钱大核互相抢经济（发育冲突），合理搭配蓝领坦野/工具人中辅让经济。
   - 避免全短手近战阵容被对手长手远程消耗风筝。
3. **机制克制与反制博弈**：
   - **Pick 反制**：观察对手已选核心，针对性拿硬克制（如对手拿镜/公孙离/貂蝉考虑东皇/张良，对手多盾考虑伽罗，对手强开连控考虑庄周）。
   - **Ban 保护 & 二段卡池**：一阶段封锁版本 T0/拆对手体系；二阶段（对手已选 3 人）重点卡对手**尚未选出的空缺分路**，或提前 Ban 掉天克我方已选核心的英雄。
4. **全局 BP 系列赛规划（BO3 / BO5 / BO7）**：
   - 全局 BP 下自己用过的英雄后续小局不能再用；合理分配 T0/T0.5 稀缺王牌，不要前两局把同分路强势英雄全打空，为决胜局留好体系底牌。
   - BO7 第 7 局巅峰对决（`isPeak === true`）无 Ban 且看不到对手选人，直接拿出最强完整体系即可。

---

## 5. 交付要求

1. 请直接输出完整的、可直接运行的 `coach.js` 代码（纯 ES Module，无外部依赖）。
2. 代码顶部用注释简述你的 **核心 BP 执教哲学与算法思路**。
3. 请确保在任何极端局势（包括 `available` 只剩少量英雄、巅峰对决盲选、普通对局无 Ban）下都不会报错，且返回值 `heroId` 必定在 `draftState.available` 中。
