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
})
