# Template editor

`@samva/editor` is an embeddable editor. Hosts provide an `AsyncEditorHost` and mount
`EditorProvider` plus `EditorShell`. Each provider owns one vanilla zustand store and its
non-rendering persistence spine. The package is built without React Compiler, so subscription
boundaries—not compiler transforms—provide render isolation.

## State invariants

- Never use a module-level store. A provider mount owns a document session. Replacing host identity
  swaps the complete bundle and intentionally discards document-local selection, history, and
  layout. Hosts must keep the host object stable while editing the same document.
- Compute projections of the document in the transition that changes it. Store the resulting
  outline, size, and checks together with the document they came from.
- The host owns render truth for every channel. The editor never compiles: it mounts the render
  the host produced from the compiled template. An SMS or WhatsApp form is read from the authored
  source, and a form change is an exact source replacement (`@samva/markup/edit`) applied through
  `applySourceEdit` with a `coalesceKey`, so typing does not wait on the previous save.
- An email selection is one rendered instance pinned to the revision and fixture it was taken in.
  Its origin is the span the compiler recorded in TSX, HTML or Markdown. A TSX or HTML visual edit
  is a code transform at that span; a Markdown prose edit is a guarded span replacement in the issue.
  Both save the open origin through `DocumentWriter.save`. Foreign Markdown spans in a TSX
  document use the project lifecycle instead. A selection
  the document has moved past is dropped or explicitly re-resolved, never applied to whatever now
  sits at that path. Inside a repeated row of an HTML message the row's `data-key` decides, never its
  position.
- `EditorProvider`'s `onSelectElement` reports only the user's own selection (a canvas click or
  outline row), never the editor rebinding a selection to a newer render. A host that forwards a
  selection elsewhere treats it as a gesture and treats any other selection change as following
  the document.
- A visual edit never leaves the static profile. `applySourceReplacements` runs with a
  `ProfileGuard`, so `checkTemplate` compares the file before and after and refuses an edit
  that introduces an error the source did not already have; the reason reaches the author through
  `sourceEditError` or the review panel. Expression and structural changes show that refusal
  in their review, before the change is made. Class names change only where they are literal (`classNameEdit`); a conditional
  `className` is refused, never overwritten.
- One authored element is one source span, however many times it renders, so an edit changes every
  rendered copy and the controls say how many. An element of a TSX template written in a partial
  (an origin outside the entry) is edited only when the host offers `lifecycle`: the controls read
  the project files through `inspect`, warn that every template using the partial changes, and
  save through `updateFile`. Without it they are read-only and point at Source. Local undo history
  covers the entry only.
- A generated input (`doc.generated`) is on show like an example and is none: it is not in `fixtures`,
  cannot be edited or exported, and gives way to the example once kept. `state/generated-cases.ts`
  asks for the list after a revision settles, off the typing path. What an edit asks of senders
  (`SenderWarning`) is a warning wherever it shows, announced politely from the status bar.
- A visual edit from the inspector or the Design toolbar passes `design` (its label and the
  control that made it) and `target` to `applySourceEdit`. It is an ordinary change on the one
  undo history; its first edit since the last saved version keeps `designBase` for Compare. While
  an edit is on its way to the preview, only an edit to the same `target` is taken: the render's
  origins still point into the held source for that element alone.
- An HTML message (`doc.message`) is edited through the host's `project` capability, never by
  writing its files another way: `planProjectEdit` before offering Save, `applyProjectEdit` bound
  to `message.trace.revision`. `applySourceEdit` sends an edit of the open file there too, so the
  style toolbar and the SMS and WhatsApp forms follow it, and the element controls ask it about a
  shared part. Text typed in a form is on screen before it is checked: a refusal keeps it there as
  unsaved and the next text is tried again. Only Source, where a draft may be wrong for a while,
  and the mending of an entry that does not compile go through the writer. The host owns that
  history, so `undoAvailable`/`redoAvailable` read `projectHistory` when there is one and the
  local stacks otherwise. Text not saved yet lives in `valueDrafts` under the place it is written,
  with the text it replaces, so it follows its words when others move and a change underneath it
  is shown, not overwritten. `state/written-places.ts` finds those words after a change by the
  values around them, never by offset: a draft that may be for another place asks before it can be
  saved, and one whose words are gone shows on no other. A picked image waits in `pickedImages`
  under the file it would replace, with the digest of the image it was picked over, until it is
  saved, dropped or the document closes (`state/picked-images.ts`). Undo names the step the author was shown. A control that closes the
  document goes through the `leave` action, and one that holds typed text itself reports it with
  `useHeldText`, so leaving asks about it.
- `chrome/message-outline.ts` and `chrome/message-values.ts` are pure: the outline, the inspector
  and the request copied for an agent read the same answers. Say who owns a value and who else reads
  its file there, not in a component.
- The store owns saving a version (`saveVersion`) and the save status (`saveStatus`), which the
  status bar, ⌘/Ctrl+S and the assistant's `saveVersion` and `workspace.version` all read. A
  revision the host mints for the source already on screen (a saved version, an ack after its
  render) moves the render with it, so a just-edited element never reads as behind.
- Subscribe to the narrowest state slices. Use `useShallow` for object or array selectors, and read
  handler-only state through `useEditorStoreApi().getState()` at event time. The `actions` object is
  stable and can be selected as one slice.
- Keep queue, revision, and generation state in the non-rendering spine. Components reach it only
  through actions such as save flushing, retry, and reload.
- Do not add zustand middleware. Persistence remains explicit and limited to layout preferences:
  rail and chat widths, whether the chat is collapsed, and the work pane's open and shown tabs.
- The host owns application and server state; the store owns editor-internal state. Do not cross
  that boundary: the editor reads host data through the `AsyncEditorHost` it is mounted with and
  keeps the current document snapshot and its projections (`outline`, `size`, `checks`) beside
  selection, history, draft and layout in its own store.

## Layout

- A docked assistant (`rail.assistant`) sits beside one work pane; there is no third column.
  Every view beyond Preview (Source, Design, Review, Checks) is a work-pane tab, so each is
  reachable at every frame width. Open a view through the store's `openWorkTab`, and reveal the
  host's review through `openReview`, never by writing layout state from a component.
- Without an assistant the top bar owns the Visual | Source switch, the save state and the one undo
  pair; the preview bar owns target, width, appearance, example and compare, and folds the rest into
  its More menu for an HTML message. Do not add a second bar.
- A rail that closes gives focus back to its toggle (`chrome/rail-focus.ts`), and a control that
  leaves with its action hands focus on before it goes.
- The split needs 1280px of editor frame width (`layoutMode === "wide"`); below it the docked
  workspace is a Chat | Preview switch. Both layouts render one tree, so crossing the threshold
  never remounts the host's assistant. Measure against the frame, never the window.
- Fold chrome by its own width with container queries (`@container/preview-bar`,
  `@container/design`), and mark the editor's own controls `data-editor-control` so a phone
  width gives them an invisible 44px hit area; never draw a control larger to meet it.
- Build chrome from the shadcn components in `src/ui` (Base UI with the `base-nova` classes,
  copied, not wrapped) and Tailwind utilities on shadcn token names. Do not hand-roll a button,
  menu, popover or tooltip, and do not edit `src/ui` away from shadcn's classes; compose instead.
- A chrome part renders through `usePart`: one `data-slot`, its state as data attributes,
  `className` (string or function of state) merged with tailwind-merge, and Base UI's `render`.
  A new part or state attribute is documented in the README's parts table.
- A host's `toolbar.actions` button is an `EditorToolbarButton`, not the host's own button, so it
  keeps the top bar's size and folds its label when the bar does. It folds on `layoutMode !== "wide"`,
  which is where `topbar.tsx` folds Preview; change the two together.
- Secondary controls (tab close, per-row actions) use `revealOnRowHover`: shown on hover or
  keyboard focus, always shown where the device cannot hover.

## Chrome copy

Built-in chrome (canvas, rails, inspector, lifecycle) and host contributions are customer
surfaces. Label the thing, not the mechanism: say what the author has and can do next ("2 changes
not in a version yet", "No preview yet", "Saved as version 13"), never the machinery behind it
(Git, commits, revisions, renders, builds, internal paths, tool names). Expandable content signals itself with a
chevron, hover fill or tooltip, not a "Details" or "More" label. Numbers are measured and current,
never hard-coded. Host panels own their transport copy under the same rules.

## Verification

- Run tests with the package scripts: `bun run test` (Vitest, under this package's
  `vitest.config.ts`), not bare `bun test`, which starts Bun's own runner. The Chromium browser
  suite (`test:browser`) builds `@samva/markup` first.
- Extend `tests/context.test.tsx` for subscription/render-isolation behavior,
  `tests/facade.test.ts` for the host facade lifecycle, and `tests/contract.test.ts` for the shapes the
  host contract refuses.
- Test an HTML message on `tests/html-host.ts`, which compiles a small two-message project and keeps
  its history as a real host does.

Use the real `EditorProvider` with a controlled `AsyncEditorHost` in component tests; do not replace
the package boundary with a second mock state model.

The browser suite has Chromium, Firefox and WebKit projects. An engine skip names one spec and one
reason, and is listed here:

| Spec                                               | Skipped in      | Reason                                                                  | Covered there by                                                                                                                                                           |
| -------------------------------------------------- | --------------- | ----------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `divider.spec.ts`, "a touch drag resizes the chat" | Firefox, WebKit | Playwright can move a finger only through Chromium's DevTools Protocol. | "a touch pointer on the divider drags the chat and lets go": dispatched touch pointer events and `touch-action`, not the engine's own gesture handling or pointer capture. |

Two specs take another route in Firefox without skipping:

- `interaction-accessibility.spec.ts`: headless Firefox computes `scrollbar-width: none` for every
  element, so the theme tests read the declared value from the stylesheets there.
- `markdown-source.spec.ts`: Playwright's Firefox can leave focus in the preview frame on the first
  click back into the page, so `clickIntoField` clicks twice there.
