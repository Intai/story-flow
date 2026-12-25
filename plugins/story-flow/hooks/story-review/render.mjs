import { Marked } from './vendor/marked.esm.js'

const MARKER = /\[(Risk|Discuss):/
const TASKS_HEADING = /^tasks$/i
const SAFE_LINK = /^(https?:|mailto:)/i
// A file a task names. It is taken before emphasis is, which would eat the underscores of `__tests__`.
const FILE_MENTION = /^@[\w.~-]*[/.][\w./~*[\]()-]*[\w/*\])]/
const AGENT_LEAD = /^(\s*Use\s+)([\w:-]+)(\s+subagent\s+to\b)/i

function escapeHtml(text) {
  return text
    .replace(/&(?!(?:#\d{1,7}|#x[\da-f]{1,6}|\w{1,31});)/gi, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

function escapeCode(text) {
  return escapeHtml(text.replace(/&/g, '&amp;'))
}

function countLines(text) {
  return text.split('\n').length - 1
}

// Gives every block the source lines it came from, by counting the line breaks before it.
function placeTokens(tokens, firstLine) {
  let line = firstLine

  for (const token of tokens) {
    const leading = /^(?:[ \t]*\n)*/.exec(token.raw)?.[0] ?? ''
    token.line = line + countLines(leading)
    token.endLine = Math.max(token.line, line + countLines(token.raw.trimEnd()))

    if (token.type === 'list') placeTokens(token.items, line)
    if (token.type === 'list_item' || token.type === 'blockquote') placeTokens(token.tokens, line)

    line += countLines(token.raw)
  }
}

function markTasks(tokens) {
  let isInTasks = false
  let count = 0

  for (const token of tokens) {
    if (token.type === 'heading' && token.depth <= 2) isInTasks = TASKS_HEADING.test(token.text.trim())

    if (isInTasks && token.type === 'list') {
      token.items.forEach((item, index) => {
        item.taskNumber = token.ordered ? Number(token.start) + index : count + 1
        count = item.taskNumber
      })
    }
  }
}

// The text of a block itself, without the lists nested in it, which carry markers of their own.
function ownText(token) {
  return token.type === 'list_item'
    ? token.tokens.filter(child => child.type !== 'list').map(child => child.raw).join('\n')
    : token.raw
}

function blockAttributes(token, classes = []) {
  const marker = token.isInItem ? undefined : MARKER.exec(ownText(token))?.[1]?.toLowerCase()
  const names = [...classes, ...(marker ? ['callout', `callout-${marker}`] : [])]
  const place = token.line === undefined ? '' : ` data-line="${token.line}" data-end-line="${token.endLine}"`

  return (
    place +
    (names.length > 0 ? ` class="${names.join(' ')}"` : '') +
    (marker ? ` data-marker="${marker}"` : '')
  )
}

const marked = new Marked({
  gfm: true,
  extensions: [
    {
      name: 'fileMention',
      level: 'inline',
      start: src => {
        const index = src.search(/(?<![\w@])@[\w.~-]*[/.]/)
        return index === -1 ? undefined : index
      },
      tokenizer(src) {
        const raw = FILE_MENTION.exec(src)?.[0]
        return raw === undefined ? undefined : { type: 'fileMention', raw, text: raw }
      },
      renderer: ({ text }) => `<code class="path">${escapeHtml(text).replace(/\//g, '/<wbr>')}</code>`,
    },
  ],
  renderer: {
    // A story is data: HTML written in it shows as text and never becomes part of the page.
    html: ({ text }) => escapeCode(text),
    text(token) {
      return token.tokens ? this.parser.parseInline(token.tokens) : escapeHtml(token.text)
    },
    codespan: ({ text }) => `<code>${escapeCode(text)}</code>`,
    code(token) {
      return `<pre${blockAttributes({ ...token, raw: '' })}><code>${escapeCode(token.text)}</code></pre>`
    },
    link({ href, tokens }) {
      const label = this.parser.parseInline(tokens)

      return SAFE_LINK.test(href)
        ? `<a href="${escapeHtml(href)}" title="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : label
    },
    // Loading an image would tell its host that the story was read, so it is offered as a link.
    image({ href, text }) {
      const label = `Image: ${escapeHtml(text || href)}`

      return SAFE_LINK.test(href)
        ? `<a href="${escapeHtml(href)}" target="_blank" rel="noopener noreferrer">${label}</a>`
        : label
    },
    heading(token) {
      return `<h${token.depth}${blockAttributes(token)}>${this.parser.parseInline(token.tokens)}</h${token.depth}>`
    },
    paragraph(token) {
      return `<p${blockAttributes(token)}>${this.parser.parseInline(token.tokens)}</p>`
    },
    blockquote(token) {
      return `<blockquote${blockAttributes({ ...token, raw: '' })}>${this.parser.parse(token.tokens)}</blockquote>`
    },
    table(token) {
      const row = (cells, tag) =>
        `<tr>${cells.map(cell => `<${tag}>${this.parser.parseInline(cell.tokens)}</${tag}>`).join('')}</tr>`

      return (
        `<div class="table"${blockAttributes({ ...token, raw: '' })}><table><thead>${row(token.header, 'th')}</thead>` +
        `<tbody>${token.rows.map(cells => row(cells, 'td')).join('')}</tbody></table></div>`
      )
    },
    list(token) {
      const tag = token.ordered ? 'ol' : 'ul'
      const start = token.ordered && token.start !== 1 ? ` start="${Number(token.start)}"` : ''

      return `<${tag}${start}>${token.items.map(item => this.listitem(item)).join('')}</${tag}>`
    },
    listitem(token) {
      const isTask = token.taskNumber !== undefined
      const number = isTask ? ` data-task="${token.taskNumber}"` : ''
      // Blank lines between items wrap their text in paragraphs. The item carries the marker for them.
      const inside = token.tokens.map(child => (child.type === 'paragraph' ? { ...child, isInItem: true } : child))
      const body = this.parser.parse(inside)
      const labelled = isTask
        ? body.replace(/^(<p[^>]*>)?([^<]*)/, (_, open = '', text) =>
            open + text.replace(AGENT_LEAD, '<span class="lead">$1</span><span class="agent">$2</span><span class="lead">$3</span>'),
          )
        : body

      return `<li${number}${blockAttributes(token, isTask ? ['task'] : [])}>${labelled}</li>`
    },
    checkbox: ({ checked }) => (checked ? '☑ ' : '☐ '),
  },
})

export function renderStory(markdown) {
  const tokens = marked.lexer(markdown.replace(/\r\n?/g, '\n'))
  placeTokens(tokens, 1)
  markTasks(tokens)

  return marked.parser(tokens)
}

export function renderReply(markdown) {
  return marked.parser(marked.lexer(markdown))
}

const words = text => text.replace(/[^\p{L}\p{N}]+/gu, ' ').trim().toLowerCase()

// The line a quote starts on. The page knows only the block it lies in, which may span many lines
// and has lost its markdown, so lines are compared by their words.
export function locateQuote(markdown, quote, line, endLine) {
  const lines = markdown.split(/\r\n?|\n/)
  const opening = words(quote.trim().split('\n')[0] ?? '')

  if (opening === '') return line

  for (let number = line; number <= Math.min(endLine, lines.length); number += 1) {
    const text = words(lines[number - 1] ?? '')
    const isWrapped = text !== '' && number < endLine && words(`${text} ${lines[number] ?? ''}`).includes(opening)

    if (text.includes(opening)) return number
    if (isWrapped && !words(lines[number] ?? '').includes(opening)) return number
  }

  return line
}
