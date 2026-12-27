const byId = id => document.getElementById(id)
const story = byId('story')
const token = new URLSearchParams(location.search).get('token')
// Kept per tab and per story, so a refresh finds the draft again.
const STORE = `story-review:${token}`
const saved = JSON.parse(sessionStorage.getItem(STORE) ?? '{}')
let name = saved.name ?? ''
let draft = saved.draft ?? { text: '', quote: '' }
let scrollMark = saved.scrollMark
// How far down the conversation the reader is, or undefined at its end.
let messagesTop = saved.messagesTop
let isCollapsed = saved.isCollapsed === true
// Beside the story. Over it, in a narrow window, the sidebar starts closed every time.
let isSidebarShown = saved.isSidebarShown !== false
let isSidebarOver = false
// The messages that arrived while the panel was hidden.
let unread = saved.unread ?? []
let isSending = false
// The step the button runs: a review, until the findings of one are resolved or the reader picks the other.
let chosenStep = saved.chosenStep ?? 'review'
// The slices of the story, and every finding of its review.
let names = []
let findings = []
// Why an answer to a finding was not sent, by the finding's id.
let refusals = {}
// The line each finding was last placed at, for one whose text Claude is changing.
const lastLines = {}

const save = () => sessionStorage.setItem(STORE, JSON.stringify({ name, draft, scrollMark, messagesTop, isCollapsed, isSidebarShown, unread, chosenStep }))

function element(tag, className, text) {
  const made = document.createElement(tag)
  if (className) made.className = className
  if (text !== undefined) made.textContent = text
  return made
}

async function call(path, options = {}) {
  const response = await fetch(path, { ...options, headers: { 'x-story-token': token, ...options.headers } })
  const value = await response.json()
  if (!response.ok) throw new Error(value.error)
  return value
}

// ---- Finding places again after the story changes ----

const compact = text => text.replace(/\s+/g, '')
const blocks = () => [...story.querySelectorAll('[data-line]')]

// Without the cards placed inside a block, which are not the story's text.
function storyText(block) {
  if (!block.querySelector('.finding')) return block.textContent
  const copy = block.cloneNode(true)
  copy.querySelectorAll('.finding').forEach(card => card.remove())
  return copy.textContent
}

// The blocks at the top of the window, by their text: an edit above them moves lines and pixels alike.
function markScroll() {
  const all = blocks()
  const { bottom } = byId('top').getBoundingClientRect()
  const first = all.findIndex(block => block.getBoundingClientRect().bottom > bottom)

  return first === -1
    ? undefined
    : all.slice(first, first + 12).map((block, index) => ({
        text: compact(storyText(block)).slice(0, 160),
        index: first + index,
        top: block.getBoundingClientRect().top,
      }))
}

function restoreScroll(mark) {
  const all = blocks().map(block => ({ block, text: compact(storyText(block)).slice(0, 160) }))

  for (const { text, index, top } of mark ?? []) {
    const [nearest] = all
      .map((one, position) => ({ ...one, distance: Math.abs(position - index) }))
      .filter(one => one.text === text)
      .sort((a, b) => a.distance - b.distance)

    if (nearest) {
      window.scrollBy({ top: nearest.block.getBoundingClientRect().top - top, behavior: 'instant' })
      return
    }
  }
}

// The range a quote covers, nearest the line it was on. Spaces are left out of the comparison: a
// selection puts line breaks between blocks that the text itself does not hold.
function findQuote(quote, line) {
  const wanted = compact(quote)
  const walker = document.createTreeWalker(story, NodeFilter.SHOW_TEXT)
  const places = []
  let text = ''

  while (walker.nextNode()) {
    const { data } = walker.currentNode
    if (walker.currentNode.parentElement.closest('.finding')) continue
    for (let offset = 0; offset < data.length; offset += 1) {
      if (/\s/.test(data[offset])) continue
      text += data[offset]
      places.push([walker.currentNode, offset])
    }
  }

  let best
  for (let at = text.indexOf(wanted); wanted !== '' && at !== -1; at = text.indexOf(wanted, at + 1)) {
    const block = places[at][0].parentElement.closest('[data-line]')
    const distance = Math.abs(Number(block?.dataset.line ?? 0) - (line ?? 0))
    if (best === undefined || distance < best.distance) best = { at, distance }
  }

  if (best === undefined) return undefined

  const range = document.createRange()
  const [endNode, endOffset] = places[best.at + wanted.length - 1]
  range.setStart(...places[best.at])
  range.setEnd(endNode, endOffset + 1)
  return range
}

function placeOf(range) {
  const blockOf = node => (node.nodeType === Node.TEXT_NODE ? node.parentElement : node).closest('[data-line]')
  const start = blockOf(range.startContainer)
  const end = blockOf(range.endContainer) ?? start

  return start === null
    ? {}
    : { line: Number(start.dataset.line), endLine: Math.max(Number(start.dataset.endLine), Number(end.dataset.line)) }
}

// ---- Hiding the conversation ----

function drawPanel() {
  byId('layout').classList.toggle('is-collapsed', isCollapsed)
  byId('toggle').textContent = isCollapsed ? 'Show' : 'Hide'
  byId('toggle').setAttribute('aria-expanded', String(!isCollapsed))
  byId('unread').textContent = `${unread.length} new`
  byId('unread').hidden = unread.length === 0
  byId('unsent').hidden = !isCollapsed || draft.text.trim() === ''
}

const isAtEnd = list => list.scrollHeight - list.scrollTop - list.clientHeight < 80

// A hidden list has no position, so the one from before is kept.
function markMessages() {
  const list = byId('messages')
  if (!isCollapsed) messagesTop = isAtEnd(list) ? undefined : list.scrollTop
}

function restoreMessages() {
  const list = byId('messages')
  list.scrollTop = messagesTop ?? list.scrollHeight
}

let messagesTimer
byId('messages').addEventListener('scroll', () => {
  markMessages()
  clearTimeout(messagesTimer)
  messagesTimer = setTimeout(save, 150)
})

function setCollapsed(value) {
  if (value === isCollapsed) return

  const list = byId('messages')
  const mark = markScroll()
  const [firstUnread] = unread
  if (value) markMessages()

  isCollapsed = value
  unread = []
  byId('comment-on').hidden = true
  drawPanel()
  // The story rewraps to its new width, so the block being read is put back.
  restoreScroll(mark)

  if (!value) {
    const arrived = firstUnread && list.querySelector(`[data-id="${CSS.escape(firstUnread)}"]`)
    restoreMessages()
    if (arrived) showMessage(arrived)
  }
  save()
}

byId('toggle').addEventListener('click', () => setCollapsed(!isCollapsed))

// ---- The sidebar ----

// The same width as in the styles.
const narrow = matchMedia('(max-width: 1240px)')
const hasSidebar = () => (narrow.matches ? isSidebarOver : isSidebarShown)

function drawSidebar() {
  byId('layout').classList.toggle('has-sidebar', hasSidebar())
  byId('toggle-sidebar').title = hasSidebar() ? 'Hide sidebar' : 'Show sidebar'
  byId('toggle-sidebar').setAttribute('aria-label', byId('toggle-sidebar').title)
  byId('toggle-sidebar').setAttribute('aria-expanded', String(hasSidebar()))
}

function setSidebar(value) {
  if (narrow.matches) {
    isSidebarOver = value
    drawSidebar()
    return
  }

  const mark = markScroll()
  isSidebarShown = value
  byId('comment-on').hidden = true
  drawSidebar()
  // The story rewraps to its new width, so the block being read is put back.
  restoreScroll(mark)
  save()
}

byId('toggle-sidebar').addEventListener('click', () => setSidebar(!hasSidebar()))
byId('outline').addEventListener('click', event => {
  if (isSidebarOver && event.target.closest('a')) setSidebar(false)
})
document.addEventListener('pointerdown', event => {
  if (isSidebarOver && !event.target.closest('#sidebar, #toggle-sidebar')) setSidebar(false)
})
document.addEventListener('keydown', event => {
  if (!isSidebarOver || event.key !== 'Escape' || event.target === byId('comment')) return

  setSidebar(false)
  byId('toggle-sidebar').focus()
})
narrow.addEventListener('change', () => {
  isSidebarOver = false
  drawSidebar()
})
drawSidebar()

// ---- Light and dark ----

const osDark = matchMedia('(prefers-color-scheme: dark)')
const osTheme = () => (osDark.matches ? 'dark' : 'light')
const otherTheme = () => ((document.documentElement.style.colorScheme || osTheme()) === 'dark' ? 'light' : 'dark')

function drawTheme() {
  const other = otherTheme()

  byId('moon').toggleAttribute('hidden', other !== 'dark')
  byId('sun').toggleAttribute('hidden', other !== 'light')
  byId('theme').title = `Switch to ${other} mode`
  byId('theme').setAttribute('aria-label', byId('theme').title)
}

byId('theme').addEventListener('click', () => {
  // Choosing what the OS uses clears the choice, so the page follows the OS again.
  const choice = otherTheme() === osTheme() ? '' : otherTheme()
  document.documentElement.style.colorScheme = choice
  // A cookie, as each session's page has a port of its own and local storage is not shared between ports.
  document.cookie = `story-review-theme=${choice}; path=/; samesite=strict; max-age=${choice ? 365 * 24 * 60 * 60 : 0}`
  drawTheme()
})
osDark.addEventListener('change', drawTheme)
drawTheme()

// ---- The story ----

function jumpTo(target) {
  const isSummary = target === byId('summary')
  if (isSummary) target.open = true
  // The summary can be taller than the window, and is read from its start.
  target.scrollIntoView({ block: isSummary ? 'start' : 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
  target.classList.remove('arrived')
  void target.offsetWidth
  target.classList.add('arrived')
}

function jumpLink(className, text, target) {
  const link = element('a', className, text)
  link.href = `#${target.id || `L${target.dataset.line}`}`
  link.addEventListener('click', event => {
    event.preventDefault()
    jumpTo(target)
  })
  return link
}

// A block's own words, without the lists nested in it.
function ownText(block) {
  const copy = block.cloneNode(true)
  copy.querySelectorAll('ul, ol, .reply, .finding').forEach(nested => nested.remove())
  return copy.textContent.trim().replace(/\s+/g, ' ')
}

// What a discussion point or risk says, without its brackets and label.
function calloutText(callout) {
  const text = ownText(callout)
  return /\[(?:Risk|Discuss):\s*(.*?)\]?$/.exec(text)?.[1] ?? text
}

const HEADINGS = 'h1, h2, h3'

function outlineText(target) {
  if (target.matches(HEADINGS)) return target.textContent
  if (!target.matches('.task')) return calloutText(target)

  const text = ownText(target).replace(/^Use\s+(\S+?)(?:-developer|-tester|-automator)?\s+subagent\s+to\s+/i, '$1: ')
  return `${target.dataset.task} ${text}`
}

const isBefore = (one, other) => Boolean(one.compareDocumentPosition(other) & Node.DOCUMENT_POSITION_FOLLOWING)

function outlineLink(target, className, text, flags) {
  const link = jumpLink(className, undefined, target)
  const kinds = flags.map(([, , kind]) => kind).join(' and ')

  link.title = text + (kinds === '' ? '' : ` (${target.matches('.task') ? 'has ' : ''}${kinds})`)
  link.setAttribute('aria-label', link.title)
  link.append(
    element('span', 'label', text),
    ...flags.map(([marker, icon]) => {
      const flag = element('span', `flag tag-${marker}`, icon)
      flag.setAttribute('aria-hidden', 'true')
      return flag
    }),
  )
  return link
}

const FINDING_FLAG = ['finding', '⚑', 'a finding']

// The headings, the tasks, and each finding, discussion point or risk that is not on a task: a task shows its own as icons.
function drawOutline(listed) {
  const targets = [...story.querySelectorAll(`${HEADINGS}, li.task, [data-marker]:not(li.task *)`)]
  const taskOf = ({ block }) => block?.closest('li.task')
  const loose = listed.filter(one => !taskOf(one))
  const linkFinding = ({ finding, card }) => outlineLink(card, 'item-link', finding.title, [FINDING_FLAG])
  const entries = targets.flatMap((target, index) => {
    const isHeading = target.matches(HEADINGS)
    const isTask = target.matches('.task')
    const has = marker => !isHeading && (target.matches(`.callout-${marker}`) || (isTask && target.querySelector(`.callout-${marker}`)))
    const flags = [
      isTask && listed.some(one => taskOf(one) === target) && FINDING_FLAG,
      has('discuss') && ['discuss', '?', 'a point to discuss'],
      has('risk') && ['risk', '⚠', 'a risk'],
    ].filter(Boolean)
    const next = targets[index + 1]
    // Those between this entry and the next. One on the entry's own block follows it.
    const following = loose.filter(
      ({ block }) => block && (block === target || isBefore(target, block)) && (!next || (block !== next && isBefore(block, next))),
    )

    return [
      outlineLink(target, isHeading ? `level-${target.tagName[1]}` : 'item-link', outlineText(target), flags),
      ...following.map(linkFinding),
    ]
  })
  const leading = loose.filter(({ block }) => !block || targets.length === 0 || (block !== targets[0] && isBefore(block, targets[0])))

  // Leads the findings about what the story leaves out, whose cards are right under the summary.
  const summary = byId('summary').hidden ? [] : [outlineLink(byId('summary'), 'level-2', 'Open points', [])]

  byId('outline').replaceChildren(...summary, ...leading.map(linkFinding), ...entries)
}

function drawSummary(listed) {
  const callouts = [...story.querySelectorAll('[data-marker]')]
  const count = marker => callouts.filter(callout => callout.dataset.marker === marker).length
  const risks = count('risk')
  const parts = [
    listed.length > 0 && `${listed.length} ${listed.length === 1 ? 'finding' : 'findings'}`,
    count('discuss') > 0 && `${count('discuss')} to discuss`,
    risks > 0 && `${risks} ${risks === 1 ? 'risk' : 'risks'}`,
  ]
  const [title, list] = byId('summary').children
  const entry = (target, marker, label, text) => {
    const link = jumpLink('', '', target)
    const item = element('li')
    link.append(element('span', `tag tag-${marker}`, label), text)
    item.append(link)
    return item
  }

  title.textContent = parts.filter(Boolean).join(', ')
  list.replaceChildren(
    ...listed.toSorted(byPriority).map(({ finding, card }) => entry(card, 'finding', priorityOf(finding) ?? 'Finding', finding.title)),
    ...callouts.map(callout => {
      const { marker } = callout.dataset
      return entry(callout, marker, marker === 'risk' ? '⚠ Risk' : '? Discuss', calloutText(callout))
    }),
  )
  byId('summary').hidden = callouts.length + listed.length === 0
}

function drawReplies() {
  for (const callout of story.querySelectorAll('[data-marker]')) {
    const reply = element('button', 'reply')
    reply.type = 'button'
    reply.setAttribute('aria-label', `Reply to this ${callout.dataset.marker === 'risk' ? 'risk' : 'discussion point'}`)
    reply.addEventListener('click', () => {
      setQuote({ quote: ownText(callout), line: Number(callout.dataset.line), endLine: Number(callout.dataset.endLine) })
    })
    callout.append(reply)
  }
}

// ---- The findings of a review ----

const isAnswered = finding => finding.state === 'queued' || finding.state === 'applying'

// The block a card goes under: the whole item, quotation or table the text is in.
function outerBlock(node) {
  const from = node.nodeType === Node.TEXT_NODE ? node.parentElement : node
  return from.closest('li') ?? from.closest('blockquote, .table') ?? from.closest('[data-line]')
}

function findBlock(finding) {
  if (finding.quote) {
    // As the story shows it, or else without the markdown of a quote that ends inside some.
    const rendered = element('div')
    rendered.innerHTML = finding.quote.html
    const quotes = [rendered.textContent, finding.quote.text.replace(/[*`]/g, '')]
    const range = quotes.map(quote => findQuote(quote, lastLines[finding.id])).find(Boolean)
    if (range) return outerBlock(range.endContainer)
  }

  // Its text changes while it is applied, and the card stays where it was until that is done.
  const line = isAnswered(finding) ? lastLines[finding.id] : undefined
  const near = line === undefined ? undefined : blocks().filter(block => Number(block.dataset.line) <= line).at(-1)
  return near && outerBlock(near)
}

async function answerFinding(finding, path, body = {}) {
  try {
    await call(path, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ findingId: finding.id, ...body }),
    })
    delete refusals[finding.id]
  } catch (error) {
    refusals[finding.id] = `Not sent. ${error instanceof TypeError ? 'Run /open-story again in Claude, then try again.' : error.message}`
    drawFindings()
  }
}

function answerButton(className, text, finding, answer) {
  const button = element('button', className, text)
  button.type = 'button'
  button.setAttribute('aria-label', `${text}: ${finding.title}`)
  button.addEventListener('click', answer)
  return button
}

const PRIORITIES = { high: 'High', medium: 'Medium', low: 'Low' }
// A server older than the priorities sends none.
const priorityOf = finding => PRIORITIES[finding.priority]
const byPriority = (one, other) => rankOf(one.finding) - rankOf(other.finding)
const rankOf = finding => Object.keys(PRIORITIES).indexOf(finding.priority)

function makeCard(finding) {
  const card = element('section', 'finding')
  card.id = `finding-${finding.id}`
  card.dataset.finding = finding.id
  card.tabIndex = -1
  card.setAttribute('aria-label', `${priorityOf(finding) ? `${priorityOf(finding)} priority finding` : 'Finding'}: ${finding.title}`)

  if (finding.state === 'skipped') {
    card.classList.add('is-skipped')
    card.append(
      element('p', '', `Skipped: ${finding.title}`),
      answerButton('secondary', 'Undo', finding, () => answerFinding(finding, '/skip', { isUndone: true })),
    )
  } else {
    const detail = element('div', 'prose')
    const proposal = element('div', 'proposal')
    const proposed = element('div', 'prose')
    const answers = element('div', 'answers')
    // Safe as the story is: the server escapes any HTML in them.
    detail.innerHTML = finding.detail
    proposed.innerHTML = finding.proposal
    proposal.append(element('h4', '', 'Proposal'), proposed)
    if (isAnswered(finding)) {
      const state = element('span', 'state-text')
      if (finding.state === 'applying') state.append(byId('progress').querySelector('.dots').cloneNode(true))
      state.append(finding.state === 'queued' ? 'Queued' : 'Applying')
      answers.append(state)
    } else {
      answers.append(
        answerButton('secondary', 'Reply', finding, () => setQuote({ quote: finding.title, findingId: finding.id, name: fileOf(finding) })),
        answerButton('secondary', 'Skip', finding, () => answerFinding(finding, '/skip')),
        answerButton('primary', 'Accept', finding, () => answerFinding(finding, '/accept')),
      )
    }
    // One child, as the title is a row: the words after the priority wrap back under it.
    const words = element('span')
    const title = element('p', 'title')
    if (priorityOf(finding)) words.append(element('span', 'tag tag-finding', priorityOf(finding)))
    words.append(finding.title)
    title.append(words)
    card.append(title, detail, proposal, answers)
  }

  if (refusals[finding.id]) {
    const problem = element('p', 'problem', refusals[finding.id])
    problem.setAttribute('role', 'alert')
    card.append(problem)
  }
  return card
}

// One about a file that is not a slice of this story still shows, on the slice in front.
const fileOf = finding => (names.includes(finding.file) ? finding.file : name)

// Puts the focus back on the card that had it, or on the next one when that is gone.
function restoreFocus(focused, order) {
  if (focused === undefined) return
  const cardOf = id => document.getElementById(`finding-${id}`)
  const later = order.slice(order.indexOf(focused.id) + 1)
  const card = cardOf(focused.id) ?? [...later, ...order].map(cardOf).find(Boolean)
  const button = card && [...card.querySelectorAll('button')].find(one => one.textContent === focused.button)
  ;(button ?? card)?.focus({ preventScroll: true })
}

// Draws what stands on the story's text: the cards, the summary and the outline.
function drawFindings() {
  const cards = () => [...document.querySelectorAll('.finding')]
  const active = document.activeElement?.closest('.finding')
  const focused = active ? { id: active.dataset.finding, button: document.activeElement.textContent } : undefined
  const order = cards().map(card => card.dataset.finding)

  document.querySelectorAll('.finding-item, .finding').forEach(old => old.remove())
  const placed = findings
    .filter(finding => fileOf(finding) === name)
    .map(finding => ({ finding, card: makeCard(finding), block: findBlock(finding) }))
  const answersMarker = ({ finding, block }) => finding.isMarker === true && block?.dataset.marker !== undefined
  const listed = placed.filter(one => one.finding.state !== 'skipped' && !answersMarker(one))

  story.querySelectorAll('.reply').forEach(reply => (reply.hidden = false))
  drawSummary(listed)
  drawOutline(listed)

  const lastUnder = new Map()
  for (const one of placed) {
    const { finding, card, block } = one
    if (!block) {
      byId('findings').append(card)
      continue
    }
    if (block.dataset.line) lastLines[finding.id] = Number(block.dataset.line)
    // Under the item's own words, ahead of any list nested in it. A task has a box, which holds its cards.
    const nested = block.matches('li') ? block.querySelector(':scope > :is(ul, ol)') : null
    const isItem = block.matches('li:not(.task)') && nested === null
    const slot = isItem ? element('li', 'finding-item') : card
    if (isItem) slot.append(card)
    slot.classList.toggle('under-callout', block.matches('.callout:not(.task)'))
    if (lastUnder.has(block)) lastUnder.get(block).after(slot)
    else if (nested) nested.before(slot)
    else if (block.matches('.task')) block.append(slot)
    else block.after(slot)
    lastUnder.set(block, slot)
    const reply = block.querySelector(':scope > .reply')
    if (reply && finding.state !== 'skipped' && answersMarker(one)) reply.hidden = true
  }

  restoreFocus(focused, order)
  drawReview()
}

function drawReview() {
  const isBusy = status.isWorking || status.isStarting || byId('messages').querySelector('.is-queued') !== null

  const step = currentStep()
  const labels = { review: names.length > 1 ? 'Review all slices' : 'Review story', analyze: 'Analyze tasks' }

  byId('run').textContent = labels[step]
  for (const item of menuItems()) {
    item.textContent = labels[item.dataset.step]
    item.setAttribute('aria-checked', String(item.dataset.step === step))
  }
  byId('more').hidden = !hasTasks()
  byId('next').classList.toggle('is-long', step === 'review' && names.length > 1)
  byId('next').hidden = hasUnresolved()
  byId('run').disabled = byId('more').disabled = !isConnected || isBusy
  if (byId('next').hidden || byId('more').hidden || byId('more').disabled) setMenu(false)
}

const hasUnresolved = () => findings.some(finding => finding.state !== 'skipped')

// Without tasks there is nothing to analyze, and so nothing to choose.
const hasTasks = () => story.querySelector('li.task') !== null
const currentStep = () => (hasTasks() ? chosenStep : 'review')
const menuItems = () => [...byId('menu').children]

function setMenu(isOpen) {
  byId('menu').hidden = !isOpen
  byId('more').setAttribute('aria-expanded', String(isOpen))
  if (isOpen) menuItems().find(item => item.dataset.step === currentStep()).focus()
}

async function startStep(step) {
  byId('run').disabled = byId('more').disabled = true

  try {
    await call(`/${step}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
    byId('problem').hidden = true
  } catch (error) {
    byId('problem').textContent = `Not started. ${error instanceof TypeError ? 'Run /open-story again in Claude, then try again.' : error.message}`
    byId('problem').hidden = false
    drawReview()
  }
}

byId('run').addEventListener('click', () => startStep(currentStep()))
byId('more').addEventListener('click', () => setMenu(byId('menu').hidden))
// Only changes the button, as either step clears the conversation: a stray click must not start one.
byId('menu').addEventListener('click', event => {
  const item = event.target.closest('button')
  if (item === null) return

  chosenStep = item.dataset.step
  save()
  drawReview()
  setMenu(false)
  byId('run').focus()
})
byId('next').addEventListener('keydown', event => {
  const isOpen = !byId('menu').hidden

  if (event.key === 'Escape' && isOpen) {
    event.stopPropagation()
    setMenu(false)
    byId('more').focus()
  }
  if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && event.target !== byId('run')) {
    event.preventDefault()
    const items = menuItems()
    const move = event.key === 'ArrowDown' ? 1 : -1
    if (isOpen) items.at((items.indexOf(document.activeElement) + move) % items.length).focus()
    else setMenu(true)
  }
})
byId('next').addEventListener('focusout', event => {
  if (event.relatedTarget && !byId('next').contains(event.relatedTarget)) setMenu(false)
})
document.addEventListener('pointerdown', event => {
  if (!event.target.closest('#next')) setMenu(false)
})

function drawSlices() {
  const hadFocus = byId('slices').contains(document.activeElement)

  byId('slices').hidden = names.length < 2
  byId('slices').replaceChildren(
    ...names.map(one => {
      const tab = element('button', '', one.replace(/^.+?-(\d+-.+)-story\.md$/, '$1'))
      tab.type = 'button'
      tab.title = one
      tab.setAttribute('aria-pressed', String(one === name))
      tab.addEventListener('click', () => showStory(one))
      return tab
    }),
  )

  showOpenTab()
  if (hadFocus) openTab()?.focus({ preventScroll: true })
}

const openTab = () => byId('slices').querySelector('[aria-pressed="true"]')

// Moves only the row of tabs: scrollIntoView could move the story as well.
function showOpenTab() {
  const row = byId('slices').getBoundingClientRect()
  const tab = openTab()?.getBoundingClientRect()

  if (tab === undefined) return
  if (tab.left < row.left) byId('slices').scrollLeft += tab.left - row.left
  else if (tab.right > row.right) byId('slices').scrollLeft += tab.right - row.right
}

// The row narrows with the window and with the panel.
new ResizeObserver(showOpenTab).observe(byId('slices'))

let request = 0
async function showStory(wanted = name, mark) {
  request += 1
  const current = request

  try {
    const next = await call(`/story?name=${encodeURIComponent(wanted)}`)
    if (current !== request) return
    const isSame = next.name === name
    const place = mark ?? (isSame ? markScroll() : undefined)

    name = next.name
    // Safe: the server escapes any HTML the story holds, and the page's policy runs no other script.
    story.innerHTML = next.html
    document.title = `${name} · Story review`
    byId('file').textContent = name
    byId('file').title = name
    byId('story-problem').hidden = true
    byId('comment-on').hidden = true
    names = next.names
    drawSlices()
    drawReplies()
    drawFindings()
    if (place) restoreScroll(place)
    else window.scrollTo({ top: 0, behavior: 'instant' })
    drawDraft()
    scrollMark = markScroll()
    save()
  } catch (error) {
    if (current !== request) return
    byId('story-problem').textContent = error.message
    byId('story-problem').hidden = false
  }
}

// ---- The comment being written ----

function drawDraft() {
  const isHere = draft.quote !== '' && draft.findingId === undefined && (draft.name === undefined || draft.name === name)
  const range = isHere ? findQuote(draft.quote, draft.line) : undefined

  if (range) Object.assign(draft, placeOf(range))
  if (window.Highlight && CSS.highlights) {
    if (range) CSS.highlights.set('quoted', new Highlight(range))
    else CSS.highlights.delete('quoted')
  }

  byId('chip').hidden = draft.quote === ''
  byId('quoted').textContent = draft.quote
  byId('place').textContent = draft.name ?? ''
  if (isHere && !range) byId('place').append(' · ', element('span', 'stale', 'this text has changed'))
  const target = draft.findingId === undefined ? 'Comment on this text' : 'Reply to this finding'
  byId('label').textContent = draft.quote === '' ? 'Reply to Claude' : target
  if (byId('comment').value !== draft.text) byId('comment').value = draft.text
  byId('send').disabled = isSending || draft.text.trim() === ''
}

function setQuote({ quote, line, endLine, findingId, name: file = name }) {
  draft = { ...draft, name: quote === '' ? undefined : file, quote, line, endLine, findingId }
  byId('comment-on').hidden = true
  if (quote !== '') setCollapsed(false)
  drawDraft()
  save()
  byId('comment').focus({ preventScroll: true })
}

function selectedRange() {
  const selection = getSelection()
  if (selection.isCollapsed || selection.rangeCount === 0 || selection.toString().trim() === '') return undefined
  const range = selection.getRangeAt(0)
  const { commonAncestorContainer: around } = range
  if (!story.contains(around)) return undefined
  // A card is not the story's text. One the selection only touches, as a triple click does, is let be.
  const isInCard = (around.nodeType === Node.TEXT_NODE ? around.parentElement : around).closest('.finding, .finding-item') !== null
  const holdsCard = [...range.cloneContents().querySelectorAll('.finding')].some(card => card.textContent.trim() !== '')
  return isInCard || holdsCard ? undefined : range
}

function offerComment() {
  const range = selectedRange()
  const button = byId('comment-on')
  button.hidden = range === undefined
  if (range === undefined) return
  const rects = [...range.getClientRects()].filter(rect => rect.width > 0)
  const last = rects.at(-1) ?? range.getBoundingClientRect()
  button.style.left = `${Math.max(8, Math.min(last.right + scrollX - 40, innerWidth - button.offsetWidth - 8))}px`
  button.style.top = `${Math.max(last.bottom, byId('top').getBoundingClientRect().bottom) + scrollY + 6}px`
}

document.addEventListener('selectionchange', () => {
  if (selectedRange() === undefined) byId('comment-on').hidden = true
})
document.addEventListener('mouseup', event => {
  if (event.target !== byId('comment-on')) setTimeout(offerComment)
})
document.addEventListener('keyup', event => {
  if (event.shiftKey || event.key === 'Shift') offerComment()
})
// Pressing the button must not clear the selection it is about.
byId('comment-on').addEventListener('mousedown', event => event.preventDefault())
byId('comment-on').addEventListener('click', () => {
  const range = selectedRange()
  if (range === undefined) return
  const quote = getSelection().toString().trim().replace(/\n{2,}/g, '\n')
  const place = placeOf(range)
  getSelection().removeAllRanges()
  setQuote({ quote, ...place })
})

byId('unquote').addEventListener('click', () => setQuote({ quote: '' }))
byId('comment').addEventListener('input', event => {
  draft.text = event.target.value
  byId('send').disabled = isSending || draft.text.trim() === ''
  save()
})
byId('comment').addEventListener('keydown', event => {
  if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) {
    event.preventDefault()
    byId('composer').requestSubmit()
  }
  if (event.key === 'Escape' && !event.isComposing) {
    if (draft.quote !== '') setQuote({ quote: '' })
    byId('comment').blur()
  }
})
byId('keys').textContent = `${/Mac|iP/.test(navigator.platform) ? '⌘' : 'Ctrl+'}Enter to send`

byId('composer').addEventListener('submit', async event => {
  event.preventDefault()
  if (isSending || draft.text.trim() === '') return
  const sent = { ...draft }
  isSending = true
  drawDraft()

  try {
    await call('/comment', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: sent.name ?? name, quote: sent.quote, line: sent.quote ? sent.line : undefined, endLine: sent.endLine, comment: sent.text, findingId: sent.findingId }),
    })
    // Words typed while it was on its way stay.
    const text = draft.text === sent.text ? '' : draft.text
    draft = draft.quote === sent.quote ? { text, quote: '' } : { ...draft, text }
    byId('problem').hidden = true
  } catch (error) {
    byId('problem').textContent = `Not sent. ${error instanceof TypeError ? 'Run /open-story again in Claude, then send.' : error.message}`
    byId('problem').hidden = false
  } finally {
    isSending = false
    drawDraft()
    save()
  }
})

// ---- The conversation ----

const TITLES = { reader: 'You', claude: 'Claude', terminal: 'Typed in the terminal', note: 'Session' }

// Moves only the conversation: scrollIntoView would move the story too.
function showMessage(message) {
  const list = byId('messages')
  list.scrollTop += message.getBoundingClientRect().top - list.getBoundingClientRect().top - 16
}

function drawMessage(message) {
  const list = byId('messages')
  const wasAtEnd = isAtEnd(list)
  const known = list.querySelector(`[data-id="${CSS.escape(message.id)}"]`)
  const drawn = element('section', `message ${message.from}`)

  drawn.dataset.id = message.id
  drawn.classList.toggle('is-queued', message.state === 'queued')
  drawn.append(element('h2', '', TITLES[message.from] + ({ queued: ' · queued', unsent: ' · not sent' }[message.state] ?? '')))
  if (message.quote) drawn.append(element('p', 'quoted', message.quote))
  if (message.html === undefined) {
    drawn.append(element('div', 'plain', message.text))
  } else {
    const body = element('div', 'prose')
    body.innerHTML = message.html
    drawn.append(body)
  }

  if (known) known.replaceWith(drawn)
  else byId('progress').before(drawn)
  byId('empty').hidden = true
  // A reply is read from its start, so a long one is not scrolled past.
  if (!known && wasAtEnd) {
    if (message.from === 'claude') showMessage(drawn)
    else list.scrollTop = list.scrollHeight
  }
}

// Written only when it changes, so a screen reader does not repeat it for every tool.
function drawStatus(state, hint = '') {
  if (byId('state').textContent !== state) byId('state').textContent = state
  if (byId('hint').textContent !== hint) byId('hint').textContent = hint
}

let status = {}
let isConnected = false

function drawElapsed() {
  const seconds = Math.max(0, Math.round((Date.now() - status.since) / 1000))
  const minutes = Math.floor(seconds / 60)

  byId('elapsed').textContent = minutes > 0 ? `${minutes}m ${String(seconds % 60).padStart(2, '0')}s` : `${seconds}s`
}

function describeProgress({ isWorking, isWaiting, isStarting, activity }) {
  if (!isConnected) return ''
  if (isStarting) return isStarting === 'analyze' ? 'Starting the analysis' : 'Starting the review'
  if (isWorking) return isWaiting ? 'Waiting for you in the terminal' : activity || 'Thinking'

  return byId('messages').querySelector('.is-queued') ? 'Sending to Claude' : ''
}

// The line under the last message, near where the reader pressed Send, saying what goes on.
function drawProgress() {
  const list = byId('messages')
  const wasAtEnd = isAtEnd(list)
  const text = describeProgress(status)
  const isWorking = isConnected && status.isWorking === true
  const isWaiting = isWorking && status.isWaiting === true

  byId('progress').hidden = text === ''
  byId('progress').classList.toggle('is-waiting', isWaiting)
  document.body.classList.toggle('is-paused', !isConnected || isWaiting)
  byId('activity').textContent = text
  byId('activity').title = text
  byId('elapsed').hidden = !isWorking || isWaiting || status.since === undefined
  if (!byId('elapsed').hidden) drawElapsed()
  byId('status').classList.toggle('is-working', isWorking)
  byId('status').classList.toggle('is-waiting', isWaiting)

  if (isWaiting) drawStatus('Claude needs you', 'Answer in the terminal.')
  else if (isConnected) drawStatus(isWorking ? 'Claude is working' : 'Claude is ready')
  if (text !== '' && wasAtEnd) list.scrollTop = list.scrollHeight
  drawReview()
}

setInterval(() => {
  if (!byId('elapsed').hidden) drawElapsed()
}, 1000)

const events = new EventSource(`/events?token=${encodeURIComponent(token)}`)
events.addEventListener('snapshot', event => {
  const { messages, findings: held = [], ...rest } = JSON.parse(event.data)
  status = rest
  findings = held
  isConnected = true
  byId('messages').querySelectorAll('.message').forEach(message => message.remove())
  byId('empty').hidden = false
  messages.forEach(drawMessage)
  unread = unread.filter(id => messages.some(message => message.id === id))
  drawPanel()
  drawProgress()
  // Drawing the messages moved the list.
  restoreMessages()
  if (story.hasChildNodes()) showStory()
})
events.addEventListener('message', event => {
  if (!event.data) return
  const message = JSON.parse(event.data)
  drawMessage(message)
  drawProgress()
  // The reader's own comment shows wherever they had scrolled to.
  if (message.state === 'queued') byId('messages').scrollTop = byId('messages').scrollHeight
  if (isCollapsed && (message.from === 'claude' || message.from === 'note')) {
    unread = [...unread, message.id]
    drawPanel()
  }
  // A list can grow without scrolling, and no longer be at its end.
  markMessages()
  save()
})
events.addEventListener('status', event => {
  status = JSON.parse(event.data)
  drawProgress()
  markMessages()
  save()
})
events.addEventListener('findings', event => {
  // At the top, the summary of what has just been found is what to see.
  const mark = scrollY === 0 ? undefined : markScroll()
  const hadUnresolved = hasUnresolved()
  findings = JSON.parse(event.data)
  if (hadUnresolved && !hasUnresolved()) chosenStep = 'analyze'
  drawFindings()
  restoreScroll(mark)
  drawDraft()
  save()
})
events.addEventListener('story', () => showStory())
events.addEventListener('error', () => {
  isConnected = false
  drawProgress()
  drawStatus('Disconnected', 'Run /open-story again in Claude.')
})

let scrollTimer
addEventListener('scroll', () => {
  clearTimeout(scrollTimer)
  scrollTimer = setTimeout(() => {
    scrollMark = markScroll()
    save()
  }, 150)
})
history.scrollRestoration = 'manual'
drawPanel()
drawDraft()
showStory(name, scrollMark)
