export type WorkOrder = { id: string; text: string; createdAt: number }

export type Queue = {
  orders: WorkOrder[]
  /** Run the next order automatically when a turn ends. */
  isAuto: boolean
  /** The order the running turn is working on, if one was sent from the queue. */
  runningId: string | null
}

declare module 'claude-code' {
  interface PluginState {
    'pending-work-orders': { queue: Shaped<Queue> }
  }
}
