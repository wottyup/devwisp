# Shared components

## Buttons

`Button.css` is loaded once after the application stylesheet. In dark themes,
selected controls receive the `#2c2c2e` fill and a light foreground. Terminal
actions and close buttons use that fill as well. An open terminal has no extra
selection border; keyboard focus feedback remains available. Other unselected controls keep
their existing surface and hover styles. Selected native buttons, role-based
controls, attachment buttons and sidebar action links use the same rule. Keep
the control and its state in the same compound selector; whitespace between
them would target descendants instead of the button itself. Content rows, theme
choices, composer controls, floating composer menus and semantic
send/delete/approval actions retain their own states.

## Icons

Use the shared exports from `Icons.tsx` for action glyphs. Animated registry and
static Lucide icons share a default `strokeWidth={2}`, matching the development
tools button. Passing `undefined` must not erase the registry SVG's default
stroke and let browsers fall back to 1px. Explicit `strokeWidth` and
`absoluteStrokeWidth` continue to work. Existing theme colors, disabled states,
brand marks and loading bars retain their own semantics.

## Loading

`LevelBars` renders the UI Moments five-bar loading animation, with the supplied
1.4-second period and staggered timing. It uses `currentColor` and accepts icon
`size`, SVG attributes and refs. Inline sizes stay small; use `size={63}` for a
standalone indicator with `role="status"` and an accessible label. Decorative
indicators remain hidden from screen readers when adjacent text names the state.

Existing `LoaderCircle` imports alias this component. Icons marked with `spin`
or `ssh-mcp-spin` also render the same bars while busy, preserving the static
icon when idle. Legacy rotation classes cannot rotate the bar container.
CSS transforms animate the bars without timers or extra React renders; reduced
motion pauses the animation. The original MIT license is retained under
`public/third-party/ui-moments-level-bars-LICENSE.txt`.

## Drawer

`Drawer` wraps Animate UI's Base UI drawer for utility panels and anchored popovers. Pass a
controlled `open`, `title` and `onClose`. An optional `containerRef` points to the
current workspace; otherwise the portal mounts under the nearest workspace/theme
root (or document body), outside message containment and composer filters.
The portal inherits live theme and text preferences. A local anchor only locates
that theme root; it does not contain the fixed overlay.
The shared surface and borders include dark defaults when a standalone theme
portal does not inherit `--panel` or `--line`; panel variants reuse this surface.

The default right placement slides in and supports swipe dismissal. All placements restore focus,
and respects reduced motion. Contents stay mounted while closed. It is non-modal
so existing portalled menus and file editors remain interactive; the backdrop
dismisses unanchored panels on click. Drawers opened later appear above earlier drawers; Escape closes only the top
drawer. `layerPriority` can keep a parent utility below its child panels when
switching layouts (the file browser uses `-1`). Native image/approval dialogs handle their own keys.
An optional `onEscape` can dismiss a nested search or menu
before closing the drawer.

Set `widthStorageKey` to enable a left-edge resize handle and remember its width.
Drag or use Left/Right (Shift for larger steps), Home/End for the limits, and
double-click to reset. Viewport changes clamp the visible width without replacing
the saved preference. Resizing does not trigger swipe dismissal.

Use `header`/`footer` for existing controls and status, `defaultWidth` for each
feature’s initial width, and `maximizable` for a full-width view that restores the
previous width. `initialFocusRef`, `returnFocusRef` and `closeButtonRef` preserve
search focus and editor integrations. `closeDisabled` blocks all dismissal paths
while saving; `onCloseComplete` releases large preview content after the exit
animation. Open/close animations take 140/100 ms.

Use `placement="center"` for a centered floating window, as used by image
previews. It leaves vertical space around the panel, scales/fades in rather than
sliding from the edge, and expands to the available viewport when maximized.
Width resizing stays symmetric around the center. `placement="top"` keeps search
panels horizontally centered near the top (12px on mobile). These placements use
scale/fade transitions rather than side swipes. The default remains `right`.

Use `placement="anchor"` with `anchorRef` for compact composer utilities. The
popover opens above its opener when space permits, otherwise below, and clamps
to the visual viewport with an 8px margin. `defaultWidth` controls its width;
`anchorComposerWidthRatio` optionally uses a fraction of the surrounding
message composer width on mobile. Set `anchorAlignToComposerEnd` to align the
popover's right edge with the message composer and cap its width to that input.
Scroll, resize and content size changes update
its position. Anchored popovers have no backdrop, resizing or maximize controls;
outside pointer interaction closes the top popover without consuming the click.
Set `returnFocusRef` to the opener for Escape/close focus restoration. Placement
stays stable during exit animation; observers and animation frames are cleaned up.

`ChatOverlayPanel` is a compatibility adapter: floating content uses this Drawer;
it respects `initialPlacement` (default `center`), and its docked variant remains in the file sidebar. Image previews and annotation
editors use the same Drawer. Approval requests and confirmations keep their
existing semantics. Context menus, hover
statistics, source hints and model menus remain anchored controls.

Pass an optional `triggerRef` to keep the close button at the opener's screen
position and size as themes, header layouts and viewport dimensions change.

## Tooltips

`TooltipProvider` is mounted once in `main.tsx`. It also handles elements rendered
through portals, disabled controls and file names, without adding trigger wrappers.

New components can use the public component:

```tsx
import { Tooltip } from './common/Tooltip'

<Tooltip content={ui('复制')} placement="bottom">
  <button type="button" aria-label={ui('复制')} onClick={copy}><Copy /></button>
</Tooltip>
```

For existing markup, `data-tooltip={ui('说明')}` uses the same component. Optional
`data-tooltip-description` adds a secondary line; `data-tooltip-placement` accepts
`bottom` (default), `top`, `right` or `left`. An empty tooltip suppresses inherited
ancestor hints. Keep accessible names on icon buttons and use `ui` for UI copy.

Do not use the HTML `title` attribute for hover hints. Component props named
`title` that render headings are unrelated and should retain their meaning.

The bubble inherits its theme and font, uses the browser's top layer where
available, and stays inside the viewport. Hover and keyboard focus show it;
Escape dismisses only the hint. Moving away, clicking, scrolling and removing
the trigger close it. Touch interaction keeps its existing single-tap behavior.
