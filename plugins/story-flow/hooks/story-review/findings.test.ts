import { describe, expect, test } from 'claude-code/testing'

import {
  formatAccept,
  formatAnalyzePrompt,
  formatReviewPrompt,
  formatSkips,
  moveFinding,
  parseFindings,
  replaceFindings,
  settleApplying,
  skippedIds,
} from './findings'
import type { ReviewFinding } from './findings'

const FINDING = {
  id: '1',
  file: 'a-story.md',
  priority: 'medium' as const,
  title: 'Task 2 duplicates validateName.',
  detail: 'It already takes a maximum length.',
  proposal: 'Reuse validateName with a max of 100.',
}
const held = (id: string, state: ReviewFinding['state']): ReviewFinding => ({ ...FINDING, id, state })
const states = (findings: ReviewFinding[]) => findings.map(({ id, state }) => `${id} ${state}`)

describe('parseFindings', () => {
  test('trims the text, keeps the file name alone and drops what is empty', () => {
    const given = { ...FINDING, file: 'docs/a-story.md', title: ' Task 2 duplicates `validateName`. ', quote: ' ', isMarker: false, other: 1 }
    expect(parseFindings([given])).toEqual([FINDING])
    expect(parseFindings([{ ...FINDING, quote: '[Risk: x]', isMarker: true }])).toEqual([
      { ...FINDING, quote: '[Risk: x]', isMarker: true },
    ])
    expect(parseFindings([])).toEqual([])
    const rated = ['High', 'medium', ' LOW '].map((priority, index) => ({ ...FINDING, id: String(index), priority }))
    expect(parseFindings(rated)).toMatchObject([{ priority: 'high' }, { priority: 'medium' }, { priority: 'low' }])
  })

  test('says what is wrong', () => {
    expect(parseFindings(undefined)).toBe('Give the findings as a list.')
    expect(parseFindings([FINDING, { ...FINDING, id: '2', title: '', proposal: 7 }])).toBe('Finding 2 has no title, proposal.')
    expect(parseFindings([{ ...FINDING, priority: undefined }])).toBe('Finding 1 has no priority.')
    expect(parseFindings([{ ...FINDING, priority: 'urgent' }])).toBe('Finding 1 has the priority "urgent". Use high, medium, low.')
    expect(parseFindings([null])).toContain('Finding 1 has no id')
    expect(parseFindings([FINDING, FINDING])).toBe('Two findings have the id 1.')
  })
})

describe('replaceFindings', () => {
  test('keeps what was skipped or is waiting, and drops what was open', () => {
    const current = [held('1', 'open'), held('2', 'skipped'), held('3', 'queued'), held('4', 'applying'), held('5', 'applying')]
    const incoming = ['2', '3', '4', '6'].map(id => ({ ...FINDING, id, title: 'New' }))
    const next = replaceFindings(current, incoming)

    expect(states(next)).toEqual(['2 skipped', '3 queued', '4 open', '6 open', '5 applying'])
    expect(next.map(one => one.title === 'New')).toEqual([false, true, true, true, false])
  })
})

test('moveFinding moves only from the state it names', () => {
  const findings = [held('1', 'open'), held('2', 'queued')]
  expect(states(moveFinding(findings, '1', 'open', 'skipped'))).toEqual(['1 skipped', '2 queued'])
  expect(states(moveFinding(findings, '2', 'open', 'skipped'))).toEqual(['1 open', '2 queued'])
})

test('settleApplying closes what was applied, or opens it again', () => {
  const findings = [held('1', 'applying'), held('2', 'queued')]
  expect(states(settleApplying(findings, true))).toEqual(['2 queued'])
  expect(states(settleApplying(findings, false))).toEqual(['1 open', '2 queued'])
})

test('formatReviewPrompt names every slice, the command and the tool', () => {
  const prompt = formatReviewPrompt('/repo', ['/repo/docs/a-1-x-story.md', '/repo/docs/a-2-y-story.md'])
  expect(prompt).toContain('slices of one story together:\n- docs/a-1-x-story.md\n- docs/a-2-y-story.md\n')
  expect(prompt).toContain('`story-flow:review-story`')
  expect(prompt).toContain('`@docs/a-1-x-story.md`')
  expect(prompt).toContain('`mcp__story-flow__show_findings`')
  expect(prompt).toContain('never with AskUserQuestion')
  expect(formatReviewPrompt('/repo', ['/repo/a.md'])).toContain('Review this story:\n- a.md\n')
})

test('formatAnalyzePrompt runs the command once for each slice', () => {
  const prompt = formatAnalyzePrompt('/repo', ['/repo/docs/a-1-x-story.md', '/repo/docs/a-2-y-story.md'])
  expect(prompt).toContain('slices of one story:\n- docs/a-1-x-story.md\n- docs/a-2-y-story.md\n')
  expect(prompt).toContain('`story-flow:analyze-tasks` command through the Skill tool once for each slice')
  expect(prompt).toContain('never with AskUserQuestion')
  expect(formatAnalyzePrompt('/repo', ['/repo/a.md'])).toContain('giving it `@a.md`.')
})

test('formatAccept carries the proposal', () => {
  expect(formatAccept({ ...FINDING, proposal: 'One.\n\nTwo.' })).toBe(
    'I accept finding 1 in a-story.md: Task 2 duplicates validateName.\n\nApply its proposal:\n> One.\n>\n> Two.',
  )
})

test('formatSkips tells of each change to the skipped findings once', () => {
  const findings = [held('1', 'open'), held('2', 'skipped'), held('3', 'skipped')]
  const all = formatSkips(findings, [])
  expect(all).toContain('I skipped these findings')
  expect(all).toContain('- Finding 2 in a-story.md: Task 2 duplicates validateName.\n- Finding 3 in')
  expect(all).not.toContain('Finding 1')
  expect(all).not.toContain('took back')
  expect(formatSkips(findings, skippedIds(findings))).toBe(undefined)

  const undone = formatSkips(findings, ['1', '2', '3'])
  expect(undone).toContain('I took back skipping these findings')
  expect(undone).toContain('- Finding 1 in')
  expect(undone).not.toContain('Finding 2')
  // Gone from the page, or skipped and undone before Claude heard of it.
  expect(formatSkips([held('1', 'open')], ['9'])).toBe(undefined)
  expect(formatSkips([held('1', 'open')], [])).toBe(undefined)
})
