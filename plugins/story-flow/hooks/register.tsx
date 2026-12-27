import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, ToolCallResult } from 'claude-code'

import type { StoryRun, StoryTaskStatus } from '../types'
import { candidatePaths } from './project-file/resolve'
import {
  isMultiScenarioRun,
  parseFeatureScenarios,
  parseRequestedIds,
  parseScenarioDispatch,
  parseScenarioDispatches,
  parseScenarioResult,
} from './scenario-run/parse'
import type { ScenarioResult } from './scenario-run/parse'
import {
  assignAgent,
  canResume,
  claimOwner,
  countResults,
  describeCounts,
  describeScenarioStatus,
  findByAgent,
  hasRunning,
  hasStarted,
  markRunning,
  recordResult,
  resumeRun,
  skipPending,
  startRun,
} from './scenario-run/run'
import type { FeatureRequest } from './scenario-run/run'
import {
  describeTask,
  parseStoryDispatches,
  parseTaskGroups,
  parseTaskNumber,
  parseTaskVerdict,
} from './story-pane/parse'
import type { TaskResult } from './story-pane/parse'
import { describeActivity, OPEN_STORY_TOOL } from './story-review/activity'
import {
  FINDINGS_SCHEMA,
  formatAccept,
  formatAnalyzePrompt,
  formatReviewPrompt,
  formatSkips,
  moveFinding,
  parseFindings,
  replaceFindings,
  settleApplying,
  SHOW_FINDINGS_TOOL,
  skippedIds,
} from './story-review/findings'
import type { ReviewFinding } from './story-review/findings'
import { formatPrompt, formatUnsent, parseServerMessage, parseStoryArgument, takeLines } from './story-review/message'
import type { ReviewComment, ReviewReady, RunKind } from './story-review/message'
import {
  assignTaskAgent,
  claimStoryOwner,
  countTasks,
  describeProgress,
  finishStory,
  findTaskByAgent,
  hasRunningTask,
  hasStartedTask,
  hasWaitingTask,
  isSliceOver,
  markTaskRunning,
  recordTaskResult,
  startStory,
  storyTitle,
} from './story-pane/run'

// The engine follows `$` only into functions declared in this file, so every function that calls
// `$` lives here; the parsing and run state of each feature are pure modules beside it.

type AgentDispatch = { prompt: string; description: string; agentId?: string }
type AgentRan = ToolCallResult<'Agent'>
type SubagentTurn = { agentId?: string; answer: string }
type ScenarioKey = { featurePath: string; id: string }

const STORY_PANE = 'implement-progress'
const scenarioRun = atom({ plugin: 'story-flow', key: 'scenarioRun' } as const, null, { shape: 'feature-paths' })
const storyRun = atom({ plugin: 'story-flow', key: 'storyRun' } as const, null)

// Colors are Claude Code theme keys, so the marks follow the person's theme.
const TASK_MARKS: Record<StoryTaskStatus, { mark: string; color?: string }> = {
  waiting: { mark: '·' },
  running: { mark: '▶', color: 'suggestion' },
  completed: { mark: '✓', color: 'success' },
  failed: { mark: '✗', color: 'error' },
  unknown: { mark: '?', color: 'warning' },
}

async function readProjectFile($: EngineInterface, path: string): Promise<string> {
  try {
    for (const candidate of candidatePaths(await $.session.root(), path)) {
      if (await $.fs.exists(candidate)) return await $.fs.read(candidate)
    }

    return ''
  } catch {
    return ''
  }
}

// Report text of a subagent that finished in the foreground; undefined while it runs in the background.
function foregroundReport(ran: AgentRan): string | undefined {
  const record: unknown = ran.result
  const isCompleted =
    typeof record === 'object' && record !== null && 'status' in record && record.status === 'completed'

  return isCompleted ? (ran.text ?? '') : undefined
}

function backgroundAgentId(ran: AgentRan): string | undefined {
  const record: unknown = ran.result
  const agentId =
    typeof record === 'object' && record !== null && 'agentId' in record ? record.agentId : undefined

  return typeof agentId === 'string' && foregroundReport(ran) === undefined ? agentId : undefined
}

// ---- Scenario run: execute-scenario progress in the status line ----

async function settleScenario($: EngineInterface, featurePath: string, id: string, result: ScenarioResult) {
  const settled = await update($, scenarioRun, current =>
    current === null ? null : recordResult(current, featurePath, id, result),
  )

  if (result === 'failed') $.ui.toast(`✗ ${id} failed`)
  if (result === 'unit-test-gap') $.ui.toast(`⚠ ${id} unit test gap`)
  if (settled?.isDone) $.ui.toast(`Scenarios done: ${describeCounts(countResults(settled))}`)
  await refreshStatus($)
}

async function readFeatureRequests($: EngineInterface, ids: string, featurePaths: string[]): Promise<FeatureRequest[]> {
  const features: FeatureRequest[] = []

  for (const featurePath of featurePaths) {
    const headings = parseFeatureScenarios(await readProjectFile($, featurePath))
    if (headings.length > 0) features.push({ featurePath, requested: parseRequestedIds(ids, headings), headings })
  }

  return features
}

// Starts from the first dispatch the prompt names whose feature files hold scenarios, passing over a
// skill's placeholder examples, and counts the scenarios of every file it names.
async function startScenarioRunFromPrompt($: EngineInterface, text: string) {
  for (const dispatch of parseScenarioDispatches(text).filter(one => isMultiScenarioRun(one.ids))) {
    const features = await readFeatureRequests($, dispatch.ids, dispatch.featurePaths)

    if (features.length > 0) {
      await update($, scenarioRun, () => startRun(features))
      await refreshStatus($)
      return
    }
  }
}

async function dispatchScenario($: EngineInterface, e: AgentDispatch): Promise<ScenarioKey | undefined> {
  const dispatch = parseScenarioDispatch(e.prompt)
  const [featurePath] = dispatch?.featurePaths ?? []

  if (dispatch === undefined || featurePath === undefined) return undefined

  const current = await read($, scenarioRun)

  if (current !== null && canResume(current, featurePath)) {
    await update($, scenarioRun, active => (active === null ? null : resumeRun(active)))
  } else if (current === null || current.isDone) {
    const features = await readFeatureRequests($, 'all', [featurePath])
    await update($, scenarioRun, () => startRun(features, e.agentId))
  }

  await update($, scenarioRun, active =>
    active === null ? null : markRunning(claimOwner(active, e.agentId), featurePath, dispatch.ids),
  )
  await refreshStatus($)

  return { featurePath, id: dispatch.ids }
}

async function finishScenarioDispatch($: EngineInterface, { featurePath, id }: ScenarioKey, ran: AgentRan) {
  const report = foregroundReport(ran)
  const agentId = backgroundAgentId(ran)

  if (ran.deny !== undefined || ran.isError === true) {
    await settleScenario($, featurePath, id, 'unknown')
  } else if (report !== undefined) {
    await settleScenario($, featurePath, id, parseScenarioResult(report))
  } else if (agentId !== undefined) {
    await update($, scenarioRun, active => (active === null ? null : assignAgent(active, featurePath, id, agentId)))
  }
}

async function settleScenarioByAgent($: EngineInterface, agentId: string, report: string) {
  const current = await read($, scenarioRun)
  const scenario = current === null ? undefined : findByAgent(current, agentId)

  if (scenario !== undefined) await settleScenario($, scenario.featurePath, scenario.id, parseScenarioResult(report))
}

async function closeScenarioTurn($: EngineInterface, e: SubagentTurn) {
  const current = await read($, scenarioRun)

  if (current === null || current.isDone) return

  const scenario = e.agentId === undefined ? undefined : findByAgent(current, e.agentId)

  // A subagent ends a turn each time it waits on agents of its own; only a verdict settles it.
  if (scenario !== undefined) {
    const result = parseScenarioResult(e.answer)
    if (result !== 'unknown') await settleScenario($, scenario.featurePath, scenario.id, result)
  } else if (e.agentId === current.ownerAgentId && hasStarted(current) && !hasRunning(current)) {
    const settled = await update($, scenarioRun, active => (active === null ? null : skipPending(active)))
    if (settled?.isDone) $.ui.toast(`Scenarios done: ${describeCounts(countResults(settled))}`)
    await refreshStatus($)
  }
}

// ---- Story pane: implement-story task progress beside the transcript ----

async function isStoryPaneShown($: EngineInterface): Promise<boolean> {
  const panes = await $.ui.panes()

  return panes.some(pane => pane.id === STORY_PANE && pane.isPlaced && pane.isShown)
}

// A plugin has one status line, so both runs share it: the story only while its pane is out of
// sight, the scenarios while they run.
async function refreshStatus($: EngineInterface) {
  const story = await read($, storyRun)
  const scenarios = await read($, scenarioRun)
  const isStoryHidden = story !== null && !story.isDone && !(await isStoryPaneShown($))
  const parts = [
    isStoryHidden ? describeProgress(countTasks(story)) : undefined,
    scenarios === null ? undefined : describeScenarioStatus(scenarios),
  ].filter(part => part !== undefined)

  $.ui.status(parts.length > 0 ? parts.join(' · ') : undefined)
}

async function openStoryPane($: EngineInterface, run: StoryRun) {
  await $.ui.open({ id: STORY_PANE, title: storyTitle(run.storyPath) })
  await refreshStatus($)
}

async function showStoryProgress($: EngineInterface, run: StoryRun) {
  await refreshStatus($)

  if (run.isDone) $.ui.toast(`Story done: ${describeProgress(countTasks(run))}`)
}

async function settleTask($: EngineInterface, number: number, result: TaskResult) {
  const settled = await update($, storyRun, current =>
    current === null ? null : recordTaskResult(current, number, result),
  )

  if (result === 'failed') $.ui.toast(`✗ Task ${number} failed`)
  if (settled !== null) await showStoryProgress($, settled)
}

async function readStorySlices($: EngineInterface, storyPaths: string[]) {
  const slices = await Promise.all(
    storyPaths.map(async storyPath => ({ storyPath, groups: parseTaskGroups(await readProjectFile($, storyPath)) })),
  )

  return slices.filter(slice => slice.groups.length > 0)
}

// Starts from the first dispatch the prompt names whose stories hold tasks, passing over a skill's
// placeholder examples; the dispatch's later slices wait their turn.
async function startStoryFromPrompt($: EngineInterface, text: string) {
  for (const storyPaths of parseStoryDispatches(text)) {
    const [first, ...rest] = await readStorySlices($, storyPaths)

    if (first !== undefined) {
      const started = startStory(first.storyPath, first.groups, undefined, rest.map(slice => slice.storyPath))
      await update($, storyRun, () => started)
      await openStoryPane($, started)
      return
    }
  }
}

// Moves to the next slice that holds tasks; null when none is left.
async function startNextSlice($: EngineInterface, run: StoryRun, agentId: string | undefined) {
  const [next, ...rest] = await readStorySlices($, run.nextSlicePaths ?? [])

  if (next === undefined) return null

  const started = startStory(next.storyPath, next.groups, agentId, rest.map(slice => slice.storyPath))
  await update($, storyRun, () => started)
  await openStoryPane($, started)

  return started
}

async function dispatchTask($: EngineInterface, e: AgentDispatch): Promise<number | undefined> {
  const number = parseTaskNumber(e.prompt)

  if (number === undefined) return undefined

  const current = await read($, storyRun)
  const nextSlice = current !== null && isSliceOver(current, number) ? await startNextSlice($, current, e.agentId) : null

  if (nextSlice === null && (current === null || current.isDone)) {
    const started = startStory('', [], e.agentId)
    await update($, storyRun, () => started)
    await openStoryPane($, started)
  }

  const running = await update($, storyRun, active =>
    active === null ? null : markTaskRunning(claimStoryOwner(active, e.agentId), number, describeTask(e.description)),
  )
  if (running !== null) await showStoryProgress($, running)

  return number
}

async function finishTaskDispatch($: EngineInterface, number: number, ran: AgentRan) {
  const report = foregroundReport(ran)
  const agentId = backgroundAgentId(ran)

  if (ran.deny !== undefined || ran.isError === true) {
    await settleTask($, number, 'failed')
  } else if (report !== undefined) {
    await settleTask($, number, parseTaskVerdict(report))
  } else if (agentId !== undefined) {
    await update($, storyRun, active => (active === null ? null : assignTaskAgent(active, number, agentId)))
  }
}

async function settleTaskByAgent($: EngineInterface, agentId: string, report: string) {
  const current = await read($, storyRun)
  const task = current === null ? undefined : findTaskByAgent(current, agentId)

  if (task !== undefined) await settleTask($, task.number, parseTaskVerdict(report))
}

async function closeStoryTurn($: EngineInterface, e: SubagentTurn) {
  const current = await read($, storyRun)

  if (current === null || current.isDone) return

  const task = e.agentId === undefined ? undefined : findTaskByAgent(current, e.agentId)

  // A subagent ends a turn each time it waits on agents of its own; only a verdict settles it.
  if (task !== undefined) {
    const result = parseTaskVerdict(e.answer)
    if (result !== 'unknown') await settleTask($, task.number, result)
  } else if (e.agentId === current.ownerAgentId && hasStartedTask(current) && !hasRunningTask(current) && !hasWaitingTask(current)) {
    const finished = await update($, storyRun, active => (active === null ? null : finishStory(active)))
    if (finished !== null) await showStoryProgress($, finished)
  }
}

// ---- Story review: the story in the browser, its comments prompting this session ----

type ReviewServer = Awaited<ReturnType<EngineInterface['process']['open']>>['token']
// A prompt on its way to a turn, by the id of its message on the page.
type SentPrompt = { text: string; findingId?: string }
type StoryReview = { server: ReviewServer; storyPath: string; ready?: ReviewReady; sent: Map<string, SentPrompt> }

const OPEN_STORY = 'open-story'
const UNAPPLIED = 'The story did not change, so the finding is still open. Reply to it, accept it again or skip it.'

const RUNS: Record<RunKind, { name: string; text: string; format: (root: string, paths: string[]) => string }> = {
  review: { name: 'review', text: 'Review the story', format: formatReviewPrompt },
  analyze: { name: 'analysis', text: 'Analyze the tasks', format: formatAnalyzePrompt },
}

// Held by the module, not in `$.state`: only the load that started a server can use it, and a
// reload ends it.
let review: StoryReview | undefined
// The findings on the page, held apart from `review` so that they outlive a page that closed.
let findings: ReviewFinding[] = []
let findingsStory = ''
// The ids of the findings Claude knows were skipped. A skip takes no turn, so the next prompt tells of it.
let toldSkips: string[] = []
// The button on the page clears the conversation, which must not close the page.
let isClearing = false
let isTurnRunning = false
let turnStartedAt = 0
let isWaiting = false
// The main loop's tool calls under way, oldest first.
let activities: { text: string }[] = []
let lastReply = ''
// The stories as they were when the turn applying a finding began.
let storiesBefore: string | undefined

async function sendToReview($: EngineInterface, event: Record<string, unknown>) {
  if (review === undefined) return

  try {
    await $.process.send({ token: review.server, text: `${JSON.stringify(event)}\n` })
  } catch {
    // The server has gone; the loop reading it says so.
  }
}

async function closeReview($: EngineInterface) {
  const closing = review
  review = undefined

  try {
    if (closing !== undefined) await $.process.close({ token: closing.server })
  } catch {
    // Already gone.
  }
}

async function showFindings($: EngineInterface, next: ReviewFinding[]) {
  findings = next
  await sendToReview($, { type: 'findings', findings })
}

// What the prompt about to enter tells Claude of the findings skipped since the last one. Counted as
// told at once, so that a prompt sent meanwhile doesn't repeat it, until `takeBack`.
function tellSkips(): { note?: string; takeBack: () => void } {
  const before = toldSkips
  const note = formatSkips(findings, before)
  toldSkips = skippedIds(findings)

  return { note, takeBack: () => (toldSkips = before) }
}

// Resolves whether the prompt was taken.
async function submitFromPage($: EngineInterface, opened: StoryReview, id: string, prompt: SentPrompt): Promise<boolean> {
  // In the text, as this plugin's own prompts pass its prompt.submit hook by and take no context.
  const { note, takeBack } = tellSkips()
  const text = note === undefined ? prompt.text : `${prompt.text}\n\n${note}`
  opened.sent.set(id, { ...prompt, text })
  let reason: string

  try {
    // The reader wrote it or pressed the button for it, so Claude reads it as it does a typed prompt.
    const entered = await $.prompt.submit({ text, asUser: true })
    if (entered.drop === undefined) return true
    reason = entered.drop
  } catch (error) {
    reason = error instanceof Error ? error.message : String(error)
  }

  takeBack()
  opened.sent.delete(id)
  await sendToReview($, { type: 'unsent', id, note: formatUnsent(reason) })
  return false
}

async function submitComment($: EngineInterface, opened: StoryReview, comment: ReviewComment) {
  const text = formatPrompt(await $.session.root(), comment)

  if (!(await submitFromPage($, opened, comment.id, { text }))) $.ui.toast('✗ A comment from the browser was not sent')
}

async function acceptFinding($: EngineInterface, opened: StoryReview, id: string, findingId: string) {
  const finding = findings.find(one => one.id === findingId && one.state === 'open')

  if (finding === undefined) return

  await showFindings($, moveFinding(findings, findingId, 'open', 'queued'))

  if (!(await submitFromPage($, opened, id, { text: formatAccept(finding), findingId }))) {
    await showFindings($, moveFinding(findings, findingId, 'queued', 'open'))
    $.ui.toast('✗ An accepted finding was not sent')
  }
}

async function skipFinding($: EngineInterface, findingId: string, isUndone: boolean) {
  const [from, to] = isUndone ? (['skipped', 'open'] as const) : (['open', 'skipped'] as const)

  await showFindings($, moveFinding(findings, findingId, from, to))
}

// Empties the conversation as /clear does. Resolves why it could not, if so.
async function clearConversation($: EngineInterface): Promise<string | undefined> {
  isClearing = true

  try {
    return (await $.session.load({ messages: [] })).skip
  } catch {
    return 'Claude is busy, or a dialog is open in the terminal'
  } finally {
    isClearing = false
  }
}

// Runs in a new conversation, so that nothing said before sways it.
async function startRunFromPage($: EngineInterface, opened: StoryReview, kind: RunKind, id: string, paths: string[]) {
  const { name, text, format } = RUNS[kind]
  const failure = await clearConversation($)

  if (failure !== undefined) {
    await sendToReview($, { type: 'run-failed', note: `The ${name} did not start: ${failure}.` })
    return
  }

  lastReply = ''
  toldSkips = []
  opened.sent.clear()
  await sendToReview($, {
    type: 'run-started',
    id,
    text,
    note: 'New conversation. Run /resume in the terminal to return to the last one.',
  })
  await showFindings($, [])

  if (!(await submitFromPage($, opened, id, { text: format(await $.session.root(), paths) }))) {
    // The page has been told why.
    await sendToReview($, { type: 'run-failed' })
  }
}

// Reads the server until it ends. `onReady` hears its address, or what it said on failing to start.
async function readReview($: EngineInterface, opened: StoryReview, onReady: (failure?: string) => void) {
  let waiting = ''
  let errors = ''

  try {
    for (;;) {
      const piece = await $.process.read({ token: opened.server })

      if ('exit' in piece) break
      if (!('text' in piece)) continue

      if (piece.stream === 'stderr') {
        errors = (errors + piece.text).slice(-500)
        continue
      }

      const { lines, rest } = takeLines(waiting, piece.text)
      waiting = rest

      for (const message of lines.map(parseServerMessage)) {
        if (message?.type === 'ready') {
          opened.ready = message.ready
          onReady()
        }
        if (message?.type === 'comment') void submitComment($, opened, message.comment)
        if (message?.type === 'accept') void acceptFinding($, opened, message.id, message.findingId)
        if (message?.type === 'skip') void skipFinding($, message.findingId, message.isUndone)
        if (message?.type === 'review' || message?.type === 'analyze') {
          void startRunFromPage($, opened, message.type, message.id, message.paths)
        }
      }
    }
  } catch {
    // Closed by this module, or ended with the session.
  }

  onReady(errors.trim() || 'the server ended')
  if (review === opened) {
    review = undefined
    $.ui.toast('Story page closed. Run /open-story to open it again.')
  }
}

async function findStory($: EngineInterface, path: string): Promise<string | undefined> {
  for (const candidate of candidatePaths(await $.session.root(), path)) {
    if (await $.fs.exists(candidate)) return candidate
  }

  return undefined
}

// `reply` is what the page's conversation starts with.
async function openStoryReview($: EngineInterface, args: string, reply: string): Promise<string> {
  const path = parseStoryArgument(args)

  if (!path.endsWith('.md')) return 'Name the story to open: /open-story @path/to/story.md'

  const storyPath = await findStory($, path)

  if (storyPath === undefined) return `No story at ${path}`

  // The same address again, so a tab already open on this story reconnects with its draft.
  const previous = review?.storyPath === storyPath ? review : undefined
  await closeReview($)

  try {
    const { token: server } = await $.process.open({
      argv: ['node', `${$.plugin.root}/hooks/story-review/server.mjs`, storyPath],
      env:
        previous?.ready === undefined
          ? {}
          : { STORY_REVIEW_PORT: String(previous.ready.port), STORY_REVIEW_TOKEN: previous.ready.token },
    })
    const opened: StoryReview = { server, storyPath, sent: previous?.sent ?? new Map() }
    review = opened

    const failure = await new Promise<string | undefined>(resolve => void readReview($, opened, resolve))

    if (opened.ready === undefined) return `The story page did not start: ${failure}`

    if (findingsStory !== storyPath) {
      findings = []
      toldSkips = []
    }
    findingsStory = storyPath
    await sendToReview($, { type: 'reply', text: reply })
    if (findings.length > 0) await showFindings($, findings)
    if (isTurnRunning) {
      await sendToReview($, { type: 'start', since: turnStartedAt })
      await showActivity($)
      await sendToReview($, { type: 'waiting', isWaiting })
    }

    return `Opened ${path} in the browser: ${opened.ready.url}`
  } catch {
    return 'The story page did not start: it needs Node.js on the PATH.'
  }
}

async function showNewFindings($: EngineInterface, value: unknown): Promise<string> {
  if (review === undefined) return 'No story page is open. Discuss the findings here instead, one per message.'

  const incoming = parseFindings(value)

  if (typeof incoming === 'string') return `The findings were not shown. ${incoming}`

  await showFindings($, replaceFindings(findings, incoming))

  return `Showing ${incoming.length} ${incoming.length === 1 ? 'finding' : 'findings'} in the browser. End the turn: each one accepted or replied to arrives as a prompt.`
}

async function showActivity($: EngineInterface) {
  await sendToReview($, { type: 'activity', text: activities.at(-1)?.text })
}

async function startActivity($: EngineInterface, e: { tool: string; agentId?: string }) {
  if (e.agentId !== undefined) return undefined

  const activity = { text: describeActivity({ ...e }) }
  activities = [...activities, activity]
  await showActivity($)

  return activity
}

async function endActivity($: EngineInterface, activity: { text: string } | undefined) {
  if (activity === undefined) return

  activities = activities.filter(one => one !== activity)
  await showActivity($)
}

async function showWaiting($: EngineInterface, status: string) {
  if ((status === 'waiting') === isWaiting) return

  isWaiting = status === 'waiting'
  await sendToReview($, { type: 'waiting', isWaiting })
}

// The story of the findings and those beside it, as a fix can land in another slice.
async function readStories($: EngineInterface): Promise<string | undefined> {
  const [, folder = '', storyName = ''] = /^(.*[\\/])?([^\\/]+)$/.exec(findingsStory) ?? []

  try {
    const names = (await $.fs.list(folder))
      .map(entry => entry.name)
      .filter(name => name === storyName || name.endsWith('-story.md'))
      .sort()
    const texts = await Promise.all(names.map(name => $.fs.read(`${folder}${name}`)))

    return JSON.stringify(names.map((name, index) => [name, texts[index]]))
  } catch {
    return undefined
  }
}

async function isStoryChanged($: EngineInterface): Promise<boolean> {
  const after = await readStories($)

  return storiesBefore !== undefined && after !== undefined && after !== storiesBefore
}

async function showTurnStart($: EngineInterface, e: { text: string; agentId?: string }) {
  if (e.agentId !== undefined) return

  isTurnRunning = true
  turnStartedAt = Date.now()
  activities = []

  const [id, prompt] = [...(review?.sent ?? [])].find(([, sent]) => sent.text === e.text) ?? []
  if (id !== undefined) review?.sent.delete(id)
  await sendToReview($, { type: 'start', commentId: id, text: e.text, since: turnStartedAt })
  if (prompt?.findingId !== undefined) {
    storiesBefore = await readStories($)
    await showFindings($, moveFinding(findings, prompt.findingId, 'queued', 'applying'))
  }
}

async function showTurnEnd($: EngineInterface, e: SubagentTurn & { reason: string }) {
  if (e.agentId !== undefined) return

  isTurnRunning = false
  activities = []
  lastReply = e.answer || lastReply

  // An interrupt at a permission prompt ends the turn as an answer without words.
  const isAnswered = e.reason === 'answer' && e.answer !== ''
  const ending = e.reason === 'aborted' ? 'Interrupted in the terminal.' : 'The turn ended without a reply. See the terminal.'
  const isApplying = findings.some(one => one.state === 'applying')
  const isApplied = isApplying && isAnswered && (await isStoryChanged($))
  const unapplied = isApplying && !isApplied ? UNAPPLIED : undefined
  const note = isAnswered ? unapplied : ending
  await sendToReview($, { type: 'reply', text: e.answer, note })
  if (isApplying) await showFindings($, settleApplying(findings, isApplied))
}

// ---- Registration: one hook per event, each feature observing in turn ----

async function closeStoryPane($: EngineInterface) {
  const panes = await $.ui.panes()

  if (panes.some(pane => pane.id === STORY_PANE)) await $.ui.close({ id: STORY_PANE })
}

export const register: Register = on => {
  // A pane outlives what it drew from (a reload, a resume): close it when no story is left to show.
  on('session.start', async ($, e, next) => {
    if ((await read($, storyRun)) === null) await closeStoryPane($)

    await $.command.register({
      name: OPEN_STORY,
      description: 'Read a story in the browser and comment on it to prompt this session',
      argumentHint: '@path/to/story.md',
      immediate: true,
      isTerminalOnly: true,
    }).catch(error => $.ui.log(`/${OPEN_STORY} is not available: ${error}`, { to: 'debug' }))

    // For the skill that drafts a story, which cannot run a command. Offered only where someone
    // is there to read the page.
    if (e.surface === 'terminal' && e.isInteractive) {
      await $.tool.register({
        name: 'open_story',
        description: 'Opens a story markdown in the browser, for the developer to read and comment on.',
        inputSchema: {
          type: 'object',
          properties: { path: { type: 'string', description: 'Path of the story markdown' } },
          required: ['path'],
        },
        searchHint: 'open a story markdown in the browser',
        title: 'Open story',
      }).catch(error => $.ui.log(`open_story is not available: ${error}`, { to: 'debug' }))

      await $.tool.register({
        name: 'show_findings',
        description:
          'Shows the findings of a story review as cards on the story page open in the browser, for the developer to accept, skip or reply to. Use it only when asked for cards.',
        inputSchema: FINDINGS_SCHEMA,
        searchHint: 'show story review findings as cards in the browser',
        title: 'Show findings',
      }).catch(error => $.ui.log(`show_findings is not available: ${error}`, { to: 'debug' }))
    }

    return next(e)
  })

  // A /clear starts a new conversation, so the runs of the old one are over.
  on('session.end', async ($, e, next) => {
    if (!isClearing) {
      await closeReview($)
      findings = []
      toldSkips = []
    }
    lastReply = ''

    if (e.reason === 'clear') {
      await update($, scenarioRun, () => null)
      await update($, storyRun, () => null)
      $.ui.status(undefined)
      await closeStoryPane($)
    }

    return next(e)
  })

  on('command.run', { command: OPEN_STORY }, async ($, e) => ({ text: await openStoryReview($, e.args, lastReply) }))

  on('turn.start', async ($, e, next) => {
    await showTurnStart($, e)

    return next(e)
  })

  on('prompt.submit', async ($, e, next) => {
    await startScenarioRunFromPrompt($, e.text)
    await startStoryFromPrompt($, e.text)

    const { note, takeBack } = tellSkips()
    if (note === undefined) return next(e)

    const entered = await next({ ...e, context: [...(e.context ?? []), note] })
    if (entered.drop !== undefined) takeBack()

    return entered
  })

  // A slash command never passes through prompt.submit: its arguments reach the model in the
  // skill's expanded prompt, as they do when the model loads the skill itself.
  on('skill.prompt', async ($, e, next) => {
    await startScenarioRunFromPrompt($, e.text)
    await startStoryFromPrompt($, e.text)

    return next(e)
  })

  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    const scenarioKey = await dispatchScenario($, e)
    const taskNumber = await dispatchTask($, e)
    const ran = await next(e)

    if (scenarioKey !== undefined) await finishScenarioDispatch($, scenarioKey, ran)
    if (taskNumber !== undefined) await finishTaskDispatch($, taskNumber, ran)

    return ran
  })

  // A background subagent reports through its own hand-back tool call, not its final answer.
  on('tool.call', async ($, e, next) => {
    if (String(e.tool) === 'SubagentHandback' && e.agentId !== undefined) {
      const report = JSON.stringify(e)
      await settleScenarioByAgent($, e.agentId, report)
      await settleTaskByAgent($, e.agentId, report)
    }

    const activity = await startActivity($, e)

    try {
      return await next(e)
    } finally {
      await endActivity($, activity)
    }
  })

  // Answered here, ahead of the permission check, as it does only what /open-story does.
  on('tool.call', { tool: OPEN_STORY_TOOL }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: 'Only the main session can open a story.' }

    // Claude's closing message is still to come, and an earlier reply is not about this story.
    const text = await openStoryReview($, String((e as { path?: unknown }).path ?? ''), '')

    return { result: text, text }
  })

  // Answered here for the same reason: it changes nothing but the page.
  on('tool.call', { tool: SHOW_FINDINGS_TOOL }, async ($, e) => {
    if (e.agentId !== undefined) return { deny: 'Only the main session can show findings. Return them in your report.' }

    const text = await showNewFindings($, (e as { findings?: unknown }).findings)

    return { result: text, text }
  })

  on('session.state', async ($, e, next) => {
    await showWaiting($, e.status)

    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    await closeScenarioTurn($, e)
    await closeStoryTurn($, e)
    await showTurnEnd($, e)

    return next(e)
  })

  on('ui.close', { id: STORY_PANE }, async ($, e, next) => {
    const closed = await next(e)
    await refreshStatus($)

    return closed
  })

  on('ui.render', { component: 'Pane', requestId: STORY_PANE }, async ($, e) => {
    const { Box, Text } = $.ui.resolve(e)
    const current = await read($, storyRun)

    if (current === null) {
      return <Text> </Text>
    }

    const { total, completed } = countTasks(current)

    return (
      <Box flexDirection="column">
        <Text wrap="truncate-end">
          <Text bold>{storyTitle(current.storyPath)}</Text> · <Text color={TASK_MARKS.completed.color}>✓</Text>
          {completed}/{total}
          {current.isDone ? ' · done' : ''}
        </Text>
        {current.groups.map(group => (
          <Box flexDirection="column">
            <Text dimColor wrap="truncate-end">
              {group.heading}
            </Text>
            {group.tasks.map(task => {
              const { mark, color } = TASK_MARKS[task.status]

              return (
                <Text wrap="truncate-end" dimColor={task.status === 'waiting'}>
                  {'  '}
                  <Text color={color}>{mark}</Text> {task.number} {task.label}
                </Text>
              )
            })}
          </Box>
        ))}
      </Box>
    )
  })
}
