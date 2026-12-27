import { expect, mock, test } from 'claude-code/testing'
import type { TestBody } from 'claude-code/testing'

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
  ['at the terminal', { surface: 'terminal', isInteractive: true }, ['open_story', 'show_findings']],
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

const FINDING = { id: '1', file: 'a-story.md', priority: 'low', title: 'Too long.', detail: 'It is.', proposal: 'Cut it.' }

// A session with a story open, whose page sends what `say` is given.
async function openPage($: Parameters<TestBody>[0], on: Parameters<TestBody>[1]) {
  const sent: Record<string, any>[] = []
  const prompts: string[] = []
  const contexts: string[] = []
  const closed: unknown[] = []
  const pieces: string[] = []
  let child = 0
  // The stories in the folder. Undefined for one that cannot be read.
  const files: Record<string, string | undefined> = { 'a-story.md': 'As a user', 'b-story.md': 'As an admin', 'notes.md': 'Notes' }
  const session = { load: (): unknown => undefined, entered: (text: string): unknown => ({ text }) }
  let wake = () => {}

  on('session.root', () => ({ value: '/repo' }))
  on('ui.toast', () => ({ value: undefined }))
  on('ui.status', () => ({ value: undefined }))
  on('ui.panes', () => ({ value: [] }))
  on('fs.exists', (_, e) => ({ value: e.path === '/repo/docs/a-story.md' }))
  on('fs.list', () => ({ value: Object.keys(files).map(name => ({ name, kind: 'file', size: 1 })) }) as never)
  on('fs.read', (_, e) => {
    const text = files[e.path.replace('/repo/docs/', '')]
    if (text === undefined) throw new Error('unreadable')
    return { value: text } as never
  })
  on('process.open', () => {
    child += 1
    pieces.push(READY)
    return { value: { token: `child-${child}` } } as never
  })
  on('process.close', (_, e) => {
    closed.push(e.token)
    wake()
    return { value: undefined } as never
  })
  on('process.send', (_, e) => {
    sent.push(JSON.parse(e.text))
    return { value: undefined }
  })
  on('process.read', async (_, e) => {
    while (pieces.length === 0 && !closed.includes(e.token)) await new Promise<void>(resolve => (wake = resolve))
    if (closed.includes(e.token)) return { value: { exit: { code: 0 } } } as never
    return { value: { stream: 'stdout', text: pieces.shift() } } as never
  })
  on('prompt.submit', (_, e) => {
    prompts.push(e.text)
    contexts.push((e.context ?? []).join('\n'))
    return session.entered(e.text) as never
  })
  on('session.load', async (_, e, next) => {
    const loaded = session.load()
    if (loaded !== undefined) return loaded as never
    await $.session.end({ reason: 'clear', sessionId: 's1', resume: { id: 's1' } } as never)
    return next(e)
  })
  on('session.end', (_, e) => ({ sessionId: e.sessionId }) as never)
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', (_, e) => ({ text: e.answer }))

  const say = async (event: Record<string, unknown>) => {
    pieces.push(`${JSON.stringify(event)}\n`)
    wake()
    await settle()
  }
  // The page's events are handled on their own, with nothing to await.
  const { settle } = mock.clock(on)
  const open = () => $.command.run({ command: 'open-story', args: '@docs/a-story.md', ...TYPED })
  const show = async (findings: unknown, agentId?: string) =>
    $.tool.call({ tool: 'mcp__story-flow__show_findings', findings, ...(agentId ? { agentId } : {}) } as never)
  const shown = () => (sent.filter(event => event.type === 'findings').at(-1)?.findings ?? []).map((one: any) => `${one.id} ${one.state}`)
  const run = (text: string, turnId: string) => $.turn.start({ text, turnId })
  const end = (reason: string, turnId: string) =>
    $.turn.complete({ answer: reason === 'answer' ? 'Done.' : '', reason, durationMs: 1, isAborted: false, turnId } as never)

  return { sent, prompts, contexts, closed, files, session, say, settle, open, show, shown, run, end }
}

test('findings show only with a page open, from the main session', async ($, on) => {
  const page = await openPage($, on)

  expect(String((await page.show([FINDING])).result)).toContain('No story page is open')
  await page.open()
  expect((await page.show([FINDING], 'a1')).deny).toContain('main session')
  expect(String((await page.show([{ id: '1' }])).result)).toContain('Finding 1 has no file')
  expect(page.shown()).toEqual([])
  expect(String((await page.show([FINDING])).result)).toContain('Showing 1 finding ')
  expect(page.shown()).toEqual(['1 open'])
})

test('accepted findings each take a turn, and open again when it is cut short', async ($, on) => {
  const page = await openPage($, on)
  await page.open()
  await page.show(['1', '2', '3'].map(id => ({ ...FINDING, id })))
  await page.say({ type: 'accept', id: 'm1', findingId: '1' })
  await page.say({ type: 'accept', id: 'm2', findingId: '2' })
  await page.say({ type: 'accept', id: 'm2b', findingId: '2' })
  await page.say({ type: 'skip', findingId: '3', isUndone: false })
  expect(page.prompts.length).toBe(2)
  expect(page.shown()).toEqual(['1 queued', '2 queued', '3 skipped'])

  await page.run(page.prompts[0]!, 't1')
  expect(page.shown()).toEqual(['1 applying', '2 queued', '3 skipped'])
  page.files['a-story.md'] = 'As a member'
  await page.end('answer', 't1')
  expect(page.shown()).toEqual(['2 queued', '3 skipped'])
  expect(page.sent.filter(event => event.type === 'reply').at(-1)?.note).toBe(undefined)

  await page.run(page.prompts[1]!, 't2')
  await page.end('aborted', 't2')
  expect(page.shown()).toEqual(['2 open', '3 skipped'])

  await page.open()
  expect(page.shown()).toEqual(['2 open', '3 skipped'])
  page.session.entered = () => ({ drop: 'stopped' })
  await page.say({ type: 'accept', id: 'm3', findingId: '2' })
  expect(page.shown()).toEqual(['2 open', '3 skipped'])
  expect(page.sent.find(event => event.type === 'unsent' && event.id === 'm3')?.note).toContain('did not take this: stopped. If you interrupted')
})

for (const [what, reason, change, left, note] of [
  ['the story is as it was', 'answer', () => {}, ['1 open'], 'did not change'],
  ['only another file changed', 'answer', files => (files['notes.md'] = 'New'), ['1 open'], 'did not change'],
  ['another slice changed', 'answer', files => (files['b-story.md'] = 'New'), [], undefined],
  ['the story cannot be read', 'answer', files => (files['a-story.md'] = undefined), ['1 open'], 'did not change'],
  ['the turn was cut short', 'aborted', files => (files['a-story.md'] = 'New'), ['1 open'], 'Interrupted'],
] as [string, string, (files: Record<string, string | undefined>) => void, string[], string | undefined][]) {
  test(`an accepted finding is ${left.length > 0 ? 'open again' : 'done with'} when ${what}`, async ($, on) => {
    const page = await openPage($, on)
    await page.open()
    await page.show([FINDING])
    await page.say({ type: 'accept', id: 'm1', findingId: '1' })
    await page.run(page.prompts[0]!, 't1')
    change(page.files)
    await page.end(reason, 't1')

    expect(page.shown()).toEqual(left)
    const said = page.sent.filter(event => event.type === 'reply').at(-1)?.note
    if (note === undefined) expect(said).toBe(undefined)
    else expect(said).toContain(note)
  })
}

test('an accepted finding shown again in its turn stays open, without a note', async ($, on) => {
  const page = await openPage($, on)
  await page.open()
  await page.show([FINDING])
  await page.say({ type: 'accept', id: 'm1', findingId: '1' })
  await page.run(page.prompts[0]!, 't1')
  await page.show([{ ...FINDING, proposal: 'Cut half.' }])
  await page.end('answer', 't1')

  expect(page.shown()).toEqual(['1 open'])
  expect(page.sent.filter(event => event.type === 'reply').at(-1)?.note).toBe(undefined)
})

test('the next prompt, from the page or typed, tells Claude which findings were skipped', async ($, on) => {
  const page = await openPage($, on)
  const comment = (id: string) => page.say({ type: 'comment', id, path: '/repo/docs/a-story.md', quote: '', comment: 'all good?' })
  await page.open()
  await page.show(['1', '2'].map(id => ({ ...FINDING, id })))
  await comment('c1')
  await page.say({ type: 'skip', findingId: '1', isUndone: false })
  expect(page.prompts.length).toBe(1)

  page.session.entered = () => ({ drop: 'stopped' })
  await comment('c2')
  page.session.entered = text => ({ text })
  await comment('c3')
  await comment('c4')
  expect(page.prompts.map(text => text.includes('I skipped these') && text.includes('Finding 1 '))).toEqual([false, true, true, false])

  await page.run(page.prompts[2]!, 't1')
  expect(page.sent.at(-1)).toMatchObject({ type: 'start', commentId: 'c3' })

  await page.say({ type: 'skip', findingId: '1', isUndone: true })
  await $.prompt.submit({ text: 'what is left?', wait: false, origin: { kind: 'composer' } })
  expect(page.contexts.at(-1)).toContain('took back')

  await page.say({ type: 'skip', findingId: '2', isUndone: false })
  await $.session.end({ reason: 'clear', sessionId: 's2', resume: { id: 's2' } } as never)
  await $.prompt.submit({ text: 'something else', wait: false, origin: { kind: 'composer' } })
  expect(page.contexts.at(-1)).toBe('')
})

// The kit has no conversation to clear, so its load ends in a refusal, after the session.end a clear raises.
for (const type of ['review', 'analyze']) {
  test(`clearing to ${type} leaves the page open, and a typed /clear closes it`, async ($, on) => {
    const page = await openPage($, on)
    await page.open()
    await page.show([FINDING])
    await page.say({ type, id: 'r1', paths: ['/repo/docs/a-story.md'] })
    expect(page.closed).toEqual([])
    expect(page.shown()).toEqual(['1 open'])
    expect(page.prompts).toEqual([])

    await $.session.end({ reason: 'clear', sessionId: 's2', resume: { id: 's2' } } as never)
    expect(page.closed.length).toBe(1)
  })

  test(`${type} does not start when the conversation cannot be cleared`, async ($, on) => {
    const page = await openPage($, on)
    await page.open()
    await page.show([FINDING])
    page.session.load = () => ({ skip: 'a hook said no' })
    await page.say({ type, id: 'r1', paths: ['/repo/docs/a-story.md'] })

    expect(page.prompts).toEqual([])
    expect(page.sent.find(event => event.type === 'run-failed')?.note).toContain('a hook said no')
    expect(page.shown()).toEqual(['1 open'])
  })
}
