// The page in a real browser, with no Claude session: the events of one are given to the server.
// Run with: npm install && npm run test:node
import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, afterEach, before, beforeEach, describe, test } from 'node:test'
import { setTimeout as sleep } from 'node:timers/promises'

import { chromium } from 'playwright'

import { startReview } from './server.mjs'

const FILLER = Array.from(
  { length: 40 },
  (_, index) => `Paragraph ${index + 1} is long enough to wrap when the conversation takes its share of the window, `.repeat(3).trim(),
).join('\n\n')

const REQUIREMENTS = `# Profile name

As a user, I want to update my name.

## Requirements

- Allow the user to edit their **display** name.
- The name is shown in the header.
- These fields can change:
  - Display name
  - Avatar
- [Discuss: keep the old name?]

| Field | Type |
| --- | --- |
| displayName | String |

## Notes

- The name is shown in the header.

${FILLER}
`

const STORY = `${REQUIREMENTS}
## Tasks

1. Use backend-developer subagent to add the name to the schema.
   - Limit it to 100 characters.
2. Use frontend-developer subagent to add the field.
`

const FINDING = {
  id: '1',
  file: 'a-story.md',
  priority: 'high',
  title: 'The limit is missing',
  detail: 'No limit is given.',
  proposal: 'Limit it to 100.',
  state: 'open',
}

describe('page', () => {
  let browser
  let folder
  let review
  let page
  let emitted
  let errors

  before(async () => {
    browser = await chromium.launch({ channel: 'chrome' })
  })

  after(() => browser?.close())

  beforeEach(async () => {
    emitted = []
    errors = []
    folder = await mkdtemp(join(tmpdir(), 'story-page-'))
    await write(STORY)
    review = await startReview({ storyPath: join(folder, 'a-story.md'), emit: value => emitted.push(value) })
    page = await browser.newPage({ viewport: { width: 1400, height: 800 } })
    page.on('pageerror', error => errors.push(error.message))
    // The page draws the story again as it connects, which would undo a selection made meanwhile.
    await page.addInitScript(() => {
      const { fetch } = window
      window.pending = 0
      window.fetch = async (...args) => {
        window.pending += 1
        try {
          return await fetch(...args)
        } finally {
          setTimeout(() => (window.pending -= 1), 50)
        }
      }
    })
    await page.goto(review.url)
    await isReady()
  })

  afterEach(async () => {
    await page.close()
    review.close()
    await rm(folder, { recursive: true })
    assert.deepEqual(errors, [])
  })

  const write = text => writeFile(join(folder, 'a-story.md'), text)

  // Asks again until it holds. The page's policy stays on, and might refuse what waitForFunction does.
  const until = async (what, isTrue) => {
    const end = Date.now() + 5000
    while (!(await isTrue())) {
      assert.ok(Date.now() < end, `Timed out: ${what}`)
      await sleep(20)
    }
  }
  const textOf = selector => page.locator(selector).textContent()
  const isReady = () =>
    until('the page is ready', () =>
      page.evaluate(
        () =>
          document.getElementById('state').textContent === 'Claude is ready' &&
          document.querySelector('#story h1') !== null &&
          window.pending === 0,
      ),
    )

  const showFindings = async (...findings) => {
    review.receive({ type: 'findings', findings: findings.map(one => ({ ...FINDING, ...one })) })
    const wanted = findings.map(one => one.title ?? FINDING.title).sort()
    await until('the findings show', async () => {
      const shown = await page.locator('.finding').evaluateAll(cards => cards.map(card => card.querySelector('.title span:not(.tag)')?.lastChild.textContent ?? ''))
      return JSON.stringify(shown.sort()) === JSON.stringify(wanted)
    })
  }

  // Selects from the start of one text to the end of another, as a drag does, and presses Comment.
  const quote = async (from, to = from, nth = 0) => {
    await page.evaluate(
      ([from, to, nth]) => {
        const walker = document.createTreeWalker(document.getElementById('story'), NodeFilter.SHOW_TEXT)
        const nodes = []
        while (walker.nextNode()) nodes.push(walker.currentNode)
        const start = nodes.filter(node => node.data.includes(from))[nth]
        const end = nodes.slice(nodes.indexOf(start)).find(node => node.data.includes(to))
        const range = document.createRange()
        range.setStart(start, start.data.indexOf(from))
        range.setEnd(end, end.data.indexOf(to) + to.length)
        getSelection().removeAllRanges()
        getSelection().addRange(range)
        start.parentElement.scrollIntoView({ block: 'center' })
        document.dispatchEvent(new MouseEvent('mouseup', { bubbles: true }))
      },
      [from, to, nth],
    )
    await page.locator('#comment-on').click()
  }

  // The words highlighted as quoted, and the heading they are under.
  const highlighted = () =>
    page.evaluate(() => {
      const [range] = CSS.highlights.get('quoted') ?? []
      if (!range) return undefined
      const heading = [...document.querySelectorAll('#story :is(h1, h2)')]
        .filter(one => one.compareDocumentPosition(range.startContainer) & Node.DOCUMENT_POSITION_FOLLOWING)
        .at(-1)
      return { text: range.toString().replace(/\s+/g, ' ').trim(), under: heading.textContent }
    })

  const send = async text => {
    await page.locator('#comment').fill(text)
    await page.locator('#send').click()
    await until('the comment is sent', async () => emitted.some(one => one.comment === text))
    return emitted.find(one => one.comment === text)
  }

  describe('quotes', () => {
    test('covers a selection across blocks', async () => {
      await quote('edit their', 'shown in')
      assert.deepEqual(await highlighted(), { text: 'edit their display name.The name is shown in', under: 'Requirements' })
      assert.equal((await send('why?')).line, 7)
    })

    test('picks the nearest of repeated texts, and finds it again below new lines', async () => {
      const line = 1 + STORY.split('\n').lastIndexOf('- The name is shown in the header.')
      await quote('The name is shown in the header.', undefined, 1)
      assert.equal((await highlighted()).under, 'Notes')

      await write(STORY.replace('## Requirements', 'One more line.\n\n## Requirements'))
      await until('the story is drawn again', async () => (await textOf('#story')).includes('One more line.'))
      assert.equal((await highlighted()).under, 'Notes')
      assert.equal((await send('here')).line, line + 2)
    })

    test('says when the text has changed, and still sends the comment', async () => {
      await quote('update my name')
      await write(STORY.replace('update my name', 'change it'))
      await until('the page says so', async () => (await textOf('#place')).includes('this text has changed'))
      assert.equal(await highlighted(), undefined)
      assert.equal((await send('still?')).quote, 'update my name')
    })
  })

  describe('cards', () => {
    const card = id => page.locator(`#finding-${id}`)

    test('go under the text they are about', async () => {
      await showFindings(
        { id: 'item', title: 'A', quote: 'edit their **display** name' },
        { id: 'nested', title: 'B', quote: 'These fields can change:' },
        { id: 'table', title: 'C', quote: 'displayName' },
        { id: 'task', title: 'D', quote: 'Limit it to 100 characters.' },
        { id: 'whole', title: 'E', quote: 'to add the field' },
        { id: 'none', title: 'F' },
        { id: 'gone', title: 'G', quote: 'words the story does not hold' },
      )

      const before = id => card(id).evaluate(one => (one.closest('.finding-item') ?? one).previousElementSibling?.textContent ?? '')
      assert.match(await before('item'), /^Allow the user/)
      assert.ok(await card('nested').evaluate(one => one.nextElementSibling.matches('ul') && one.parentElement.matches('li')))
      assert.ok(await card('table').evaluate(one => one.previousElementSibling.matches('.table')))
      assert.match(await before('task'), /^Limit it/)
      assert.equal(await card('task').evaluate(one => one.closest('.task').dataset.task), '1')
      assert.equal(await card('whole').evaluate(one => one.parentElement.dataset.task), '2')
      for (const id of ['none', 'gone']) assert.equal(await card(id).evaluate(one => one.parentElement.id), 'findings')
    })

    test('stay in place while their text is changed', async () => {
      const quoted = { quote: 'edit their **display** name' }
      await showFindings(quoted)
      await showFindings({ ...quoted, state: 'applying' })
      await write(STORY.replace('edit their **display** name', 'rename themselves'))
      await until('the story is drawn again', async () => (await textOf('#story')).includes('rename themselves'))
      assert.match(await card('1').evaluate(one => one.closest('.finding-item').previousElementSibling.textContent), /rename themselves/)
    })

    test('take the place of the Reply of the marker they answer', async () => {
      const reply = page.locator('.callout-discuss > .reply')
      assert.ok(await reply.isVisible())
      const marker = { quote: '[Discuss: keep the old name?]', isMarker: true }
      await showFindings(marker)
      assert.ok(!(await reply.isVisible()))
      review.receive({ type: 'findings', findings: [{ ...FINDING, ...marker, state: 'skipped' }] })
      await until('Reply is back', () => reply.isVisible())
    })

    test('are accepted, skipped, taken back and replied to', async () => {
      await showFindings({ id: '1', title: 'A' }, { id: '2', title: 'B' })
      const press = (id, name) => card(id).getByRole('button', { name }).click()
      const last = wanted => until(JSON.stringify(wanted), async () => {
        const { id, ...event } = emitted.at(-1) ?? {}
        return JSON.stringify(event) === JSON.stringify(wanted)
      })

      await press('1', 'Accept')
      await last({ type: 'accept', findingId: '1' })
      await until('it is queued', async () => (await card('1').locator('.state-text').textContent()) === 'Queued')
      await press('2', 'Skip')
      await last({ type: 'skip', findingId: '2', isUndone: false })
      await press('2', 'Undo')
      await last({ type: 'skip', findingId: '2', isUndone: true })
      await press('2', 'Reply')
      assert.equal(await textOf('#label'), 'Reply to this finding')
      const { findingId, quote: title } = await send('why?')
      assert.deepEqual([findingId, title], ['2', 'B'])
    })
  })

  describe('scrolling', () => {
    const top = text =>
      page.evaluate(text => [...document.querySelectorAll('#story p')].find(one => one.textContent.startsWith(text)).getBoundingClientRect().top, text)
    const READ = 'Paragraph 20 is'
    const isKept = async before => {
      const now = await top(READ)
      assert.ok(Math.abs(now - before) <= 2, `moved from ${before} to ${now}`)
    }
    // At the top of what shows, as it is the first block there that holds its place.
    const readOn = async () => {
      await page.evaluate(text => {
        const block = [...document.querySelectorAll('#story p')].find(one => one.textContent.startsWith(text))
        scrollBy({ top: block.getBoundingClientRect().top - document.getElementById('top').offsetHeight - 10, behavior: 'instant' })
      }, READ)
      // The page saves its place a moment after a scroll.
      await sleep(400)
      return top(READ)
    }

    test('keeps the block being read when the story grows above it', async () => {
      const before = await readOn()
      await write(STORY.replace('## Requirements', `${'New text.\n\n'.repeat(12)}## Requirements`))
      await until('the story is drawn again', async () => (await textOf('#story')).includes('New text.'))
      await isKept(before)
    })

    test('keeps it when the conversation hides and shows', async () => {
      const before = await readOn()
      const width = () => page.locator('#story').evaluate(one => one.clientWidth)
      const narrow = await width()
      await page.locator('#toggle').click()
      assert.notEqual(await width(), narrow)
      await isKept(before)
      await page.locator('#toggle').click()
      await isKept(before)
    })

    test('keeps it over a refresh', async () => {
      const before = await readOn()
      await page.reload()
      await isReady()
      await isKept(before)
    })
  })

  describe('the next step', () => {
    const next = () => page.locator('#next')

    test('waits for every finding, one opened again included, and then is to analyze', async () => {
      assert.equal(await textOf('#run'), 'Review story')
      await showFindings({})
      assert.ok(!(await next().isVisible()))
      await showFindings({ state: 'applying' })
      await showFindings({ state: 'open' })
      review.receive({ type: 'reply', text: 'Which limit?', note: 'The story did not change.' })
      await until('the note shows', async () => (await textOf('#messages')).includes('The story did not change.'))
      assert.ok(!(await next().isVisible()))
      assert.equal(await textOf('#run'), 'Review story')

      await showFindings()
      await until('the button is back', () => next().isVisible())
      assert.equal(await textOf('#run'), 'Analyze tasks')
      await page.locator('#run').click()
      await until('the analysis starts', async () => emitted.at(-1)?.type === 'analyze')
    })

    test('is only a review for a story without tasks', async () => {
      await write(REQUIREMENTS)
      await until('the choice is gone', async () => !(await page.locator('#more').isVisible()))
      await showFindings({})
      await showFindings()
      await until('the button is back', () => next().isVisible())
      assert.equal(await textOf('#run'), 'Review story')
    })
  })

  describe('the draft', () => {
    test('survives a refresh with its quote', async () => {
      await quote('update my name')
      await page.locator('#comment').fill('half a thought')
      await page.reload()
      await isReady()
      assert.equal(await page.locator('#comment').inputValue(), 'half a thought')
      assert.equal(await textOf('#quoted'), 'update my name')
      assert.equal((await highlighted()).text, 'update my name')
    })

    test('keeps the words typed while it is sent', async () => {
      let release
      const isReleased = new Promise(resolve => (release = resolve))
      await page.route('**/comment', async route => {
        await isReleased
        await route.continue()
      })
      await page.locator('#comment').fill('first')
      await page.locator('#send').click()
      await page.locator('#comment').fill('first and second')
      release()
      await until('the first is sent', async () => emitted.some(one => one.comment === 'first') && (await page.locator('#send').isEnabled()))
      assert.equal(await page.locator('#comment').inputValue(), 'first and second')
    })
  })
})
