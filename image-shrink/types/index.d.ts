export type ShrinkStats = { count: number; savedBytes: number; last: string | null }

declare module 'claude-code' {
  interface PluginState {
    'image-shrink': { stats: Shaped<ShrinkStats> }
  }
}
