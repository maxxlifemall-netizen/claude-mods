import { expect, mock, test } from 'claude-code/testing'

const BAND = { plugin: 'cache-countdown', component: 'AbovePrompt',
  props: { hasSurvey: false, isCollapsed: false, isWorking: false, maxRows: 6, bodyColumns: 80, scroll: { offset: 0, bodyRows: 6 }, view: {} } } as const

test('counts down, warns at 1 minute, goes cold', async ($, on) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const expiresAt = 1_000_000 + 90_000
  const statuses: (string | undefined)[] = []
  const toasts: string[] = []
  on('ui.status', (_, e) => { statuses.push(e.text); return { value: undefined } })
  on('ui.toast', (_, e) => { toasts.push(e.text); return { value: undefined } })
  on('session.usage', () => ({ value: { promptCache: { isWarm: true, expiresAt, ttl: '5m' } } as any }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))

  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(statuses.at(-1)).toBe('cache 1:30')

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount({ ...BAND, surface })
    expect((await ui.find({ type: 'Text', text: /Prompt cache/ }))?.text).toBe('⏳ Prompt cache 1:30')
    await ui.unmount()
  }

  await clock.advance(30_000)
  expect(statuses.at(-1)).toBe('cache 1:00')
  expect(toasts.length).toBe(1)
  expect(toasts[0]).toMatch(/expires in 1:00/)

  await clock.advance(61_000)
  expect(statuses.at(-1)).toBe('cache: cold')
  expect(toasts.at(-1)).toMatch(/expired/)
  expect(toasts.length).toBe(2)

  const ui = await $.ui.mount({ ...BAND, surface: 'terminal' })
  expect(await ui.find({ type: 'Text', text: /Prompt cache/ })).toBeUndefined()
  await ui.unmount()
})

test('no cache: no band, no status', async ($, on) => {
  mock.clock(on, { now: 5 })
  const statuses: (string | undefined)[] = []
  on('ui.status', (_, e) => { statuses.push(e.text); return { value: undefined } })
  on('session.usage', () => ({ value: {} as any }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  expect(statuses).toEqual([undefined])
  const ui = await $.ui.mount({ ...BAND, surface: 'desktop' })
  expect(await ui.find({ type: 'Text', text: /Prompt cache/ })).toBeUndefined()
  await ui.unmount()
})
