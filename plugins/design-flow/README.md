## Agentic Design Workflow

A Claude plugin for collaborative product and UI design exploration. This plugin sits upstream of [story-flow](https://github.com/Intai/story-flow), helping teams define product requirements, establish visual design systems, and create UI designs before development begins.

### Prerequisite

- Chrome DevTools MCP: Run `/mcp` to verify connection status.
- Story tracker MCP (optional): If you use a story tracker, add its MCP server to your project's `.mcp.json`. Then run `/mcp` to login and verify the connection status.
- ffmpeg (optional): Extracts frames from video recordings when creating stories.

### Steps

1. 🤖🧠 **Explore product design for a feature** \
   Use product-designer subagent to bounce ideas and create a product design in markdown. \
   Discuss user needs, edge cases, business requirements, and acceptance criteria collaboratively with Claude to produce a clear product specification.

2. 🤖🧠 **Create a style guide** (one-time setup, skip if already established) \
   Use ui-designer subagent to bounce ideas and establish design system foundations: color palette, typography, spacing, component patterns, and accessibility standards. \
   This ensures visual consistency across all features.

3. 🤖🧠 **Design UI layouts** \
   Use ui-designer subagent to create UI layout designs in ASCII wireframe format according to the product design. \
   Bounce ideas with Claude to review the layouts for clarity, usability, and responsiveness.

4. 🤖🧠 **Create UI designs** \
   Use ui-designer subagent to create UI designs in static HTML files according to the style guide and layout designs. \
   Iterate with Claude to review and finalise design details.

5. 🤖🧠 **Create epics and stories in your story tracker** (skip if already tracked) \
   Use the story tracker MCP to create epics for the feature and break it into stories from the product design, UI designs, meeting transcripts, and video recordings, story-pointed against your project's reference stories, so the work is ready for grooming. \
   Review the breakdown and story points collaboratively with Claude before continuing. As you repeat this across features, your epics form the project roadmap.

   Prompt: \
   `/create-backlog @path/to/product-design.md path/to/kickoff.mp4 path/to/kickoff.vtt` to create an epic, or \
   `/create-backlog @path/to/product-design.md PROJ-120` to add stories under an existing epic. \
   Sources can be paths, folders, design URLs, and ticket IDs.

   **Then:**
   1. Groom, refine, and confirm the story points with the team before continuing to development.
   2. Continue on story-flow [step 1](https://github.com/Intai/story-flow#steps) to create the technical story markdown according to the designs and team discussions.

### Outside the Workflow

- **Refine stories to be ready** \
  Prompt: \
  `/refine-backlog STORY-123 STORY-456` to refine stories, or \
  `/refine-backlog EPIC-120` to refine the stories under an epic.

  Review each user story as a business analyst would, against a Definition of Ready. After your approval, Claude improves the descriptions and acceptance criteria, and posts open questions as comments for the BA or product owner. Define your team's own Definition of Ready in a project-level `refine-backlog-stories` skill to override the default.

### Installation

Add the marketplace to Claude Code:
```
claude plugin marketplace add Intai/story-flow
```

Browse and install the design-flow plugin:
```
/plugin
```
