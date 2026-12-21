---
argument-hint: [@path/to/story.md (optional), one or more ticket IDs e.g. PROJ-123, 4821 or feature description (optional)]
description: Generate a draft story markdown from a story tracker or a feature description
---

Load skills in this order using the Skill tool:
1. First: `story-flow:draft-story-markdown` (plugin - general protocol)
2. Then: `draft-story-markdown` if it exists (project-level - overrides/extends the plugin)
3. Confirm which skills are loaded before continuing with the draft.

Resolve the arguments in $ARGUMENTS:
- An argument starting with `@` or ending in `.md` is the output story path.
- An argument matching a ticket ID pattern (e.g. PROJ-123, 86d2uf1mh, 4821, AB#4821) is a ticket ID; a bare integer is always a ticket ID.
- Any other argument is the feature description.

If one or more ticket IDs are present:
  Draft a story markdown for story <ticket IDs>.
If a feature description is present:
  Draft a story markdown using "<feature description>" as the feature description.
If neither is present:
  Draft a story markdown according to the plan.
Save it to the output story path when given; otherwise suggest one.
