import { describe, expect, it, vi } from 'vitest'
import { callModelJson } from '../server/model-call.mjs'

const payload = { choices: [{ message: { content: '{"heroId":1}' } }] }
const jsonResponse = (status: number, body: unknown = payload) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
})
const base = { url: 'http://model.test/chat/completions', key: 'sk-test', body: { model: 'm', messages: [] } }

describe('callModelJson：上游失败不抛异常', () => {
  it('网络中断（fetch 抛错）返回 null，并在日志里留下原因', async () => {
    const log = vi.fn()
    const fetchImpl = async () => {
      throw new TypeError('fetch failed')
    }
    await expect(callModelJson({ ...base, label: 'AI 决策', fetchImpl, log })).resolves.toBeNull()
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0][0]).toBe('AI 决策：模型接口调用失败（fetch failed）')
  })

  it('超过时限返回 null，日志写明等了多少秒', async () => {
    const log = vi.fn()
    // 照真实 fetch 的行为：信号中止时以 signal.reason 拒绝
    const fetchImpl = (_url: string, init: RequestInit) => new Promise((_resolve, reject) => {
      init.signal?.addEventListener('abort', () => reject((init.signal as AbortSignal).reason), { once: true })
    })
    const result = await callModelJson({ ...base, timeoutMs: 2000, fetchImpl, log })
    expect(result).toBeNull()
    expect(log).toHaveBeenCalledTimes(1)
    expect(log.mock.calls[0][0]).toContain('2 秒未响应')
  })

  it('非 2xx 返回 null，日志带状态码', async () => {
    for (const status of [401, 429, 500]) {
      const log = vi.fn()
      const result = await callModelJson({ ...base, fetchImpl: async () => jsonResponse(status, { error: { message: 'x' } }), log })
      expect(result).toBeNull()
      expect(log.mock.calls[0][0]).toBe(`模型接口返回 HTTP ${status}`)
    }
  })

  it('返回的不是 JSON 时返回 null', async () => {
    const log = vi.fn()
    const fetchImpl = async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError('Unexpected token') } })
    await expect(callModelJson({ ...base, fetchImpl, log })).resolves.toBeNull()
  })

  it('正常时原样返回 JSON，请求带鉴权头、请求体和超时信号', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(200))
    const log = vi.fn()
    await expect(callModelJson({ ...base, fetchImpl, log })).resolves.toEqual(payload)
    expect(log).not.toHaveBeenCalled()
    const [url, init] = fetchImpl.mock.calls[0] as [string, RequestInit]
    expect(url).toBe(base.url)
    expect(init.method).toBe('POST')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer sk-test')
    expect(JSON.parse(init.body as string)).toEqual(base.body)
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })
})
