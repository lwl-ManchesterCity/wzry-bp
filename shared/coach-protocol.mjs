/**
 * 标准 AI 教练插件协议（Coach Protocol）
 *
 * 所有教练算法（包括 0 号内置基准教练 `coaches/builtin/coach.js` 以及后续
 * 由不同大模型编写的 `coaches/<model>/coach.js`）均实现同一套纯 JS 接口：
 *
 *   export default {
 *     id: 'builtin',
 *     name: 'KPL 基准教练',
 *     tagline: '整队束搜索 · 顺位博弈 · 二段卡池',
 *     decide(draftState, context) {
 *       return { heroId, heroName, reason, style, seriesPlan, shortlist, engine }
 *     },
 *   }
 *
 * 约定：
 * - 必须是纯前端/Node 通用的 ES Module，禁止依赖 node:fs 或网络请求；
 * - 返回的 heroId 必须存在于 draftState.available 中；
 * - 若返回非法 heroId，调度器会安全回退到可用候选。
 */

/** 校验并规范化教练返回值 */
export function normalizeCoachDecision(raw, availableSet, heroMap) {
  const heroId = Number(raw?.heroId)
  if (!Number.isFinite(heroId) || !availableSet.has(heroId)) return null
  const hero = heroMap.get(heroId)
  return {
    heroId,
    heroName: raw?.heroName || hero?.name || String(heroId),
    reason: String(raw?.reason || '').trim() || '按当前阵容结构与顺位优先级落子',
    engine: raw?.engine || 'algorithm',
    style: raw?.style ?? null,
    seriesPlan: raw?.seriesPlan ?? null,
    shortlist: Array.isArray(raw?.shortlist) ? raw.shortlist : [],
  }
}
