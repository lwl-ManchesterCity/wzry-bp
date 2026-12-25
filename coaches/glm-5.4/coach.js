/**
 * GLM-5.4 战术教练
 *
 * 核心 BP 执教哲学：整队视角、稀缺先锁、卡池断路、每局全力。
 *
 * 算法思路（全部自研，不调用裁判引擎，只读 context 里的原始数据）：
 * 1. 版本强度：以巅峰赛梯度榜为准，底牌分 = 梯度分；KPL 胜率只对大样本做 ±3 分以内的微调，
 *    不再按登场场次加热度分（梯度榜比 KPL 旧快照新，按场次加权会压低新晋 T0/T0.5）。
 * 2. 整队评估：五路落位代价 → 七项闭环硬约束（前排 ≥ 6、硬开团点、脆皮大核配保人、混伤、
 *    强势期对齐、成型强协同、胜利路径）+ 非体系双游走约束（第二名主路游走明显扣分，
 *    有正印中单且带可摇摆中路的游走时只扣一点）→ 控制/清线/手长/经济/对线结构分
 *    → 协同加成（组合库 + 按满级特质推导的保护链/开团接火等）→ 对已知对手的机制克制与结构对位
    （克制给足分量：针对对手核心拿硬克、避开被克制的核心，Ban 掉天克我方核心的英雄）。
 * 3. 每一手 Pick 只问「它能凑出的最强五人闭环」：剩 1–2 人时按缺路精确枚举补全，
 *    剩 3–4 人时束搜索补全；两种补全都遵守同组形态互斥（pickGroup，如元流之子的五个职业）。
 *    单手位再扣「队友被抢/被 Ban 的期望损失」与「核心过早暴露被反制的威胁」。
 * 4. 每一手 Ban = 对手最佳补全的降幅 + 保护我方核心 − 我方自损；对手英雄池按其全局已用精确剔除，
 *    已被任一方选走的形态组不再浪费 Ban 位。
 * 5. 系列赛不留牌：竞技场逐局裁决，实测前几局藏牌丢掉的小局多于留牌换回的，所以每局都派当前最强体系。
 */

const LANE_NAMES = ['对抗路', '打野', '中路', '发育路', '游走']
const ALL_LANES = 31
const DEFAULT_TIER_SCORES = { T0: 90, 'T0.5': 82, T1: 72, T2: 58, T3: 45, T4: 34 }
const REASON_TAIL = '保持五路闭环与团战成型'
// 五路落位代价：主路 0 / 副路 2.5 / 第三路 6。
// 去未列出的路补位记 60：五路完整是第一优先级，必须压过一个英雄靠协同与版本强度能拉开的任何差距（约 40 分），
// 所以只有池子里确实凑不齐五路时才会出现，那时所有候选同罚、不影响相对选择。
const LANE_FIT = [0, 2.5, 6]
const OFF_LANE = 60

// KPL 胜率微调：只信大样本（登场越多越接近全额），换算后夹在 ±3 分内；登场场次本身不加分
const KPL_GAIN = 0.2
const KPL_TRUST_GAMES = 40
const KPL_MAX_ADJUST = 3

// 非体系双游走：队内第二名主路游走的扣分，量级对齐「一项闭环不达标」；
// 有正印中单、且游走里有可摇摆中路的（体系双辅）只扣一点
const ROAM_PENALTY = 12
const ROAM_SYSTEM_PENALTY = 1.6
// 「可摇摆中路的游走」豁免名单：大乔 191 / 孙膑 118 / 少司缘 577。
// v7.0 规则原文把少司缘写成了 582（数据里 582 是主路中路的元流之子·法师），两个 ID 都留着，582 不会被触发。
const MID_FLEX_ROAM_IDS = [191, 118, 577, 582]

// 束搜索宽度 / 每个节点展开数 / 精修精确降幅的候选上限 / 精修范围（近似分落后第一名不超过多少）/ 稀缺判断的候选数
const BEAM_WIDTH = 6
const BEAM_BRANCH = 16
const REFINE_TOP = 8
const REFINE_MARGIN = 2.5
const SCARCITY_TOP = 3
// 单步耗时保护：二次搜索超过这个预算就跳过。
// 取值高于正常耗时（本机最慢约 35ms），正常情况下不触发、决策保持确定性；
// 机器变慢或 JIT 抖动时在这里截断，给 150ms 上限留足余量。
const TIME_BUDGET_MS = 50
// 补全时「自由位」只在需求分前多少名里选
const FREE_SLOT_TOP = 40
// 预热规模：整队评估次数 / 补全搜索轮数（只在创建教练时跑一次）
const WARMUP_EVALS = 6000
const WARMUP_SEARCHES = 40

// aggregate 输出槽位
const A_BASE = 0
const A_FRONT = 1
const A_ENGAGE = 2
const A_EMAX = 3
const A_PEEL = 4
const A_POKE = 5
const A_BURST = 6
const A_SUSTAIN = 7
const A_MOB = 8
const A_CTRL = 9
const A_DPS = 10
const A_AOE = 11
const A_WC = 12
const A_SIEGE = 13
const A_FLANK = 14
const A_CR = 15
const A_PHYS = 16
const A_MAGIC = 17
const A_OTHER = 18
const A_EARLY = 19
const A_LATE = 20
const A_CARRIES = 21
const A_TRUEMIX = 22
const A_SQUISHY = 23
const A_LANE = 24
const A_FLANKERS = 25
const A_LANE0 = 26 // 26–30：按主路拆开的对线强度
const A_PROTECTORS = 31
const A_FRAGILE = 32
const A_ROAM = 33 // 主路游走人数
const A_MIDFLEX = 34 // 其中在豁免名单里的游走人数
const A_PMID = 35 // 正印中单（主路中路）人数
const AGG_SLOTS = 36

// 衍生协同判定用的英雄标志位（按特质推导，不依赖组合库；除保人型外都要求特质满级 3）
const F_PROTECTOR = 1 // 保人型
const F_FRAGILE = 2 // 零位移的持续输出核心
const F_ENGAGER = 4 // 硬开团点
const F_AOE_DMG = 8 // 范围伤害
const F_POKER = 16 // 远程消耗
const F_WAVE = 32 // 快速清线
const F_SIEGE = 64 // 塔外点塔
const F_LANER = 128 // 对线压制
const F_FLANKER = 256 // 侧翼切入
const F_ASSASSIN = 512 // 爆发跟进
const F_MOBILE_DPS = 1024 // 自带位移的持续输出位
const F_ANCHOR = 2048 // 带保人的封挡型前排

// 执教思路标签：按整队特质判定（读 aggregate 的输出），先命中先用
const STYLES = [
  [(a) => a[A_ENGAGE] >= 6 && a[A_FRONT] >= 8, 'engage', '强开团控', '多点先手配足量前排，主动开团打乱对手阵型'],
  [(a) => a[A_POKE] >= 6, 'poke', '消耗风筝', '手长消耗拉扯，避免被近身，靠范围伤害磨血量'],
  [(a) => a[A_SIEGE] >= 6 || a[A_FLANK] >= 6, 'split', '分推推进', '清线推进与绕后切入并行，靠兵线压力换资源'],
  [(a) => a[A_EARLY] >= 3, 'tempo', '前期节奏', '强势期靠前，前期滚雪球速推结束比赛'],
  [(a) => a[A_LATE] >= 3 && a[A_DPS] >= 8, 'scaling', '后期大核', '保大核发育，前排控场拖到成型期接管比赛'],
  [(a) => a[A_AOE] >= 7 && a[A_CTRL] >= 5, 'aoe', '团控连锁', '范围控制接范围伤害，正面团战一锤定音'],
  [(a) => a[A_SUSTAIN] >= 4, 'sustain', '续航反打', '续航回复拉长团战，先手换血后反打收尾'],
]

// 征召顺位：B/R = 蓝/红方，n/p = 禁/选
function parseOrder(text) {
  const steps = []
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (ch !== 'B' && ch !== 'R') continue
    steps.push([ch === 'B' ? 'blue' : 'red', text[i + 1] === 'n' ? 'ban' : 'pick'])
    i += 1
  }
  return steps
}

const ORDER_KPL = parseOrder('BnRnBnRn BpRpRpBpBpRp RnBnRnBnRnBn RpBpBpRp')
const ORDER_CLASSIC = parseOrder('BnRnBnRn BpRpRpBpBpRp RnBnRnBn RpBpBpRp')
const ORDER_SINGLE = parseOrder('BpRpRpBpBpRp RpBpBpRp')

/** 这一手之后、我的下一手之前对手能插入的 Pick/Ban 数，以及之后对手剩余 Pick 总数 */
function interventionsAfter(order, step, side) {
  let picks = 0
  let bans = 0
  let oppPicksAfter = 0
  for (let s = step + 1; s < order.length; s += 1) {
    const [who, what] = order[s]
    if (who === side) break
    if (what === 'pick') picks += 1
    else bans += 1
  }
  for (let s = step + 1; s < order.length; s += 1) {
    if (order[s][0] !== side && order[s][1] === 'pick') oppPicksAfter += 1
  }
  return { picks, bans, oppPicksAfter }
}

/** 确定性字符串哈希，用来做同分打散（不使用 Math.random） */
function hash32(text) {
  let h = 2166136261 >>> 0
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h >>> 0
}

/** 单调计时（浏览器与 Node 通用） */
const nowMs = () => (typeof performance !== 'undefined' && performance.now ? performance.now() : Date.now())

const round1 = (value) => Math.round(value * 10) / 10
const byValueDesc = (a, b) => b.value - a.value
const byScoreDesc = (a, b) => b.score - a.score

export function createCoach(context) {
  const ctx = context || {}
  const heroes = Array.isArray(ctx.heroes) && ctx.heroes.length
    ? ctx.heroes
    : ctx.heroMap && typeof ctx.heroMap.values === 'function'
      ? [...ctx.heroMap.values()]
      : []
  const synergy = ctx.synergy || {}
  const macro = ctx.macro || {}
  const kplStats = ctx.kplStats || {}
  const metaTiers = ctx.metaTiers || {}
  const counters = ctx.counters || {}

  const list = heroes.filter((hero) => hero && hero.id !== undefined && hero.id !== null && Number.isFinite(Number(hero.id)))
  const N = list.length
  const idxOf = new Map()

  if (!N) {
    return {
      id: 'glm-5.4',
      name: '奶茶（GLM-5.4）',
      tagline: '整队闭环 · 稀缺先锁 · 精确卡池',
      decide(draftState) {
        const first = draftState?.available?.[0]
        if (first === undefined || first === null) return null
        return { heroId: Number(first), reason: '缺少英雄数据，按可用列表首项落子' }
      },
    }
  }

  // ===================================================================
  // 1. 静态表（只建一次）
  // ===================================================================
  const ID = new Int32Array(N)
  const NAME = new Array(N)
  const TAG = new Array(N)
  const TIER = new Array(N)
  const CLASS = new Int8Array(N)
  const LANE_BITS = new Int8Array(N)
  const PRIMARY = new Int8Array(N)
  const IS_ROAM = new Uint8Array(N)
  const IS_MID = new Uint8Array(N)
  const IS_MIDFLEX = new Uint8Array(N)
  const GROUP = new Int32Array(N)
  const FIT = new Float32Array(N * 5).fill(OFF_LANE)
  const FRAGILE = new Uint8Array(N)
  const FRONT = new Int8Array(N)
  const ENGAGE = new Int8Array(N)
  const PEEL = new Int8Array(N)
  const POKE = new Int8Array(N)
  const BURST = new Int8Array(N)
  const SUSTAIN = new Int8Array(N)
  const MOB = new Int8Array(N)
  const CTRL = new Int8Array(N)
  const DPS = new Int8Array(N)
  const AOE = new Int8Array(N)
  const WC = new Int8Array(N)
  const SIEGE = new Int8Array(N)
  const FLANK = new Int8Array(N)
  const LP = new Int8Array(N)
  const CR = new Int8Array(N)
  const PHASE = new Int8Array(N)
  const DMG = new Int8Array(N)
  const POWER = new Float32Array(N)
  const IMP = new Float32Array(N)
  const CARRY = new Uint8Array(N)
  const FLAG = new Int16Array(N)
  const LANE_SCORE = new Float32Array(N)
  // C_HIT[克制方 * N + 被克制方]：2 硬克制 / 1 软克制
  const C_HIT = new Uint8Array(N * N)
  // COMBO_W[a * N + b]（a < b）：1 强协同 / 0.35 条件协同
  const COMBO_W = new Float32Array(N * N)
  // COMBO_STRONG[a * N + b]：算「成型强协同」的组合库强协同或保护链
  const COMBO_STRONG = new Uint8Array(N * N)
  const COMBO_NAME = new Map()
  const PARTNER = new Array(N)
  // THREAT_OF[被克制方] = [[克制方, 级别], ...]
  const THREAT_OF = new Array(N)

  const num = (value, fallback = 0) => {
    const n = Number(value)
    return Number.isFinite(n) ? n : fallback
  }
  const clamp3 = (value) => Math.max(0, Math.min(3, Math.round(num(value))))
  const pairKey = (a, b) => (a < b ? a * N + b : b * N + a)

  const tierScores = { ...DEFAULT_TIER_SCORES, ...(metaTiers.tierScores || {}) }
  const traitSource = synergy.traits || {}
  const macroSource = macro.traits || {}
  const tierSource = metaTiers.heroes || {}
  const statSource = kplStats.heroes || {}
  const midFlexIds = new Set(MID_FLEX_ROAM_IDS)
  const groupIndex = new Map()
  const tierFallback = Number.isFinite(Number(tierScores.T2)) ? Number(tierScores.T2) : 58

  list.forEach((hero, i) => {
    const id = Number(hero.id)
    idxOf.set(id, i)
    ID[i] = id
    NAME[i] = String(hero.name ?? id)
    CLASS[i] = num(hero.classId)
    PRIMARY[i] = 4

    // 同组形态互斥用的组号：pickGroup 只认非空字符串与有限数字（和引擎按值判等一致），其余各自成组
    const rawGroup = hero.pickGroup
    const groupKey = typeof rawGroup === 'string' && rawGroup ? `g:s:${rawGroup}`
      : typeof rawGroup === 'number' && Number.isFinite(rawGroup) ? `g:n:${rawGroup}` : `s:${id}`
    if (!groupIndex.has(groupKey)) groupIndex.set(groupKey, groupIndex.size)
    GROUP[i] = groupIndex.get(groupKey)

    const lanes = []
    for (const raw of Array.isArray(hero.laneIds) ? hero.laneIds : []) {
      const lane = Number(raw)
      if (Number.isInteger(lane) && lane >= 1 && lane <= 5 && !lanes.includes(lane)) lanes.push(lane)
    }
    lanes.forEach((lane, order) => {
      LANE_BITS[i] |= 1 << (lane - 1)
      FIT[i * 5 + lane - 1] = LANE_FIT[Math.min(order, 2)]
    })
    if (lanes.length) PRIMARY[i] = lanes[0] - 1
    // 主路游走 / 正印中单 / 可摇摆中路的游走：双游走约束只看主路，不看副路
    IS_ROAM[i] = lanes.length && lanes[0] === 5 ? 1 : 0
    IS_MID[i] = lanes.length && lanes[0] === 3 ? 1 : 0
    IS_MIDFLEX[i] = IS_ROAM[i] && midFlexIds.has(id) ? 1 : 0

    const trait = traitSource[String(id)]
    const t = Array.isArray(trait) ? trait : []
    FRONT[i] = clamp3(t[0])
    ENGAGE[i] = clamp3(t[1])
    PEEL[i] = clamp3(t[2])
    POKE[i] = clamp3(t[3])
    BURST[i] = clamp3(t[4])
    SUSTAIN[i] = clamp3(t[5])
    MOB[i] = clamp3(t[6])
    CTRL[i] = clamp3(t[7])
    PHASE[i] = t[8] === 'early' ? 0 : t[8] === 'late' ? 2 : 1
    DMG[i] = t[9] === 'magic' ? 1 : t[9] === 'true' ? 2 : t[9] === 'mixed' ? 3 : t[9] === 'phys' ? 0 : CLASS[i] === 2 ? 1 : 0

    const m = macroSource[String(id)]
    const mt = Array.isArray(m) ? m : []
    DPS[i] = clamp3(mt[0])
    AOE[i] = clamp3(mt[1])
    WC[i] = clamp3(mt[2])
    SIEGE[i] = clamp3(mt[3])
    FLANK[i] = clamp3(mt[4])
    CR[i] = clamp3(mt[6])
    LP[i] = clamp3(mt[5])

    const tierInfo = tierSource[String(id)]
    TIER[i] = tierInfo && tierInfo.tier ? String(tierInfo.tier) : ''
    TAG[i] = tierInfo && tierInfo.tag ? String(tierInfo.tag) : ''
    const tierScore = TIER[i] && Number.isFinite(Number(tierScores[TIER[i]])) ? Number(tierScores[TIER[i]]) : tierFallback

    // 底牌分以梯度榜为准。KPL 胜率只对大样本做微调：登场 40 场算一半可信，胜率每偏离 50% 十个点算 2 分，
    // 整体夹在 ±3 分内；登场场次不再折算成热度分。
    const stat = statSource[String(id)]
    const games = Math.max(0, num(stat?.games))
    // 胜率缺失或类型不对（null、空串、布尔）不能当成数值：只认 number
    const rawRate = stat?.winRate
    const winRate = typeof rawRate === 'number' ? rawRate : NaN
    let adjust = 0
    if (games > 0 && Number.isFinite(winRate)) {
      adjust = (winRate - 50) * KPL_GAIN * (games / (games + KPL_TRUST_GAMES))
      if (adjust > KPL_MAX_ADJUST) adjust = KPL_MAX_ADJUST
      else if (adjust < -KPL_MAX_ADJUST) adjust = -KPL_MAX_ADJUST
    }
    POWER[i] = tierScore + adjust

    // 高吃钱大核：输出/爆发高、不吃前排、非辅助
    const carryScore = 0.55 * DPS[i] + 0.45 * BURST[i]
      + (CLASS[i] === 5 ? 0.6 : 0) + (CLASS[i] === 4 ? 0.35 : 0)
      - 0.35 * FRONT[i] - (CLASS[i] === 6 ? 0.6 : 0)
    CARRY[i] = carryScore >= 1.5 ? 1 : 0
    IMP[i] = CARRY[i] ? 1 : CLASS[i] === 3 || CLASS[i] === 6 ? 0.45 : 0.7

    let flag = 0
    // 脆皮大核：零位移或低机动的远程英雄，被开就没人接
    const ranged = CLASS[i] === 2 || CLASS[i] === 5
    FRAGILE[i] = FRONT[i] <= 0 && MOB[i] <= 1 && ranged ? 1 : 0
    if (PEEL[i] >= 2) flag |= F_PROTECTOR
    if (FRONT[i] >= 2 && PEEL[i] >= 2) flag |= F_ANCHOR
    if (FRONT[i] <= 0 && MOB[i] <= 0 && DPS[i] >= 2) flag |= F_FRAGILE
    if (FRONT[i] <= 1 && MOB[i] >= 2 && DPS[i] >= 2) flag |= F_MOBILE_DPS
    if (ENGAGE[i] >= 3) flag |= F_ENGAGER
    if (AOE[i] >= 3) flag |= F_AOE_DMG
    if (POKE[i] >= 3) flag |= F_POKER
    if (WC[i] >= 3) flag |= F_WAVE
    if (SIEGE[i] >= 3) flag |= F_SIEGE
    if (LP[i] >= 3) flag |= F_LANER
    if (FLANK[i] >= 3) flag |= F_FLANKER
    if (BURST[i] >= 3) flag |= F_ASSASSIN
    FLAG[i] = flag

    // 对线强度：各路看重的特质不同（对抗路吃压制与续航，打野吃机动与爆发，游走吃开团与保护）
    const laneWeights = [
      [1.0, 0.0, 0.4, 0.8, 0.3],
      [0.5, 0.4, 0.0, 0.4, 0.8],
      [0.5, 0.4, 0.7, 0.0, 0.3],
      [0.6, 0.6, 0.7, 0.0, 0.3],
      [0.0, 0.0, 0.0, 0.0, 0.4],
    ]
    const w = laneWeights[PRIMARY[i]]
    LANE_SCORE[i] = w[0] * LP[i] + w[1] * DPS[i] + w[2] * POKE[i] + w[3] * SUSTAIN[i] + w[4] * MOB[i]
      + (PRIMARY[i] === 4 ? 0.8 * ENGAGE[i] + 0.8 * PEEL[i] + 0.4 * CTRL[i] : 0)
      + (PRIMARY[i] === 2 ? 0.4 * AOE[i] + 0.3 * WC[i] : 0)
      + (PRIMARY[i] === 1 ? 0.4 * BURST[i] : 0)

    PARTNER[i] = []
    THREAT_OF[i] = []
  })

  for (const combo of Array.isArray(synergy.combos) ? synergy.combos : []) {
    const members = (Array.isArray(combo?.ids) ? combo.ids : [])
      .map((raw) => idxOf.get(Number(raw)))
      .filter((v) => v !== undefined)
    const weight = combo?.tier === 'strong' ? 1 : 0.35
    for (let a = 0; a < members.length; a += 1) {
      for (let b = a + 1; b < members.length; b += 1) {
        const key = pairKey(members[a], members[b])
        if (COMBO_W[key] < weight) COMBO_W[key] = weight
        if (weight >= 0.9) COMBO_STRONG[key] = 1
        if (combo?.name && !COMBO_NAME.has(key)) COMBO_NAME.set(key, String(combo.name))
      }
    }
  }

  // 衍生协同：组合库之外，按特质也能推出的经典二人配合
  // 判定一律用满级(3)特质——只有顶级特质才构成体系级配合；同一对英雄可以同时成立多种，权重累加
  // 只有「保护链」算强协同，其余都只是条件协同
  const has = (i, bit) => (FLAG[i] & bit) !== 0
  const bothWays = (a, b, bitA, bitB) => (has(a, bitA) && has(b, bitB)) || (has(b, bitA) && has(a, bitB))
  const protectionChain = (a, b) => bothWays(a, b, F_PROTECTOR, F_FRAGILE)
  const derivedWeight = (a, b) => {
    const strong = protectionChain(a, b) ? 1 : 0
    let conditional = 0
    if (bothWays(a, b, F_ANCHOR, F_MOBILE_DPS)) conditional += 1 // 封挡接输出
    if (bothWays(a, b, F_ENGAGER, F_AOE_DMG)) conditional += 1 // 开团接火
    if (bothWays(a, b, F_FLANKER, F_ASSASSIN)) conditional += 1 // 切入收割
    if (bothWays(a, b, F_WAVE, F_SIEGE)) conditional += 1 // 推进压制
    if (bothWays(a, b, F_ANCHOR, F_POKER)) conditional += 1 // 消耗封锁
    if (has(a, F_LANER) && has(b, F_LANER)) conditional += 1 // 对线换血
    return strong ? strong : conditional ? Math.min(1.2, 0.36 * conditional) : 0
  }
  let laneMean = 0
  for (let a = 0; a < N; a += 1) {
    laneMean += LANE_SCORE[a]
    for (let b = a + 1; b < N; b += 1) {
      const key = pairKey(a, b)
      const w = derivedWeight(a, b)
      if (w > COMBO_W[key]) COMBO_W[key] = w
      if (has(a, F_PROTECTOR) && has(b, F_FRAGILE) || has(b, F_PROTECTOR) && has(a, F_FRAGILE)) COMBO_STRONG[key] = 1
    }
  }
  const LANE_MEAN = laneMean / N
  for (let a = 0; a < N; a += 1) {
    for (let b = 0; b < N; b += 1) {
      const w = COMBO_W[pairKey(a, b)]
      if (a !== b && w >= 0.4) PARTNER[a].push([b, w])
    }
  }

  // 兼容两种规则结构：实际数据 { by, against } 与规范文档 { counters, targets }
  for (const rule of Array.isArray(counters.rules) ? counters.rules : []) {
    const tier = rule?.tier === 'hard' ? 2 : 1
    const byList = [].concat(rule?.by ?? rule?.counters ?? []).map(Number)
    const targetList = [].concat(rule?.against ?? rule?.targets ?? []).map(Number)
    for (const by of byList) {
      const b = idxOf.get(by)
      if (b === undefined) continue
      for (const target of targetList) {
        const t = idxOf.get(target)
        if (t === undefined || t === b) continue
        if (C_HIT[b * N + t] < tier) C_HIT[b * N + t] = tier
      }
    }
  }
  for (let b = 0; b < N; b += 1) {
    for (let t = 0; t < N; t += 1) {
      const tier = C_HIT[b * N + t]
      if (tier) THREAT_OF[t].push([b, tier])
    }
  }

  // ===================================================================
  // 2. 整队评估
  // ===================================================================
  const AGG = new Float64Array(AGG_SLOTS)
  const AGG_AUX = new Float64Array(AGG_SLOTS)
  const AGG_SELECT = new Float64Array(AGG_SLOTS)

  function aggregate(ids, k, out) {
    let base = 0
    let front = 0
    let engage = 0
    let eMax = 0
    let peel = 0
    let poke = 0
    let burst = 0
    let sustain = 0
    let mob = 0
    let ctrl = 0
    let dps = 0
    let aoe = 0
    let wc = 0
    let siege = 0
    let flank = 0
    let cr = 0
    let phys = 0
    let magic = 0
    let other = 0
    let early = 0
    let late = 0
    let carries = 0
    let trueMix = 0
    let squishy = 0
    let protectors = 0
    let fragile = 0
    let roam = 0
    let midflex = 0
    let pmid = 0
    let lane = 0
    let flankers = 0
    let lane0 = 0
    let lane1 = 0
    let lane2 = 0
    let lane3 = 0
    let lane4 = 0
    for (let a = 0; a < k; a += 1) {
      const i = ids[a]
      base += POWER[i]
      const f = FRONT[i]
      const e = ENGAGE[i]
      front += f
      engage += e
      if (e > eMax) eMax = e
      peel += PEEL[i]
      poke += POKE[i]
      burst += BURST[i]
      sustain += SUSTAIN[i]
      mob += MOB[i]
      ctrl += CTRL[i]
      dps += DPS[i]
      aoe += AOE[i]
      wc += WC[i]
      siege += SIEGE[i]
      flank += FLANK[i]
      cr += CR[i]
      const d = DMG[i]
      if (d === 0) phys += 1
      else if (d === 1) magic += 1
      else {
        other += 1
        trueMix += d === 2 ? 1 : 0.5
      }
      const p = PHASE[i]
      if (p === 0) early += 1
      else if (p === 2) late += 1
      if (CARRY[i]) {
        carries += 1
        if (f <= 1) squishy += 1
      }
      if (PEEL[i] >= 2) protectors += 1
      if (FRAGILE[i]) fragile += 1
      roam += IS_ROAM[i]
      midflex += IS_MIDFLEX[i]
      pmid += IS_MID[i]
      lane += LANE_SCORE[i]
      if (FLANK[i] >= 2) flankers += 1
      const pLane = PRIMARY[i]
      if (pLane === 0) lane0 += LANE_SCORE[i]
      else if (pLane === 1) lane1 += LANE_SCORE[i]
      else if (pLane === 2) lane2 += LANE_SCORE[i]
      else if (pLane === 3) lane3 += LANE_SCORE[i]
      else lane4 += LANE_SCORE[i]
    }
    out[A_BASE] = base
    out[A_FRONT] = front
    out[A_ENGAGE] = engage
    out[A_EMAX] = eMax
    out[A_PEEL] = peel
    out[A_POKE] = poke
    out[A_BURST] = burst
    out[A_SUSTAIN] = sustain
    out[A_MOB] = mob
    out[A_CTRL] = ctrl
    out[A_DPS] = dps
    out[A_AOE] = aoe
    out[A_WC] = wc
    out[A_SIEGE] = siege
    out[A_FLANK] = flank
    out[A_CR] = cr
    out[A_PHYS] = phys
    out[A_MAGIC] = magic
    out[A_OTHER] = other
    out[A_EARLY] = early
    out[A_LATE] = late
    out[A_CARRIES] = carries
    out[A_TRUEMIX] = trueMix
    out[A_SQUISHY] = squishy
    out[A_LANE] = lane
    out[A_FLANKERS] = flankers
    out[A_LANE0] = lane0
    out[A_LANE0 + 1] = lane1
    out[A_LANE0 + 2] = lane2
    out[A_LANE0 + 3] = lane3
    out[A_LANE0 + 4] = lane4
    out[A_PROTECTORS] = protectors
    out[A_FRAGILE] = fragile
    out[A_ROAM] = roam
    out[A_MIDFLEX] = midflex
    out[A_PMID] = pmid
  }

  /** 结构分：满阵时七项闭环逐条硬约束；残阵把阈值按 k/5 等比缩放，只起「是否在轨道上」的引导作用 */
  function structScore(a, k) {
    const f = k / 5
    const full = k === 5
    const fail = 8 // 闭环项不达标的一次性罚分，必须压过任何协同收益
    let s = 0
    // 1) 前排承伤：合计 ≥ 6，差 1 点就等于体系不闭环
    if (a[A_FRONT] < 6 * f) s -= (full ? 5 : 2.2) * (6 * f - a[A_FRONT])
    else if (a[A_FRONT] >= 9 * f) s += 1.5
    // 2) 主动开团：至少一个 3 级硬开团点
    if (a[A_EMAX] >= 3) s += 2.5
    else if (full) s -= fail
    else if (a[A_ENGAGE] >= 5 * f) s += 1
    else s -= 3 + 1.2 * Math.max(0, 5 * f - a[A_ENGAGE])
    // 3) 后排保护：有零位移的远程大核时，队里必须有保人型
    if (a[A_FRAGILE] > 0) {
      if (a[A_PROTECTORS] === 0 && full) s -= fail
      else if (a[A_PEEL] >= 3 * f) s += 1.5
    } else if (a[A_SQUISHY] > 0 && a[A_PEEL] < 2 * f) {
      s -= 2.5 * (2 * f - a[A_PEEL])
    }
    // 4) 混伤结构：避免 4 人以上纯物理或纯法术
    const pure = a[A_PHYS] > a[A_MAGIC] ? a[A_PHYS] : a[A_MAGIC]
    if (pure > 3 * f) s -= (full ? fail / (pure - 3) : 3.5) * (pure - 3 * f)
    if (full) {
      if (a[A_PHYS] >= 1 && a[A_MAGIC] >= 1) s += 1.5
      if (a[A_OTHER] > 0) s += 0.5
    }
    // 控制链
    if (a[A_CTRL] >= 6 * f) s += 1.5
    else if (a[A_CTRL] >= 4 * f) s += 0.5
    else s -= 1.2 * (4 * f - a[A_CTRL]) + 1
    // 清线与推进
    if (a[A_WC] < 5 * f) s -= 5 * f - a[A_WC]
    else if (a[A_WC] >= 9 * f) s += 1
    if (a[A_SIEGE] <= 2 * f) s -= 1.5 * f
    // 持续输出：全爆发没有持续伤害打不了消耗和拆前排
    if (a[A_DPS] < 4 * f) s -= 2 * (4 * f - a[A_DPS])
    // 手长结构：全短手会被长手阵容风筝
    if (a[A_POKE] <= 2 * f) s -= 3 * f
    else if (a[A_POKE] >= 5 * f) s += 1
    if (a[A_MOB] <= 2 * f) s -= 1.5 * f
    // 经济分配：超过 3 个大核会互相抢经济，0 个大核没人打输出
    if (a[A_CARRIES] > 3 * f) s -= 3.5 * (a[A_CARRIES] - 3 * f)
    if (full && a[A_CARRIES] === 0) s -= 4
    // 5) 强势期节奏：主强势期至少 3 人对齐
    if (full) {
      const lead = Math.max(a[A_EARLY], Math.max(a[A_LATE], k - a[A_EARLY] - a[A_LATE]))
      if (lead < 3) s -= fail
      else if (lead >= 4) s += 1
    }
    if (a[A_SUSTAIN] >= 4 * f) s += 1
    if (a[A_AOE] >= 7 * f && a[A_CTRL] >= 5 * f) s += 1
    if (a[A_CR] >= 5 * f) s += 1
    // 对线强度：五条路各自的对线压制、续航、手长
    s += 0.5 * (a[A_LANE] - 5 * LANE_MEAN * f)
    // 6) 胜利路径：正面团战 / 推进拆塔 / 单抓分带，至少要有一条走得通
    if (full) {
      let paths = 0
      if (a[A_FRONT] >= 6 && a[A_EMAX] >= 2 && a[A_DPS] >= 5 && pure <= 3) paths += 1
      if (a[A_SIEGE] >= 7) paths += 1
      if (a[A_FLANKERS] >= 2) paths += 1
      s += paths === 0 ? -fail : 0.8 * (paths - 1)
    }
    // 7) 非体系双游走：队内第二名主路游走明显扣分；有正印中单、且游走里有可摇摆中路的（体系双辅）只扣一点。
    //    残阵里若已凑了两个不豁免的游走，后面怎么补都躲不掉，同样全额扣；带豁免游走但还缺正印中单的先扣一半。
    //    豁免只认恰好两名游走：三名及以上一律全额扣。
    if (a[A_ROAM] >= 2) {
      if (a[A_ROAM] === 2 && a[A_PMID] > 0 && a[A_MIDFLEX] > 0) s -= ROAM_SYSTEM_PENALTY * f
      else if (a[A_ROAM] === 2 && !full && a[A_MIDFLEX] > 0) s -= 0.5 * ROAM_PENALTY
      else s -= ROAM_PENALTY
    }
    return s
  }

  // 落位动态规划的滚动缓冲区：下标是「已被占用的分路」位掩码（5 路共 32 种）
  const DP_CUR = new Float64Array(32)
  const DP_NEXT = new Float64Array(32)

  /**
   * 五路落位代价：k 名英雄各落一路的最小总代价。
   * 主路互不冲突时直接为 0；否则对「已占用分路」做位掩码动态规划，
   * 穷举所有落位方案（含去未列出的路补位），结果精确且与英雄顺序无关。
   */
  function lanePenalty(ids, k) {
    let mask = 0
    for (let a = 0; a < k; a += 1) {
      const bit = 1 << PRIMARY[ids[a]]
      if (mask & bit) {
        mask = -1
        break
      }
      mask |= bit
    }
    if (mask !== -1) return 0
    let cur = DP_CUR
    let next = DP_NEXT
    cur.fill(Infinity)
    cur[0] = 0
    for (let a = 0; a < k; a += 1) {
      const row = ids[a] * 5
      next.fill(Infinity)
      for (let used = 0; used < 32; used += 1) {
        const base = cur[used]
        if (base === Infinity) continue
        for (let lane = 0; lane < 5; lane += 1) {
          const bit = 1 << lane
          if (used & bit) continue
          const target = used | bit
          const cost = base + FIT[row + lane]
          if (cost < next[target]) next[target] = cost
        }
      }
      const swap = cur
      cur = next
      next = swap
    }
    let best = Infinity
    for (let used = 0; used < 32; used += 1) {
      if (cur[used] < best) best = cur[used]
    }
    return best
  }

  function needMask(ids) {
    let union = 0
    for (let a = 0; a < ids.length; a += 1) union |= LANE_BITS[ids[a]]
    return ALL_LANES & ~union
  }

  function makeCtx(ids) {
    const a = new Float64Array(AGG_SLOTS)
    aggregate(ids, ids.length, a)
    return { ids: ids.slice(), n: ids.length, a }
  }

  // 机制克制的分量：硬克 ≈ 8.4、软克 ≈ 3.6（被克制方向略低），量级约等于两次 T1→T0 的升级。
  // 选人预筛、核心暴露风险与 Ban 的保护分用的是同一比例。
  /** 对位分：机制克制按已选对手全额计入，结构对位按对手已选比例加权（读 AGG） */
  function matchup(ids, k, opp) {
    const w = opp.n / 5
    const cw = 0.75 + 0.25 * w
    const o = opp.a
    const oids = opp.ids
    let s = 0
    for (let a = 0; a < k; a += 1) {
      const i = ids[a]
      const row = i * N
      for (let b = 0; b < oids.length; b += 1) {
        const j = oids[b]
        const hit = C_HIT[row + j]
        if (hit) s += (hit === 2 ? 8.4 : 3.6) * IMP[j] * cw
        const recv = C_HIT[j * N + i]
        if (recv) s -= (recv === 2 ? 7.2 : 3) * IMP[i] * (1 - (0.2 * CR[i]) / 3) * cw
      }
    }
    const disengage = AGG[A_PEEL] + 0.5 * AGG[A_CTRL]
    if (o[A_ENGAGE] >= 6 && disengage < 2.5 && AGG[A_MOB] < 4) s -= 2.5 * w // 被强开留不住人
    if (o[A_POKE] >= 6 && AGG[A_POKE] < 3 && AGG[A_MOB] < 5) s -= 2.5 * w // 被长手风筝
    if (AGG[A_POKE] >= 6 && o[A_POKE] <= 2 && o[A_MOB] < 5) s += 2 * w // 我方手长压制
    if (o[A_FRONT] >= 9 && AGG[A_TRUEMIX] + 0.25 * AGG[A_DPS] < 2.5) s -= 2 * w // 打不动前排
    if (o[A_BURST] >= 8 && AGG[A_PEEL] < 2 && AGG[A_SQUISHY] > 0 && AGG[A_MOB] < 4) s -= 1.5 * w // 大核被秒
    if (AGG[A_ENGAGE] >= 6 && o[A_PEEL] + 0.5 * o[A_CTRL] < 2.5) s += 2 * w // 对手缺脱战手段
    if (AGG[A_FRONT] >= 9 && o[A_DPS] < 4) s += 1.5 * w // 对面拆不动前排
    // 分路对位：对手已选出某一路时，比较同一路的对线强度
    let laneDiff = 0
    for (let lane = 0; lane < 5; lane += 1) {
      if (o[A_LANE0 + lane] > 0) laneDiff += AGG[A_LANE0 + lane] - o[A_LANE0 + lane]
    }
    s += 0.3 * laneDiff
    return s
  }

  /** 整队分 = 平均底牌分 + 结构分 + 协同分 + 对位分 − 落位代价 */
  function evalLineup(ids, k, opp) {
    if (k === 0) return 0
    aggregate(ids, k, AGG)
    let score = AGG[A_BASE] / k + structScore(AGG, k) - lanePenalty(ids, k)
    let formed = 0
    for (let a = 0; a < k; a += 1) {
      for (let b = a + 1; b < k; b += 1) {
        const key = pairKey(ids[a], ids[b])
        score += 7 * COMBO_W[key]
        if (COMBO_STRONG[key]) formed = 1
      }
    }
    // 一条强协同都没有：五人各打各的，体系算不上闭环
    if (k === 5 && !formed) score -= 8
    if (opp) score += matchup(ids, k, opp)
    return score
  }

  // ===================================================================
  // 3. 补全搜索
  // ===================================================================
  const MARK = new Uint8Array(N)
  const MARK_POOL = new Uint8Array(N)
  const MARK_TAKEN = new Uint8Array(N)
  const MARK_OPPPOOL = new Uint8Array(N)
  const MARK_MYUSED = new Uint8Array(N)
  const MARK_OPPUSED = new Uint8Array(N)
  // 同组形态互斥：束搜索 / 精确补全各自记着「残阵已占用的形态组」；决策时双方英雄池各自要剔除的形态组另记
  const GROUP_LOCK = new Uint8Array(N)
  const GROUP_LOCK_X = new Uint8Array(N)
  const LOCK_MY = new Uint8Array(N)
  const LOCK_OPP = new Uint8Array(N)
  const AFFINITY = new Float32Array(N)
  const SEL_IDX = new Int32Array(48)
  const SEL_SCORE = new Float32Array(48)
  // 当前决策的上下文：顺位信息 / 我方已选 / 对手缺口路 / 耗时保护线
  const D = { after: { picks: 0, bans: 0, oppPicksAfter: 0 }, myPicks: [], oppNeed: ALL_LANES, deadline: Infinity }

  /** 按静态需求分选出当前残阵最该补的英雄（降序写入 SEL_IDX），返回数量 */
  function topCandidates(partial, k, pool, opp, limit) {
    if (limit > SEL_IDX.length) limit = SEL_IDX.length
    aggregate(partial, k, AGG_SELECT)
    const need = needMask(partial)
    const f = k / 5
    const needFront = AGG_SELECT[A_FRONT] < 6 * f
    const needEngage = AGG_SELECT[A_EMAX] < 3
    const needPeel = AGG_SELECT[A_FRAGILE] > 0 && AGG_SELECT[A_PROTECTORS] === 0
    let needMagic = 0
    if (k > 0) {
      if (AGG_SELECT[A_PHYS] >= AGG_SELECT[A_MAGIC] + 2) needMagic = 1
      else if (AGG_SELECT[A_MAGIC] >= AGG_SELECT[A_PHYS] + 2) needMagic = -1
    }
    const tooManyCarries = AGG_SELECT[A_CARRIES] >= 3
    const noCarry = k >= 2 && AGG_SELECT[A_CARRIES] === 0
    const oids = opp ? opp.ids : null
    const oppN = oids ? oids.length : 0

    const roamNow = AGG_SELECT[A_ROAM]
    for (let a = 0; a < k; a += 1) {
      MARK[partial[a]] = 1
      GROUP_LOCK[GROUP[partial[a]]] = 1
    }
    let count = 0
    for (let p = 0; p < pool.length; p += 1) {
      const i = pool[p]
      // 同组形态互斥：残阵里已有的形态，同组其余形态不再参与补全
      if (MARK[i] || GROUP_LOCK[GROUP[i]]) continue
      let sc = POWER[i]
      if (need & (1 << PRIMARY[i])) sc += 7
      else if (need & LANE_BITS[i]) sc += 3
      // 非体系双游走：队里已有主路游走时，再来的主路游走按整队评估的口径先扣一档
      if (roamNow >= 1 && IS_ROAM[i]) {
        const flex = AGG_SELECT[A_MIDFLEX] > 0 || IS_MIDFLEX[i] === 1
        if (roamNow === 1 && AGG_SELECT[A_PMID] > 0 && flex) sc -= ROAM_SYSTEM_PENALTY
        else if (flex && roamNow === 1 && k < 4) sc -= 0.5 * ROAM_PENALTY
        else sc -= ROAM_PENALTY
      }
      if (needFront && FRONT[i] >= 2) sc += 3
      if (needEngage && ENGAGE[i] >= 3) sc += 2
      if (needPeel && PEEL[i] >= 2) sc += 2
      if (needMagic === 1) {
        if (DMG[i] === 1) sc += 2.5
      } else if (needMagic === -1 && DMG[i] === 0) sc += 2.5
      if (tooManyCarries && CARRY[i]) sc -= 4
      if (noCarry && CARRY[i]) sc += 3
      const partners = PARTNER[i]
      for (let q = 0; q < partners.length; q += 1) {
        if (MARK[partners[q][0]]) sc += 3.5 * partners[q][1]
      }
      for (let b = 0; b < oppN; b += 1) {
        const j = oids[b]
        const hit = C_HIT[i * N + j]
        if (hit) sc += (hit === 2 ? 9 : 3.9) * IMP[j]
        const recv = C_HIT[j * N + i]
        if (recv) sc -= (recv === 2 ? 6 : 2.4) * IMP[i]
      }
      if (count === limit && sc <= SEL_SCORE[count - 1]) continue
      let pos = count < limit ? count++ : limit - 1
      while (pos > 0 && SEL_SCORE[pos - 1] < sc) {
        SEL_SCORE[pos] = SEL_SCORE[pos - 1]
        SEL_IDX[pos] = SEL_IDX[pos - 1]
        pos -= 1
      }
      SEL_SCORE[pos] = sc
      SEL_IDX[pos] = i
    }
    for (let a = 0; a < k; a += 1) {
      MARK[partial[a]] = 0
      GROUP_LOCK[GROUP[partial[a]]] = 0
    }
    return count
  }

  const sortedBuf = new Int32Array(5)

  /** 一组英雄的去重键：插入排序后按 N+1 进制打包，同一组英雄得到同一个键 */
  function setKey(ids) {
    const n = ids.length
    for (let a = 0; a < n; a += 1) {
      const v = ids[a]
      let b = a - 1
      while (b >= 0 && sortedBuf[b] > v) {
        sortedBuf[b + 1] = sortedBuf[b]
        b -= 1
      }
      sortedBuf[b + 1] = v
    }
    let key = 0
    for (let a = 0; a < n; a += 1) key = key * (N + 1) + sortedBuf[a]
    return key
  }

  /** 束搜索补全：返回按整队分降序的完整阵容（前 top 项） */
  function beamComplete(seed, pool, opp, top) {
    if (seed.length >= 5) return [{ ids: seed.slice(), value: evalLineup(seed, 5, opp) }]
    if (!seed.length && !pool.length) return []
    let frontier = [seed]
    let full = null
    let k = seed.length
    while (k < 5) {
      const limit = k === seed.length ? Math.max(BEAM_BRANCH, 8) : BEAM_BRANCH
      const next = []
      const seen = new Set()
      for (let f = 0; f < frontier.length; f += 1) {
        const partial = frontier[f]
        const count = topCandidates(partial, k, pool, opp, limit)
        for (let c = 0; c < count; c += 1) {
          const ids = partial.concat(SEL_IDX[c])
          const key = setKey(ids)
          if (seen.has(key)) continue
          seen.add(key)
          next.push({ ids, value: evalLineup(ids, k + 1, opp) })
        }
      }
      if (!next.length) break
      next.sort(byValueDesc)
      k += 1
      if (k === 5) {
        full = next
        break
      }
      frontier = []
      for (let f = 0; f < next.length && f < BEAM_WIDTH; f += 1) frontier.push(next[f].ids)
    }
    if (!full) {
      // 池子不足以补满：退回当前能凑出的最长残阵
      full = frontier.map((ids) => ({ ids, value: evalLineup(ids, ids.length, opp) }))
      full.sort(byValueDesc)
    }
    return full.slice(0, top)
  }

  /** 剩 1–2 人时的精确补全：按「尚缺的分路」分桶枚举，返回按整队分降序的补全列表 */
  function exactCompletions(seed, pool, opp, groups) {
    const k = seed.length
    const out = []
    // 同组形态互斥：残阵里已有的形态，同组其余形态不参与补全
    for (let a = 0; a < k; a += 1) GROUP_LOCK_X[GROUP[seed[a]]] = 1
    const push = (ids) => out.push({ ids, value: evalLineup(ids, 5, opp) })
    if (k >= 5) {
      if (k === 5) push(seed.slice())
    } else if (k === 4) {
      for (let p = 0; p < pool.length; p += 1) {
        if (!GROUP_LOCK_X[GROUP[pool[p]]]) push(seed.concat(pool[p]))
      }
    } else {
      const need = needMask(seed)
      const lanes = []
      for (let lane = 0; lane < 5; lane += 1) {
        if (need & (1 << lane)) lanes.push(lane)
      }
      const cover = lanes.map(() => [])
      for (let p = 0; p < pool.length; p += 1) {
        if (GROUP_LOCK_X[GROUP[pool[p]]]) continue
        for (let l = 0; l < lanes.length; l += 1) {
          if (LANE_BITS[pool[p]] & (1 << lanes[l])) cover[l].push(pool[p])
        }
      }
      const seen = new Set()
      const add = (y, z) => {
        if (y === z || GROUP[y] === GROUP[z]) return
        const key = y < z ? y * N + z : z * N + y
        if (seen.has(key)) return
        seen.add(key)
        push(seed.concat(y, z))
      }
      if (lanes.length === 0 || lanes.length === 1) {
        // 缺路不足两条说明已选里有摇摆位重叠：多出来的自由位只在需求分前 FREE_SLOT_TOP 名里选，
        // 避免退化成全量两两组合
        const free = SEL_IDX.subarray(0, topCandidates(seed, k, pool, opp, FREE_SLOT_TOP))
        if (lanes.length === 0) {
          for (let a = 0; a < free.length; a += 1) {
            for (let b = a + 1; b < free.length; b += 1) add(free[a], free[b])
          }
        } else {
          for (let a = 0; a < cover[0].length; a += 1) {
            for (let b = 0; b < free.length; b += 1) add(cover[0][a], free[b])
          }
        }
      } else {
        for (let l = 0; l < lanes.length; l += 1) {
          for (let m = l + 1; m < lanes.length; m += 1) {
            for (let a = 0; a < cover[l].length; a += 1) {
              for (let b = 0; b < cover[m].length; b += 1) add(cover[l][a], cover[m][b])
            }
          }
        }
        // 某条缺路在池子里已无人能补：退回全量枚举，让落位代价自己去罚
        if (!out.length) {
          for (let a = 0; a < pool.length; a += 1) {
            for (let b = a + 1; b < pool.length; b += 1) add(pool[a], pool[b])
          }
        }
      }
    }
    out.sort(byValueDesc)
    if (groups) {
      for (let a = 0; a < out.length; a += 1) {
        const ids = out[a].ids
        for (let b = 0; b < ids.length; b += 1) {
          if (seed.includes(ids[b])) continue
          const list = groups[ids[b]]
          if (list) list.push(out[a])
          else groups[ids[b]] = [out[a]]
        }
      }
    }
    for (let a = 0; a < k; a += 1) GROUP_LOCK_X[GROUP[seed[a]]] = 0
    return out
  }

  function completions(seed, pool, opp) {
    if (5 - seed.length <= 2) return exactCompletions(seed, pool, opp, null)
    return beamComplete(seed, pool, opp, 12)
  }

  /** 列表已按整队分降序：取第一个不含 x 的补全；全含则按大幅降档处理 */
  function bestWithout(list, x, fallback) {
    for (let a = 0; a < list.length; a += 1) {
      if (!list[a].ids.includes(x)) return list[a].value
    }
    return fallback
  }

  /** 列表已按整队分降序：取第一个含/不含指定英雄的补全分 */
  function firstValue(list, heroes, exclude, fallback) {
    for (let a = 0; a < list.length; a += 1) {
      const ids = list[a].ids
      let hit = false
      for (let b = 0; b < heroes.length; b += 1) {
        if (ids.includes(heroes[b])) {
          hit = true
          break
        }
      }
      if (hit !== exclude) return list[a].value
    }
    return fallback
  }

  /**
   * 禁掉每个英雄的定价（只对 pool 里的英雄计算，返回新的 Float32Array）：
   * - 在对方最佳补全里：硬降幅 = 该补全去掉它后掉多少；
   * - 不在最佳补全里：只算「备胎价值」= 同路首选被抢走/被禁后它顶上来的价值 × 首选拿不到的概率。
   */
  function denyValues(list, pool, seed, otherStarters) {
    const top = list[0].value
    const out = new Float32Array(N)
    const topIds = list[0].ids
    const need = needMask(seed)
    const starters = topIds.slice(seed.length)
    const coverLane = (i) => {
      if (need & (1 << PRIMARY[i])) return PRIMARY[i]
      for (let lane = 0; lane < 5; lane += 1) {
        if ((need & (1 << lane)) && (LANE_BITS[i] & (1 << lane))) return lane
      }
      return -1
    }
    const starterLanes = starters.map(coverLane)
    for (let p = 0; p < pool.length; p += 1) {
      const h = pool[p]
      if (topIds.includes(h)) {
        out[h] = Math.max(0, top - firstValue(list, [h], true, top - 18))
        continue
      }
      const lane = coverLane(h)
      const s = starterLanes.indexOf(lane)
      if (s < 0) continue
      const starter = starters[s]
      const backup = firstValue(list, [h], false, top) - firstValue(list, [h, starter], true, top - 18)
      out[h] = (otherStarters.includes(starter) ? 0.8 : 0.25) * Math.max(0, backup)
    }
    return out
  }

  // ===================================================================
  // 4. 顺位博弈
  // ===================================================================
  /** 这一手不锁 x，被对手抢走或禁掉的概率估计 */
  function snipeRisk(x) {
    // 按梯度分刻度：T2 及以下没人抢，T1 约 0.29，T0.5 约 0.49，T0 约 0.65
    const base = Math.max(0, Math.min(1, (POWER[x] - 58) / 49))
    if (base <= 0) return 0
    let laneF = 0.3
    if (D.oppNeed & (1 << PRIMARY[x])) laneF = 1
    else if (D.oppNeed & LANE_BITS[x]) laneF = 0.6
    let counterF = 1
    for (let a = 0; a < D.myPicks.length; a += 1) {
      const c = C_HIT[x * N + D.myPicks[a]]
      if (c) counterF += c === 2 ? 0.5 : 0.2
    }
    const pickRisk = Math.min(1, D.after.picks * 0.55) * base * laneF * counterF
    const banRisk = Math.min(1, D.after.bans * 0.22) * base * (laneF >= 0.6 ? 1 : 0.5)
    return 1 - (1 - pickRisk) * (1 - banRisk)
  }

  /** 计划里还没锁的队友被截胡的期望损失 */
  function planRisk(plan, seed, value, valueWithout) {
    let risk = 0
    for (let a = 0; a < plan.length; a += 1) {
      const x = plan[a]
      if (seed.includes(x)) continue
      const drop = value - valueWithout(x)
      if (drop > 0) risk += snipeRisk(x) * drop
    }
    return risk
  }

  /** 核心过早暴露：对手后面还有选人时，能拿到的克制英雄越多扣分越多 */
  function exposureOf(h, oppPicksAfter) {
    if (oppPicksAfter <= 0) return 0
    const threats = THREAT_OF[h]
    if (!threats.length) return 0
    let weight = 0
    for (let a = 0; a < threats.length; a += 1) {
      if (MARK_OPPPOOL[threats[a][0]] && !MARK_TAKEN[threats[a][0]]) weight += threats[a][1] === 2 ? 7.8 : 3.3
    }
    return weight * IMP[h] * Math.min(1, oppPicksAfter / 2) * 0.9
  }

  /**
   * Pick 候选：全局需求分前 16 + 每条缺路的前 4，按「全局前 8 → 各缺路首选 → 全局 9–16 → 缺路备选」排列。
   * 候选是按这个顺序逐个束搜索的，慢机器上被耗时保护线截断时，每条缺路的首选也已经算过。
   */
  function pickCandidates(myPicks, pool, opp) {
    const global = []
    const count = topCandidates(myPicks, myPicks.length, pool, opp, 16)
    for (let c = 0; c < count; c += 1) {
      global.push(SEL_IDX[c])
      MARK_POOL[SEL_IDX[c]] = 1
    }
    const need = needMask(myPicks)
    const byLane = []
    for (let round = 0; round < 4; round += 1) {
      const row = []
      for (let lane = 0; lane < 5; lane += 1) {
        const bit = 1 << lane
        if (!(need & bit)) continue
        let best = -1
        let bestScore = -Infinity
        for (let p = 0; p < pool.length; p += 1) {
          const i = pool[p]
          if (MARK_POOL[i] || !(LANE_BITS[i] & bit)) continue
          const score = POWER[i] + (PRIMARY[i] === lane ? 3 : 0)
          if (score > bestScore) {
            bestScore = score
            best = i
          }
        }
        if (best < 0) continue
        MARK_POOL[best] = 1
        row.push(best)
      }
      if (!row.length) break
      byLane.push(row)
    }
    const out = global.slice(0, 8)
    for (let r = 0; r < byLane.length; r += 1) {
      if (r === 1) out.push(...global.slice(8))
      out.push(...byLane[r])
    }
    if (byLane.length <= 1) out.push(...global.slice(8))
    for (let a = 0; a < out.length; a += 1) MARK_POOL[out[a]] = 0
    return out
  }

  function rankPicks(myPicks, myPool, opp, jitter, risky) {
    const items = []
    if (myPicks.length >= 2) {
      // 剩 1–2 人：精确枚举全部补全，按「包含哪个英雄」分组
      const groups = new Array(N)
      exactCompletions(myPicks, myPool, opp, groups)
      for (let p = 0; p < myPool.length; p += 1) {
        const h = myPool[p]
        const group = groups[h]
        if (!group) continue
        const top = group[0]
        const seed = myPicks.concat(h)
        const risk = risky ? planRisk(top.ids, seed, top.value, (x) => bestWithout(group, x, top.value - 18)) : 0
        const exposure = exposureOf(h, D.after.oppPicksAfter)
        items.push({ h, seed, value: top.value, risk, exposure, score: top.value - risk - exposure + jitter(h), plan: top.ids })
      }
    } else {
      // 剩 3–4 人：逐候选束搜索补全（候选已按需求分降序，超时就不再往后算）
      const cands = pickCandidates(myPicks, myPool, opp)
      for (let c = 0; c < cands.length; c += 1) {
        if (items.length && nowMs() > D.deadline) break
        const h = cands[c]
        const seed = myPicks.concat(h)
        const rest = myPool.filter((i) => i !== h && GROUP[i] !== GROUP[h])
        const port = beamComplete(seed, rest, opp, 10)
        if (!port.length) continue
        const top = port[0]
        const risk = risky ? planRisk(top.ids, seed, top.value, (x) => bestWithout(port, x, top.value - 18)) : 0
        const exposure = exposureOf(h, D.after.oppPicksAfter)
        const score = top.value - risk - exposure + jitter(h)
        items.push({ h, seed, rest, value: top.value, risk, exposure, score, plan: top.ids })
      }
      if (risky) {
        // 组合内的近似降幅会高估「无可替代」：给有望当选的候选重算精确值。
        // 近似分落后第一名超过 REFINE_MARGIN 的候选不会被选，不必精修。
        items.sort(byScoreDesc)
        const floor = items.length ? items[0].score - REFINE_MARGIN : 0
        for (let a = 0; a < items.length && a < REFINE_TOP; a += 1) {
          if (items[a].score < floor || nowMs() > D.deadline) break
          const item = items[a]
          const rest = item.rest
          item.risk = planRisk(item.plan, item.seed, item.value, (x) => {
            const alt = beamComplete(item.seed, rest.filter((i) => i !== x), opp, 1)
            return alt.length ? alt[0].value : item.value - 18
          })
          item.score = item.value - item.risk - item.exposure + jitter(item.h)
        }
      }
    }
    items.sort(byScoreDesc)
    if (risky) {
      // 稀缺牌：这一手不锁，之后的最优整队分会明显掉，且对手有较大概率拿走
      for (let a = 0; a < items.length && a < SCARCITY_TOP; a += 1) {
        if (a > 0 && nowMs() > D.deadline) break
        const item = items[a]
        const alt = completions(myPicks, myPool.filter((i) => i !== item.h), opp)
        const scarcity = alt.length ? item.value - alt[0].value : 18
        item.urgent = scarcity >= 3 && snipeRisk(item.h) >= 0.45
      }
    }
    return items
  }

  /** 一阶段 Ban（双方都还没选人）：按强度、稀缺度与「我方体系是否要用」定价 */
  function rankFirstBans(pool, myPool, jitter) {
    const port = beamComplete([], myPool, null, 6)
    if (!port.length) return []
    AFFINITY.fill(0)
    const plan = port[0].ids
    for (let a = 0; a < port.length && a < 4; a += 1) {
      for (let b = 0; b < port[a].ids.length; b += 1) {
        const i = port[a].ids[b]
        AFFINITY[i] = Math.max(AFFINITY[i], 1 - 0.25 * a)
      }
    }
    const items = []
    for (let p = 0; p < pool.length; p += 1) {
      const h = pool[p]
      // 同主路的最佳替代强度：差距越大，禁掉越疼
      let alt = 0
      for (let q = 0; q < pool.length; q += 1) {
        const i = pool[q]
        if (i !== h && PRIMARY[i] === PRIMARY[h] && POWER[i] > alt) alt = POWER[i]
      }
      // 禁掉的收益按对手拿到的价值算，自损按我方计划的依赖度打折（T0 约 10 分、T1 约 3.7 分，T2 以下为负）
      const gain = 0.35 * (POWER[h] - 61) + 0.28 * Math.max(0, POWER[h] - alt)
      const myLoss = gain * (0.35 + 0.65 * AFFINITY[h])
      let protect = 0
      for (let a = 0; a < plan.length; a += 1) {
        const c = C_HIT[h * N + plan[a]]
        if (c) protect += (c === 2 ? 7.2 : 3) * IMP[plan[a]]
      }
      const score = gain + protect - 1.1 * myLoss + jitter(h)
      items.push({ h, score, oppGain: gain, myLoss, protect, plan, target: null })
    }
    items.sort(byScoreDesc)
    return items
  }

  function rankBans(myPicks, oppPicks, myPool, oppPool, jitter) {
    // 只考虑对手还能选的英雄：禁掉对手已用过的、或已被同组锁定的英雄纯属自损。
    // 我方前几局用过的英雄照样能禁（我方本来就选不了，禁掉只亏对手）。
    const pool = oppPool.slice()
    if (!pool.length) return []
    if (myPicks.length + oppPicks.length === 0) return rankFirstBans(pool, myPool, jitter)

    const oppList = completions(oppPicks, oppPool, myPicks.length ? makeCtx(myPicks) : null)
    const myList = completions(myPicks, myPool, oppPicks.length ? makeCtx(oppPicks) : null)
    if (!oppList.length || !myList.length) return rankFirstBans(pool, myPool, jitter)

    const oppGainOf = denyValues(oppList, pool, oppPicks, myList[0].ids.slice(myPicks.length))
    const myLossOf = denyValues(myList, pool, myPicks, oppList[0].ids.slice(oppPicks.length))
    const items = []
    for (let p = 0; p < pool.length; p += 1) {
      const h = pool[p]
      const oppGain = oppGainOf[h]
      const myLoss = myLossOf[h]
      let protect = 0
      for (let a = 0; a < myPicks.length; a += 1) {
        const c = C_HIT[h * N + myPicks[a]]
        if (c) protect += (c === 2 ? 6 : 2.4) * IMP[myPicks[a]]
      }
      for (let a = 0; a < myList[0].ids.length; a += 1) {
        const y = myList[0].ids[a]
        if (MARK_TAKEN[y]) continue
        const c = C_HIT[h * N + y]
        if (c) protect += (c === 2 ? 3.6 : 1.5) * IMP[y]
      }
      const score = oppGain + 0.8 * protect - 1.2 * myLoss + jitter(h)
      items.push({ h, score, oppGain, myLoss, protect, plan: myList[0].ids, target: oppList[0].ids })
    }
    items.sort(byScoreDesc)
    return items
  }

  // ===================================================================
  // 5. 理由与标签
  // ===================================================================
  function styleOf(plan) {
    aggregate(plan, plan.length, AGG_AUX)
    for (let s = 0; s < STYLES.length; s += 1) {
      if (STYLES[s][0](AGG_AUX)) return { key: STYLES[s][1], label: STYLES[s][2], summary: STYLES[s][3] }
    }
    return { key: 'balanced', label: '均衡闭环', summary: '五路完整、前排开团保人齐全的均衡阵容' }
  }

  function pickParts(item, myPicks, opp) {
    const h = item.h
    const parts = []
    if (item.urgent) parts.push('稀缺牌先锁防抢')
    if (opp) {
      const hits = []
      let hard = false
      for (let a = 0; a < opp.ids.length; a += 1) {
        const c = C_HIT[h * N + opp.ids[a]]
        if (!c) continue
        if (hits.length < 2) hits.push(NAME[opp.ids[a]])
        if (c === 2) hard = true
      }
      if (hits.length) parts.push(`${hard ? '硬克' : '克制'}对手${hits.join('、')}`)
    }
    const lockedLinks = []
    const plannedLinks = []
    for (let a = 0; a < item.plan.length; a += 1) {
      const i = item.plan[a]
      if (i === h || !COMBO_W[pairKey(h, i)]) continue
      ;(myPicks.includes(i) ? lockedLinks : plannedLinks).push(i)
    }
    const links = lockedLinks.concat(plannedLinks)
    if (links.length) {
      const comboName = COMBO_NAME.get(pairKey(h, links[0]))
      parts.push(comboName
        ? `与${NAME[links[0]]}成「${comboName}」`
        : `与${links.slice(0, 2).map((i) => NAME[i]).join('、')}强协同`)
    }
    if (needMask(myPicks) & (1 << PRIMARY[h])) parts.push(`补齐${LANE_NAMES[PRIMARY[h]]}`)
    aggregate(myPicks, myPicks.length, AGG_AUX, null)
    if (FRONT[h] >= 2 && AGG_AUX[A_FRONT] < 6) parts.push('补足前排')
    else if (ENGAGE[h] >= 3 && AGG_AUX[A_EMAX] < 3) parts.push('补开团点')
    else if (PEEL[h] >= 2 && AGG_AUX[A_FRAGILE] > 0 && AGG_AUX[A_PROTECTORS] === 0) parts.push('护住大核')
    else if (DMG[h] === 1 && AGG_AUX[A_PHYS] >= AGG_AUX[A_MAGIC] + 2) parts.push('补法伤')
    else if (DMG[h] === 0 && AGG_AUX[A_MAGIC] >= AGG_AUX[A_PHYS] + 2) parts.push('补物伤')
    if (TIER[h]) parts.push(`版本${TIER[h]}${TAG[h] ? '·' + TAG[h] : ''}`)
    if (!parts.length) parts.push('版本强度与整队适配最优')
    return parts
  }

  function banParts(item, firstPhase, myPicks) {
    const h = item.h
    const parts = []
    if (firstPhase) {
      let threat = ''
      for (let a = 0; a < item.plan.length; a += 1) {
        if (item.plan[a] !== h && C_HIT[h * N + item.plan[a]] === 2) {
          threat = NAME[item.plan[a]]
          break
        }
      }
      parts.push(threat
        ? `先禁天克我方${threat}的${NAME[h]}`
        : `一阶段封锁对手${TIER[h] || '强势'}核心${NAME[h]}`)
      parts.push('我方有同路替代，封了不吃亏')
      return parts
    }
    const hitNames = []
    for (let a = 0; a < myPicks.length; a += 1) {
      if (C_HIT[h * N + myPicks[a]]) hitNames.push(NAME[myPicks[a]])
    }
    if (item.protect >= 2 && hitNames.length) {
      parts.push(`保护核心：禁掉天克我方${hitNames.slice(0, 2).join('、')}的${NAME[h]}`)
    } else if (item.oppGain >= 3) {
      parts.push(`二段卡池：封掉对手${LANE_NAMES[PRIMARY[h]]}首选${NAME[h]}`)
      if (hitNames.length) parts.push(`它还克制我方${hitNames.slice(0, 2).join('、')}，一并封掉`)
    } else {
      parts.push(`压低对手上限：禁掉${NAME[h]}`)
      if (hitNames.length) parts.push(`天克我方${hitNames.slice(0, 2).join('、')}`)
    }
    if (item.oppGain >= 0.5) parts.push(`对手最佳补全降${round1(item.oppGain)}分`)
    return parts
  }

  function composeReason(parts) {
    let text = parts.slice(0, 3).join('，')
    if (text.length < 20) text += `，${REASON_TAIL}`
    if (text.length > 60) text = `${text.slice(0, 59)}…`
    return text
  }

  // ===================================================================
  // 6. 决策主流程
  // ===================================================================
  function safePick(st, avail) {
    const side = st.side === 'red' ? 'red' : 'blue'
    const game = st.currentGame || {}
    const isPeak = game.isPeak === true
    const actions = Array.isArray(game.actions) ? game.actions : []
    const picks = []
    for (let a = 0; a < actions.length; a += 1) {
      const act = actions[a]
      if (act?.type === 'pick' && act.side === side) {
        const i = idxOf.get(Number(act.heroId))
        if (i !== undefined) picks.push(i)
      }
    }
    const need = needMask(picks)
    // 兜底同样避开同组形态，以及会让队里出现第二名主路游走的英雄。
    // 同组互斥按引擎口径：普通局里任一方选过的组都不能再选，全局 BP 下本队前几局用过的组也不能再用
    const groups = new Set()
    let roam = false
    for (let a = 0; a < picks.length; a += 1) {
      groups.add(GROUP[picks[a]])
      if (IS_ROAM[picks[a]]) roam = true
    }
    if (!isPeak) {
      for (let a = 0; a < actions.length; a += 1) {
        const i = idxOf.get(Number(actions[a]?.heroId))
        if (actions[a]?.type === 'pick' && i !== undefined) groups.add(GROUP[i])
      }
      if (st.settings?.mode === 'global') {
        for (const prev of Array.isArray(st.previousGames) ? st.previousGames : []) {
          const records = Array.isArray(prev?.actions) ? prev.actions : []
          for (let a = 0; a < records.length; a += 1) {
            const i = idxOf.get(Number(records[a]?.heroId))
            if (!prev?.isPeak && records[a]?.type === 'pick' && records[a]?.side === side && i !== undefined) groups.add(GROUP[i])
          }
        }
      }
    }
    let best = null
    for (const id of avail) {
      const i = idxOf.get(id)
      let score = i === undefined ? -1 : POWER[i]
      if (st.type !== 'ban' && i !== undefined) {
        if (groups.has(GROUP[i])) score -= 200
        else if (roam && IS_ROAM[i]) score -= 40
        if (!(need & LANE_BITS[i])) score -= 30
        else if (!(need & (1 << PRIMARY[i])) && LANE_BITS[i] !== 31) score -= 6
      }
      if (!best || score > best.score) best = { id, i, score }
    }
    return best
  }

  function plan(st, avail) {
    const side = st.side === 'red' ? 'red' : 'blue'
    const type = st.type === 'ban' ? 'ban' : 'pick'
    const settings = st.settings || {}
    const game = st.currentGame || {}
    const isPeak = game.isPeak === true
    const format = [1, 3, 5, 7].includes(Number(settings.format)) ? Number(settings.format) : 1
    const mode = settings.mode === 'global' || settings.mode === 'single'
      ? settings.mode
      : format > 1 ? 'global' : 'single'
    const previous = Array.isArray(st.previousGames) ? st.previousGames : []
    const gameNo = Number(game.number) || previous.length + 1
    const actions = Array.isArray(game.actions) ? game.actions : []

    // 解析当前局面（只读，不改写传入对象）；巅峰对决是盲选，只看自己的选人
    const myPicks = []
    const oppPicks = []
    for (let a = 0; a < actions.length; a += 1) {
      const act = actions[a]
      if (!act || act.type !== 'pick') continue
      if (isPeak && act.side !== side) continue
      const i = idxOf.get(Number(act.heroId))
      if (i === undefined) continue
      const target = act.side === side ? myPicks : oppPicks
      if (!target.includes(i)) target.push(i)
    }
    if (type === 'pick' && myPicks.length >= 5) return null

    // 双方英雄池：全局 BP 下各自剔除自己前几局用过的英雄与形态组（巅峰盲选不受全局限制，全部英雄重新可用）
    MARK_MYUSED.fill(0)
    MARK_OPPUSED.fill(0)
    LOCK_MY.fill(0)
    LOCK_OPP.fill(0)
    if (mode === 'global' && !isPeak) {
      for (let g = 0; g < previous.length; g += 1) {
        const records = Array.isArray(previous[g]?.actions) ? previous[g].actions : []
        if (previous[g]?.isPeak) continue
        for (let a = 0; a < records.length; a += 1) {
          const act = records[a]
          if (!act || act.type !== 'pick') continue
          const i = idxOf.get(Number(act.heroId))
          if (i === undefined) continue
          if (act.side === side) {
            MARK_MYUSED[i] = 1
            LOCK_MY[GROUP[i]] = 1
          } else {
            MARK_OPPUSED[i] = 1
            LOCK_OPP[GROUP[i]] = 1
          }
        }
      }
    }
    // 同组形态互斥（pickGroup，如元流之子的五个职业）：普通局里任一方选过某形态，该组其余形态双方都不能再选；
    // 巅峰盲选只看本队。被占用的形态不再当候选，也不会被拿来当 Ban 目标浪费 Ban 位。
    for (let a = 0; a < myPicks.length; a += 1) {
      LOCK_MY[GROUP[myPicks[a]]] = 1
      if (!isPeak) LOCK_OPP[GROUP[myPicks[a]]] = 1
    }
    for (let a = 0; a < oppPicks.length; a += 1) {
      LOCK_OPP[GROUP[oppPicks[a]]] = 1
      if (!isPeak) LOCK_MY[GROUP[oppPicks[a]]] = 1
    }
    const myPool = []
    const oppPool = []
    for (let a = 0; a < avail.length; a += 1) {
      const i = idxOf.get(avail[a])
      if (i === undefined || MARK_POOL[i]) continue
      MARK_POOL[i] = 1
      if (!MARK_MYUSED[i] && !LOCK_MY[GROUP[i]]) myPool.push(i)
      if (!MARK_OPPUSED[i] && !LOCK_OPP[GROUP[i]]) oppPool.push(i)
    }
    MARK_POOL.fill(0)
    if (isPeak) {
      oppPool.length = 0
      for (let i = 0; i < N; i += 1) oppPool.push(i)
    }
    if (!myPool.length) return null

    // 顺位信息：这一手之后对手还能插入几次 Pick / Ban
    const order = isPeak ? null : mode === 'single' ? ORDER_SINGLE : settings.ruleset === 'classic' ? ORDER_CLASSIC : ORDER_KPL
    const step = isPeak ? myPicks.length : actions.length
    const after = order && step < order.length ? interventionsAfter(order, step, side) : { picks: 0, bans: 0, oppPicksAfter: 0 }

    // 形态组锁每次决策从干净状态开始：上次决策若中途异常退出，不会把锁带到这一次
    GROUP_LOCK.fill(0)
    GROUP_LOCK_X.fill(0)
    MARK_TAKEN.fill(0)
    MARK_OPPPOOL.fill(0)
    for (let a = 0; a < myPicks.length; a += 1) MARK_TAKEN[myPicks[a]] = 1
    for (let a = 0; a < oppPicks.length; a += 1) MARK_TAKEN[oppPicks[a]] = 1
    for (let a = 0; a < oppPool.length; a += 1) MARK_OPPPOOL[oppPool[a]] = 1
    D.after = after
    D.myPicks = myPicks
    D.oppNeed = needMask(oppPicks)
    D.deadline = nowMs() + TIME_BUDGET_MS
    const opp = oppPicks.length ? makeCtx(oppPicks) : null

    const jitterSeed = `${String(st.seed ?? 'glm')}|${gameNo}|${step}`
    const jitter = (i) => ((hash32(`${jitterSeed}|${ID[i]}`) % 1000) / 1000 - 0.5) * 0.3

    const risky = !isPeak && after.picks + after.bans > 0
    const items = type === 'pick'
      ? rankPicks(myPicks, myPool, opp, jitter, risky)
      : rankBans(myPicks, oppPicks, myPool, oppPool, jitter)
    if (!items.length) return null

    return {
      heroId: ID[items[0].h],
      heroName: NAME[items[0].h],
      reason: composeReason(type === 'pick'
        ? pickParts(items[0], myPicks, opp)
        : banParts(items[0], myPicks.length + oppPicks.length === 0, myPicks)),
      engine: 'algorithm',
      style: styleOf(items[0].plan),
      shortlist: items.slice(0, 5).map((item) => {
        const parts = type === 'pick'
          ? pickParts(item, myPicks, opp)
          : banParts(item, myPicks.length + oppPicks.length === 0, myPicks)
        return {
          heroId: ID[item.h],
          name: NAME[item.h],
          lane: LANE_NAMES[PRIMARY[item.h]],
          score: round1(item.score),
          reasons: parts.slice(0, 3),
          lineup: type === 'pick' ? item.plan.map((i) => NAME[i]) : null,
          banImpact: type === 'ban' && item.oppGain >= 0.05 ? round1(item.oppGain) : null,
          banTarget: type === 'ban' && item.target ? item.target.map((i) => NAME[i]) : null,
        }
      }),
    }
  }

  // ===================================================================
  // 7. 预热
  // ===================================================================
  // JIT 会把热点函数编译优化；某个分支若在编译前从未执行过，第一次走到就会被去优化、退回解释执行，
  // 那一步会慢好几倍。这里用确定性随机局面把整队评估与补全搜索的各种输入形态
  //（人数、有无对手、撞路、缺路、池子不足以补满）先跑一遍，正式决策时就不再踩到冷分支。
  let warmState = 0x2545f491
  const warmRand = () => {
    warmState = (Math.imul(warmState, 1664525) + 1013904223) >>> 0
    return warmState / 4294967296
  }
  const warmPick = (n) => {
    const out = []
    while (out.length < n && out.length < N) {
      const i = Math.floor(warmRand() * N)
      if (!out.includes(i)) out.push(i)
    }
    return out
  }
  // 预热用的确定性样本：同组的一对形态、不在豁免名单的主路游走、豁免游走、正印中单
  const multiPair = []
  for (let a = 0; a < N && multiPair.length < 2; a += 1) {
    for (let b = a + 1; b < N; b += 1) {
      if (GROUP[a] === GROUP[b]) {
        multiPair.push(a, b)
        break
      }
    }
  }
  const plainRoamers = []
  const flexRoamers = []
  const mids = []
  for (let i = 0; i < N; i += 1) {
    if (IS_ROAM[i]) (IS_MIDFLEX[i] ? flexRoamers : plainRoamers).push(i)
    if (IS_MID[i]) mids.push(i)
  }

  function warmUp() {
    try {
      for (let t = 0; t < WARMUP_EVALS; t += 1) {
        const ids = warmPick(1 + Math.floor(warmRand() * 5))
        const oppCount = Math.floor(warmRand() * 6)
        evalLineup(ids, ids.length, oppCount ? makeCtx(warmPick(oppCount)) : null)
      }
      for (let t = 0; t < WARMUP_SEARCHES; t += 1) {
        const seed = warmPick(Math.floor(warmRand() * 3))
        const pool = warmPick(8 + Math.floor(warmRand() * (N - 8))).filter((i) => !seed.includes(i))
        const opp = warmRand() < 0.7 ? makeCtx(warmPick(1 + Math.floor(warmRand() * 4))) : null
        beamComplete(seed, pool, opp, 10)
        const seed2 = warmPick(2 + Math.floor(warmRand() * 3))
        exactCompletions(seed2, pool.filter((i) => !seed2.includes(i)), opp, t % 2 ? new Array(N) : null)
        // 池子不足以补满的退化局面
        beamComplete(warmPick(3), warmPick(1 + Math.floor(warmRand() * 2)), null, 5)
        exactCompletions(warmPick(2), warmPick(1), null, null)
      }
      // 同组形态与双游走的分支：用确定性局面把「同组被锁」「双游走扣分」都走到
      const others = warmPick(10)
      if (multiPair.length === 2) {
        const pool = others.filter((i) => GROUP[i] !== GROUP[multiPair[0]])
        if (pool.length >= 4) {
          topCandidates([multiPair[0]], 1, pool.concat(multiPair[1]), null, 8)
          exactCompletions(pool.slice(0, 4), pool.slice(4).concat(multiPair[1]), null, null)
          exactCompletions(pool.slice(0, 2), pool.slice(2).concat(multiPair), null, null)
        }
      }
      if (plainRoamers.length >= 2 && flexRoamers.length && mids.length && others.length >= 4) {
        const [r0, r1] = plainRoamers
        const fx = flexRoamers[0]
        evalLineup([r0, r1, mids[0], others[0], others[1]], 5, null) // 非体系双游走
        evalLineup([r0, fx, mids[0], others[0], others[1]], 5, null) // 体系双辅
        evalLineup([r0, fx, others[0], others[1]], 4, null) // 带豁免游走、还缺正印中单
        topCandidates([r0, others[0]], 2, [r1, fx, mids[0], others[1], others[2]], null, 8)
      }
    } catch {
      // 预热只是性能优化，失败不影响决策
    }
  }
  warmUp()

  return {
    id: 'glm-5.4',
    name: '奶茶（GLM-5.4）',
    tagline: '整队闭环 · 稀缺先锁 · 精确卡池',

    decide(draftState) {
      const st = draftState || {}
      const avail = []
      if (Array.isArray(st.available)) {
        for (let a = 0; a < st.available.length; a += 1) {
          const id = Number(st.available[a])
          if (Number.isFinite(id) && !avail.includes(id)) avail.push(id)
        }
      }
      if (!avail.length) return null
      const safe = safePick(st, avail)
      try {
        const decision = plan(st, avail)
        if (decision && avail.includes(Number(decision.heroId))) return decision
      } catch {
        // 任何异常都走兜底，保证永远返回合法英雄
      }
      const fallback = {
        heroId: safe.id,
        heroName: safe.i === undefined ? undefined : NAME[safe.i],
        reason: '局面数据不完整，按版本强度与分路缺口稳妥落子',
        engine: 'fallback',
        shortlist: [],
      }
      return fallback
    },
  }
}
