import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { CacheView } from '../types'

const view = atom(
  { plugin: 'cache-countdown', key: 'view' } as const,
  { expiresAt: null, ttl: '5m', now: 0 },
  { shape: 'view-1' },
)

const WARN_MS = 60_000

let ticker: { cancel: () => void } | undefined
let warned = false

function fmt(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  const m = Math.floor(s / 60)
  return `${m}:${String(s % 60).padStart(2, '0')}`
}

async function refresh($: EngineInterface): Promise<void> {
  const cache = (await $.session.usage()).promptCache
  const now = await $.clock.now()
  const expiresAt =
    cache?.expiresAt !== undefined && cache.expiresAt > now ? cache.expiresAt : null
  const next: CacheView = { expiresAt, ttl: cache?.ttl ?? '5m', now }
  await update($, view, () => next)

  if (expiresAt === null) {
    $.ui.status(cache?.expiresAt !== undefined ? 'cache: cold' : undefined)
    if (ticker !== undefined && cache?.expiresAt !== undefined && warned) {
      $.ui.toast('Prompt cache expired: the next message re-writes the cache')
    }
    ticker?.cancel()
    ticker = undefined
    warned = false
    return
  }

  const left = expiresAt - now
  $.ui.status(`cache ${fmt(left)}`)
  if (left <= WARN_MS && !warned) {
    warned = true
    $.ui.toast(`Prompt cache expires in ${fmt(left)}: send a message to keep it warm`)
  } else if (left > WARN_MS) {
    warned = false
  }
  if (ticker === undefined) {
    ticker = $.clock.every(1000, () => refresh($))
  }
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    await refresh($)
    return started
  })

  on('session.measure', { changed: 'promptCache' }, async ($, e, next) => {
    const measured = await next(e)
    await refresh($)
    return measured
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId === undefined) await refresh($)
    return done
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const v = await read($, view)
    if (e.props.hasSurvey || e.props.isWorking || v.expiresAt === null) {
      return next(e)
    }
    const { Box, Text } = $.ui.resolve(e)
    const left = v.expiresAt - v.now
    const color = left <= WARN_MS ? 'red' : left <= 2 * WARN_MS ? 'yellow' : 'green'

    return (
      <Box>
        <Text color={color}>⏳ Prompt cache {fmt(left)}</Text>
        <Text dimColor> left ({v.ttl} TTL)</Text>
      </Box>
    )
  })
}
