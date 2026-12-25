import { describe, expect, test } from 'claude-code/testing'

import { formatPrompt, parseServerMessage, parseStoryArgument, relativePath, takeLines } from './message'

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

  test('passes over anything else', () => {
    for (const line of ['not json', 'null', '[]', '{"type":"comment"}', '{"type":"ready"}', '{"type":"other"}']) {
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
