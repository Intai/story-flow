---
name: Review a story markdown against a story tracker
description: Review story.md requirements and tasks, optionally against a story from the story tracker.
user-invocable: false
---

# Review a story markdown against a story tracker

## Instructions

- When no ticket ID is given, skip to reading the local story markdown and review it without story tracker comparison.
- Fetch the story by its ticket ID (e.g. PROJ-123, 86d2uf1mh, 4821, AB#4821) using the project's story tracker MCP tools (Jira, ClickUp, Azure DevOps), to retrieve the complete story details including type, description, acceptance criteria, subtasks and Figma links (any `figma.com` URL, searching the ticket's comments, custom fields and attachments as well as its description), and download its attachments, for every ticket ID given. If no story tracker MCP tool is available, tell the developer the project has no story tracker MCP server configured (`/mcp` to check status) and ask them to paste the story details or drop the ticket argument — never guess at the story content.
- With more than one ticket, pool their requirements and Figma links, and compare the story against the pooled set.
- Treat the ticket as a bug when its type is `Bug`, `Defect`, `Incident` or equivalent, or when it carries steps to reproduce with actual and expected behaviour.
- For a bug ticket, also extract the steps to reproduce, and the actual and expected behaviour. Review the downloaded attachments for details the description omits.
- If the ticket is a bug, reproduce it before reviewing. Follow its steps to reproduce by driving the app with `mcp__plugin_story-flow_playwright__*` tools, or `mcp__plugin_story-flow_appium__*` for a mobile app. Navigate relative to the base URL from `BASE_URL`, falling back to `use.baseURL` in the project's @playwright.config.js. Note the failing step, the actual behaviour and any console or network errors.
- If the bug does not reproduce, carry on reviewing and report it as a finding for the developer to confirm the environment, version, account or seed data.
- Read the local story markdown file using the Read tool.
- When the story is named `[feature]-[index]-[slice]-story.md`, review it together with its sibling slices, the files in the same directory named `[feature]-[n]-*-story.md`: compare the tickets against all slices together, name the slice file in every finding, and apply each fix to that file.
- Compare the story content against the markdown file and identify discrepancies.
- Review the following aspects:
  - **Requirements Completeness**: Verify all acceptance criteria and requirements from the story are documented in the markdown. For a split story, a requirement is covered when any slice carries it.
  - **Slice Boundaries** (split stories only, with or without a ticket ID):
    - Flag any requirement that more than one slice carries.
    - Flag a slice that isn't vertical, judged by the criteria in `draft-story-markdown` Phase 3, such as one slice holding the backend tasks and another the frontend, or a slice whose behaviour can't be observed or verified without a slice with a higher index.
    - Flag a task that rebuilds something the opening line says a lower-indexed slice builds, and an opening line that names something no lower-indexed slice builds.
  - **Design Coverage**: Flag every Figma link from the ticket that no task references, and every frontend-developer or mobile-developer task building a frame without its Figma link. Propose the task each link belongs on, matched by `node-id`.
  - **Task Breakdown**: Check that tasks in the markdown align with the story requirements and subtasks.
  - **Agent Assignments**: Ensure tasks have appropriate agent assignments (Use backend-developer subagent to, Use frontend-developer subagent to, etc.).
  - **Technical Accuracy**: Validate that the technical approach and implementation details match the story specifications. Flag an instruction that contradicts the current code, such as one describing behaviour another story has since changed.
  - **Root Cause Coverage** (bug tickets): Using the reproduction findings, verify the tasks address the failing step and any console or network errors observed — flag tasks that only treat the symptom described in the ticket.
  - **Resolution Markers**: Raise every `[Risk: …]` and `[Discuss: …]` bullet as a finding, and treat a hedge left in a task (such as "confirm which…" or "may need to…") as a Discuss marker. For Discuss, propose one of the viable approaches found during Codebase Verification and write the chosen approach into the task as an instruction, or reword the requirement the marker sits under and update any task it affects, without the alternatives or the reasoning; for Risk, propose a safeguard (a technical detail on the task or a BDD scenario covering the regression). Delete the marker once the developer confirms. None may survive the review.
  - **Maintainability & Readability**: Assess whether each task, as scoped, promotes maintainable code. Using the similar existing implementations found during Codebase Verification, flag tasks that would duplicate logic that already exists (should reuse an existing utility/component instead), or that over- or under-engineer relative to the codebase's established patterns. Prefer pure, single-responsibility units with meaningful naming. Flag task details the implementer can derive from the Figma design or the codebase, judged by the task guidelines in `draft-story-markdown` Phase 4, and propose deleting them. Don't flag a requirement repeated on the task that enforces it. Flag a contract two or more tasks depend on (function name and signature, file path, API request and response fields, schema fields) that the tasks leave unstated, and propose adding it to the task that creates it. Do NOT review implemented code here (none exists yet) — only the intent and scope of the planned tasks.
  - **Redundant Unit Testing Tasks**: Flag any tasks that are solely about writing or updating unit tests. Unit testing is automatically handled as part of each implementation task by the `implement-story-markdown` skill — separate testing tasks create duplication and should be removed or merged into the relevant implementation tasks.
  - **Task Dependency Ordering**: Do NOT flag missing explicit task dependency ordering or parallel/sequential grouping. This is handled separately by the `analyze-task-dependencies` skill.
- Report findings with specific examples of what's missing, incomplete, or misaligned. List every finding first, grouped by priority and most consequential first, and stop there — that list is the agenda, not the review.
- **Priority**: judge each finding by what skipping it would lead to. Leave out a priority with no findings, and don't raise one to draw attention: a review with nothing High is a good result.
  - **High**: the wrong thing gets built, or a task can't be done.
  - **Medium**: it works, but with a gap, rework or duplicated code.
  - **Low**: only wording or tidiness.
- Hold every proposal to the task guidelines in `draft-story-markdown` Phase 4 too: add only what the implementer can't derive from the Figma design or the codebase. The evidence behind a finding belongs in the discussion, not in the story.
- Then work the agenda one finding per message: what the story says, what the source says, what you propose — and wait for the developer's reply before raising the next. Apply a finding to the story markdown once they confirm it, written as an instruction to implement — never the alternatives considered, the reasoning, or the discussion that led to it; drop it without re-arguing if they reject it, and move on if they defer. Never batch the discussion into one message, into a plan, or into a single request to approve everything; if the developer asks for all of them applied at once, do that and say so.
- **Findings as cards**: only when the prompt asks for the findings as cards, replace the list and the discussion above with these. In every other case, or when the `mcp__story-flow__show_findings` tool is missing or reports that no story page is open, keep to one finding per message.
  - Call `mcp__story-flow__show_findings` once with every finding and its `priority`, most consequential first. Copy `quote` from the story, and leave it out when the finding is about something missing. Give every `[Risk: …]` and `[Discuss: …]` marker a finding with `isMarker`, whose proposal is the answer you propose.
  - Write a proposal that makes several changes as a list, one bullet per change. Keep a single change as a sentence.
  - End the turn with a short message: the number of findings, by slice for a split story, and the verdict of the Task Implementation Summary. Don't list the findings again.
  - Each finding the developer accepts arrives as a prompt of its own. Read the story again and apply that finding alone, as above, deleting its marker if it has one. If an earlier fix has made its proposal out of date, don't apply it: call the tool again with the proposal updated.
  - If an accepted finding can't be applied, or needs an answer first, leave the story alone and say why. Its card stays open. Call the tool again if the proposal changes.
  - When the developer replies to a finding, answer and leave the story alone until they accept it. If the answer changes the proposal, call the tool again.
  - If the developer asks in words for findings to be applied, that accepts them: apply them, then call the tool again with only the findings still open, or an empty list when none are.
  - Each call replaces the cards, so pass every finding still open, under the ids they had.
  - The developer can skip a finding, which arrives as a note beside their next prompt. A skipped finding is settled, even when it leaves a `[Risk: …]` or `[Discuss: …]` marker in the story: don't list it as open, offer to apply it or show it again, unless the developer brings it up.
  - Don't press for an answer to a finding still open.
- Highlight any requirements from the story that are not reflected in the markdown.
- Note any tasks in the markdown that don't map to the story requirements.
- **Task Implementation Summary**: For each task in the markdown, grouped by slice for a split story, provide a summary of what will be implemented:
  - Describe the key changes, features, or components that will be built
  - **Codebase Verification**:
    - For files to modify: Confirm they exist and identify relevant code sections
    - For new files: Verify target directories exist and check naming conventions against similar files
    - For dependencies: Check that referenced modules, components, or APIs exist
    - Identify similar existing implementations as reference patterns
  - **Implementability Assessment**: Mark each task as:
    - ✅ **Doable** - Can be implemented as described, with no `[Risk: …]` or `[Discuss: …]` marker left
    - ⚠️  **Needs Adjustment** - Feasible with modifications (explain what)
    - ❌ **Blocked** - Cannot be implemented (list blockers)

## Example Inputs

- Review @path/to/story.md against story PROJ-123
- Compare story 86d2uf1mh with @path/to/story.md
- Validate that @path/to/story.md matches the requirements for 4821
- Check if the story file matches PROJ-123
- Review @path/to/invoices-2-export-csv-story.md against story PROJ-123
- Review @path/to/invoices-1-list-story.md against PROJ-123 and PROJ-124
