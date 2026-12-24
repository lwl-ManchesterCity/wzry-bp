/**
 * 思路上限实测：全英雄池下每种思路能凑出的最佳五人整队评分。
 *
 * 系列赛排期里的「最强体系」由它排序得出——是量出来的，不拍数字。
 * 束搜索参数与正式选人同一档（width 12 / perLane 8），种子固定，保证每次启动排序一致。
 */
export function measureStyleRanking({ styles, buildLineups, heroIds, seed = 'series-plan' }) {
  if (typeof buildLineups !== 'function' || !Array.isArray(heroIds) || !heroIds.length) return []
  return styles
    .map((style) => {
      const best = buildLineups([], heroIds, { style, seed, width: 12, perLane: 8, keep: 1 })[0]
      return { key: style.key, label: style.label, ceiling: best ? best.score : -Infinity }
    })
    .sort((left, right) => right.ceiling - left.ceiling)
}
