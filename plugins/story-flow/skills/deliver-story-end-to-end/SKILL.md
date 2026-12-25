---
name: Deliver a story end to end
description: Run the whole agentic workflow autonomously - draft, review and settle discussion points and risks, analyze, implement, record scenarios, and open and prepare the pull request.
user-invocable: false
---

# Deliver a story end to end

## Overview

Runs the README workflow from drafting the story markdown to a prepared pull request, with no stop for humans. The stories are assumed ready: groomed, refined and story-pointed, with clear acceptance criteria.

- You are the **orchestrator**. Run in the main session, never inside a subagent.
- Run each phase where its heading says: inline, or in subagents.

## Instructions

### Invoke the commands, not their skills

Every phase invokes an existing story-flow command through the Skill tool: `story-flow:draft-story`, `story-flow:review-story`, `story-flow:analyze-tasks`, `story-flow:implement-story`, `story-flow:execute-scenario` and `story-flow:prepare-implementation-review`. Do this both inline and inside a subagent; tell a subagent to invoke the command through its Skill tool.
- Never load the underlying skills directly.
- Put the autonomous constraints of this skill in the prompt beside the invocation.

### Phase 0: Ground rules

- Running `/deliver-story` authorizes this run to create a branch, commit, push and open one pull request. Never merge, force-push or rewrite history.
- Start every commit message with the ticket IDs, e.g. `PROJ-123 Add technical design`, or `PROJ-123 PROJ-124 …` for several tickets. With no ticket, write the message without a prefix.
- Wherever an invoked command would ask the developer, apply these defaults instead, and never use AskUserQuestion:
  - The story markdown path: save to the path the draft chooses, one per slice when split, without confirming.
  - Opening the story in the browser: skip it, as nobody is there to read it.
  - A slice split proposed by the draft: accept it, and draft each slice as `[feature]-[index]-[slice]-story.md`. Every later phase works on all the slices together.
  - A Figma link missing for a UI change, a missing story tracker MCP server, or a description too vague to draft from: stop and report it.
  - Any other question: decide it as Phase 2 settles a `[Discuss: …]` marker, and log it.
- Keep a **decision log** in the scratchpad, `deliver-story-decisions.md`, with one entry for each settled marker or decision: the question, the chosen approach, its evidence (file:line), the challenger's verdict, and `disputed` when the proposer and challenger never agreed.
- Start on a clean working tree. If there are uncommitted changes, stop and report them; never stash them.

### Phase 1: Draft (inline)

- Invoke `story-flow:draft-story` with the ticket IDs or the feature description given, without a story path, adding the Phase 0 defaults to the prompt.
- Create the branch `feature/<ticket>-<slug>` from the current branch, e.g. `feature/PROJ-123-update-profile-name`. The slug is a short kebab-case form of the story title. With several tickets, use the first ticket ID; with no ticket, name it `feature/<slug>`.

### Phase 2: Review and settle (subagents, at most 2 rounds)

**Round 1**
1. A **reviewer** subagent invokes `story-flow:review-story` with every slice and the ticket IDs. Instruct it to edit nothing and to return its findings as a list, each with its category, the task it concerns, and the fix it proposes, then the verdict.
2. Apply the proposed fix of each finding that isn't a marker to the story markdown, such as a duplicated utility to reuse, an unstated contract between tasks or a missing scenario idea.
3. Settle each `[Discuss: …]` and `[Risk: …]` marker, including a hedge counted as Discuss. Launch the proposers for independent markers concurrently in a single message.
   - A **proposer** subagent reads the story and the codebase, editing nothing, and picks one approach. It backs the choice with evidence: the file:line of the existing pattern it follows, the callers affected, the schema or contract involved. For a Risk, it proposes a safeguard: a technical detail on the task or a regression scenario idea.
   - A **challenger** subagent, fresh and editing nothing, gets the marker, the proposed approach and the evidence paths, but not the proposer's reasoning. It tries to break the proposal: a caller the proposal misses, an existing pattern that contradicts it, a reading of the requirement it doesn't meet. It returns `accept`, or `counter` with its own evidence.
   - On `counter`, run one more proposer and challenger exchange, giving the proposer the counter-evidence. If they still disagree, choose the option with the smaller blast radius that follows the existing pattern, and log it as `disputed`.
   - Write the chosen approach into the task as an instruction, or reword the requirement the marker sits under and update any task it affects, without alternatives or reasoning, and delete the marker. Log the decision.

**Round 2: confirmation**
- Skip it when round 1 ended with ✅ Doable and no marker.
- Otherwise a fresh reviewer subagent checks only what round 1 changed: no marker left, no contradiction between tasks, no broken contract between tasks, and no new finding caused by the edits. It doesn't hunt for new findings in parts of the story round 1 left unchanged.
- Apply its fixes and settle any marker as in round 1. Then move on: log anything still open as `disputed`.

### Phase 3: Analyze (subagents)

- Invoke `story-flow:analyze-tasks` on each slice, one subagent per slice, concurrently in a single message.
- Commit the story markdown files as the first commit on the branch, `<ticket IDs> Add technical design`, and push with upstream tracking.

### Phase 4: Implement (inline)

- Invoke `story-flow:implement-story` with every slice in index order. Each slice's final QA verify task executes the BDD scenarios and fixes failures until they pass.
- Commit and push after each group completes, naming the slice and the tasks in the message.
- A task or scenario that still fails after the skill's own fix loop is a **blocker**: log it with its error, and carry on with the tasks that don't depend on it.

### Phase 5: Record (inline)

- Invoke `story-flow:execute-scenario` with `all @<feature> --record` for each `.feature` file the slices added or changed.
- Commit the recorded `.spec.js` files and push.

### Phase 6: Open and prepare the pull request (inline)

- Open the pull request against the branch the run started from, with the code host's MCP tools or CLI (e.g. `gh pr create`). Its body holds:
  - A short summary of the story and the ticket links.
  - **Autonomous decisions**: each entry of the decision log as one line, the chosen approach and the task it shaped, with `disputed` entries flagged ⚠️ at the top.
  - **Blockers**, when any: each with its task and error.
- Open it ready for review, or as a draft with the title prefixed `[Blocked]` when Phase 4 logged a blocker.
- Invoke `story-flow:prepare-implementation-review` with the pull request URL and the story markdown path.

### Final report

Print the pull request URL, the scenarios passed and failed, each disputed decision and each blocker. Nothing else.

## Example Inputs

- /deliver-story PROJ-123
- /deliver-story PROJ-123 PROJ-124
- /deliver-story "Add a dark mode toggle to the settings page"
