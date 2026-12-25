---
argument-hint: [epic or story IDs e.g. STORY-123 STORY-456 or EPIC-120 (optional)]
description: Refine backlog stories in a story tracker as a business analyst would, to be ready against a Definition of Ready
---

Load skills in this order using the Skill tool:
1. First: `design-flow:refine-backlog-stories` (plugin - general protocol)
2. Then: `refine-backlog-stories` if it exists (project-level - overrides/extends the plugin)
3. Confirm which skills are loaded before continuing.

If $ARGUMENTS is provided:
  Refine these stories to be ready: $ARGUMENTS
If $ARGUMENTS is not provided:
  Refine the stories discussed in this conversation to be ready.
