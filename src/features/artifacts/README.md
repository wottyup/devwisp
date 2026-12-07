# Static plan previews

The standalone Development tools window has been removed. Plan cards in assistant
responses remain available. `PlanRequest` is retained as a reusable component for
future hosts; there is currently no standalone plan-request entry.

An assistant response can contain a closed, top-level `devwisp-plans` code fence:

````markdown
```devwisp-plans
{"schema":1,"id":"page-design","version":"1","title":"Page designs","plans":[{"id":"focused","title":"Focused","description":"A compact navigation with a wide reading area.","preview":{"kind":"html","content":"<h1>Focused workspace</h1>"}}]}
```
````

Each set has 1–4 proposals with stable IDs and an explicit version. A preview is
either self-contained static `html`, an `image` with an existing path on the
development computer, or `none` with a reason. Limit HTML to 100,000 characters and
the complete JSON to 250,000 characters. Unknown schemas, conflicting versions,
invalid fields and unfinished fences remain readable source. At most three sets
are rendered per message.

HTML runs in an opaque sandbox, with scripts, navigation, forms and network
resources disabled. Use inline CSS and optionally small raster data images.
Workspace images use the existing authenticated image endpoint; supported types
are PNG, JPEG, WebP and GIF, up to 8 MB. Preview loading is lazy, with retry and
enlargement. Mobile layouts switch between proposals instead of squeezing cards.

Choose a proposal, write up to 5,000 Unicode characters of feedback, and click
**Add to composer**. The operation targets the original verified conversation and
pane, including when the user changes conversations while it is pending. It
preserves the current draft and appends a Markdown document with the exact set,
version, canonical content revision, source message/turn and feedback. Image
choices include the displayed image bytes and their revision; HTML choices include
the original HTML snapshot. Explicit sending uses the existing attachment,
translation and queue paths. Sent/history messages show a distinct selection card.

Choices, feedback and selection records use IndexedDB on this browser/device.
Public version and canonical revision have independent histories. An unconfirmed
append retains its immutable command; retry uses the same request ID. A confirmed
receipt releases the stored image command, retaining only lightweight history.
Retries respect intentional edits or deletions in the draft and do not restore
removed attachments. No cross-device synchronization is provided.

`PlanDraftBinding` is supplied by the production workbench host. It binds the
paired owner, machine, original conversation, pane and target version, and exposes
only `append` and authenticated `readImage`. Missing/deleted targets fail visibly
and retain the choice. Static preview frames receive neither these functions nor
authentication credentials. This module adds no model, approval or send protocol.

## Mermaid diagrams

A closed top-level `mermaid` fence in a message renders as a diagram, with
controls to show or copy its source. The first supported types are flowchart,
sequence, class, state, entity relationship and pie. Graphs load near the
viewport. Rendering uses a shared opaque sandbox, and its resulting SVG is
sanitized before display in a separate scriptless frame. External resources,
links, custom styles and diagram configuration directives are unavailable.
Incomplete, unsupported, invalid and oversized diagrams remain readable source;
the original message text stays unchanged. Longer diagrams scroll inside the
message instead of widening the page.

## Mathematical formulas

Use `$...$` for inline math, or put `$$` on separate lines around a display
formula. A standalone `$$...$$` line also works. Formulas scroll within the
message as needed; display formulas have a copy button. Currency, escaped
dollars, code and unfinished or invalid formulas retain their original text.
The renderer runs without trusting LaTeX commands that request links, HTML or
external resources; formula fonts are included in the local application build.

Attachment improvements (E23), interactive result actions (F2) and task-result
aggregation (F3) are separate work.

Tests: `node --test tests/features/artifacts/planModel.test.mjs` and
`node tests/features/artifacts/app.browser.mjs`. The browser test uses the actual
App and production workbench/workspace routes; native engine history, sends,
translation and WS are controlled local fixtures. Existing Playwright, Chromium
and Python can be supplied through `DEVWISP_PLAYWRIGHT_MODULE`,
`DEVWISP_CHROMIUM_EXECUTABLE` and `DEVWISP_PYTHON`.
Mermaid checks: `node --test tests/features/artifacts/messageFences.test.mjs`
and `node tests/features/artifacts/diagram.browser.mjs`.
Formula parsing checks: `node --test tests/features/artifacts/mathSyntax.test.mjs`;
the same real-App browser script also exercises formulas.
