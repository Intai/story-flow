export type ReviewComment = { id: string; path: string; line?: number; quote: string; comment: string }
export type ReviewReady = { url: string; port: number; token: string }
export type ServerMessage =
  | { type: 'ready'; ready: ReviewReady }
  | { type: 'comment'; comment: ReviewComment }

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

  const { type, url, port, token, id, path, line: lineNumber, quote, comment } = value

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
      comment: { id, path, line: typeof lineNumber === 'number' ? lineNumber : undefined, quote, comment },
    }
  }

  return undefined
}

export function relativePath(root: string, path: string): string {
  const folder = root.endsWith('/') ? root : `${root}/`

  return path.startsWith(folder) ? path.slice(folder.length) : path
}

// A comment on no text is a reply to what Claude last said, so it goes as typed.
export function formatPrompt(root: string, { path, line, quote, comment }: ReviewComment): string {
  if (quote.trim() === '') return comment.trim()

  const place = relativePath(root, path) + (line === undefined ? '' : `:${line}`)
  const quoted = quote
    .trim()
    .split('\n')
    .map(text => `> ${text}`.trimEnd())
    .join('\n')

  return `${place}\n${quoted}\n\n${comment.trim()}`
}

// The story a command names: an @-mention, a path with escaped spaces, or a quoted one.
export function parseStoryArgument(args: string): string {
  return args
    .trim()
    .replace(/^@/, '')
    .replace(/^(["'])(.*)\1$/, '$2')
    .replace(/\\ /g, ' ')
}
