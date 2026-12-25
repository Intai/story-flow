import { expect, test } from 'claude-code/testing'

const READY = '{"type":"ready","url":"http://127.0.0.1:5000/?token=t","port":5000,"token":"t"}\n'
const COMMENT = `${JSON.stringify({
  type: 'comment',
  id: 'c1',
  path: '/repo/docs/a-story.md',
  line: 3,
  quote: 'at most 100',
  comment: 'should be 50',
})}\n`
const TYPED = { origin: { kind: 'composer' }, presentation: { isFullscreen: false, columns: 120 } } as const
const PROMPT = 'docs/a-story.md:3\n> at most 100\n\nshould be 50'

test('a comment from the page becomes one prompt, and the turns go back to the page', async ($, on) => {
  const pieces = [READY + COMMENT.slice(0, 20), COMMENT.slice(20)]
  const prompts: { text: string; asUser?: boolean }[] = []
  const sent: Record<string, unknown>[] = []
  let submitted = () => {}
  const isSubmitted = new Promise<void>(resolve => (submitted = resolve))

  on('command.register', () => ({ value: { command: 'open-story' } }))
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('session.root', () => ({ value: '/repo' }))
  on('ui.panes', () => ({ value: [] }))
  on('ui.toast', () => ({ value: undefined }))
  on('fs.exists', (_, e) => ({ value: e.path === '/repo/docs/a-story.md' }))
  on('process.open', () => ({ value: { token: 'child' } }) as never)
  on('process.send', (_, e) => {
    sent.push(JSON.parse(e.text))
    return { value: undefined }
  })
  on('process.read', () => {
    const text = pieces.shift()
    return text === undefined ? new Promise<never>(() => {}) : { value: { stream: 'stdout', text } }
  })
  on('prompt.submit', (_, e) => {
    prompts.push({ text: e.text })
    submitted()
    return { text: e.text }
  })
  on('tool.call', () => ({ result: {}, text: 'contents' }) as never)
  on('session.state', (_, e) => ({ status: e.status }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))

  await $.session.start({ cwd: '/repo', surface: 'terminal', isInteractive: true })
  const opened = await $.command.run({ command: 'open-story', args: '@docs/a-story.md', ...TYPED })
  expect(opened.text).toContain('http://127.0.0.1:5000/?token=t')

  await isSubmitted
  expect(prompts).toEqual([{ text: PROMPT }])

  await $.turn.start({ text: PROMPT, turnId: 't1' })
  const ran = await $.tool.call({ tool: 'Read', file_path: '/repo/src/a.js' })
  expect(ran.text).toBe('contents')
  await $.tool.call({ tool: 'Read', file_path: '/repo/src/b.js', agentId: 'a1' } as never)
  for (const status of ['busy', 'waiting', 'waiting', 'busy'] as const) await $.session.state({ status } as never)
  await $.turn.complete({ answer: 'Applied.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
  await $.turn.complete({ answer: '', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't3' })
  await $.turn.complete({ answer: 'Sub', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't2', agentId: 'a1' })

  const since = sent.find(event => event.type === 'start')?.since
  expect(typeof since).toBe('number')
  expect(sent.slice(1)).toEqual([
    { type: 'start', commentId: 'c1', text: PROMPT, since },
    { type: 'activity', text: 'Reading a.js' },
    { type: 'activity' },
    { type: 'waiting', isWaiting: true },
    { type: 'waiting', isWaiting: false },
    { type: 'reply', text: 'Applied.' },
    { type: 'reply', text: '', note: 'The turn ended without a reply. See the terminal.' },
  ])
})

test('the command says what is wrong with the path it is given', async ($, on) => {
  on('session.root', () => ({ value: '/repo' }))
  on('fs.exists', () => ({ value: false }))

  expect((await $.command.run({ command: 'open-story', args: '', ...TYPED })).text).toContain('/open-story @path/to/story.md')
  expect((await $.command.run({ command: 'open-story', args: '@gone.md', ...TYPED })).text).toBe('No story at gone.md')
})

const OPEN_STORY_TOOL = 'mcp__story-flow__open_story'

test('Claude can open a story itself, from the main session only', async ($, on) => {
  const opened: string[] = []
  const sent: Record<string, unknown>[] = []
  const pieces = [READY]

  on('session.root', () => ({ value: '/repo' }))
  on('ui.toast', () => ({ value: undefined }))
  on('fs.exists', (_, e) => ({ value: e.path === '/repo/docs/a-story.md' }))
  on('process.open', (_, e) => {
    opened.push(String(e.argv.at(-1)))
    return { value: { token: 'child' } } as never
  })
  on('process.send', (_, e) => {
    sent.push(JSON.parse(e.text))
    return { value: undefined }
  })
  on('turn.complete', (_, e) => ({ text: e.answer }))
  on('process.read', () => {
    const text = pieces.shift()
    return text === undefined ? new Promise<never>(() => {}) : { value: { stream: 'stdout', text } }
  })

  const call = (input: Record<string, unknown>) => $.tool.call({ tool: OPEN_STORY_TOOL, ...input } as never)

  expect((await call({ path: 'docs/a-story.md', agentId: 'a1' })).deny).toContain('main session')
  expect(String((await call({})).result)).toContain('Name the story')
  expect(String((await call({ path: 'gone.md' })).result)).toBe('No story at gone.md')
  expect(opened).toEqual([])

  await $.turn.complete({ answer: 'About something else.', reason: 'answer', durationMs: 1, isAborted: false, turnId: 't1' })
  expect(String((await call({ path: 'docs/a-story.md' })).result)).toContain('http://127.0.0.1:5000/?token=t')
  expect(opened).toEqual(['/repo/docs/a-story.md'])
  expect(sent[0]).toEqual({ type: 'reply', text: '' })
})

for (const [where, start, names] of [
  ['at the terminal', { surface: 'terminal', isInteractive: true }, ['open_story']],
  ['headless', { surface: null, isInteractive: false }, []],
  ['in the desktop app', { surface: 'desktop', isInteractive: true }, []],
] as const) {
  test(`the tool is ${names.length > 0 ? '' : 'not '}offered ${where}`, async ($, on) => {
    const registered: string[] = []

    on('command.register', () => ({ value: { command: 'open-story' } }))
    on('tool.register', (_, e) => {
      registered.push(e.name)
      return { value: { tool: OPEN_STORY_TOOL } }
    })
    on('session.start', (_, e) => ({ cwd: e.cwd }))
    on('ui.panes', () => ({ value: [] }))

    await $.session.start({ cwd: '/repo', ...start })
    expect(registered).toEqual([...names])
  })
}
