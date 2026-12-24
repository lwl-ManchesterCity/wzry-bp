import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createSynergyEngine } from '../shared/core/synergy.mjs'
import { createDraftAdvisor } from '../shared/core/ai-draft.mjs'
import { measureStyleRanking } from '../shared/core/style-ranking.mjs'
import { DRAFT_STYLES, planSeriesStyles, styleForGame } from '../shared/styles.mjs'
import type { Hero } from '../src/types'

const root = path.resolve(__dirname, '..')
const heroes: Hero[] = JSON.parse(readFileSync(path.join(root, 'src/data/heroes.json'), 'utf8'))
const synergy = JSON.parse(readFileSync(path.join(root, 'src/data/hero-synergy.json'), 'utf8'))
const macro = JSON.parse(readFileSync(path.join(root, 'src/data/hero-macro.json'), 'utf8'))
const kplStats = JSON.parse(readFileSync(path.join(root, 'src/data/kpl-stats.json'), 'utf8'))
const heroMap = new Map(heroes.map((hero) => [hero.id, hero]))

/** 纯函数测试用的固定排序：最强在前 */
const RANKED = ['siege', 'engage', 'pickoff', 'protect', 'meta', 'counter']
const keysOf = (styles: { key: string }[]) => styles.map((style) => style.key)

describe('系列赛思路排期（藏招）', () => {
  it('BO1 不排期，仍按系列赛序号轮转', () => {
    const plan = planSeriesStyles({ format: 1, seed: 's', seriesIndex: 2, rankedKeys: RANKED })
    expect(plan.planned).toBe(false)
    expect(plan.styles).toHaveLength(1)
    expect(plan.styles[0].key).toBe(styleForGame('s', 1, 2).key)
  })

  it('BO3 / BO5 最后一局用最强体系，之前不出现', () => {
    for (const format of [3, 5]) {
      const plan = planSeriesStyles({ format, seed: 's', seriesIndex: 0, rankedKeys: RANKED })
      expect(plan.planned).toBe(true)
      expect(plan.styles).toHaveLength(format)
      expect(plan.styles[format - 1].key).toBe('siege')
      expect(plan.lastGame).toBe(format)
      const regular = keysOf(plan.styles.slice(0, format - 1))
      expect(regular).not.toContain('siege')
      expect(new Set(regular).size).toBe(regular.length)
    }
  })

  it('BO7 第 7 局巅峰对决用最强体系，常规六局不含它且只重复一种', () => {
    const plan = planSeriesStyles({ format: 7, seed: 's', seriesIndex: 0, rankedKeys: RANKED })
    expect(plan.styles).toHaveLength(7)
    expect(plan.styles[6].key).toBe('siege')
    const regular = keysOf(plan.styles.slice(0, 6))
    expect(regular).not.toContain('siege')
    // 常规局 6 局、可用只有 5 种：恰好一种重复，其余五种都出现过
    expect(new Set(regular).size).toBe(5)
    expect(new Set(regular)).toEqual(new Set(RANKED.slice(1)))
  })

  it('相邻两局一定不同，最强体系整轮只出现一次', () => {
    for (const format of [3, 5, 7]) {
      for (let seriesIndex = 0; seriesIndex < 6; seriesIndex += 1) {
        const keys = keysOf(planSeriesStyles({ format, seed: 's', seriesIndex, rankedKeys: RANKED }).styles)
        for (let index = 1; index < keys.length; index += 1) {
          expect(keys[index]).not.toBe(keys[index - 1])
        }
        expect(keys.filter((key) => key === 'siege')).toHaveLength(1)
      }
    }
  })

  it('没有实测排序时退回纯轮转（第 7 局仍回卷到第 1 局）', () => {
    const plan = planSeriesStyles({ format: 7, seed: 's', seriesIndex: 0, rankedKeys: [] })
    expect(plan.planned).toBe(false)
    expect(keysOf(plan.styles)).toEqual([1, 2, 3, 4, 5, 6, 7].map((game) => styleForGame('s', game, 0).key))
    expect(plan.styles[6].key).toBe(plan.styles[0].key)
  })

  it('同参数可复现，换系列赛序号仍然换起始思路', () => {
    const first = keysOf(planSeriesStyles({ format: 5, seed: 's', seriesIndex: 1, rankedKeys: RANKED }).styles)
    const again = keysOf(planSeriesStyles({ format: 5, seed: 's', seriesIndex: 1, rankedKeys: RANKED }).styles)
    expect(again).toEqual(first)
    const openers = [0, 1, 2, 3, 4, 5].map((seriesIndex) =>
      planSeriesStyles({ format: 5, seed: 's', seriesIndex, rankedKeys: RANKED }).styles[0].key)
    // 最强体系永远不开局（要留到最后一局），其余五种都能当开局思路
    expect(openers).not.toContain('siege')
    expect(new Set(openers).size).toBe(DRAFT_STYLES.length - 1)
  })
})

describe('思路上限实测', () => {
  let advisor: ReturnType<typeof createDraftAdvisor>

  beforeAll(() => {
    advisor = createDraftAdvisor({
      heroes,
      heroMap,
      kplStats,
      synergyEngine: createSynergyEngine({ synergy, heroes, macro }),
      synergy,
      macro,
    })
  })

  const rank = (seed: string) => measureStyleRanking({
    styles: DRAFT_STYLES,
    buildLineups: advisor.buildLineups,
    heroIds: heroes.map((hero) => hero.id),
    seed,
  })

  it('六种思路都能量出上限，并按上限从高到低排好', () => {
    const ranked = rank('series-plan')
    expect(ranked).toHaveLength(DRAFT_STYLES.length)
    expect(ranked.every((item) => Number.isFinite(item.ceiling))).toBe(true)
    for (let index = 1; index < ranked.length; index += 1) {
      expect(ranked[index - 1].ceiling).toBeGreaterThanOrEqual(ranked[index].ceiling)
    }
  })

  it('最强与最弱在换种子后不变（中间名次允许波动）', () => {
    const a = rank('series-plan')
    const b = rank('series-plan-b')
    expect(a[0].key).toBe(b[0].key)
    expect(a[a.length - 1].key).toBe(b[b.length - 1].key)
  })

  it('当前数据下最强是运营推进、最弱是针对性（数据变了要重新量）', () => {
    const ranked = rank('series-plan')
    expect(ranked[0].key).toBe('siege')
    expect(ranked[ranked.length - 1].key).toBe('counter')
  })

  it('缺少整队规划器时不硬排，退回空排序', () => {
    expect(measureStyleRanking({ styles: DRAFT_STYLES, buildLineups: undefined, heroIds: [1, 2] })).toEqual([])
    expect(measureStyleRanking({ styles: DRAFT_STYLES, buildLineups: advisor.buildLineups, heroIds: [] })).toEqual([])
  })
})
