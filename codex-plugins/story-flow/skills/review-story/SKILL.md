---
name: review-story
description: Review a story markdown file, optionally against a story tracker ticket.
---

# Review a Story

Resolve a required story markdown path and optional ticket IDs from the user's request. Recognize ticket IDs such as `PROJ-123`, `86d2uf1mh`, `4821`, and `AB#4821`. If the story path is absent, ask for it.

Load skills in this order:

1. `story-flow:review-story-against-ticket` — plugin protocol
2. `review-story-against-ticket` if it exists — project-level override or extension

Confirm which skills are loaded before continuing with the review.

If one or more ticket IDs are present, review the resolved story markdown file against those stories. Otherwise, review the file without story-tracker comparison.
