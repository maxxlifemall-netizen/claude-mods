import { expect, mock, test } from 'claude-code/testing'

function setup(on: any, dims: { w: number; h: number }) {
  mock.store(on)
  const runs: string[][] = []
  const reads: string[] = []
  on('command.register', (_: any, e: any) => ({ value: { command: e.name } }))
  on('session.start', (_: any, e: any) => ({ cwd: e.cwd }))
  on('ui.status', () => ({ value: undefined }))
  on('process.hookEnv', () => ({ value: { CLAUDE_PLUGIN_DATA: '/data' } }))
  on('process.run', (_: any, e: any) => {
    runs.push([...e.argv])
    return { value: { exitCode: 0, stdout: e.argv[1] === '-c' && e.argv.length > 3 ? `${dims.w} ${dims.h}\n` : '', stderr: '' } }
  })
  let made = false
  on('fs.stat', (_: any, e: any) => {
    if (e.path.startsWith('/data/shrunk/')) {
      if (!made) { made = runs.some(r => r[2]?.includes('PIL') && r.length > 3); if (!made) throw new Error('ENOENT') }
      return { value: { kind: 'file', size: 100_000, mtimeMs: 2, isLink: false } }
    }
    return { value: { kind: 'file', size: 2_000_000, mtimeMs: 1, isLink: false } }
  })
  on('tool.call', (_: any, e: any) => { reads.push(e.file_path); return { result: {} } })
  return { runs, reads }
}

test('a big png is read as a shrunk jpeg', async ($, on) => {
  const { reads } = setup(on, { w: 4000, h: 3000 })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Read', file_path: '/w/big.png' } as any)
  expect(reads.length).toBe(1)
  expect(reads[0]).toMatch(/^\/data\/shrunk\/[0-9a-f]{16}\.jpg$/)
  const out = (await $.command.run({ command: 'image-shrink', args: '' } as any)).text
  expect(out).toMatch(/1 image\(s\) shrunk, 1.8 MB saved/)
})

test('small images and non-images pass through; off turns it off', async ($, on) => {
  const { reads } = setup(on, { w: 800, h: 600 })
  await $.session.start({ cwd: '/', surface: 'terminal', isInteractive: true })
  await $.tool.call({ tool: 'Read', file_path: '/w/small.png' } as any)
  await $.tool.call({ tool: 'Read', file_path: '/w/notes.txt' } as any)
  expect(reads).toEqual(['/w/small.png', '/w/notes.txt'])
  expect((await $.command.run({ command: 'image-shrink', args: 'off' } as any)).text).toMatch(/^Image shrink: off/)
  expect((await $.command.run({ command: 'image-shrink', args: '9000' } as any)).text).toMatch(/≤ 4096px/)
  expect((await $.command.run({ command: 'image-shrink', args: 'q 10' } as any)).text).toMatch(/quality 30/)
  expect((await $.command.run({ command: 'image-shrink', args: 'bogus' } as any)).text).toMatch(/^Usage/)
})
