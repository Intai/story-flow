export type ReviewComment = { id: string; path: string; line?: number; quote: string; comment: string; findingId?: string }
export type ReviewReady = { url: string; port: number; token: string }
// What the page can start in a new conversation.
export type RunKind = 'review' | 'analyze'
export type ServerMessage =
  | { type: 'ready'; ready: ReviewReady }
  | { type: 'comment'; comment: ReviewComment }
  | { type: RunKind; id: string; paths: string[] }
  | { type: 'accept'; id: string; findingId: string }
  | { type: 'skip'; findingId: string; isUndone: boolean }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

function parseJson(line: string): unknown {
  try {
    return JSON.parse(line)
  } catch {
    return undefined
  }
}

// A child's output arrives in pieces that end anywhere: whole lines are taken, the rest waits.
export function takeLines(waiting: string, piece: string): { lines: string[]; rest: string } {
  const parts = (waiting + piece).split('\n')

  return { lines: parts.slice(0, -1).filter(line => line !== ''), rest: parts.at(-1) ?? '' }
}

export function parseServerMessage(line: string): ServerMessage | undefined {
  const value = parseJson(line)

  if (!isRecord(value)) return undefined

  const { type, url, port, token, id, path, line: lineNumber, quote, comment, findingId, paths, isUndone } = value

  if (type === 'ready' && typeof url === 'string' && typeof port === 'number' && typeof token === 'string') {
    return { type, ready: { url, port, token } }
  }

  if (
    type === 'comment' &&
    typeof id === 'string' &&
    typeof path === 'string' &&
    typeof quote === 'string' &&
    typeof comment === 'string'
  ) {
    return {
      type,
      comment: {
        id,
        path,
        line: typeof lineNumber === 'number' ? lineNumber : undefined,
        quote,
        comment,
        ...(typeof findingId === 'string' ? { findingId } : {}),
      },
    }
  }

  if (
    (type === 'review' || type === 'analyze') &&
    typeof id === 'string' &&
    Array.isArray(paths) &&
    paths.every(one => typeof one === 'string')
  ) {
    return { type, id, paths }
  }

  if (type === 'accept' && typeof id === 'string' && typeof findingId === 'string') return { type, id, findingId }
  if (type === 'skip' && typeof findingId === 'string') return { type, findingId, isUndone: isUndone === true }

  return undefined
}

export function relativePath(root: string, path: string): string {
  const folder = root.endsWith('/') ? root : `${root}/`

  return path.startsWith(folder) ? path.slice(folder.length) : path
}

// A comment on no text is a reply to what Claude last said, so it goes as typed.
export function formatPrompt(root: string, { path, line, quote, comment, findingId }: ReviewComment): string {
  if (quote.trim() === '') return comment.trim()

  const lineSuffix = line === undefined ? '' : `:${line}`
  const place = (findingId === undefined ? '' : `On finding ${findingId} in `) + relativePath(root, path) + lineSuffix
  const quoted = quote
    .trim()
    .split('\n')
    .map(text => `> ${text}`.trimEnd())
    .join('\n')

  return `${place}\n${quoted}\n\n${comment.trim()}`
}

// Why a prompt from the page did not reach Claude. After an interrupt, Claude Code takes none from a
// plugin until the reader sends one of their own.
export function formatUnsent(reason: string): string {
  const cause = reason.trim().replace(/\.$/, '')

  return `Claude Code did not take this${cause === '' ? '' : `: ${cause}`}. If you interrupted Claude, send any message in the terminal, then try again.`
}

// The story a command names: an @-mention, a path with escaped spaces, or a quoted one.
export function parseStoryArgument(args: string): string {
  return args
    .trim()
    .replace(/^@/, '')
    .replace(/^(["'])(.*)\1$/, '$2')
    .replace(/\\ /g, ' ')
}
