import { useEffect, useMemo, useState } from 'react'
import { getUiLanguage, ui, uiFormat, useUiLanguage } from '../lib/uiLanguage'
import type { UsageConversation } from '../lib/localUsage'
import { readOutputSpeed, watchOutputSpeed } from '../lib/liveOutputSpeed'

/** Only this label ticks; speed never depends on ledger requests or final usage. */
export function ComposerTokenSpeed({ token, sources, isRunning }: { token: string; sources: UsageConversation[]; isRunning: boolean }) {
  useUiLanguage()
  const sourcesKey = JSON.stringify(sources)
  const stableSources = useMemo<UsageConversation[]>(() => JSON.parse(sourcesKey), [sourcesKey])
  const [speed, setSpeed] = useState(() => readOutputSpeed(token, stableSources))
  useEffect(() => {
    const stop = watchOutputSpeed(token, stableSources)
    const tick = () => { if (document.visibilityState === 'visible') setSpeed(readOutputSpeed(token, stableSources)) }
    tick()
    const timer = window.setInterval(tick, 500)
    document.addEventListener('visibilitychange', tick)
    return () => { stop(); window.clearInterval(timer); document.removeEventListener('visibilitychange', tick) }
  }, [token, stableSources])
  const rate = !speed.active && isRunning ? null : speed.tokensPerSecond
  const value = rate === null ? '— tokens/s'
    : `${rate > 0 ? '≈ ' : ''}${rate.toLocaleString(getUiLanguage(), { maximumFractionDigits: 1 })} tokens/s`
  const description = [
    ui('按最近 3 秒实际收到的正文或公开思考增量进行 BPE 分词估算，每 0.5 秒更新；不使用历史速度预测，不等待最终用量。'),
    ui('≈ 表示本地分词估算，与模型实际分词器可能不同。思考摘要的速度只代表收到的摘要；无法测量当前速度时显示 —，不显示运行状态。'),
    ui('网络缓冲会影响接收速度；工具参数和历史完整消息不计入，估算不会写入 Token 用量账本。停止输出后回落至 0，完成或中断后清空。'),
    speed.unobserved > 0 ? uiFormat('当前有 {0} 个会话未提供可观测增量，未计入数值。', speed.unobserved) : '',
  ].filter(Boolean).join(' ')
  return <span className="composer-token-usage__speed" data-tooltip={description} tabIndex={0} aria-label={`${ui('实时速度')}：${value}。${description}`}>
    {ui('实时速度')}：<span className="composer-token-usage__value">{value}</span>
  </span>
}
