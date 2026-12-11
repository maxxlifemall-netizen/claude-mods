import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Queue, WorkOrder } from '../types'

const queue = atom(
  { plugin: 'pending-work-orders', key: 'queue' } as const,
  { orders: [], isAuto: false, runningId: null },
  { shape: 'queue-1' },
)

const HELP = [
  'Work orders (/wo):',
  '  /wo <text>        add a work order (same as /wo add <text>)',
  '  /wo               list pending work orders',
  '  /wo next          send the next order to Claude now',
  '  /wo done <n>      remove order n   (/wo rm <n> also works)',
  '  /wo up <n>        move order n to the top',
  '  /wo clear         remove every order',
  '  /wo auto on|off   run the next order automatically when a turn ends',
].join('\n')

let storeKey = 'queue'

async function save($: EngineInterface, fn: (q: Queue) => Queue): Promise<Queue> {
  let saved: Queue | undefined
  await update($, queue, q => (saved = fn(q)))
  const q = saved ?? (await read($, queue))
  await $.store.set(storeKey, { orders: q.orders, isAuto: q.isAuto })
  return q
}

function list(q: Queue): string {
  if (q.orders.length === 0) return 'No pending work orders.'
  const rows = q.orders.map(
    (o, i) => `  ${i + 1}. ${o.text}${o.id === q.runningId ? '   (running)' : ''}`,
  )
  return `${q.orders.length} pending work order(s), auto ${q.isAuto ? 'on' : 'off'}:\n${rows.join('\n')}`
}

/**
 * Sends the next order. The engine refuses a submit made inside a command.run
 * hook (it would wait on the turn the hook holds), so the send goes out from a
 * timer just after the hook returns and queues for when the session is idle.
 */
async function runNext($: EngineInterface): Promise<string> {
  const q = await read($, queue)
  const order = q.orders.find(o => o.id !== q.runningId)
  if (order === undefined) return 'No pending work orders to run.'
  await save($, cur => ({ ...cur, runningId: order.id }))
  const text = `[Work order] ${order.text}`
  $.clock.after(0, () => $.prompt.submit({ text }))
  return `Sending work order: ${order.text}`
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    const started = await next(e)
    storeKey = `queue:${e.cwd}`
    const kept = (await $.store.get(storeKey)) as
      | { orders?: WorkOrder[]; isAuto?: boolean }
      | undefined
    await update($, queue, q => ({
      orders: kept?.orders ?? q.orders,
      isAuto: kept?.isAuto ?? q.isAuto,
      runningId: null,
    }))
    await $.command.register({
      name: 'wo',
      description: 'Pending work orders: /wo <text> to add, /wo next to run, /wo help',
    })
    return started
  })

  on('command.run', { command: 'wo' }, async ($, e) => {
    const args = e.args.trim()
    const [head = '', ...rest] = args.split(/\s+/)
    const tail = rest.join(' ').trim()
    const cmd = head.toLowerCase()
    const index = (s: string) => Number.parseInt(s, 10) - 1

    if (args === '' || cmd === 'list' || cmd === 'ls') {
      return { text: list(await read($, queue)) }
    }
    if (cmd === 'help') return { text: HELP }
    if (cmd === 'next' || cmd === 'run') return { text: await runNext($) }
    if (cmd === 'clear') {
      await save($, q => ({ ...q, orders: [], runningId: null }))
      return { text: 'All work orders cleared.' }
    }
    if (cmd === 'auto') {
      const isAuto = tail === '' ? !(await read($, queue)).isAuto : /^(on|1|true|yes)$/i.test(tail)
      await save($, q => ({ ...q, isAuto }))
      return { text: `Auto-run ${isAuto ? 'on: the next order is sent when each turn ends' : 'off'}.` }
    }
    if (cmd === 'done' || cmd === 'rm' || cmd === 'del' || cmd === 'up') {
      const q = await read($, queue)
      const i = index(tail)
      const order = q.orders[i]
      if (order === undefined) return { text: `No work order ${tail}. ${list(q)}` }
      const updated = await save($, cur => {
        const orders = cur.orders.filter(o => o.id !== order.id)
        return { ...cur, orders: cmd === 'up' ? [order, ...orders] : orders }
      })
      return { text: `${cmd === 'up' ? 'Moved up' : 'Removed'}: ${order.text}\n${list(updated)}` }
    }

    const text = cmd === 'add' ? tail : args
    if (text === '') return { text: HELP }
    const order: WorkOrder = {
      id: `${await $.clock.now()}-${Math.random().toString(36).slice(2, 7)}`,
      text,
      createdAt: await $.clock.now(),
    }
    const updated = await save($, q => ({ ...q, orders: [...q.orders, order] }))
    return { text: `Added work order #${updated.orders.length}: ${text}` }
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) return done
    const q = await read($, queue)
    if (q.runningId === null) return done

    if (e.reason !== 'answer') {
      // Interrupted or failed: keep the order, stop auto so nothing runs away.
      await save($, cur => ({ ...cur, runningId: null, isAuto: false }))
      $.ui.toast('Work order kept in the queue (turn did not finish). Auto-run paused.')
      return done
    }
    const after = await save($, cur => ({
      ...cur,
      orders: cur.orders.filter(o => o.id !== cur.runningId),
      runningId: null,
    }))
    if (after.isAuto && after.orders.length > 0) {
      await runNext($)
    } else if (after.orders.length === 0) {
      $.ui.toast('All work orders done ✅')
    }
    return done
  })

  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    const q = await read($, queue)
    if (e.props.hasSurvey || q.orders.length === 0) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const room = Math.max(1, Math.min(5, e.props.maxRows - 3))
    const shown = q.orders.slice(0, room)

    return (
      <Box flexDirection="column">
        <Box>
          <Text bold>📋 {q.orders.length} pending work order(s)</Text>
          <Text dimColor> · auto {q.isAuto ? 'on' : 'off'} </Text>
          {!e.props.isWorking && (
            <Button key="run" label="Run next" onPress={() => runNext($)} />
          )}
          <Button
            key="auto"
            label={q.isAuto ? 'Auto off' : 'Auto on'}
            onPress={() => save($, cur => ({ ...cur, isAuto: !cur.isAuto }))}
          />
        </Box>
        {shown.map((o, i) => (
          <Text dimColor={o.id !== q.runningId}>
            {o.id === q.runningId ? '▶' : ' '} {i + 1}. {o.text}
          </Text>
        ))}
        {q.orders.length > shown.length && (
          <Text dimColor>  …and {q.orders.length - shown.length} more (/wo)</Text>
        )}
      </Box>
    )
  })
}
