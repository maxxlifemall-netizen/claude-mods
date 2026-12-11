export type CacheView = {
  /** When the cache expires, ms since epoch; null when nothing is cached. */
  expiresAt: number | null
  ttl: '5m' | '1h'
  now: number
}

declare module 'claude-code' {
  interface PluginState {
    'cache-countdown': { view: Shaped<CacheView> }
  }
}
