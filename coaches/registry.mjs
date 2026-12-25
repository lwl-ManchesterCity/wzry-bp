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

export function createCoachRegistry(context) {
  const builtin = createBuiltinCoach(context)
  const gemini = createGeminiCoach(context)
  const gpt6 = createGpt6Coach(context)
  const glm = createGlmCoach(context)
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
