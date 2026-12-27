// Run with: npm run test:node
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { locateQuote, renderReply, renderStory } from './render.mjs'
import { selectSlices, startReview } from './server.mjs'

const STORY = `As a user, I want to update my profile name
so that my account details are accurate.

## Requirements

- Allow the user to edit their display name.
- The display name is optional and has a
  maximum length of 100 characters.

| Field | Type |
| --- | --- |
| displayName | String |

## Tasks

**Group 1:**

1. Use qa-tester subagent to plan BDD scenarios @src/account/__tests__/update-profile_name.feature.
2. Use backend-developer subagent to add \`displayName\` to the schema.
   - Validate the length <script>alert(1)</script>
   - [Risk: changes the \`user\` schema]

**Group 2:**

3. Use frontend-developer subagent to add the field.
   - [Discuss: update optimistically or after the API responds?]
`

describe('renderStory', () => {
  test('marks a point once when blank lines separate the items', () => {
    const loose = renderStory('- One.\n\n  - [Discuss: a?]\n\n  - [Risk: b]\n\n- Two.\n\n[Discuss: c?]\n')
    assert.deepEqual(loose.match(/<\w+[^>]*data-marker="\w+"/g)?.map(tag => tag.replace(/ .*data-marker=/, ' ')), [
      '<li "discuss"',
      '<li "risk"',
      '<p "discuss"',
    ])
  })

  const html = renderStory(STORY)
  const lines = STORY.split('\n')

  test('places every block on its source line', () => {
    const blocks = [...html.matchAll(/<(?:li|p|h\d)[^>]* data-line="(\d+)"[^>]*>(.*?)(?=<li|<\/li|<\/p|<\/h|<ul)/gs)]
    assert.ok(blocks.length >= 13)

    for (const [, line, content] of blocks) {
      const text = content.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').split('\n')[0]
      const opening = text.trim().split(' ').slice(0, 3).join(' ')
      assert.ok(lines[line - 1].replace(/[`*]/g, '').includes(opening), `line ${line}: ${opening}`)
    }
  })

  test('shows HTML as text', () => {
    assert.ok(!html.includes('<script'))
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/)
    assert.ok(!renderStory('<img src=x onerror=alert(1)>\n\ntext').includes('<img'))
    assert.ok(!renderReply('a <b onclick="x()">b</b> ![x](https://e.com/a.png)').match(/<(b|img)\b/))
  })

  test('drops links that could run code', () => {
    assert.ok(!renderStory('[x](javascript:alert(1)) [y](data:text/html,1)').includes('href'))
    assert.match(renderStory('[x](https://e.com/?a=1&b="2")'), /href="https:\/\/e\.com\/\?a=1&amp;b=/)
  })

  test('keeps the underscores of a file mention', () => {
    const text = html.replace(/<[^>]+>/g, '')
    assert.ok(text.includes('@src/account/__tests__/update-profile_name.feature'))
  })

  test('numbers tasks and marks the callouts on the bullet that holds them', () => {
    assert.deepEqual([...html.matchAll(/data-task="(\d+)"/g)].map(([, number]) => number), ['1', '2', '3'])
    assert.deepEqual([...html.matchAll(/data-marker="(\w+)"/g)].map(([, marker]) => marker), ['risk', 'discuss'])
    assert.equal([...html.matchAll(/class="agent">([^<]+)/g)].length, 3)
  })

  test('drops none of the words', () => {
    const plain = html.replace(/<wbr>/g, '').replace(/<[^>]+>/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>')
    const tokens = text => text.match(/[\p{L}\p{N}]+/gu)
    const source = STORY.replace(/^\d+\. /gm, '')
    assert.deepEqual(tokens(plain), tokens(source))
  })
})

describe('locateQuote', () => {
  test('finds the line within a wrapped block', () => {
    assert.equal(locateQuote(STORY, 'maximum length of 100', 7, 8), 8)
    assert.equal(locateQuote(STORY, 'optional and has a maximum', 7, 8), 7)
  })

  test('falls back to where the block starts', () => {
    assert.equal(locateQuote(STORY, 'nowhere', 7, 8), 7)
  })
})

test('selectSlices keeps to the slices of one feature, in order', () => {
  const names = ['a-10-z-story.md', 'a-2-y-story.md', 'a-1-x-story.md', 'ab-1-x-story.md', 'notes.md']
  assert.deepEqual(selectSlices(names, 'a-2-y-story.md'), ['a-1-x-story.md', 'a-2-y-story.md', 'a-10-z-story.md'])
  assert.deepEqual(selectSlices(names, 'notes.md'), ['notes.md'])
})

test('selectSlices does not take a ticket number for a slice number', () => {
  const tickets = ['PROJ-123-login-story.md', 'PROJ-124-billing-story.md']
  assert.deepEqual(selectSlices(tickets, tickets[0]), [tickets[0]])

  const split = ['PROJ-123-login-1-api-story.md', 'PROJ-123-login-2-ui-story.md']
  assert.deepEqual(selectSlices([...tickets, ...split], split[1]), split)
  assert.deepEqual(selectSlices([...tickets, ...split], tickets[1]), [tickets[1]])

  const numbered = ['invoices-1-list-story.md', 'invoices-2-top-3-story.md']
  assert.deepEqual(selectSlices(numbered, numbered[1]), numbered)
})

describe('server', () => {
  const emitted = []
  let folder
  let review
  let origin

  before(async () => {
    folder = await mkdtemp(join(tmpdir(), 'story-review-'))
    await writeFile(join(folder, 'profile-story.md'), STORY)
    await writeFile(join(folder, 'secret.md'), 'secret')
    review = await startReview({ storyPath: join(folder, 'profile-story.md'), emit: value => emitted.push(value) })
    origin = `http://127.0.0.1:${review.port}`
  })

  after(async () => {
    review.close()
    await rm(folder, { recursive: true })
  })

  // fetch refuses to set Host and Origin, so the requests are made by hand.
  const call = async (path, { method = 'GET', headers = {}, body } = {}) => {
    const request = httpRequest(origin + path, { method, headers: { 'x-story-token': review.token, ...headers } })
    request.end(body)
    const [response] = await once(request, 'response')
    let text = ''
    for await (const piece of response) text += piece
    return { status: response.statusCode, text, headers: response.headers }
  }
  // What a page is sent as it connects.
  const snapshot = async () => {
    const request = httpRequest(`${origin}/events?token=${review.token}`)
    request.end()
    const [response] = await once(request, 'response')
    let text = ''
    for await (const piece of response) {
      text += piece
      if (/event: snapshot\n.*\n\n/.test(text)) break
    }
    request.destroy()
    return { text }
  }
  const post = (body, headers = {}) =>
    call('/comment', { method: 'POST', headers: { origin, ...headers }, body: JSON.stringify(body) })

  test('refuses a missing or wrong token, on every path', async () => {
    for (const path of ['/', '/story', '/events', '/comment', '/review', '/analyze', '/accept', '/skip']) {
      assert.equal((await call(path, { headers: { 'x-story-token': '' } })).status, 403)
      assert.equal((await call(path, { headers: { 'x-story-token': 'x'.repeat(48) } })).status, 403)
    }
  })

  test('refuses another host and another origin', async () => {
    assert.equal((await call('/story', { headers: { host: `evil.test:${review.port}` } })).status, 403)
    assert.equal((await post({ comment: 'x' }, { origin: 'https://evil.test' })).status, 403)
    for (const path of ['/comment', '/review', '/analyze', '/accept', '/skip']) {
      assert.equal((await call(path, { method: 'POST', body: '{"comment":"x"}' })).status, 403)
    }
    assert.deepEqual(emitted, [])
  })

  test('serves the story and no other file', async () => {
    assert.equal((await call('/story')).status, 200)
    for (const name of ['secret.md', '../secret.md', '/etc/hosts']) {
      assert.equal((await call(`/story?name=${encodeURIComponent(name)}`)).status, 404)
    }
  })

  test('serves the page under a policy that allows only its own code', async () => {
    const { headers, text } = await call('/')
    const policy = headers['content-security-policy']
    const nonce = /script-src 'self' 'nonce-([^']+)';/.exec(policy)[1]
    assert.match(policy, /default-src 'none';.* style-src 'self';/)
    assert.ok(text.includes(`<script nonce="${nonce}"`))
    assert.ok(!text.includes('{{nonce}}'))
  })

  test("serves the page's own files without the token, and no others", async () => {
    const headers = { 'x-story-token': '' }
    for (const [path, type] of [['/page.css', 'text/css'], ['/page.js', 'text/javascript']]) {
      const asset = await call(path, { headers })
      assert.equal(asset.status, 200)
      assert.ok(asset.headers['content-type'].startsWith(type))
      assert.equal((await call(path, { headers: { host: `evil.test:${review.port}` } })).status, 403)
    }
    for (const path of ['/server.mjs', '/index.html', '/page/page.js', '/..%2fserver.mjs']) {
      assert.equal((await call(path, { headers })).status, 403)
      assert.equal((await call(path)).status, 404)
    }
  })

  test('hands on a comment with the line its quote is on', async () => {
    const quote = 'maximum length of 100 characters'
    assert.equal((await post({ comment: ' should be 50 ', quote, line: 7, endLine: 8 })).status, 202)
    const { id, ...comment } = emitted.at(-1)
    assert.ok(id)
    assert.deepEqual(comment, {
      type: 'comment',
      path: join(folder, 'profile-story.md'),
      line: 8,
      quote,
      comment: 'should be 50',
    })
  })

  test('refuses an empty, malformed or oversized comment', async () => {
    assert.equal((await post({ comment: '  ' })).status, 400)
    assert.equal((await call('/comment', { method: 'POST', headers: { origin }, body: '{' })).status, 400)
    assert.equal((await post({ comment: 'x'.repeat(70_000) })).status, 413)
  })

  test('streams the conversation so far, new turns and story changes', async () => {
    const request = httpRequest(`${origin}/events?token=${review.token}`)
    request.end()
    const [response] = await once(request, 'response')
    let text = ''
    response.on('data', piece => (text += piece))
    const seen = async pattern => {
      while (!pattern.test(text)) await once(response, 'data', { signal: AbortSignal.timeout(3000) })
    }

    await seen(/event: snapshot\n.*should be 50/)
    review.receive({ type: 'start', commentId: emitted.at(-1).id, since: 5 })
    await seen(/"state":"sent"/)
    review.receive({ type: 'activity', text: 'Reading a.js' })
    await seen(/event: status\n.*"isWorking":true.*"activity":"Reading a.js"/)
    review.receive({ type: 'waiting', isWaiting: true })
    await seen(/"activity":"Reading a.js","isWaiting":true/)
    const { text: later } = await snapshot()
    assert.match(later, /"isWorking":true,"since":5,"activity":"Reading a.js","isWaiting":true/)
    review.receive({ type: 'reply', text: 'Applied **it**.' })
    await seen(/<strong>it<\/strong>/)
    review.receive({ type: 'waiting', isWaiting: true })
    assert.match((await snapshot()).text, /"isWorking":false}/)
    await writeFile(join(folder, 'profile-story.md'), `${await readFile(join(folder, 'profile-story.md'), 'utf8')}\n`)
    await seen(/event: story/)
    request.destroy()
  })

  test('shows findings, and takes one answer to each', async () => {
    const act = (path, body) => call(path, { method: 'POST', headers: { origin }, body: JSON.stringify(body) })
    const finding = { file: 'profile-story.md', priority: 'high', title: 'T', detail: '<img src=x>', proposal: 'Use `a`', quote: '- a **b**' }
    const states = async () => [...(await snapshot()).text.matchAll(/"state":"(open|queued|skipped)"/g)].map(([, one]) => one)
    review.receive({ type: 'findings', findings: ['1', '2'].map(id => ({ ...finding, id, state: 'open' })) })
    const { text } = await snapshot()
    assert.ok(!text.includes('<img'))
    assert.match(text, /&lt;img/)
    assert.match(text, /<strong>b<\/strong>/)
    assert.match(text, /"priority":"high"/)

    assert.equal((await act('/accept', { findingId: '9' })).status, 404)
    assert.equal((await act('/accept', { findingId: '1' })).status, 202)
    assert.deepEqual({ ...emitted.at(-1), id: '' }, { type: 'accept', id: '', findingId: '1' })
    const { id } = emitted.at(-1)
    assert.equal((await act('/accept', { findingId: '1' })).status, 409)
    assert.equal((await act('/skip', { findingId: '1' })).status, 409)

    assert.equal((await act('/skip', { findingId: '2' })).status, 202)
    assert.equal((await act('/skip', { findingId: '2' })).status, 409)
    assert.deepEqual(await states(), ['queued', 'queued', 'skipped'])
    assert.equal((await act('/skip', { findingId: '2', isUndone: true })).status, 202)
    assert.deepEqual(emitted.at(-1), { type: 'skip', findingId: '2', isUndone: true })

    assert.equal((await act('/review')).status, 409)
    review.receive({ type: 'unsent', id, note: 'Interrupted.' })
    assert.match((await snapshot()).text, /"state":"unsent".*"from":"note","text":"Interrupted\."/)
    await post({ comment: 'why?', quote: 'T', findingId: '2' })
    assert.equal(emitted.at(-1).findingId, '2')
    review.receive({ type: 'unsent', id: emitted.at(-1).id })
  })

  for (const [kind, said] of [['review', 'Review the story'], ['analyze', 'Analyze the tasks']]) {
    test(`starts to ${kind} once, in a conversation of its own`, async () => {
      const start = () => call(`/${kind}`, { method: 'POST', headers: { origin } })
      assert.equal((await start()).status, 202)
      const { id, ...event } = emitted.at(-1)
      assert.deepEqual(event, { type: kind, paths: [join(folder, 'profile-story.md')] })
      assert.equal((await start()).status, 409)

      review.receive({ type: 'start', text: 'typed meanwhile', since: 1 })
      review.receive({ type: 'run-failed', note: 'Busy.' })
      assert.match((await snapshot()).text, /Busy\..*"isWorking":true/)
      review.receive({ type: 'reply', text: 'Done.' })

      assert.equal((await start()).status, 202)
      review.receive({ type: 'run-started', id: emitted.at(-1).id, text: said, note: 'New conversation.' })
      const { text } = await snapshot()
      assert.ok(!text.includes('Busy.'))
      assert.match(text, new RegExp(`New conversation\\..*${said}.*"findings":\\[\\].*"isStarting":"${kind}"`))
      review.receive({ type: 'start', commentId: emitted.at(-1).id, since: 1 })
      review.receive({ type: 'reply', text: 'Three findings.' })
      assert.match((await snapshot()).text, /"isWorking":false}/)
    })
  }

  test('takes any port when the wanted one is in use', async () => {
    const other = await startReview({ storyPath: join(folder, 'profile-story.md'), port: review.port, emit: () => {} })
    assert.notEqual(other.port, review.port)
    other.close()
  })

  test('exits when the session closes its input', async () => {
    const child = spawn(process.execPath, [fileURLToPath(new URL('./server.mjs', import.meta.url)), join(folder, 'profile-story.md')], {
      env: { ...process.env, STORY_REVIEW_OPEN: 'false' },
    })
    const [piece] = await once(child.stdout, 'data')
    assert.equal(JSON.parse(String(piece)).type, 'ready')
    child.stdin.end()
    const [code] = await once(child, 'exit', { signal: AbortSignal.timeout(3000) })
    assert.equal(code, 0)
  })
})
