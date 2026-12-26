import { describe, expect, test } from 'claude-code/testing'

import { describeActivity } from './activity'

describe('describeActivity', () => {
  test('names the file, not where it is', () => {
    expect(describeActivity({ tool: 'Read', file_path: '/repo/src/user-schema.js' })).toBe('Reading user-schema.js')
    expect(describeActivity({ tool: 'Edit', file_path: 'docs/a-story.md' })).toBe('Editing a-story.md')
    expect(describeActivity({ tool: 'NotebookEdit', notebook_path: '/a/b.ipynb' })).toBe('Editing b.ipynb')
  })

  test('describes a command without showing it', () => {
    const text = describeActivity({ tool: 'Bash', command: 'curl -H "token: abc"', description: 'List the schemas' })
    expect(text).toBe('Running a command: List the schemas')
    expect(describeActivity({ tool: 'Bash', command: 'secret' })).toBe('Running a command')
  })

  test('describes searches, subagents and dialogs', () => {
    expect(describeActivity({ tool: 'Grep', pattern: 'x' })).toBe('Searching the code')
    expect(describeActivity({ tool: 'Agent', description: 'Explore the API' })).toBe('Working with a subagent: Explore the API')
    expect(describeActivity({ tool: 'AskUserQuestion' })).toBe('Asking you a question')
  })

  test('falls back to the name of the tool', () => {
    expect(describeActivity({ tool: 'mcp__plugin_story-flow_playwright__browser_click' })).toBe('Using browser click')
    expect(describeActivity({ tool: 'Skill' })).toBe('Using Skill')
    expect(describeActivity({ tool: 'mcp__story-flow__open_story' })).toBe('Opening the story')
    expect(describeActivity({ tool: 'mcp__story-flow__show_findings' })).toBe('Showing the findings')
  })

  test('copes with missing, odd and long input', () => {
    expect(describeActivity({ tool: 'Read' })).toBe('Reading a file')
    expect(describeActivity({ tool: 'Read', file_path: 7 })).toBe('Reading a file')
    expect(describeActivity({ tool: 'Bash', description: ' a\n b ' })).toBe('Running a command: a b')
    const long = describeActivity({ tool: 'Bash', description: 'word '.repeat(60) })
    expect(long.length <= 80 && long.endsWith('…')).toBe(true)
  })
})
