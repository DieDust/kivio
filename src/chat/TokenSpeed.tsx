import { Gauge } from 'lucide-react'
import type { Lang } from '../components/i18n'

/** A live estimate and the final turn average share the same unit and precision. */
export function TokenSpeed({ rate, lang, live = false, estimated = false }: {
  rate: number
  lang: Lang
  live?: boolean
  estimated?: boolean
}) {
  if (!Number.isFinite(rate) || rate < 0 || (!live && rate === 0)) return null
  const zh = lang === 'zh'
  const title = live
    ? (zh ? '最近 2 秒的估算输出速度，含思考内容' : 'Estimated output over the last 2 seconds, including reasoning')
    : (zh ? '输出 Token 数 ÷ 整轮耗时（含等待和工具调用）' : 'Output tokens divided by elapsed time, including waits and tools')
  const speed = rate > 0 && rate < 0.1 ? '<0.1' : Number(rate.toFixed(1))
  return (
    <span className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap align-middle leading-4 tabular-nums" title={title}>
      <Gauge size={13} strokeWidth={1.75} aria-hidden />
      <span>{!live && (zh ? '平均 ' : 'Avg ')}{(live || estimated) && speed !== '<0.1' && '~'}{speed} tokens/sec</span>
    </span>
  )
}
