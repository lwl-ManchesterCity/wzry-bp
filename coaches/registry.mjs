/**
 * AI 教练注册表（Coach Registry）
 *
 * 当前注册 0 号内置基准教练（builtin）。
 * 后续路线 2（多模型 AI 教练竞技场）只需将各模型编写的 `coaches/<model>/coach.js`
 * 在此处注册，即可直接进入开场大厅选择与批量天梯评测。
 */

import { createBuiltinCoach } from './builtin/coach.js'
import { createCoach as createGeminiCoach } from './gemini/coach.js'
import { createCoach as createGpt6Coach } from './gpt-6/coach.js'
import { createCoach as createGlmCoach } from './glm-5.4/coach.js'

function isolateContext(context) {
  const cloneJson = (v) => (v == null ? v : JSON.parse(JSON.stringify(v)))
  const heroes = cloneJson(context?.heroes || [])
  const heroMap = new Map(heroes.map((h) => [Number(h.id), h]))
  return {
    ...context,
    heroes,
    heroMap,
    kplStats: cloneJson(context?.kplStats),
    metaTiers: cloneJson(context?.metaTiers),
    counters: cloneJson(context?.counters),
    synergy: cloneJson(context?.synergy),
    macro: cloneJson(context?.macro),
  }
}

export function createCoachRegistry(context) {
  const builtin = createBuiltinCoach(isolateContext(context))
  const gemini = createGeminiCoach(isolateContext(context))
  const gpt6 = createGpt6Coach(isolateContext(context))
  const glm = createGlmCoach(isolateContext(context))
  const coaches = new Map([
    [builtin.id, builtin],
    [gemini.id, gemini],
    [gpt6.id, gpt6],
    [glm.id, glm],
  ])

  const visibleCoaches = [gpt6, gemini, glm]

  return {
    list() {
      return visibleCoaches.map(({ id, name, tagline }) => ({ id, name, tagline }))
    },
    get(id = 'gpt-6') {
      return coaches.get(id) || gpt6
    },
  }
}
