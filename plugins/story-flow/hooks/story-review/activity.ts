import { SHOW_FINDINGS_TOOL } from './findings'

type ToolCall = { tool: string } & Record<string, unknown>

export const OPEN_STORY_TOOL = 'mcp__story-flow__open_story'

const MAX_LENGTH = 80
const MCP_TOOL = /^mcp__.+?__(.+)$/

function textOf(value: unknown): string | undefined {
  const text = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : ''

  return text === '' ? undefined : text
}

function fileName(call: ToolCall): string {
  return textOf(call.file_path ?? call.notebook_path)?.split(/[\\/]/).at(-1) || 'a file'
}

function withDetail(action: string, detail: unknown): string {
  const text = textOf(detail)

  return text === undefined ? action : `${action}: ${text}`
}

function describe(call: ToolCall): string {
  switch (call.tool) {
    case 'Read':
      return `Reading ${fileName(call)}`
    case 'Edit':
    case 'MultiEdit':
    case 'Write':
    case 'NotebookEdit':
      return `Editing ${fileName(call)}`
    case 'Grep':
    case 'Glob':
      return 'Searching the code'
    case 'Bash':
      return withDetail('Running a command', call.description)
    case 'Agent':
    case 'Task':
      return withDetail('Working with a subagent', call.description)
    case 'WebSearch':
      return 'Searching the web'
    case 'WebFetch':
      return 'Reading a web page'
    case 'AskUserQuestion':
      return 'Asking you a question'
    case 'ExitPlanMode':
      return 'Showing you a plan'
    case OPEN_STORY_TOOL:
      return 'Opening the story'
    case SHOW_FINDINGS_TOOL:
      return 'Showing the findings'
    default:
      return `Using ${(MCP_TOOL.exec(call.tool)?.[1] ?? call.tool).replaceAll('_', ' ')}`
  }
}

// What a tool call is doing, for the reader of a story: file names and the call's own description,
// never a command or what is in a file.
export function describeActivity(call: ToolCall): string {
  const text = describe(call)

  return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH - 1).trimEnd()}…` : text
}
