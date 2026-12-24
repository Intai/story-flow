---
name: Refine stories to be ready
description: Review user stories in the story tracker as a business analyst would, check them against a Definition of Ready, improve their descriptions and acceptance criteria, and comment the open questions, after review.
user-invocable: false
---

# Refine stories to be ready

## Phase 1: Gather Stories

- Accept epic and story IDs. An epic expands into its stories, skipping those done or in progress.
- Fetch each story with its description, acceptance criteria, points, links, comments and attachments, and its epic and sibling stories for context.
- Read the designs each story references: design markdown and HTML paths directly, design URLs (e.g. `figma.com`) with the design tool's MCP.
- If no story tracker MCP tool is available, tell the user the project has no story tracker MCP server configured (`/mcp` to check status) and stop.

## Phase 2: Check Readiness

Read each story as a business analyst, not an implementer. Check it against the project-level Definition of Ready if one is defined, otherwise this default:
- Summary states who, what and why as a user story
- Acceptance criteria are testable, cover the happy path, errors and edge cases, and contradict neither the designs nor sibling stories
- New, changed and kept behaviour are told apart. When a story replaces or extends something existing, "same as today" or "only looks different" names the behaviours kept, and acceptance criteria state what the new one does everywhere it can now be used, including what the old one showed or did only in its own place
- Design references link the exact screens or frames
- High-level technical decisions that affect security, performance, data integrity, compatibility, maintainability or readability are stated, never code-level details such as files, functions or libraries
- Dependencies on other stories are linked
- Out of scope is stated
- Story points are set
- A vertical slice, deliverable and demoable on its own, never a layer such as backend or frontend only
- No unresolved open questions in the description or comments

Mark each item met, fixable from the story, epic, siblings and designs, or needing the BA or product owner.

Never assume existing behaviour is kept, or dropped, because the story doesn't say. Mark it as needing the BA or product owner.

## Phase 3: Propose Improvements

- For each fixable item, draft the rewritten section, citing where it came from. Never invent requirements none of them state.
- For each item needing the BA or product owner, draft a concise question as a comment. For existing behaviour the story leaves unsettled, name the behaviour, where it applies today and where the new feature could apply it, and ask which is intended.
- Flag a story whose scope changed enough to need re-pointing, without re-pointing it.

## Phase 4: Review

- Present a table: story, readiness (ready / ready after changes / not ready), items fixed, questions, flags.
- Show a story's before and after on request.
- Iterate with the user until they approve. Change nothing in the tracker before approval.

## Phase 5: Update

- Update each approved story's description and acceptance criteria, keeping the content not changed.
- Post each approved question as a comment on its story.
- Report each updated story's ID, URL and readiness.
