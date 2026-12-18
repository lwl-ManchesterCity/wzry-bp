/**
 * 调模型要一个 JSON 结果。只负责一件事：别把上游的失败变成异常。
 *
 * 网络中断、超过时限、非 2xx、返回不是 JSON，一律返回 null，并在服务端日志里留一行；
 * 怎么降级由调用方决定（AI 禁选回落规则首选）。
 * 以前路由里直接 await fetch，上游一抛错就被 catch 兜成 500，前端拿不到选择只能随机落子——
 * 「AI 落了个莫名其妙的英雄」的一个来源。
 */

const failureReason = (error, timeoutMs) => {
  if (error?.name === 'TimeoutError' || error?.name === 'AbortError') return `${timeoutMs / 1000} 秒未响应`
  return error instanceof Error ? error.message : '未知错误'
}

/**
 * @param {object} options
 * @param {string} options.url 接口地址
 * @param {string} options.key API key，放进 Authorization 头
 * @param {object} options.body 请求体（messages、model 等）
 * @param {number} [options.timeoutMs] 超时毫秒数
 * @param {string} [options.label] 写在日志前面的场景名
 * @param {typeof fetch} [options.fetchImpl]
 * @param {(message: string) => void} [options.log]
 * @returns {Promise<object | null>} 模型返回的 JSON；任何上游失败都是 null
 */
export async function callModelJson({
  url,
  key,
  body,
  timeoutMs = 20000,
  label = '',
  fetchImpl = globalThis.fetch,
  log = console.warn,
}) {
  const prefix = label ? `${label}：` : ''
  try {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeoutMs),
    })
    const payload = await response.json().catch(() => null)
    if (!response.ok) {
      log(`${prefix}模型接口返回 HTTP ${response.status}`)
      return null
    }
    return payload
  } catch (error) {
    log(`${prefix}模型接口调用失败（${failureReason(error, timeoutMs)}）`)
    return null
  }
}
