import { describe, expect, test } from 'claude-code/testing'

import { formatPrompt, formatUnsent, parseServerMessage, parseStoryArgument, relativePath, takeLines } from './message'

const COMMENT = { id: 'c1', path: '/repo/docs/profile-story.md', line: 14, quote: 'maximum length of 100', comment: 'should be 50' }

describe('takeLines', () => {
  test('keeps an unfinished line until the rest of it arrives', () => {
    const first = takeLines('', '{"a":1}\n{"b"')
    expect(first).toEqual({ lines: ['{"a":1}'], rest: '{"b"' })
    expect(takeLines(first.rest, ':2}\n')).toEqual({ lines: ['{"b":2}'], rest: '' })
  })
})

describe('parseServerMessage', () => {
  test('reads a ready message and a comment', () => {
    expect(parseServerMessage('{"type":"ready","url":"http://127.0.0.1:1/","port":1,"token":"t"}')).toEqual({
      type: 'ready',
      ready: { url: 'http://127.0.0.1:1/', port: 1, token: 't' },
    })
    expect(parseServerMessage(JSON.stringify({ type: 'comment', ...COMMENT }))).toEqual({ type: 'comment', comment: COMMENT })
  })

  test('reads a review, an accepted and a skipped finding, and a reply to one', () => {
    for (const message of [
      { type: 'review', id: 'r1', paths: ['/repo/a.md'] },
      { type: 'analyze', id: 'r2', paths: ['/repo/a.md'] },
      { type: 'accept', id: 'm1', findingId: '2' },
      { type: 'skip', findingId: '2', isUndone: false },
      { type: 'skip', findingId: '2', isUndone: true },
    ]) {
      expect(parseServerMessage(JSON.stringify(message))).toEqual(message as never)
    }
    const reply = { ...COMMENT, findingId: '2' }
    expect(parseServerMessage(JSON.stringify({ type: 'comment', ...reply }))).toEqual({ type: 'comment', comment: reply })
  })

  test('passes over anything else', () => {
    for (const line of ['{"type":"review","id":"r","paths":[1]}', '{"type":"accept","id":"m"}', '{"type":"skip"}', 'not json', 'null', '[]', '{"type":"comment"}', '{"type":"ready"}', '{"type":"other"}']) {
      expect(parseServerMessage(line)).toBe(undefined)
    }
  })
})

describe('formatPrompt', () => {
  test('names the place, quotes the text and ends with the comment', () => {
    expect(formatPrompt('/repo', COMMENT)).toBe('docs/profile-story.md:14\n> maximum length of 100\n\nshould be 50')
  })

  test('quotes every line of a longer selection', () => {
    expect(formatPrompt('/repo', { ...COMMENT, quote: 'one\n\ntwo\n' })).toBe(
      'docs/profile-story.md:14\n> one\n>\n> two\n\nshould be 50',
    )
  })

  test('sends a reply without a quote as typed', () => {
    expect(formatPrompt('/repo', { ...COMMENT, quote: '', comment: ' yes, apply it ' })).toBe('yes, apply it')
  })

  test('names the finding a reply is about', () => {
    const reply = { ...COMMENT, line: undefined, quote: 'Duplicates a validator.', comment: 'which one?', findingId: '2' }
    expect(formatPrompt('/repo', reply)).toBe('On finding 2 in docs/profile-story.md\n> Duplicates a validator.\n\nwhich one?')
  })

  test('leaves the line out when it is unknown', () => {
    expect(formatPrompt('/repo', { ...COMMENT, line: undefined })).toContain('docs/profile-story.md\n>')
  })
})

test('relativePath keeps a path outside the root whole', () => {
  expect(relativePath('/repo', '/repository/a.md')).toBe('/repository/a.md')
  expect(relativePath('/repo/', '/repo/a.md')).toBe('a.md')
})

test('parseStoryArgument takes a mention, a quoted path and escaped spaces', () => {
  expect(parseStoryArgument(' @docs/a-story.md ')).toBe('docs/a-story.md')
  expect(parseStoryArgument('"my docs/a.md"')).toBe('my docs/a.md')
  expect(parseStoryArgument('my\\ docs/a.md')).toBe('my docs/a.md')
})

test('formatUnsent gives the reason and the way out', () => {
  expect(formatUnsent('a Stop stands.')).toContain('this: a Stop stands. If you interrupted Claude, send any message in the terminal')
  expect(formatUnsent('')).toContain('did not take this. If')
})
