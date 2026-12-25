import { beforeAll, describe, expect, it } from 'vitest'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { createSynergyEngine, RADAR_KEYS } from '../shared/core/synergy.mjs'
import type { Hero } from '../src/types'

const root = path.resolve(__dirname, '..')
const heroes: Hero[] = JSON.parse(readFileSync(path.join(root, 'src/data/heroes.json'), 'utf8'))
const synergy = JSON.parse(readFileSync(path.join(root, 'src/data/hero-synergy.json'), 'utf8'))

let engine: ReturnType<typeof createSynergyEngine>
beforeAll(() => {
  engine = createSynergyEngine({ synergy, heroes })
})

// 鲁班七号 盾山 司马震 镜 武则天
const LINEUP = [112, 509, 537, 531, 136]

describe('八维雷达底层量', () => {
  it('raw 与新口径一致：front/poke/sustain/control 求和、engage/peel/burst 加权求和、机动均值', () => {
    const { structure } = engine.analyzeTeam(LINEUP, [])
    const { raw } = engine.radarProfile(LINEUP)
    expect(raw[0]).toBe(structure.front)
    expect(raw[1]).toBeGreaterThanOrEqual(structure.engageCount * 3)
    expect(raw[2]).toBeGreaterThanOrEqual(structure.strongPeelCount * 3)
    expect(raw[3]).toBe(structure.pokeScore)
    expect(raw[4]).toBeGreaterThanOrEqual(structure.burstCount * 3)
    expect(raw[5]).toBe(structure.sustainScore)
    expect(raw[6]).toBe(structure.mobilityAvg)
    expect(raw[7]).toBe(structure.controlScore)
  })

  it('轴顺序与 RADAR_KEYS 一致，共 8 维', () => {
    expect(RADAR_KEYS).toHaveLength(8)
    const { raw, pct } = engine.radarProfile(LINEUP)
    expect(raw).toHaveLength(8)
    expect(pct).toHaveLength(8)
  })
})

describe('八维雷达绝对能力分归一', () => {
  it('pct 全部落在 0-100，且跨引擎确定性可复现', () => {
    const a = engine.radarProfile(LINEUP)
    const b = createSynergyEngine({ synergy, heroes }).radarProfile(LINEUP)
    expect(a.scale).toBe('absolute')
    expect(a).toEqual(b)
    for (const v of a.pct) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThanOrEqual(100)
    }
  })

  it('有能力绝不归 0：任何原始值 > 0 的轴得分必须 > 0（不再因百分位排名四舍五入归 0）', () => {
    // 猪八戒/裴擒虎/杨玉环/虞姬/大禹 — 此前百分位口径下爆发 raw=5.7 却被错误显示为 0
    const sample = [511, 502, 176, 174, 547]
    const { raw, pct } = engine.radarProfile(sample)
    raw.forEach((value, i) => {
      if (value > 0) expect(pct[i]).toBeGreaterThan(0)
    })
    expect(pct[4]).toBeGreaterThanOrEqual(30)
  })

  it('绝对能力分对原始值严格单调：同一轴 raw 越大得分不减', () => {
    const samples = [
      LINEUP,
      [112, 509, 537, 531, 109],
      [157, 189, 531, 537, 136],
      [166, 167, 111, 312, 184],
    ].map((p) => engine.radarProfile(p))
    for (let i = 0; i < RADAR_KEYS.length; i += 1) {
      const sorted = [...samples].sort((a, b) => a.raw[i] - b.raw[i])
      for (let k = 1; k < sorted.length; k += 1) {
        expect(sorted[k].pct[i]).toBeGreaterThanOrEqual(sorted[k - 1].pct[i])
      }
    }
  })

  it('零能力归 0：原始值为 0 的轴百分位必须为 0（严格小于口径）', () => {
    const samples = [
      LINEUP,
      [106, 109, 111, 112, 116],
      [112, 509, 537, 531, 109],
      [157, 189, 531, 537, 136],
      [166, 167, 111, 312, 184],
    ]
    let checked = 0
    for (const picks of samples) {
      const { raw, pct } = engine.radarProfile(picks)
      raw.forEach((value, i) => {
        if (value === 0) {
          expect(pct[i]).toBe(0)
          checked += 1
        }
      })
    }
    expect(checked).toBeGreaterThan(0)
  })
})