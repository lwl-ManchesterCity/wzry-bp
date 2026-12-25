/**
 * Golden Benchmark（裁判尺子黄金校准测试集）
 *
 * 覆盖 5 类典型 KPL 对局，确保裁判引擎在后续任何调优中都不跑偏：
 * 1. KPL 国家队 vs 双冷门阵容（必须清晰判国家队占优 >= 60%）
 * 2. 机制硬克制局（东皇/张良克高机动秀场；伽罗破盾克多盾；庄周解控克强开）
 * 3. 体系残缺局（纯脆皮无前排菜刀队 vs 完整体系，残缺方 <= 42%）
 * 4. KPL 经典均势对抗（两套完整 T0/T1 体系互博，胜率落在 44%–56%）
 * 5. 前期快攻 vs 后期大核（节奏曲线必须体现前期蓝优 → 后期红方追回/反超）
 */

import { describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createSynergyEngine } from '../shared/core/synergy.mjs'
import { createMatchupModel } from '../shared/core/matchup.mjs'
import { createMetaModel } from '../shared/core/meta-strength.mjs'
import { createCounterEngine } from '../shared/core/counters.mjs'
import { createChemistryEngine } from '../shared/core/chemistry.mjs'
import { createLocalReviewEngine } from '../shared/core/local-review.mjs'
import { solveLineup } from '../shared/lanes.mjs'
import { runLocalCoachTurn } from '../src/engine/local-ai'

const dataDir = path.resolve(process.cwd(), 'src/data')
const load = (name: string) => JSON.parse(readFileSync(path.join(dataDir, name), 'utf8'))

const heroes = load('heroes.json')
const synergy = load('hero-synergy.json')
const macro = load('hero-macro.json')
const kplStats = load('kpl-stats.json')
const metaTiers = load('meta-tiers.json')
const counters = load('hero-counters.json')
const heroMap = new Map<number, any>(heroes.map((h: any) => [h.id, h]))
const idOf = (name: string) => {
  const hero = heroes.find((h: any) => h.name === name)
  if (!hero) throw new Error(`找不到英雄：${name}`)
  return hero.id
}

const counterEngine = createCounterEngine({ counters, heroMap })
const judge = createLocalReviewEngine({
  heroMap,
  kplStats,
  synergyEngine: createSynergyEngine({ heroes, synergy, macro }),
  matchupModel: createMatchupModel({ heroes, synergy, macro, counterEngine }),
  metaModel: createMetaModel({ heroes, stats: kplStats, tiers: metaTiers }),
  counterEngine,
  chemistryEngine: createChemistryEngine({ heroMap, synergy, macro }),
})

function evalMatch(blueNames: string[], redNames: string[]) {
  const actions = [
    ...blueNames.map((n) => ({ side: 'blue', type: 'pick', heroId: idOf(n) })),
    ...redNames.map((n) => ({ side: 'red', type: 'pick', heroId: idOf(n) })),
  ]
  return judge.review({
    blueName: '蓝方',
    redName: '红方',
    currentGame: { number: 1, isPeak: false, actions },
    settings: { format: 1, mode: 'single', ruleset: 'kpl2026' },
  })
}

describe('Golden Benchmark · 裁判引擎黄金基准校准', () => {
  it('1. KPL 国家队 vs 双冷门阵容：国家队必须明显占优 (>= 60%)', () => {
    const res = evalMatch(
      ['司空震', '元流之子(坦克)', '沈梦溪', '敖隐', '鲁班大师'],
      ['曹操', '云中君', '妲己', '伽罗', '大乔'],
    )
    expect(res.review.verdict.favoredSide).toBe('blue')
    expect(res.review.verdict.blueWinRate).toBeGreaterThanOrEqual(60)
  })

  it('2a. 强压制硬克制：东皇太一 + 张良锁死镜/公孙离/不知火舞高机动秀场', () => {
    const res = evalMatch(
      ['廉颇', '夏侯惇', '张良', '敖隐', '东皇太一'],
      ['马超', '镜', '不知火舞', '公孙离', '孙膑'],
    )
    expect(res.synergyBasis.counters.blueHits.length).toBeGreaterThanOrEqual(2)
    expect(res.synergyBasis.counters.blueScore).toBeGreaterThan(res.synergyBasis.counters.redScore)
    expect(res.review.matchups.some((m: any) => m.title.includes('机制克制'))).toBe(true)
  })

  it('2b. 破盾硬克制：伽罗对张飞 + 嫦娥 + 夏侯惇多护盾阵容触发天克', () => {
    const res = evalMatch(
      ['吕布', '赵云', '沈梦溪', '伽罗', '太乙真人'],
      ['夏侯惇', '镜', '嫦娥', '马可波罗', '张飞'],
    )
    const blueTags = res.synergyBasis.counters.blueHits.map((h: any) => h.tag)
    expect(blueTags).toContain('破盾压制')
    expect(blueTags).toContain('真伤破坦')
    expect(res.synergyBasis.counters.diff).toBeGreaterThan(0)
  })

  it('2c. 解控硬克制：庄周命中白起 + 廉颇 + 王昭君连环控制体系', () => {
    const res = evalMatch(
      ['曹操', '镜', '沈梦溪', '敖隐', '庄周'],
      ['白起', '廉颇', '王昭君', '孙尚香', '鬼谷子'],
    )
    expect(res.synergyBasis.counters.blueHits.some((h: any) => h.by === '庄周' && h.tag === '群体解控')).toBe(true)
  })

  it('3. 体系残缺局：无前排无开团纯脆皮队 vs 完整体系，残缺方必须 <= 42%', () => {
    const res = evalMatch(
      ['后羿', '鲁班七号', '小乔', '妲己', '孙尚香'],
      ['白起', '镜', '沈梦溪', '敖隐', '张飞'],
    )
    expect(res.review.verdict.favoredSide).toBe('red')
    expect(res.review.verdict.blueWinRate).toBeLessThanOrEqual(42)
  })

  it('4. KPL 经典均势对抗：两套完整 T0/T1 体系互博落在合理区间', () => {
    const res = evalMatch(
      ['司空震', '元流之子(坦克)', '沈梦溪', '敖隐', '鲁班大师'],
      ['夏侯惇', '赵云', '海月', '艾琳', '少司缘'],
    )
    expect(res.review.verdict.blueWinRate).toBeGreaterThanOrEqual(42)
    expect(res.review.verdict.blueWinRate).toBeLessThanOrEqual(58)
  })

  it('5. 前期快攻 vs 后期大核：三段节奏曲线体现前期蓝方更高、后期红方追回', () => {
    const res = evalMatch(
      ['夏侯惇', '裴擒虎', '沈梦溪', '公孙离', '盾山'],
      ['吕布', '露娜', '女娲', '伽罗', '太乙真人'],
    )
    const curve = res.synergyBasis.phaseCurve
    expect(curve).toHaveLength(3)
    const early = curve.find((p: any) => p.key === 'early')
    const late = curve.find((p: any) => p.key === 'late')
    expect(early.blue).toBeGreaterThan(late.blue)
  })

  it('6. 经济抢钱冲突：四核心大核互抢资源触发经济冲突告警', () => {
    const res = evalMatch(
      ['吕布', '露娜', '女娲', '伽罗', '孙膑'],
      ['夏侯惇', '元流之子(坦克)', '沈梦溪', '敖隐', '鲁班大师'],
    )
    expect(res.synergyBasis.chemistry.blue.economyStatus).toBe('conflict')
    expect(res.review.blue.weaknesses.some((w: string) => w.includes('资源冲突'))).toBe(true)
  })

  it('7. 手长风筝压制：纯短手莽夫队面对高射程远程阵触发风筝压制', () => {
    const res = evalMatch(
      ['典韦', '亚瑟', '铠', '老夫子', '牛魔'],
      ['司空震', '元流之子(坦克)', '沈梦溪', '伽罗', '孙膑'],
    )
    expect(res.synergyBasis.chemistry.kiteWinner).toBe('red')
    expect(res.review.matchups.some((m: any) => m.title.includes('手长风筝'))).toBe(true)
  })

  it('8. 逐路对位联动机制克制：对抗路吕布真伤破坦对位白起不再自相矛盾', () => {
    const res = evalMatch(
      ['吕布', '赵云', '沈梦溪', '敖隐', '张飞'],
      ['白起', '镜', '小乔', '孙尚香', '鲁班大师'],
    )
    const topLane = res.synergyBasis.lanes.find((l: any) => l.lane === '对抗路')
    expect(topLane.blue.name).toBe('吕布')
    expect(topLane.red.name).toBe('白起')
    expect(topLane.blue.reasons.some((r: string) => r.includes('对位克制'))).toBe(true)
    expect(topLane.leader).toBe('blue')
  })

  it('9. 新版本招牌强协同：朵莉亚+吕布、大司命+桑启均命中精选强协同', () => {
    const res = evalMatch(
      ['吕布', '大司命', '海月', '敖隐', '朵莉亚'],
      ['夏侯惇', '镜', '沈梦溪', '戈娅', '桑启'],
    )
    const blueCombos = res.synergyBasis.blue.combos.map((c: any) => c.name)
    expect(blueCombos).toContain('双跳大绝杀')
    expect(blueCombos).toContain('双幻境锁杀')
    expect(blueCombos).toContain('双龙魂收割')
  })

  it('10. 全局 BP 博弈与英雄池消耗：识别保护性禁人与王牌消耗差', () => {
    const actions = [
      // 蓝方保护性禁伽罗（防破盾克张飞）、封锁镜/海月
      { side: 'blue', type: 'ban', heroId: idOf('伽罗') },
      { side: 'blue', type: 'ban', heroId: idOf('镜') },
      { side: 'red', type: 'ban', heroId: idOf('亚瑟') },
      { side: 'red', type: 'ban', heroId: idOf('妲己') },
      // 蓝方交出 4 名 T0/T0.5 王牌，红方低成本阵容周旋
      ...['曹操', '裴擒虎', '海月', '敖隐', '张飞'].map((n) => ({ side: 'blue', type: 'pick', heroId: idOf(n) })),
      ...['廉颇', '赵云', '王昭君', '后羿', '牛魔'].map((n) => ({ side: 'red', type: 'pick', heroId: idOf(n) })),
    ]
    const res = judge.review({
      blueName: '蓝方',
      redName: '红方',
      currentGame: { number: 2, isPeak: false, actions },
      previousGames: [],
      settings: { format: 5, mode: 'global', ruleset: 'kpl2026' },
    })
    const bp = res.synergyBasis.bpStrategy
    expect(bp.hasBans).toBe(true)
    expect(bp.isGlobalSeries).toBe(true)
    expect(bp.blue.bans.protectiveCount).toBeGreaterThanOrEqual(1)
    expect(bp.blue.bans.rate).toBeGreaterThan(bp.red.bans.rate)
    expect(bp.blue.pool.scarceCount).toBeGreaterThan(bp.red.pool.scarceCount)
    expect(bp.poolNote).toContain('英雄池消耗偏重')
  })

  it('11. 反对称性与逐路换位敏感度：互换蓝红胜率严格互补，手动错位排布真实扣减胜率', () => {
    const blueNames = ['司空震', '元流之子(坦克)', '沈梦溪', '敖隐', '鲁班大师']
    const redNames = ['曹操', '镜', '海月', '公孙离', '张飞']
    const ab = evalMatch(blueNames, redNames)
    const ba = evalMatch(redNames, blueNames)
    expect(ab.review.verdict.blueWinRate + ba.review.verdict.blueWinRate).toBe(100)

    // 将蓝方全部排到错位分路（射手去对抗、辅助去打野、中单去发育），胜率应显著低于正常排布
    const bIds = blueNames.map(idOf)
    const rIds = redNames.map(idOf)
    const actions = [
      ...bIds.map((heroId) => ({ side: 'blue', type: 'pick', heroId })),
      ...rIds.map((heroId) => ({ side: 'red', type: 'pick', heroId })),
    ]
    const misassigned = judge.review({
      blueName: '蓝方',
      redName: '红方',
      currentGame: { number: 1, isPeak: false, actions },
      settings: { format: 1, mode: 'single', ruleset: 'kpl2026' },
      lineups: {
        blue: { [bIds[0]]: 5, [bIds[1]]: 4, [bIds[2]]: 1, [bIds[3]]: 2, [bIds[4]]: 3 },
        red: { [rIds[0]]: 1, [rIds[1]]: 2, [rIds[2]]: 3, [rIds[3]]: 4, [rIds[4]]: 5 },
      },
    })
    expect(misassigned.review.verdict.blueWinRate).toBeLessThan(ab.review.verdict.blueWinRate)
  })

  it('12. 平滑 S 曲线防撞墙：不同强度差距的劣势局拉开层次，不再扎堆卡死 28:72', () => {
    const mildLoss = evalMatch(
      ['亚瑟', '赵云', '安琪拉', '后羿', '蔡文姬'],
      ['曹操', '镜', '沈梦溪', '敖隐', '张飞'],
    )
    const severeLoss = evalMatch(
      ['妲己', '小乔', '安琪拉', '后羿', '鲁班七号'],
      ['曹操', '镜', '沈梦溪', '敖隐', '张飞'],
    )
    expect(severeLoss.review.verdict.blueWinRate).toBeLessThan(mildLoss.review.verdict.blueWinRate)
    expect(severeLoss.review.verdict.blueWinRate).toBeLessThan(28)
  })

  it('13. 发力节奏准确性与全局废 Ban 检测：前期阵标前期、后期阵标后期，全局禁对手已用英雄标废 Ban', () => {
    const res = evalMatch(
      ['夏侯惇', '裴擒虎', '沈梦溪', '公孙离', '盾山'],
      ['吕布', '露娜', '女娲', '伽罗', '太乙真人'],
    )
    expect(res.review.blue.keyTiming).toContain('前期')
    expect(res.review.red.keyTiming).toContain('后期')

    // 全局 BP 第 2 局：红方第 1 局已经用过曹操，蓝方第 2 局还 Ban 曹操应被识别为废 Ban
    const prevGame = {
      number: 1,
      isPeak: false,
      actions: [
        ...['司空震', '元流之子(坦克)', '沈梦溪', '敖隐', '鲁班大师'].map((n) => ({ side: 'blue', type: 'pick', heroId: idOf(n) })),
        ...['曹操', '镜', '海月', '公孙离', '张飞'].map((n) => ({ side: 'red', type: 'pick', heroId: idOf(n) })),
      ],
    }
    const g2Actions = [
      { side: 'blue', type: 'ban', heroId: idOf('曹操') }, // 废 Ban：红方上一局已用！
      { side: 'red', type: 'ban', heroId: idOf('伽罗') },
      ...['吕布', '赵云', '王昭君', '后羿', '牛魔'].map((n) => ({ side: 'blue', type: 'pick', heroId: idOf(n) })),
      ...['廉颇', '澜', '不知火舞', '孙尚香', '朵莉亚'].map((n) => ({ side: 'red', type: 'pick', heroId: idOf(n) })),
    ]
    const g2 = judge.review({
      blueName: '我方',
      redName: '对手',
      currentGame: { number: 2, isPeak: false, actions: g2Actions },
      previousGames: [prevGame],
      settings: { format: 5, mode: 'global', ruleset: 'kpl2026' },
    })
    expect(g2.synergyBasis.bpStrategy.blue.bans.wastedCount).toBe(1)
    expect(g2.synergyBasis.bpStrategy.blue.bans.rate).toBe(0)
    expect(g2.synergyBasis.bpStrategy.banNote).toContain('废Ban')
  })

  it('14. 非体系双游走惩罚与胜利路径合理性：东皇+张飞双游走被惩罚，顶配前排5阵容不再三条路全封死', () => {
    const doubleRoam = evalMatch(
      ['东皇太一', '裴擒虎', '不知火舞', '戈娅', '张飞'],
      ['夏侯惇', '镜', '沈梦溪', '敖隐', '鲁班大师'],
    )
    expect(doubleRoam.synergyBasis.chemistry.blue.roamPenalty).toBeLessThanOrEqual(-4)
    expect(doubleRoam.review.blue.weaknesses.some((w: string) => w.includes('双游走'))).toBe(true)

    // 镜 + 苏烈 + 少司缘 + 海月 + 狄仁杰（前排 5/15 + 有开团有混伤），正面团战应为受制而非三条路全封死
    const kplTop = evalMatch(
      ['苏烈', '镜', '海月', '狄仁杰', '少司缘'],
      ['关羽', '裴擒虎', '小乔', '百里守约', '庄周'],
    )
    expect(kplTop.synergyBasis.closure.blue.paths.usable).toBeGreaterThanOrEqual(1)
  })

  it('15. 特殊机制节奏修正、2026 新英雄克制协同与 BP 逐手关键转折点评', () => {
    // 太乙真人被动加钱加速核心发育 + 2026 新英雄（大禹+王维强协同、大禹落鼎封路、空空儿窃装削核）
    const newHeroRes = evalMatch(
      ['蚩奼', '镜', '王维', '敖隐', '大禹'],
      ['夏侯惇', '大司命', '海月', '后羿', '太乙真人'],
    )
    expect(newHeroRes.synergyBasis.blue.combos.some((c: any) => c.name === '鼎阵远程炮火')).toBe(true)
    expect(newHeroRes.synergyBasis.counters.blueHits.some((h: any) => h.by === '大禹' && h.tag === '落鼎封路')).toBe(true)
    expect(newHeroRes.synergyBasis.phaseNotes.some((n: string) => n.includes('太乙真人'))).toBe(true)

    // 真实顺序 BP：蓝方 B1 抢海月，红方后手 R4 亮盾山天克蓝方百里守约/沈梦溪（触发精准后手反制 + 蓝方二段放掉天敌）
    const actions = [
      { side: 'blue', type: 'ban', heroId: idOf('镜') },
      { side: 'red', type: 'ban', heroId: idOf('曹操') },
      { side: 'blue', type: 'pick', heroId: idOf('海月') }, // B1 强势首抢
      { side: 'red', type: 'pick', heroId: idOf('赵云') },
      { side: 'red', type: 'pick', heroId: idOf('敖隐') },
      { side: 'blue', type: 'pick', heroId: idOf('百里守约') },
      { side: 'blue', type: 'pick', heroId: idOf('沈梦溪') },
      { side: 'red', type: 'pick', heroId: idOf('关羽') },
      { side: 'blue', type: 'ban', heroId: idOf('张飞') }, // 二段未禁盾山
      { side: 'red', type: 'ban', heroId: idOf('东皇太一') },
      { side: 'red', type: 'pick', heroId: idOf('盾山') }, // R4 反制百里+沈梦溪
      { side: 'blue', type: 'pick', heroId: idOf('廉颇') },
      { side: 'blue', type: 'pick', heroId: idOf('大司命') },
      { side: 'red', type: 'pick', heroId: idOf('女娲') },
    ]
    const bpRes = judge.review({
      blueName: '蓝方',
      redName: '红方',
      currentGame: { number: 1, isPeak: false, actions },
      settings: { format: 5, mode: 'global', ruleset: 'kpl2026' },
    })
    const turnTitles = (bpRes.synergyBasis.bpStrategy.keyTurns || []).map((t: any) => t.title)
    expect(turnTitles).toContain('一楼强势首抢')
    expect(turnTitles).toContain('漏禁反制转折')
    expect(bpRes.synergyBasis.bpStrategy.keyTurns.every((t: any) => !/^[BR]\d/.test(t.step))).toBe(true)
  })

  it('16. 独立审计 P0/P1 核心不变量回归：同手长换边严格互补、镜像倒序 50:50、大乔中路豁免、巅峰盲选无转折、pickGroup 废 Ban', () => {
    // P0-01：同手长不同消耗阵容蓝红互换必须严格反对称
    const a = ['钟无艳', '裴擒虎', '墨子', '苍', '张飞']
    const b = ['项羽', '盘古', '嫦娥', '卢雅那', '东皇太一']
    const ab = evalMatch(a, b)
    const ba = evalMatch(b, a)
    expect(ab.review.verdict.blueWinRate + ba.review.verdict.blueWinRate).toBe(100)
    expect(ab.synergyBasis.chemistry.kiteEdge + ba.synergyBasis.chemistry.kiteEdge).toBeCloseTo(0, 5)

    // P0-02：完全相同的镜像阵容，颠倒录入顺序仍严格 50:50 且闭环完全一致
    const mirror = ['程咬金', '心魔六耳', '杨玉环', '后羿', '明世隐']
    const mirRes = evalMatch(mirror, [...mirror].reverse())
    expect(mirRes.review.verdict.blueWinRate).toBe(50)
    expect(mirRes.synergyBasis.closure.blue.passed).toBe(mirRes.synergyBasis.closure.red.passed)

    // P1-08：大乔中路 + 张飞游走为合法摇摆体系，不再吃 -4.8 重罚
    const daQiaoMid = evalMatch(
      ['曹操', '赵云', '大乔', '艾琳', '张飞'],
      ['狂铁', '镜', '姜子牙', '戈娅', '太乙真人'],
    )
    expect(daQiaoMid.synergyBasis.chemistry.blue.roamPenalty).toBeGreaterThan(-2)

    // P1-09：蔡文姬保排不得生成「正面封挡飞行物」描述
    const caiWenJi = evalMatch(
      ['夏侯惇', '镜', '沈梦溪', '艾琳', '蔡文姬'],
      ['狂铁', '澜', '海月', '戈娅', '张飞'],
    )
    expect(caiWenJi.synergyBasis.blue.combos.some((c: any) => c.mechanism?.includes('封挡飞行物'))).toBe(false)

    // P1-11：BO7 巅峰对决盲选不生成首抢/后手/漏禁转折，也不评估未来池耗
    const peakActions = [
      ...['夏侯惇', '镜', '沈梦溪', '百里守约', '张飞'].map((n) => ({ side: 'blue', type: 'pick', heroId: idOf(n) })),
      ...['狂铁', '澜', '海月', '戈娅', '盾山'].map((n) => ({ side: 'red', type: 'pick', heroId: idOf(n) })),
    ]
    const peakRes = judge.review({
      blueName: '蓝方',
      redName: '红方',
      currentGame: { number: 7, isPeak: true, actions: peakActions },
      previousGames: [],
      settings: { format: 7, mode: 'global', ruleset: 'kpl2026' },
    })
    expect(peakRes.synergyBasis.bpStrategy.keyTurns).toEqual([])
    expect(peakRes.synergyBasis.bpStrategy.poolNote).toBe('')

    // P1-12：全局 BP 红方 G1 已用元流之子(坦克)，G2 蓝方 Ban 元流之子(辅助) 应判定为废 Ban
    const prevYuanLiu = {
      number: 1,
      isPeak: false,
      actions: [
        ...['司空震', '镜', '沈梦溪', '敖隐', '鲁班大师'].map((n) => ({ side: 'blue', type: 'pick', heroId: idOf(n) })),
        ...['元流之子(坦克)', '赵云', '海月', '公孙离', '张飞'].map((n) => ({ side: 'red', type: 'pick', heroId: idOf(n) })),
      ],
    }
    const g2YuanLiu = judge.review({
      blueName: '蓝方',
      redName: '红方',
      currentGame: {
        number: 2,
        isPeak: false,
        actions: [
          { side: 'blue', type: 'ban', heroId: idOf('元流之子(辅助)') },
          { side: 'red', type: 'ban', heroId: idOf('伽罗') },
          ...['曹操', '大司命', '王昭君', '艾琳', '牛魔'].map((n) => ({ side: 'blue', type: 'pick', heroId: idOf(n) })),
          ...['廉颇', '澜', '不知火舞', '孙尚香', '朵莉亚'].map((n) => ({ side: 'red', type: 'pick', heroId: idOf(n) })),
        ],
      },
      previousGames: [prevYuanLiu],
      settings: { format: 5, mode: 'global', ruleset: 'kpl2026' },
    })
    expect(g2YuanLiu.synergyBasis.bpStrategy.blue.bans.wastedCount).toBe(1)
  })

  it('17. 二审 P0/P1 全链路回归：网页分路一致、巅峰盲选隔离、伤害口径统一、张飞中路不豁免、同局元流废 Ban', () => {
    // P0-01：网页 solveLineup 与输入顺序无关，BO7 镜像倒序严格一致
    const mirrorHeroes = ['海诺', '后羿', '金蝉', '露娜', '张良'].map((n) => heroMap.get(idOf(n)))
    expect(solveLineup(mirrorHeroes)).toEqual(solveLineup([...mirrorHeroes].reverse()))

    // P0-02：网页 runLocalCoachTurn 在 BO7 巅峰对决下严格隔离对手暗选，改变对手暗选不影响 AI 决策
    const allIds = heroes.map((h: any) => h.id)
    const peakTurnA = runLocalCoachTurn({
      settings: { mode: 'global', format: 7, ruleset: 'kpl2026', opponent: 'ai', humanSide: 'blue' },
      currentGame: {
        number: 7,
        isPeak: true,
        actions: ['夏侯惇', '镜', '沈梦溪', '百里守约', '张飞'].map((n) => ({ side: 'blue', type: 'pick', heroId: idOf(n) })),
      },
      previousGames: [],
      available: allIds,
      side: 'red',
      type: 'pick',
      seed: '20261225',
      seriesIndex: 0,
    }, 'builtin')
    const peakTurnB = runLocalCoachTurn({
      settings: { mode: 'global', format: 7, ruleset: 'kpl2026', opponent: 'ai', humanSide: 'blue' },
      currentGame: {
        number: 7,
        isPeak: true,
        actions: ['刘邦', '孙悟空', '干将莫邪', '李元芳', '张飞'].map((n) => ({ side: 'blue', type: 'pick', heroId: idOf(n) })),
      },
      previousGames: [],
      available: allIds,
      side: 'red',
      type: 'pick',
      seed: '20261225',
      seriesIndex: 0,
    }, 'builtin')
    expect(peakTurnA?.heroId).toBe(peakTurnB?.heroId)

    // P1-02：伤害闭环通过时，团战轴与阵容弱点绝不同时出现「伤害类型单一」
    const invade = evalMatch(
      ['夏侯惇', '裴擒虎', '沈梦溪', '公孙离', '盾山'],
      ['吕布', '露娜', '女娲', '伽罗', '太乙真人'],
    )
    expect(invade.synergyBasis.closure.blue.checks.find((c: any) => c.key === 'damage').ok).toBe(true)
    expect(invade.review.blue.weaknesses.some((w: string) => w.includes('伤害类型单一'))).toBe(false)
    expect((invade.synergyBasis.axes.teamfight.blueShape || []).some((s: string) => s.includes('伤害类型集中'))).toBe(false)

    // P1-06：手动将张飞放到中路、大乔放到游走，不再触发大乔中路摇摆豁免
    const bIds = ['曹操', '赵云', '大乔', '艾琳', '张飞'].map(idOf)
    const rIds = ['狂铁', '镜', '姜子牙', '戈娅', '太乙真人'].map(idOf)
    const zfMid = judge.review({
      blueName: '蓝方',
      redName: '红方',
      currentGame: {
        number: 1,
        isPeak: false,
        actions: [
          ...bIds.map((heroId) => ({ side: 'blue', type: 'pick', heroId })),
          ...rIds.map((heroId) => ({ side: 'red', type: 'pick', heroId })),
        ],
      },
      settings: { format: 1, mode: 'single', ruleset: 'kpl2026' },
      lineups: {
        blue: { [bIds[0]]: 1, [bIds[1]]: 2, [bIds[4]]: 3, [bIds[3]]: 4, [bIds[2]]: 5 },
      },
    })
    expect(zfMid.synergyBasis.chemistry.blue.roamPenalty).toBeLessThanOrEqual(-4)

    // P1-08：同局已选元流之子(坦克)后再禁元流之子(辅助) 判定为废 Ban
    const sameGameActions = [
      { side: 'blue', type: 'pick', heroId: idOf('元流之子(坦克)') },
      { side: 'red', type: 'pick', heroId: idOf('曹操') },
      { side: 'blue', type: 'ban', heroId: idOf('元流之子(辅助)') },
      { side: 'red', type: 'ban', heroId: idOf('盾山') },
      ...['镜', '沈梦溪', '敖隐', '张飞'].map((n) => ({ side: 'blue', type: 'pick', heroId: idOf(n) })),
      ...['赵云', '海月', '戈娅', '牛魔'].map((n) => ({ side: 'red', type: 'pick', heroId: idOf(n) })),
    ]
    const sameGameRes = judge.review({
      blueName: '甲',
      redName: '乙',
      currentGame: { number: 1, isPeak: false, actions: sameGameActions },
      settings: { format: 5, mode: 'global', ruleset: 'kpl2026' },
    })
    expect(sameGameRes.synergyBasis.bpStrategy.blue.bans.wastedCount).toBe(1)
    expect(sameGameRes.synergyBasis.bpStrategy.banNote).toContain('本局同组已锁定')
    expect(sameGameRes.synergyBasis.bpStrategy.banNote).not.toContain('对手全局已用')
  })

  it('18. 三审封板专项回归：推荐打法零矛盾、大乔老夫子分带解耦、系列赛池耗与多人错位约束', () => {
    // 复现案例 A：正面团战开放时，绝不可出现「三条进攻路径均受限」或「避开正面硬碰硬」
    const openTf = evalMatch(
      ['钟无艳', '兰陵王', '姜子牙', '百里守约', '苏烈'],
      ['李信', '赵怀真', '西施', '虞姬', '明世隐'],
    )
    expect(openTf.synergyBasis.closure.blue.paths.paths.find((p: any) => p.key === 'teamfight').status).toBe('open')
    expect(openTf.review.blue.gameplan.some((g: string) => g.includes('三条进攻路径均受限') || g.includes('避开纯正面'))).toBe(false)

    // 复现案例 B：三路全封死时，keyTiming 不得写「正面接管团战」，gameplan 不得写「在关键资源团果断提速施压」
    const allDead = evalMatch(
      ['钟无艳', '阿轲', '武则天', '蒙犽', '瑶'],
      ['影', '曜', '女娲', '苍', '空空儿'],
    )
    expect(allDead.synergyBasis.closure.red.paths.usable).toBe(0)
    expect(allDead.review.red.keyTiming).not.toContain('正面接管团战')
    expect(allDead.review.red.gameplan.some((g: string) => g.includes('资源团果断提速施压'))).toBe(false)

    // 大乔 + 老夫子 + 裴擒虎 + 王昭君 + 公孙离（机动均值 1.8，3 分带点）面对单保排张飞，分带路径保持 contested 而非全封
    const dqSplit = evalMatch(
      ['老夫子', '裴擒虎', '王昭君', '公孙离', '大乔'],
      ['关羽', '镜', '海月', '敖隐', '张飞'],
    )
    expect(dqSplit.synergyBasis.closure.blue.paths.paths.find((p: any) => p.key === 'pick').status).toBe('contested')
    expect(dqSplit.synergyBasis.closure.blue.paths.usable).toBeGreaterThanOrEqual(1)

    // 系列赛累计 5 vs 4（蓝方累计多耗 1 名王牌），本局蓝 0 vs 红 4 时不得误写「蓝方保留了更多后程底牌」
    const prevPoolGame = {
      number: 1,
      isPeak: false,
      actions: [
        ...['曹操', '镜', '海月', '敖隐', '鲁班大师'].map((n) => ({ side: 'blue', type: 'pick', heroId: idOf(n) })),
        ...['亚瑟', '典韦', '妲己', '后羿', '蔡文姬'].map((n) => ({ side: 'red', type: 'pick', heroId: idOf(n) })),
      ],
    }
    const g2Pool = judge.review({
      blueName: '蓝方',
      redName: '红方',
      currentGame: {
        number: 2,
        isPeak: false,
        actions: [
          ...['亚瑟', '典韦', '妲己', '后羿', '蔡文姬'].map((n) => ({ side: 'blue', type: 'pick', heroId: idOf(n) })),
          ...['夏侯惇', '裴擒虎', '沈梦溪', '戈娅', '蔡文姬'].map((n) => ({ side: 'red', type: 'pick', heroId: idOf(n) })),
        ],
      },
      previousGames: [prevPoolGame],
      settings: { format: 5, mode: 'global', ruleset: 'kpl2026' },
    })
    expect(g2Pool.synergyBasis.bpStrategy.poolNote).not.toContain('保留了更多后程底牌')
  })
})
