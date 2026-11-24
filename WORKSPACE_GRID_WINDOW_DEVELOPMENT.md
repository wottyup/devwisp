# Workspace grid and floating explorer

## Requirement and classification

Allow the workspace browser to show files as responsive tiles and move out of
the narrow right sidebar into a resizable desktop window. Follow Dev Wisp's
practical, calm tool design and existing selectable themes. This is a New
Feature / MINOR change: users gain a grid view and an independently positioned
file browser. Keep existing file editing, search, selection and file operations.

## Implementation sequence

1. Reuse the existing ChatOverlayPanel drag, resize, stacking and saved geometry.
   Add sidebar/window presentation and list/grid view preferences. Releasing
   the right sidebar must give its space back to the conversation.
2. Build a responsive grid for the current directory. Opening a folder navigates
   into it; provide parent navigation and preserve existing tree behavior in
   list view. Tile columns follow container width, and extra rows scroll.
3. Preserve file actions, context menus, multi-selection, editing and search in
   both views. Keep the desktop window non-modal; adapt the browser to a mobile
   drawer without desktop drag controls. Remember view and window preferences.
4. Verify view changes, folder navigation, resizing, persistence and interaction
   with file preview in a browser at desktop and mobile sizes. Run type checking
   and a staged production build without replacing the running frontend.
5. Record validation and limitations, update the release record, and commit
   only this feature locally while preserving unrelated work.

## Validation

- TypeScript project checking passed.
- Chromium desktop (1440×900): list/grid switching, nested-folder navigation,
  parent navigation, current-folder menu target, Ctrl multi-selection and
  context menus passed. Pointer dragging/resizing and keyboard adjustments
  passed; resizing changed the grid column count and released sidebar space.
- Search input and unsaved editor drafts survived repeated docking/undocking
  and closing/reopening the browser. Saved geometry and grid/window preferences
  were restored after page reload.
- Warm, light, dark, pixel, retro, Chinese retro and custom themes passed
  visibility and horizontal-overflow checks. Warm desktop/mobile screenshots
  were inspected.
- Chromium mobile (390×900): a stored desktop window preference correctly used
  the mobile drawer; list/grid switching and folder navigation passed.
- Browser tests mock filesystem/API/WebSocket responses; they do not change
  real user files. No browser runtime errors were reported.
- Production TypeScript/Vite build passed into an isolated recovery directory;
  the running frontend was not overwritten. Only existing bundle-size warnings
  remain.
- Release: New Feature / MINOR, `0.158.0-dev.1`.
- Delivery: local source change only; no service restart or remote push.
