---
name: Prepare implementation review comments on a pull request
description: Post reviewer-facing evidence on a pull request - reading order, requirement traceability, uncovered failures, risks, discussion points, screenshots, API calls, BDD results, unproven scenarios and unit coverage.
user-invocable: false
---

# Prepare implementation review comments on a pull request

## Overview

Helps reviewers by posting, as one review on each pull request:
- inline comments on the lines they concern: uncovered failures, risks, discussion points, screenshots, accessibility violations, API calls, failed BDD scenarios and coverage gaps
- a summary of what belongs to no single line: TL;DR, reading order, requirement traceability, BDD results, what is unproven and coverage

## Instructions

### Phase 1: Find the code host

- Work out the host from each PR URL given, else from `git remote get-url origin` (e.g. GitHub, Azure DevOps, GitLab).
- For each operation below, use the host's MCP server tools if the project has one, else the host's CLI (e.g. `gh`, `az repos`, `glab`), else its REST API through `curl` with a token from the environment. If none works, tell the developer what to install or log into (`/mcp` to check status) and stop — never guess.
- Operations:
  - Read the PR: number, author, URL, changed files, head commit and diff.
  - List the PR's existing comments, to find ones carrying a `<!-- story-flow:prepare-implementation-review... -->` marker.
  - Post a review: a summary body with inline comments, each on a file and a line on the new side of the diff. Where the host has no single review, post the summary and each inline comment separately (e.g. Azure DevOps threads, GitLab discussions).
  - Post a file-level comment, where the host supports one (e.g. GitHub `subject_type: file`).
  - Edit a comment.
  - Reply to a comment's thread.
  - Resolve a thread (e.g. GitHub `resolveReviewThread` through GraphQL, Azure DevOps thread status `fixed`, GitLab `resolved=true`).
  - Link to a file and line in the PR.
  - Host an image for a comment. Use the host's upload where it has one (e.g. Azure DevOps PR attachments, GitLab project uploads). Otherwise (e.g. GitHub), commit it to a `pr-evidence` orphan branch through a temporary `git worktree`, so the developer's checkout is untouched, push, and link the raw file at that commit.

### Phase 2: Gather

- Resolve the PRs: each given URL (ignoring trailing segments such as `/changes` or `/files`) or ID, else the PR whose source branch is the current branch. Several PRs are one story split across repositories; prepare them together.
- For a URL in another repository, find its local clone: a sibling of the current repository whose `git remote get-url origin` matches it. If there is none, ask the developer for its path. Run everything for that PR in its clone.
- Read each PR. If `git rev-parse HEAD` in its clone isn't its head commit, ask the developer to check it out (e.g. `git checkout <head commit>` for a merged PR whose branch is gone) and stop — never switch branches or stash on their behalf.
- Find the story markdown and `.feature` files among the changed files of all the PRs, or use the story path given.
- Every item below belongs to the PR whose diff holds its line. Requirement traceability and reading order span all the PRs: a requirement met in another PR links there rather than being marked ❌, and the reading order starts at the PR holding the `.feature`.
- **Risks**: changes where a mistake would break behaviour beyond this story, such as a schema or public API contract, a shared component or utility with other callers, or a rollout where old versions are still running. Include those within the story when they touch authentication, authorisation, payments, a data migration or persisted-state shape, one account's data showing under another, or the timing of requests and state updates. Each risk is anchored to the changed line that carries it and says what could break.
- **Blast radius**: for each changed export imported outside the PR, Grep for its callers. Give the caller count and up to five caller paths. Attach it to the risk on that export, or make it a risk when you can name what a mistake would break for callers the PR doesn't touch, unless the change only adds to it.
- **Discussion points**: choices in the change a reviewer could reasonably dispute, such as departing from an existing pattern or a sibling implementation that does the same job, a new pattern, abstraction or dependency, a helper or component that duplicates an existing one, a difference from the story's Figma design, something the version it replaces does that the new one doesn't, such as analytics, saved links or an error message, fetching more data than it displays, a TODO, workaround or temporary check, or meeting a requirement in only one of its readings. Each is a question for reviewers, anchored to the hunk that makes the choice.
- **Uncovered failures** (only when the diff changes source code, not just docs, scenarios or tests): what could fail that no scenario has shown to work or fail. Give this to a fresh subagent with only the diffs of all the PRs, the story markdown, each project's instructions and the clones' paths, never this session's reasoning, the PR's comments or the drafted findings, so it doesn't share the author's blind spots. Ask it to:
  - Look for wrong behaviour and unhandled cases: leaving or going back mid-request, being offline, a failed or empty dependency, zero or missing configuration, typed but unsubmitted input, content or screen sizes at the extremes, and cases the story never considers.
  - Try to disprove each one by reading the code path end to end, and with a throwaway unit test where that settles it, deleted afterwards. Drop any it can't back up with evidence. Leave out comments on code style, such as naming or formatting: only report failures in behaviour.
  - Only then search every `.feature` file, not just the changed ones, for a scenario with the same trigger, and give its ID with the failure.
  - Return for each: the line, the trigger, the result, how it was confirmed, whether this PR introduces it, makes it worse, or leaves it as it was, and the smallest test that would cover it: a step in an existing scenario, else a unit test.

  When the subagent returns, read the code behind each uncovered failure yourself, and drop any that is wrong. Run the scenarios they name in Phase 3, and leave out a failure only when its scenario ran: a ❌ is posted as `bdd` instead, and a ✅ that checks the same result disproves it. If a risk or discussion point already describes the same problem as a failure that this PR introduces or makes worse, post it once, as the uncovered failure, and drop the risk or discussion point.
- **Affected scenarios**: scenarios this PR doesn't change but could break. Grep the other `.feature` files and recorded `.spec.js` or `.spec.ts` files for the routes, test IDs, selectors, CSS variables and shared components the diff changes or removes, and for those of the callers found above. Keep up to ten to run in Phase 3, first those an uncovered failure names, then those that depend most directly on the change, and list the rest as unproven.
- **Requirement traceability** (only with a story markdown): for each requirement, the hunks that implement it (linked) and the scenario IDs that prove it. Mark ❌ a requirement with no scenario, or with no code unless it needed no change (say so), and ⚠️ one that is only partly met or that an uncovered failure breaks, saying which part. Also mark ⚠️ a hunk that maps to no requirement.
- **Reading order**: changed files in the order to review them — `.feature` scenarios (the intended behaviour), then contracts and types, logic, UI, and unit tests. Start at contracts when no `.feature` changed. List skim-only files separately with the reason: recorded `.spec.js` files, lockfiles, generated code, snapshots, pure renames or moves (`git diff -M --stat`) and whitespace-only changes (`git diff -w`).

### Phase 3: Evidence

- **BDD results**: the scenarios added or changed in the PR's `.feature` files, and the affected scenarios. Run them through their recorded `.spec.js` filtered to their IDs (e.g. `npx playwright test <spec> --grep "<ID>:"`), or through `/execute-scenario` for scenarios not recorded yet. Note which way each ran. When the environment can't be reached, don't count a scenario as passed: list it as unproven, and carry on with the evidence that doesn't need it.
- **Unproven**: what the evidence doesn't show, each with its reason in a few words. Group the scenarios that share a reason into one line with their count (e.g. "32 scenarios didn't run: the test environment is down"):
  - a scenario that didn't run, or a platform its tags name that it didn't run on
  - a changed scenario meant to prove the change that would pass without it, such as one that starts in the state it checks for. Leave out one that only guards existing behaviour, unless it's the only proof of a requirement
  - a changed scenario that stubs or steps around the very response, gate or state the change depends on
  - an uncovered failure that could only be traced in code, not run
  - a screenshot, accessibility check or API call below that couldn't be captured or run
- **Screenshots**: one for each changed hunk whose effect a user can see: a change to what renders (e.g. a component's markup), or to when or whether it shows (e.g. a condition, timer or event handler that decides when a toast, banner or dialog appears). Only hunks with no visible effect, such as a pure refactor, a type or a log line, get none.
  - Trace the component's usages up to the screen that shows it. Reach that screen and state through the steps and stubs of a changed scenario that passes through it, else navigate there directly. When the hunk adds a state, such as an error, empty or loading view, bring the app into that state.
  - For a change to when or whether something shows, capture each state that a changed scenario's `Then` steps check, in the scenario's order, including an absence (e.g. the area where the toast appears, empty after it's closed).
  - Drive the app with `mcp__plugin_story-flow_playwright__*` tools, or `mcp__plugin_story-flow_appium__*` for a mobile app, signed in as the scenario's user, with the base URL and project skills `/execute-scenario` would use.
  - When the hunk only renders inside another PR's app (e.g. a shared package), run that app with this PR's clone linked in, as the project skills describe.
  - Take an element screenshot of the changed component, not the full page. Save it to the scratchpad as `<component>-<state>.png`.
  - In a web app, run axe-core on the same component and state, and keep each violation on markup the hunk changes, naming the rule and the element.
- **API calls**: one for each changed hunk whose behaviour an API response shows, such as a service, handler or query change, and one more for each error branch the hunk adds (e.g. validation returning 400, a missing record returning 404).
  - Run the matching request from a changed scenario when one exists. Otherwise trace the changed code up to its endpoint (e.g. a controller action or function route) and build a request that exercises the change.
  - Send it with the base URL and token the project skills or environment provide. When neither is available, write it as a ready-to-run `curl` instead.
  - Keep the method, path, status and the part of the response body the change affects (e.g. the ordering, a new field, a status code). Redact the `Authorization` header and any token.
- **Unit coverage**: run only the specs that test the changed non-test source files directly, not the whole suite, which already ran when the PR was created: the PR's changed specs, the spec named after each changed file (e.g. `useFoo.spec.tsx` beside `useFoo.tsx`), and any spec that imports the changed file itself. Never select specs by following imports transitively (e.g. `vitest related`, `jest --findRelatedTests`): a file that a provider or router imports pulls in nearly every spec. Scope coverage to the changed files (e.g. `npx vitest run <specs> --coverage --coverage.include=<file>`, `npx jest <specs> --coverage --collectCoverageFrom=<file>`, `dotnet test --filter "FullyQualifiedName~<Class>Tests" --collect:"XPlat Code Coverage"`). Keep the tool's raw per-file text table (lines, branches, functions, uncovered line numbers), cut to the changed files.

### Phase 4: Draft

Write each PR's review to files in the scratchpad. Refer to a PR in another repository as `<owner>/<repo>#<number>` or its URL, never a bare `#<number>`, which the host links to the current repository.

- **Inline comments**, each ending with `<!-- story-flow:prepare-implementation-review:<kind> -->`:

  | Kind | Anchored to |
  |---|---|
  | `uncovered` | Only a failure this PR introduces or makes worse: the changed line where it starts, with its trigger, its result, how it was confirmed, and the test that would cover it, or the scenario that does but didn't run |
  | `risk` | The changed line carrying the risk, with its blast radius |
  | `discussion` | The hunk that makes the choice |
  | `screenshot` | The last changed line of the hunk, with one line saying what it shows, then the image |
  | `accessibility` | The changed line rendering the element, naming the axe-core rule and what fails |
  | `api` | The last changed line of the hunk, with one line saying what the response shows, then the request and the trimmed response, or the `curl` to run |
  | `bdd` | Only a ❌ scenario: its `Scenario:` line, with how it ran and what failed. For an affected scenario outside the diff, the changed line that broke it, or only the BDD results table when the failure doesn't trace to one |
  | `coverage` | The first uncovered line of a changed file under 100%, listing its other uncovered ranges |

  An item whose line isn't in the diff, and that the host can't put in a file-level comment, goes in the summary instead.

- **Summary**, ending with `<!-- story-flow:prepare-implementation-review -->`:
  1. TL;DR: what the change does and why in one or two lines, from the story markdown or the story's tracker item, linking the tracker item
  2. Reading order
  3. Requirement traceability
  4. BDD results: one table of every scenario that ran, with ✅ or ❌ and how it ran, in the summary of the PR holding the `.feature`. The other PRs link to it rather than repeat it
  5. Unproven: a short list
  6. Coverage in one line (e.g. "9 files, all 100%", or the count under 100% linking to their inline comments), then a `<details>` block with the exact command, the commit it ran on and the raw table
  7. The number of inline comments of each kind
  8. Links to the other PRs of the story
  9. Already there before this PR: the uncovered failures it leaves as they were, one line each with the file and line, the trigger and the result, in a `<details>` block

  Use `<details>` for any section longer than about ten lines. Leave out a section with nothing in it.

### Phase 5: Post

- With `--dry-run`, show the drafts for all the PRs to the developer, with screenshots as their local paths, and stop.
- Host the screenshots, then put their links into the drafts.
- When an earlier run's comments exist, replace the body of the summary and of each inline comment whose kind and anchor still apply with this run's draft — or, when its thread has a reply without the marker, post the draft as a reply instead — and post the rest fresh.
- Match an earlier `uncovered`, `risk` or `discussion` comment to a draft by what it describes, not its kind or line, which can differ between runs. Replace it with the draft that matches, first adding to the draft anything still true that only the earlier comment says. When one draft matches several, replace the first and resolve the rest. Keep one that matches no draft, unless the head commit settles it or it was wrong. Count the kept comments in the summary. Carry over the earlier summary's items under "Already there before this PR" that this run didn't find, unless the head commit fixed them or they were wrong.
- Resolve each earlier inline comment whose kind and anchor match no draft, apart from one matched or kept above (an outdated comment, whose line the host no longer places on the diff, has no anchor), first replying, with the comment's marker, that it no longer applies after this run's head commit when its thread has a reply without the marker.
- Post the rest of each PR's comments as one review where the host supports it, then give the review URLs.

## Example Inputs

- Prepare PR 123 for review
- Prepare https://github.com/org/api-repo/pull/123 for review
- Prepare https://github.com/org/package-repo/pull/45 and https://github.com/org/app-repo/pull/123 for review
- Prepare the current branch's PR for review --dry-run
- Prepare PR 123 for review with @path/to/story.md
