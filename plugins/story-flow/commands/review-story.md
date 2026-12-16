---
argument-hint: [@path/to/story.md (any slice of a split story), one or more ticket IDs e.g. PROJ-123, 86d2uf1mh, 4821 (optional)]
description: Review a story markdown, optionally against a story tracker
---

Load skills in this order using the Skill tool:
1. First: `story-flow:review-story-against-ticket` (plugin - general protocol)
2. Then: `review-story-against-ticket` if it exists (project-level - overrides/extends the plugin)
3. Confirm which skills are loaded before continuing with the review.

If a ticket ID is provided ($2):
  Review $1 against story $2 $3 $4 $5 $6.
If no ticket ID is provided:
  Review $1 without story tracker comparison.
