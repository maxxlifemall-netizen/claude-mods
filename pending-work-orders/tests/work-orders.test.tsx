import { expect, mock, test } from 'claude-code/testing'

const BAND = { plugin: 'pending-work-orders', component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 8, bodyColumns: 80, scroll: { offset: 0, bodyRows: 8 }, view: {} } } as const

function setup(on: any, entries?: Record<string, unknown>) {
  const clock = mock.clock(on, { now: 1000 })
  mock.store(on, entries)
  const sent: string[] = []
  const toasts: string[] = []
  on('command.register', (_: any, e: any) => ({ value: { command: e.name } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('prompt.submit', (_: any, e: any) => { sent.push(e.text); return { text: e.text } })
  on('ui.toast', (_: any, e: any) => { toasts.push(e.text); return { value: undefined } })
  on('turn.complete', () => ({ text: 'ok' }))
  return { sent, toasts, clock }
}

test('add, list, up, done, clear', async ($, on) => {
  setup(on)
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  const wo = async (args: string) => (await $.command.run({ command: 'wo', args, origin: { kind: 'composer' } } as any)).text
  expect(await wo('fix the login bug')).toBe('Added work order #1: fix the login bug')
  expect(await wo('add write tests')).toBe('Added work order #2: write tests')
  expect(await wo('')).toMatch(/2 pending work order\(s\), auto off:\n  1\. fix the login bug\n  2\. write tests/)
  expect(await wo('up 2')).toMatch(/Moved up: write tests\n.*\n  1\. write tests/)
  expect(await wo('done 9')).toMatch(/^No work order 9/)
  expect(await wo('done 1')).toMatch(/^Removed: write tests/)
  expect(await wo('help')).toMatch(/Work orders/)
  expect(await wo('clear')).toBe('All work orders cleared.')
  expect(await wo('')).toBe('No pending work orders.')
})

test('next sends, turn end removes it, auto runs the rest', async ($, on) => {
  const { sent, toasts, clock } = setup(on)
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  const wo = async (args: string) => (await $.command.run({ command: 'wo', args, origin: { kind: 'composer' } } as any)).text
  await wo('one'); await wo('two'); await wo('three')
  expect(await wo('auto on')).toMatch(/^Auto-run on/)
  expect(await wo('next')).toBe('Sending work order: one')
  await clock.settle()
  expect(sent).toEqual(['[Work order] one'])
  expect(await wo('')).toMatch(/1\. one   \(running\)/)

  await $.turn.complete({ reason: 'answer', answer: 'done', durationMs: 1, isAborted: false, turnId: 't1' } as any)
  await clock.settle()
  expect(sent).toEqual(['[Work order] one', '[Work order] two'])
  // interrupted turn: order kept, auto off
  await $.turn.complete({ reason: 'aborted', answer: '', durationMs: 1, isAborted: true, turnId: 't2' } as any)
  expect(await wo('')).toMatch(/2 pending.*auto off:\n  1\. two\n  2\. three/s)
  expect(toasts.at(-1)).toMatch(/kept in the queue/)
})

test('band shows orders on each surface and Run next works; queue restored from store', async ($, on) => {
  const { sent, clock } = setup(on, { 'queue:/p': { orders: [{ id: 'a', text: 'kept order', createdAt: 1 }], isAuto: false } })
  await $.session.start({ cwd: '/p', surface: 'terminal', isInteractive: true })
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /pending work order/ }))?.text).toBe('📋 1 pending work order(s)')
    expect(await ui.find({ type: 'Text', text: /kept order/ })).toBeDefined()
    await ui.unmount()
  }
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  await ui.press({ key: 'run' })
  await clock.settle()
  expect(sent).toEqual(['[Work order] kept order'])
  await ui.unmount()
})
