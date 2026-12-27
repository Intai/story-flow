import { relativePath } from './message'

const PRIORITIES = ['high', 'medium', 'low'] as const

export type Priority = (typeof PRIORITIES)[number]
export type Finding = {
  id: string
  file: string
  priority: Priority
  title: string
  detail: string
  proposal: string
  quote?: string
  isMarker?: boolean
}
export type FindingState = 'open' | 'queued' | 'applying' | 'skipped'
export type ReviewFinding = Finding & { state: FindingState }

export const SHOW_FINDINGS_TOOL = 'mcp__story-flow__show_findings'

const REQUIRED = ['id', 'file', 'priority', 'title', 'detail', 'proposal'] as const

const TEXT = { type: 'string' }

export const FINDINGS_SCHEMA = {
  type: 'object',
  properties: {
    findings: {
      type: 'array',
      description: 'Every finding still open, most consequential first. It replaces the ones shown before.',
      items: {
        type: 'object',
        properties: {
          id: { ...TEXT, description: 'Short and unique, such as "1". A finding shown again keeps its id.' },
          file: { ...TEXT, description: 'File name of the story, or of the slice, the finding is about' },
          priority: {
            ...TEXT,
            enum: [...PRIORITIES],
            description:
              'What skipping the finding would lead to. high: the wrong thing gets built, or a task cannot be done. medium: it works, but with a gap, rework or duplicated code. low: only wording or tidiness.',
          },
          title: { ...TEXT, description: 'The finding in one short sentence of plain text' },
          detail: { ...TEXT, description: 'What the review found, in a sentence or two, without repeating the quoted text' },
          proposal: {
            ...TEXT,
            description:
              'The change to make to the story, or the proposed answer to a marker. A markdown list with one bullet per change when there are several.',
          },
          quote: {
            ...TEXT,
            description: 'The story text the finding is about, copied from one line. Left out when it is about something missing.',
          },
          isMarker: {
            type: 'boolean',
            description: 'True when the finding answers a [Discuss: …] or [Risk: …] marker, which quote then holds',
          },
        },
        required: [...REQUIRED],
      },
    },
  },
  required: ['findings'],
}

function textOf(value: unknown): string {
  return typeof value === 'string' ? value.trim() : ''
}

function parseFinding(value: unknown, index: number): Finding | string {
  const record = (typeof value === 'object' && value !== null ? value : {}) as Record<string, unknown>
  const missing = REQUIRED.filter(name => textOf(record[name]) === '')

  if (missing.length > 0) return `Finding ${index + 1} has no ${missing.join(', ')}.`

  const priority = PRIORITIES.find(one => one === textOf(record.priority).toLowerCase())

  if (priority === undefined) return `Finding ${index + 1} has the priority "${textOf(record.priority)}". Use ${PRIORITIES.join(', ')}.`

  const quote = textOf(record.quote)

  return {
    id: textOf(record.id),
    file: textOf(record.file).split(/[\\/]/).at(-1) ?? '',
    priority,
    // Shown as text, in the outline too, where markdown would stay as typed.
    title: textOf(record.title).replaceAll('`', ''),
    detail: textOf(record.detail),
    proposal: textOf(record.proposal),
    ...(quote === '' ? {} : { quote }),
    ...(record.isMarker === true ? { isMarker: true } : {}),
  }
}

// The findings a tool call holds, or what is wrong with them for Claude to put right.
export function parseFindings(value: unknown): Finding[] | string {
  if (!Array.isArray(value)) return 'Give the findings as a list.'

  const parsed = value.map(parseFinding)
  const problem = parsed.find(one => typeof one === 'string')

  if (typeof problem === 'string') return problem

  const findings = parsed.filter(one => typeof one !== 'string')
  const repeated = findings.find((one, index) => findings.findIndex(other => other.id === one.id) !== index)

  return repeated === undefined ? findings : `Two findings have the id ${repeated.id}.`
}

// A skipped finding stays skipped, and one waiting for its turn keeps waiting. One being applied
// that Claude shows again was updated instead, so it is open once more.
export function replaceFindings(current: ReviewFinding[], incoming: Finding[]): ReviewFinding[] {
  const kept = current.filter(one => one.state !== 'open')
  const shown = incoming.map(finding => {
    const known = kept.find(one => one.id === finding.id)

    if (known?.state === 'skipped') return known

    return { ...finding, state: known?.state === 'queued' ? ('queued' as const) : ('open' as const) }
  })

  return [...shown, ...kept.filter(one => !incoming.some(finding => finding.id === one.id))]
}

export function moveFinding(findings: ReviewFinding[], id: string, from: FindingState, to: FindingState): ReviewFinding[] {
  return findings.map(one => (one.id === id && one.state === from ? { ...one, state: to } : one))
}

// What the end of a turn leaves: a finding it applied is done with, and one it did not is open again.
export function settleApplying(findings: ReviewFinding[], isApplied: boolean): ReviewFinding[] {
  return isApplied
    ? findings.filter(one => one.state !== 'applying')
    : findings.map(one => (one.state === 'applying' ? { ...one, state: 'open' as const } : one))
}

const NO_DIALOG =
  "ask me anything in a message that ends your turn, never with AskUserQuestion: I can't answer a dialog from there."

function listPaths(root: string, paths: string[]): string {
  return paths.map(path => `- ${relativePath(root, path)}`).join('\n')
}

export function formatReviewPrompt(root: string, paths: string[]): string {
  const [first = ''] = paths

  return `${paths.length > 1 ? 'Review these slices of one story together' : 'Review this story'}:
${listPaths(root, paths)}

Run the \`story-flow:review-story\` command through the Skill tool, giving it \`@${relativePath(root, first)}\` and the ticket IDs on the story's \`Tickets:\` line. If it has no such line, first ask me for the ticket IDs, or whether to review without one.

I am reading in the browser, so show the findings as cards with the \`${SHOW_FINDINGS_TOOL}\` tool, and ${NO_DIALOG}`
}

// The command takes one story and stops after it, so it runs once for each slice.
export function formatAnalyzePrompt(root: string, paths: string[]): string {
  const [first = ''] = paths
  const command = 'Run the `story-flow:analyze-tasks` command through the Skill tool'

  return `${paths.length > 1 ? 'Analyze the tasks of each of these slices of one story' : 'Analyze the tasks of this story'}:
${listPaths(root, paths)}

${
  paths.length > 1
    ? `${command} once for each slice, one after another, giving it that slice alone as \`@path\`. Go on to the next slice when one is done, and end your turn only after the last.`
    : `${command}, giving it \`@${relativePath(root, first)}\`.`
}

I am reading in the browser, so ${NO_DIALOG}`
}

function quoteLines(text: string): string {
  return text
    .split('\n')
    .map(line => `> ${line}`.trimEnd())
    .join('\n')
}

export function formatAccept({ id, file, title, proposal }: Finding): string {
  return `I accept finding ${id} in ${file}: ${title}\n\nApply its proposal:\n${quoteLines(proposal)}`
}

export function skippedIds(findings: ReviewFinding[]): string[] {
  return findings.filter(one => one.state === 'skipped').map(one => one.id)
}

// What changed about the skipped findings since Claude was told that those in `told` are, if anything.
export function formatSkips(findings: ReviewFinding[], told: string[]): string | undefined {
  const skipped = findings.filter(one => one.state === 'skipped' && !told.includes(one.id))
  const undone = findings.filter(one => one.state !== 'skipped' && told.includes(one.id))
  const list = (some: ReviewFinding[]) => some.map(({ id, file, title }) => `- Finding ${id} in ${file}: ${title}`).join('\n')

  const parts = [
    skipped.length > 0 &&
      `I skipped these findings on the story page. They are settled: leave the story as it is for them, and don't raise them again.\n${list(skipped)}`,
    undone.length > 0 && `I took back skipping these findings, so they are no longer settled.\n${list(undone)}`,
  ].filter(part => part !== false)

  return parts.length > 0 ? parts.join('\n\n') : undefined
}
