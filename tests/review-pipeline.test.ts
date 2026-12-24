import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createSynergyEngine } from '../shared/core/synergy.mjs'
import { createMatchupModel } from '../shared/core/matchup.mjs'
import { createMetaModel } from '../shared/core/meta-strength.mjs'
import { compareComposition, judgeComposition, metaUsagePolicy } from '../shared/core/composition.mjs'
import {
  buildMatchupBlock,
  buildSynergyBasis,
  buildSynergyBlock,
  collectDetectedCombos,
  collectFactKeys,
  normalizeReview,
  parseModelJson,
  runReviewPipeline,
} from '../shared/core/review-pipeline.mjs'
import type { Hero } from '../src/types'

const root = path.resolve(__dirname, '..')
const heroes: Hero[] = JSON.parse(readFileSync(path.join(root, 'src/data/heroes.json'), 'utf8'))
const synergy = JSON.parse(readFileSync(path.join(root, 'src/data/hero-synergy.json'), 'utf8'))
const macro = JSON.parse(readFileSync(path.join(root, 'src/data/hero-macro.json'), 'utf8'))
const kplStats = JSON.parse(readFileSync(path.join(root, 'src/data/kpl-stats.json'), 'utf8'))

const idOf = (name: string) => {
  const hero = heroes.find((item) => item.name === name)
  if (!hero) throw new Error(`测试夹具找不到英雄 ${name}`)
  return hero.id
}
const act = (side: 'blue' | 'red', type: 'ban' | 'pick', name: string) => ({ side, type, heroId: idOf(name) })

/** 一局完整的 KPL 2026 征召：双方各 5 选 5 禁 */
const game = {
  number: 1,
  isPeak: false,
  actions: [
    act('blue', 'ban', '大乔'), act('red', 'ban', '海月'),
    act('blue', 'ban', '张飞'), act('red', 'ban', '公孙离'),
    act('blue', 'pick', '盾山'), act('red', 'pick', '镜'), act('red', 'pick', '不知火舞'),
    act('blue', 'pick', '艾琳'), act('blue', 'pick', '元流之子(坦克)'),
    act('red', 'pick', '曹操'),
    act('red', 'ban', '太乙真人'), act('blue', 'ban', '孙膑'),
    act('red', 'ban', '鲁班大师'), act('blue', 'ban', '鬼谷子'),
    act('red', 'pick', '马可波罗'), act('blue', 'pick', '司空震'),
    act('blue', 'pick', '嫦娥'), act('red', 'pick', '孙权'),
  ],
}

// 与 server/index.mjs 的 analyzeSynergy 同一套拼装：事实由程序算，测试只核对拼装层
let analysis: any

beforeAll(() => {
  const engine = createSynergyEngine({ synergy, heroes, macro })
  const matchup = createMatchupModel({ synergy, heroes, macro })
  const metaModel = createMetaModel({ stats: kplStats, heroes })
  const pickIds = (side: 'blue' | 'red') => game.actions.filter((a) => a.side === side && a.type === 'pick').map((a) => a.heroId)
  const banIds = (side: 'blue' | 'red') => game.actions.filter((a) => a.side === side && a.type === 'ban').map((a) => a.heroId)
  const blue = engine.analyzeTeam(pickIds('blue'), banIds('red'))
  const red = engine.analyzeTeam(pickIds('red'), banIds('blue'))
  analysis = {
    blue,
    red,
    crossNotes: engine.compareSides(blue, red),
    axes: matchup.compareAxes(pickIds('blue'), pickIds('red')),
    lanes: matchup.laneMatchups(pickIds('blue'), pickIds('red'), null, null),
    axisNotes: [],
    radar: { blue: engine.radarProfile(pickIds('blue')), red: engine.radarProfile(pickIds('red')) },
  }
  analysis.axisNotes = matchup.axisNotes(analysis.axes)
  analysis.closure = compareComposition(judgeComposition(blue, red), judgeComposition(red, blue))
  const meta = metaModel.compare(pickIds('blue'), pickIds('red'))
  analysis.meta = { ...meta, policy: metaUsagePolicy(analysis.closure ? Math.abs(analysis.closure.gap) : 0, meta.sampleReady) }
})

const basePayload = () => ({
  verdict: { favoredSide: 'even', blueWinRate: 50, redWinRate: 50, confidence: '中', summary: '' },
  blue: { strengths: [], weaknesses: [], gameplan: [], keyTiming: '' },
  red: { strengths: [], weaknesses: [], gameplan: [], keyTiming: '' },
  synergyNotes: [],
  matchups: [],
  keyFactors: [],
})

describe('模型输出解析', () => {
  it('剥掉代码块与特殊 token 后照常解析', () => {
    expect(parseModelJson('```json\n{"a":1}\n```')).toEqual({ a: 1 })
    expect(parseModelJson('<|endoftext|>{"a":2}')).toEqual({ a: 2 })
  })

  it('从夹杂文字里取出 JSON 对象', () => {
    expect(parseModelJson('好的，结果如下：{"verdict":{"blueWinRate":50}} 以上')).toEqual({ verdict: { blueWinRate: 50 } })
  })

  it('解析不了时返回 null，不抛错', () => {
    expect(parseModelJson('not json at all')).toBeNull()
    expect(parseModelJson('')).toBeNull()
    expect(parseModelJson('{"a":1')).toBeNull()
  })
})

describe('复盘归一化', () => {
  it('不是对象或没有有效胜率时抛错', () => {
    expect(() => normalizeReview(null)).toThrow('模型未返回 JSON 对象')
    expect(() => normalizeReview('文本')).toThrow('模型未返回 JSON 对象')
    expect(() => normalizeReview({ verdict: {} })).toThrow('模型缺少有效的胜率倾向')
  })

  it('胜率夹到 0-100 并镜像红方，四舍五入', () => {
    const high = normalizeReview({ verdict: { blueWinRate: 180 } })
    expect(high.verdict.blueWinRate).toBe(100)
    expect(high.verdict.redWinRate).toBe(0)
    const low = normalizeReview({ verdict: { blueWinRate: -20 } })
    expect(low.verdict.blueWinRate).toBe(0)
    expect(low.verdict.redWinRate).toBe(100)
    const odd = normalizeReview({ verdict: { blueWinRate: 41.6 } })
    expect(odd.verdict.blueWinRate).toBe(42)
    expect(odd.verdict.redWinRate).toBe(58)
  })

  it('倾向字段不合法时落到「双方接近」，缺省置信度为中', () => {
    const review = normalizeReview({ verdict: { favoredSide: 'purple', blueWinRate: 50 } })
    expect(review.verdict.favoredSide).toBe('even')
    expect(review.verdict.confidence).toBe('中')
  })

  it('只保留白名单里的事实编号，没引用时标未引用并记丢弃数', () => {
    const allowed = new Set(['lanes.0', 'axes.lane'])
    const review = normalizeReview({
      ...basePayload(),
      matchups: [
        { title: '线上', analysis: '中路 19:13', factKeys: ['lanes.0', 'axes.lane', 'lanes.999'] },
        { title: '团战', analysis: '没有编号', factKeys: [] },
        { title: '推进', analysis: '编号不是数组', factKeys: 'lanes.1' },
      ],
    }, [], allowed)
    expect(review.matchups[0].factKeys).toEqual(['lanes.0', 'axes.lane'])
    expect(review.matchups[0].unverified).toBe(false)
    expect(review.matchups[0].droppedKeys).toBe(1)
    expect(review.matchups[1].unverified).toBe(true)
    expect(review.matchups[2].unverified).toBe(true)
  })

  it('每条 matchup 最多引 4 个编号，条数与关键因素封顶', () => {
    const allowed = new Set(['lanes.0', 'lanes.1', 'lanes.2', 'lanes.3', 'lanes.4'])
    const review = normalizeReview({
      ...basePayload(),
      matchups: Array.from({ length: 9 }, (_, index) => ({
        title: `第 ${index} 条`,
        analysis: 'x',
        factKeys: ['lanes.0', 'lanes.1', 'lanes.2', 'lanes.3', 'lanes.4'],
      })),
      keyFactors: Array.from({ length: 12 }, (_, index) => `因素 ${index}`),
    }, [], allowed)
    expect(review.matchups).toHaveLength(6)
    expect(review.matchups[0].factKeys).toHaveLength(4)
    expect(review.keyFactors).toHaveLength(8)
  })

  it('双方列表封顶，字段缺失时给空数组', () => {
    const review = normalizeReview({
      verdict: { blueWinRate: 50 },
      blue: {
        strengths: Array.from({ length: 9 }, (_, index) => `优势 ${index}`),
        weaknesses: Array.from({ length: 9 }, (_, index) => `短板 ${index}`),
        gameplan: Array.from({ length: 11 }, (_, index) => `打法 ${index}`),
      },
    })
    expect(review.blue.strengths).toHaveLength(6)
    expect(review.blue.weaknesses).toHaveLength(6)
    expect(review.blue.gameplan).toHaveLength(8)
    expect(review.blue.keyTiming).toBe('')
    expect(review.red.strengths).toEqual([])
  })

  it('组合解释按组合名优先匹配，同一条组合只被用一次，对不上的丢弃', () => {
    const detected = [
      { side: 'blue', name: '开团接火', heroes: ['刘禅', '沈梦溪'], tier: 'strong' },
      { side: 'blue', name: '推进压制', heroes: ['刘禅', '沈梦溪'], tier: 'conditional' },
      { side: 'red', name: '保护链', heroes: ['张飞', '后羿'], tier: 'strong' },
    ]
    const review = normalizeReview({
      ...basePayload(),
      synergyNotes: [
        { combo: '推进压制：刘禅 + 沈梦溪', impact: '压塔', counter: '清线' },
        { combo: '开团接火：刘禅 + 沈梦溪', impact: '先手', counter: '反打' },
        { combo: '不存在的组合：甲 + 乙', impact: '编的', counter: '编的' },
      ],
    }, detected)
    expect(review.synergyNotes).toHaveLength(2)
    expect(review.synergyNotes[0]).toMatchObject({ name: '推进压制', tier: 'conditional', side: 'blue', combo: '刘禅 + 沈梦溪' })
    expect(review.synergyNotes[1]).toMatchObject({ name: '开团接火', tier: 'strong' })
  })

  it('组合解释最多 8 条', () => {
    const detected = Array.from({ length: 10 }, (_, index) => ({
      side: 'blue', name: `组合${index}`, heroes: ['甲', '乙'], tier: 'strong',
    }))
    const review = normalizeReview({
      ...basePayload(),
      synergyNotes: detected.map((combo) => ({ combo: `${combo.name}：甲 + 乙`, impact: 'i', counter: 'c' })),
    }, detected)
    expect(review.synergyNotes).toHaveLength(8)
  })
})

describe('事实块与白名单', () => {
  it('没有分析数据时各块降级为空', () => {
    expect(buildMatchupBlock(null)).toEqual({ text: '（本次未提供五轴对局模型）', keys: [] })
    expect(buildSynergyBlock(null)).toBe('')
    expect(buildSynergyBasis(null)).toBeNull()
    expect([...collectFactKeys(null)]).toEqual([])
    expect(collectDetectedCombos(null)).toEqual([])
  })

  it('正文里的事实编号全部在白名单内，keys 与方括号编号一一对应', () => {
    const block = buildMatchupBlock(analysis)
    const allowed = collectFactKeys(analysis)
    const inText = [...block.text.matchAll(/^- \[([^\]]+)\]/gm)].map((match) => match[1])
    expect(inText.length).toBeGreaterThan(0)
    for (const key of inText) expect(allowed.has(key)).toBe(true)
    expect([...block.keys].sort()).toEqual([...new Set(inText)].sort())
  })

  it('白名单覆盖结构、组合、五轴、逐路、闭环、路径与版本', () => {
    const allowed = collectFactKeys(analysis)
    for (const key of ['structure.blue', 'structure.red', 'combo.blue.0', 'combo.red.0', 'axes.lane', 'axes.teamfight', 'lanes.0', 'closure.blue', 'closure.red', 'closure.hint', 'meta.blue', 'meta.red']) {
      expect(allowed.has(key)).toBe(true)
    }
    if (analysis.closure?.paths) {
      expect(allowed.has('path.blue')).toBe(true)
      expect(allowed.has('path.hint')).toBe(true)
    }
  })

  it('协同块给出组合与结构编号，五轴块给出体系与版本口径', () => {
    const synergyBlock = buildSynergyBlock(analysis)
    expect(synergyBlock).toContain('[structure.blue]')
    expect(synergyBlock).toContain('[structure.red]')
    expect(synergyBlock).toMatch(/\[combo\.(blue|red)\.\d+\]/)
    const matchupBlock = buildMatchupBlock(analysis)
    expect(matchupBlock.text).toContain('[closure.hint]')
    expect(matchupBlock.text).toContain('[meta.blue]')
    expect(matchupBlock.text).toContain('[meta.policy]')
  })

  it('前端核对用的结构包含八维雷达与闭环度', () => {
    const basis = buildSynergyBasis(analysis)
    expect(basis.blue.structure.front).toBeGreaterThanOrEqual(0)
    expect(basis.red.findings).toBeInstanceOf(Array)
    expect(basis.radar.axes).toHaveLength(8)
    expect(basis.radar.axes[0]).toHaveProperty('bluePct')
    expect(basis.closure).toBe(analysis.closure)
    expect(basis.meta).toBe(analysis.meta)
  })
})

describe('复盘流水线：归一化 → 硬约束纠正 → 软标记', () => {
  const closureWithHint = (side: 'blue' | 'red') => ({
    gap: 3,
    hint: { active: true, side, text: `体系优先${side}` },
    paths: null,
  })
  const metaWithSample = (sampleReady: boolean) => ({
    policy: { diagnosticOnly: false, sampleReady, closureGap: 0, text: '版本层口径' },
  })
  /** 只带纠正/标记要用的字段；组合与事实块走空数组，隔离出要测的那一条硬约束 */
  const fakeAnalysis = (closure: unknown, meta: unknown) => ({
    blue: { combos: [] },
    red: { combos: [] },
    closure,
    meta,
  })

  it('版本强度写进决定胜负的因素时移出并记纠正，纠正后不再留软标记', () => {
    const payload = { ...basePayload(), keyFactors: ['蓝方版本强度占优', '开团链完整'] }
    const review = runReviewPipeline({ parsed: payload, analysis: fakeAnalysis(null, metaWithSample(true)) })
    expect(review.keyFactors).toEqual(['开团链完整'])
    expect(review.repairs.some((item) => item.includes('版本强度移出胜负因素'))).toBe(true)
    expect(review.consistency.issues).toEqual([])
  })

  it('倾向与体系提示相反时翻转并镜像百分比', () => {
    const payload = {
      ...basePayload(),
      verdict: { favoredSide: 'red', blueWinRate: 42, redWinRate: 58, confidence: '高', summary: '' },
    }
    const review = runReviewPipeline({ parsed: payload, analysis: fakeAnalysis(closureWithHint('blue'), null) })
    expect(review.verdict.favoredSide).toBe('blue')
    expect(review.verdict.blueWinRate).toBe(58)
    expect(review.verdict.redWinRate).toBe(42)
    expect(review.repairs.some((item) => item.includes('倾向与程序结论相反'))).toBe(true)
    expect(review.consistency.issues).toEqual([])
  })

  it('判「双方接近」但体系差 ≥2 时只标记、不纠正', () => {
    const review = runReviewPipeline({
      parsed: basePayload(),
      analysis: fakeAnalysis(closureWithHint('blue'), null),
    })
    expect(review.verdict.favoredSide).toBe('even')
    expect(review.repairs).toEqual([])
    expect(review.consistency.ok).toBe(false)
    expect(review.consistency.issues.some((item) => item.includes('体系差'))).toBe(true)
  })

  it('样本不足仍写「版本层占优」时改写口径', () => {
    const payload = {
      ...basePayload(),
      verdict: { favoredSide: 'blue', blueWinRate: 55, redWinRate: 45, confidence: '中', summary: '蓝方版本层占优' },
    }
    const review = runReviewPipeline({ parsed: payload, analysis: fakeAnalysis(null, metaWithSample(false)) })
    expect(review.verdict.summary).not.toContain('版本层占优')
    expect(review.repairs.some((item) => item.includes('样本不足'))).toBe(true)
    expect(review.consistency.issues).toEqual([])
  })

  it('没有分析数据时照常出复盘，纠正项为空', () => {
    const review = runReviewPipeline({ parsed: basePayload(), analysis: null })
    expect(review.verdict.blueWinRate).toBe(50)
    expect(review.repairs).toEqual([])
    expect(review.consistency).toEqual({ ok: true, issues: [] })
  })

  it('真实分析下组合解释只落在程序检测出的组合上', () => {
    const detected = collectDetectedCombos(analysis)
    const payload = {
      ...basePayload(),
      synergyNotes: [
        ...(detected[0] ? [{ combo: `${detected[0].name}：${detected[0].heroes.join(' + ')}`, impact: 'i', counter: 'c' }] : []),
        { combo: '编造的组合：甲 + 乙', impact: 'i', counter: 'c' },
      ],
      matchups: [{ title: '线上', analysis: '中路对位', factKeys: ['lanes.0', 'lanes.999'] }],
    }
    const review = runReviewPipeline({ parsed: payload, analysis })
    expect(review.synergyNotes).toHaveLength(detected[0] ? 1 : 0)
    if (detected[0]) {
      expect(review.synergyNotes[0].name).toBe(detected[0].name)
      expect(review.synergyNotes[0].side).toBe(detected[0].side)
    }
    expect(review.matchups[0].factKeys).toEqual(['lanes.0'])
    expect(review.matchups[0].droppedKeys).toBe(1)
  })
})
