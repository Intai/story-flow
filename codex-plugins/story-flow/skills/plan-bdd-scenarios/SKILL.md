---
name: (Not user invocable) Plan BDD scenarios
description: Plan BDD scenarios.
user-invocable: false
---

# Plan BDD scenarios

## Instructions

- While planning test scenarios, create ONLY detailed BDD scenarios in `.feature` files. Do not implement Playwright test code.
- Treat the story's scenario ideas as a starting point, and cover every requirement in the story.
  - Add an edge case beyond the ideas only when a user could realistically hit it and the story settles the expected result.
  - Add it to an existing scenario when the sizing rules below allow.
- Size each scenario as one user goal from one starting state. Every scenario repeats the setup, so don't split by assertion or by step.
  - Merge scenarios that share the same `Given` and action and differ only in `Then`.
  - Merge follow-on actions towards the same goal when each starts where the last one ended, e.g. edit, save, reload. Several `When`/`Then` pairs are fine.
  - Split when the starting state, stub, user role or tags differ, when the goals are unrelated, or when an early failure would hide an unrelated behaviour.
  - Split when the title can't name the goal without listing the steps.
  - Each `Examples` row is a full run. Keep only rows with a different user-visible outcome, or a route the story names, e.g. back link and browser back.
  - When several routes lead to the same outcome, check the whole outcome on each route.
- Write comments only when they help record the Playwright script, e.g. which request to stub and how. Do not include explanations or reasoning, repeat the story markdown, or put in a comment anything a `Given` step can state.

## Example Inputs

- Plan test scenarios according to @path/to/file-story.md
- Plan BDD scenarios in @path/to/file.feature
