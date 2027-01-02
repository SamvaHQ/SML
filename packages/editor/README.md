# @samva/editor

Embed Studio in a React application. The host compiles a message, renders an example and
supplies its source and diagnostics. The editor displays the result and maps selections back
to the HTML, SMS text or Markdown issue that the host allows the author to edit.

## Entry points

| Subpath                     | What it is                                                                                                  |
| --------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `@samva/editor/host`        | The host an embedder implements (`AsyncEditorHost`), with the contract's types and errors                   |
| `@samva/editor/host/effect` | The host for an Effect codebase (`EditorHost`), and `toAsyncHost`, which adapts it                          |
| `@samva/editor/shell`       | `EditorProvider`, `EditorShell`, contributions, `useEditorShell`, icons (`EditorGlyph`) and toolbar buttons |
| `@samva/editor/channels`    | SMS/WhatsApp form reads and exact source edits over the authored source                                     |
| `@samva/editor/mock`        | An in-memory host + sample document for the harness and tests                                               |
| `@samva/editor/styles.css`  | The chrome's editor-specific tokens + component CSS (see below)                                             |
| `@samva/editor/base.css`    | Optional neutral light/dark base tokens for hosts without their own theme                                   |

## Writing a host

A host is plain promises and callbacks. `document.open` subscribes to changes before it returns
the snapshot, `writer.save` resolves the new revision or rejects with `DocumentConflict`, and
every other capability (`fixtures`, `assets`, `lifecycle`, `versions`, `theme`, `project`, `sections`, `designs`) is optional. `dev/promise-host.ts`
is a complete one in under a hundred lines. A host already built on Effect implements
`EditorHost` from `@samva/editor/host/effect` and passes `toAsyncHost(host)`.

`effect` is a peer dependency, so the editor and the host share one copy. `@samva/editor/host` is
the stable contract: plain promises that do not change with Effect. `@samva/editor/host/effect`
speaks Effect's own types, so it follows Effect's major versions.

## Using the shell

```tsx
import { EditorProvider, EditorShell, LockedAction } from "@samva/editor/shell";

<EditorProvider host={host} checks={checks} icons={{ eye: MyEyeIcon }}>
  <EditorShell
    contributions={[
      { slot: "frame.start", id: "nav", render: () => <AppNav /> },
      {
        slot: "rail.assistant",
        id: "assistant",
        render: (controls) => <Assistant {...controls} />,
      },
      {
        slot: "toolbar.actions",
        id: "send",
        render: () => <LockedAction label="Send" title="Send" upsell={sendUpsell} />,
      },
    ]}
  />
</EditorProvider>;
```

A contribution names the region it lands in: `frame.start`, `toolbar.leading`,
`toolbar.actions`, `document.switcher`, `rail.assistant`, `rail.review`, `rail.footer`, `panel`,
`menu.name`, `menu.more`, `canvas.overlay` or `statusbar.headline`. The editor owns each region's
layout. A region that holds one thing refuses a second contribution, and an id used twice fails, so
a host bug is loud.

- `rail.footer` holds what belongs to the project rather than the message, at the foot of Blocks.
- `panel` is a surface of the host's own. It opens over the panel beside the message, or as a sheet
  on a phone, stays mounted so what was typed in it is kept, and gets `close`. `dock: true` adds a
  button for it to the phone's bar and to Write's.
- `menu.name` and `menu.more` add rows to the document name's menu and to More: an `onSelect`, or an
  `href` for a link.

A control inside a contribution reads and changes the layout around it with `useEditorShell`:

```tsx
import { useEditorShell, type EditorContribution } from "@samva/editor/shell";

const BriefRow = () => {
  const { panel, openPanel } = useEditorShell();
  return (
    <button type="button" aria-expanded={panel === "brief"} onClick={() => openPanel("brief")}>
      Brief
    </button>
  );
};

const contributions: ReadonlyArray<EditorContribution> = [
  { slot: "rail.footer", id: "brief-row", render: () => <BriefRow /> },
  {
    slot: "panel",
    id: "brief",
    label: "Brief",
    icon: <NotesIcon />,
    dock: true,
    render: ({ close }) => <Brief onDone={close} />,
  },
  { slot: "menu.more", id: "send-test", label: "Send a test", onSelect: sendTest },
];
```

It answers `width` and `layout` (the editor's own box, never the window), `view` (`design` or
`write`), the open `panel`, whether `blocks` are in view and whether Explore is open, with a way to
change each, and `openAssistant(prompt)`, which puts words in the assistant's composer.

A `toolbar.actions` button should be an `EditorToolbarButton` so it matches the top bar's own
buttons: it takes an `icon`, a `label` and the usual button props (`onClick`, `disabled`,
`data-testid`), draws a ghost button at Preview's height, radius, type and icon size, and folds to
the icon with the label as its tooltip and accessible name exactly when the top bar folds its own
labels: every frame narrower than 1280px, and a wider one whose labels do not fit beside the
document's name and brand. It forwards its ref and props, so a Base UI `render`
target such as a popover trigger can use it. **Publish** ends the bar. Without a
`publish` the saved versions come before the host's actions, so the last of those ends it:

```tsx
import { EditorToolbarButton } from "@samva/editor/shell";

<PopoverTrigger render={<EditorToolbarButton icon={<ClockIcon />} label="History" />} />;
```

### Layout

The editor lays itself out by the width of its own box, so it does the same in a page's column as in
a window of that size:

| `data-layout` | Width       | What stands beside the message                                               |
| ------------- | ----------- | ---------------------------------------------------------------------------- |
| `wide`        | from 1280px | Blocks and the panel                                                         |
| `standard`    | 1090–1279px | The panel. Blocks open beside it from the bar over the message               |
| `narrow`      | 761–1089px  | Nothing. Blocks open over the message, and the panel beside it               |
| `phone`       | to 760px    | A bar at the foot with Blocks, Write, Assistant and Explore, each in a sheet |

Each layout remembers what was open in it. Crossing from one to another remounts nothing, so a
half-typed prompt or value is there on the other side.

Without an assistant, or with one that has `placement: "panel"`, a message stands between its
**Blocks** and one panel. The panel is the host's assistant until something in the message is
selected, and then the controls of that part, with a way back. Both stay mounted. On a phone the
panel is a sheet under the message, and the selected part stays in view above it. There the
assistant has a button for the whole height, and takes it by itself while an on-screen keyboard is
up; the message, its selection and its scroll are as they were on the way back. An SMS or WhatsApp
form stands beside its preview, and beside the assistant when there is one; where they do not fit,
each is a tab.

A `rail.assistant` contribution without a `placement` puts the host's chat beside one **work pane**. The work pane's
tab bar always has Preview; the author adds Source, Design (layers beside the inspector),
Review (the `rail.review` content, offered only when the host contributes one) and Checks from
its "+" menu and closes them again. The open tabs, the shown tab, the chat width and whether the
chat is collapsed persist per browser like the other layout preferences. From 1280px of editor
frame width the chat and the work pane sit side by side with a draggable divider (280–640px,
dragging below 140px collapses the chat); below it a Chat | Preview switch shows one at a time,
starting on the chat unless `EditorProvider`'s `initialPane` is `"preview"` (for a host whose own
app is the conversation), and Preview carries a dot when the host changed the email while the
chat was shown. The host's
assistant stays mounted across those changes. Without an assistant the shell keeps the blocks,
canvas and inspector. An HTML email's top bar holds a **Design | Write** switch, with its source
under More; every other message holds Visual | Source. A host that composes its own top bar without
`EditorTopBar` places `EditorViewSwitch` in it. On a phone the preview starts at phone width, and
focus returns to the button that opened a panel when it closes.

Over an HTML email the canvas bar holds Blocks, **Add block** while Blocks are shut, the version
picker, the example, and **View**: desktop or phone width, light or dark, email or web page, compare,
zoom, open in a new tab and refresh. On a phone View is under More. Above any other message and beside
a docked assistant, the preview bar holds the version picker (with the `lifecycle` capability; an
older version is restored only after the author confirms), the desktop/phone width, the fixture
picker, the size readout, open in a new tab and refresh. The canvas zooms from 50% to 200% or
fits its pane, by its floating control, a pinch, or ⌘ (Ctrl off macOS) with +, − and 0.
Keypad + and − work too. With focus in the editor frame, ⌘S (Ctrl+S off macOS) saves a version
when the host provides that action; menus, dialogs and Base UI popups do not trigger it.
Escape closes what stands over the message in the narrow and phone layouts.

### Editing a message

A document that carries `message` (a `MessageSource`: the compiler's trace, the files it read, and
which messages read each) gets controls made for it:

- **Blocks** lists what a reader meets, in order: the headline, text by its words, details, two
  columns with what is in each, the button and the images. A block whose words come from somewhere
  else says so (Shared, Worked out), and one that only a phone or a desktop shows says that. A switch
  over the list shows every element instead.
- **Write** sets the same words as one manuscript, with the message beside it where there is room.
  Words are saved as their writer leaves them, unless the change reaches another message or asks more
  of a sender; those say so and wait for Save.
- The inspector leads with each value a selected part shows: the text to change, the `file:line` it
  is written at, and who else uses that file. A translated string is edited in its language file, a
  value the app sends in the example on screen, an image as a file. A computed value links to its
  calculation. **Copy for an agent** puts the message id, revision, example, places and any unsaved
  text on the clipboard.
- With nothing selected the inspector lists the files the message reads and opens each in Source.

With the `project` capability those edits are saved where they are written. The editor asks `plan`
first and shows which messages change, or why the edit is refused; `apply` is bound to the revision
it was read from. Look, markup and block edits from the element controls and the style toolbar go the
same way, in the message or a part it shares. Text typed in an SMS or WhatsApp form is applied as it
is typed, with `{ typing: true }`, so the host can keep the run as one step to undo; text it refuses
stays in the form, unsaved, until it is mended. The host keeps the history, so Undo covers every file the message reads, names the
file when it is not the open one, and refuses to step over a newer change. Drafts of message text and
example values survive a change elsewhere. A change to the same words asks which to keep, and one that
makes the same change lets the draft go. An image that changed after its replacement was picked, which
the digests in `message.images` tell, asks too. `earlier` and `compare` put a **Compare** menu above
the canvas: what changed as a list, then both messages at the same example,
width and appearance. `changes` is null when either message cannot show the example or the open source
does not compile, and the editor then says that what changed is not known. Comparison covers email.

Two optional capabilities show the message with inputs its examples do not hold. `fixtures.cases`
returns them, and the picker lists them under Generated; `fixtures.view` takes the `id` of one. The
document then carries it as `generated`, with `render` null and the reasons in `generated.findings` when
the message refuses it, while `diagnostics` stay those of the message and its own examples. The editor
asks for cases once a revision has settled, never for each keystroke. `project.keep` writes one as an
example of the message; with `{ plan: true }` it returns the file as `content` and writes nothing. Leave
either out and its controls are absent.

An edit can ask more of the code that sends the message while every example looks the same. A host
reports that as `warnings` on the result of `plan` and `apply`, and as `sender` on a comparison:
`compared` with its warnings, or `unknown` with the reason when one version does not compile. The editor
shows them before Save, under Checks and in Compare, and never holds an edit back for one. A change
carries `variables` when the inputs of the message are not the ones it was opened with.

#### Blocks, typefaces and missing fields

With `project`, the blocks a message writes itself can be moved, copied, removed and added to: by
dragging a row of Blocks, with its up and down buttons, or from the panel. A new heading, text,
button, note, divider or pair of columns starts in the theme's own colors and type. Whatever a shared
component or a layout holds is edited there, after the editor says which messages read it.

A message can stand in a shared card, between a header and a footer. Blocks then lists what is in the
card, and it is moved, styled and added to like any other, inside the card. This needs the card's own
file to do no more than stand around its `<slot>`. Any other component stays one block.

- **Arrange** in the panel puts a block beside the next one, boxes it, and takes columns or a box
  away again. Columns have a ratio and a gap, and on a phone they stack, stack in the other order, or
  stay side by side. They stack below 600px, where tables do too.
- **Advanced styling** sets padding, inset, space, line height, surface, border and corners, and where a
  block shows. Each has a base and a value of its own below 480px, and each goes back to the base
  alone. A block that repeats for a list asks before it changes, because every row does.

- **Text** is edited whole, with its fields as `{{ customer.firstName }}`. **When a field is missing**
  chooses between showing nothing, other words, and leaving the part out. Other words are a default in
  the message's `prepare.js`; the editor writes one only where it can read back what it wrote, and
  otherwise says why and leaves the file alone.
- **Typeface** offers the theme's roles, which change with the theme, and fixed faces, which are written
  on the part with what to show without them. Each is sampled in the part's own words, long words or
  other scripts, and the panel names what a mail app without the face shows.
- **Alignment, spacing, corners and color** are utility classes on the part. A class is written as
  important (`text-center!`) only where the project's own CSS already sets that property on the part.

A host adds to this with two flags, and leaves out what it does not support:

- `project.addsFiles: true` says that `plan`, `apply`, `undo` and `redo` take the new files an edit
  brings in `adds`, all or none. It turns on adding and cropping images and a first `prepare.js`.
- The `sections` capability keeps sections for other messages. `save` takes a range of the open
  message, `plan` and `insert` put a copy beside a section, and answer `kind: "inputs"` for fields the
  message lacks, which the editor then asks about. Build them on `extractSection` and `planSection`
  from `@samva/markup/edit`; a host decides where sections are stored and who sees them.

While a file the message reads is broken, the host keeps sending the last good render and
`message` with `preview.status` `"stale"`. The message stays on screen, visual edits wait, and
Source stays open. When only the example cannot be shown, `message` is the current one, and any of
its files can be mended in Source.

#### Explore

A host with the `designs` capability offers **Explore designs**: the message as it is beside another
layout of it, at the same width and appearance, with one button that applies the one on show. It works
on a message with `project`, whose history then holds the change as one step.

```ts
designs: {
  status: "ready",
  api: {
    list: async ({ revision, keep, density }) => ({ ok: true, choices }),
    render: async ({ choice, ...request }, { signal }) => ({ ok: true, digest: choice.digest, ...drawn }),
    apply: async ({ choice, ...request }) => result,
    refine: { actor: "Acme assistant", usage: "Uses one request", run },
  },
}
```

- `list` is asked again whenever a setting changes, so it makes its choices without a model and writes
  nothing. Three are shown, best first. `keep.style` leaves colors and type alone. `keep.artwork` leaves
  the message its pictures, and starts on where there is one. `density` is Airy, Compact or Bold.
- `render` draws one choice at the revision and example it was asked for. `signal` aborts once nobody is
  waiting for it.
- `apply` gets the `digest` that was on screen. Refuse it as `stale` when the choice would now be
  another.
- `refine` makes choices from the author's own words, on a press of its own button only. `actor` and
  `usage` are on show before that, and Cancel aborts its `signal`. Leave it out and there is no field.

Build the choices on `readStructure`, `planDesign` and `designDigest` from `@samva/markup/edit`. Lay out
`readStructure(source, file, files).body`, and pass `protect: true` so that no words, links or fields
change. Nothing is applied when the message has moved on: the editor says so and offers to look again.

The editor asks before **Back**, `EditorMessageSwitch` or closing the page drops an edit that is in
no file yet, and writes one still on its way first. A host whose own navigation closes the editor,
such as a router following the browser's Back, puts it behind the same question with
`useEditorLeave`, called inside `EditorProvider`:

```tsx
import { useEditorLeave } from "@samva/editor/shell";

const { unsaved, leave } = useEditorLeave();
if (unsaved()) leave(() => navigate(next));
else navigate(next);
```

`leave` never calls back when the author stays.

`EditorMessageSwitch` goes in the `document.switcher` slot of a host whose catalog holds the same
message on several channels or in several languages:

```tsx
import { EditorMessageSwitch } from "@samva/editor/shell";

<EditorMessageSwitch
  variants={[
    { id: "templates/shipped/email.html", channel: "email" },
    { id: "templates/shipped/sms.txt", channel: "sms" },
  ]}
  value={openId}
  onSelect={open}
/>;
```

### Design mode and pins

The preview bar's **Design** switch makes a click on the email select it for editing: a toolbar
on the element steps out to its container, moves, duplicates or deletes it, and beside a docked
assistant the element's properties sit next to the email. An edit from the toolbar, the
properties or the fixture data is an ordinary change to the draft, on the same undo history as
Source: the draft the host renders holds it, and the status bar counts it among the changes not
in a version yet. A dock under the email offers undo, redo and a locked compare with the preview
from before the first edit since the last saved version. Design can be left with changes, and
waits while `previewBusy` reports an assistant turn, so the two never edit the email at once.
While an edit is on its way to the preview, the element's panel keeps its controls: the control
that made it shows as pending, further edits to the same element are taken, and other elements
and block edits wait without hiding their controls. A refused edit says why under the controls,
with Undo. For a shared component, the project plan lists every affected message before the host writes the change.

The status bar owns saving: "2 changes not in a version yet" with **Save version**, "Saving
version…", "Saved as version 13" (the number the host's `versions` returns), or "Couldn't save:
…" with Retry. The draft itself autosaves quietly; its last write is in the status's tooltip, and
only a write that fails shows in the status. A menu beside it discards the changes after a
confirm, back to the saved head through `lifecycle`, or to the version this session saved.
⌘/Ctrl+S saves a version. Without `versions`, the status reports the draft's own writes:
"Saving…", "Saved", or "Couldn't save: …" with Retry.

With `project` the top bar says where an edit is kept, beside the message's name. With `versions` too it
tells the draft from a version: "Draft saved", "Unsaved edit" for words still waiting for their own
Save, "Saving version…", "Version 13 saved" or "Version not saved". Neither bar calls anything saved
before the host has answered, and until `savedRevision` has, the status bar says "Checking…".

The Design tab and the properties beside the email speak the author's language. Layers list
the blocks and elements the template wrote, by component name or a plain
word (`Heading`, `Text`, `Image`), and leave out the tables and cells the compiler renders them
into; the compiler's authored marks decide which is which. The properties edit the selected
element's text (data fields stay pills, named the way an author says them with the active
fixture's sample beneath), image description and size, component settings, colors from the
resolved theme (one field per property showing the color in use, opening a list grouped by
brand, this email, theme and default theme, with Inherited and a custom hex), the theme's font roles, type size
and weight, alignment, and padding or spacing. Each control shows what the element renders with,
read from the canvas when the element sets no class. A host's `theme` capability supplies the
resolved theme, brand included; without it the editor resolves the project's stylesheets through
`lifecycle` with `themeTokensFromStylesheets`, which hosts can also call from `@samva/editor/host`
(over the compiler's default theme; pass `brandSpecifier` when the project imports its brand
by a specifier other than `samva:brand`). Each change is a class or
prop edit, staged like the toolbar's. **Advanced** keeps the raw props and classes and the
block edits, and the Source tab keeps the whole template.

Beside a docked assistant the **Pin** switch makes a click drop a numbered pin on an element. A
tray under the email lists the pins with a note each, removes one (the rest renumber) and clears
all after a confirm.

`EditorShell` takes two preview signals from the host:

- `previewBusy` — the host is producing a change the author will see (an assistant turn at
  work). The preview bar runs a thin progress line while it is true, as it does for the editor's
  own waits.
- `onOpenPreview` — opens the current preview in a new browser tab; omit it where the host has
  no page for that.

A host that knows the size of the email as sent reports it on each render as
`EmailRender.sentBytes`. The size readout and the Gmail clipping check then measure the sent
email; without it they measure the preview and say so.

### Composing the chrome

`EditorShell` is a thin assembly of parts, and a host can assemble them itself. `EditorRoot`
takes every `EditorShellProps` prop, measures the frame, provides what the parts read, and
renders its children in order:

```tsx
import {
  EditorProvider,
  EditorRoot,
  EditorStatusBar,
  EditorTopBar,
  EditorWorkspace,
} from "@samva/editor/shell";

<EditorProvider host={host}>
  <EditorRoot contributions={contributions} className="rounded-xl border">
    <EditorTopBar className={(state) => (state.layout === "phone" ? "px-2" : "px-4")} />
    <EditorWorkspace />
    <EditorStatusBar render={<footer className="bg-muted/40" />} />
  </EditorRoot>
</EditorProvider>;
```

Every part follows Base UI's and shadcn's conventions:

- it renders one element with a `data-slot`, and its sub-parts carry their own;
- `className` merges with the part's classes through tailwind-merge, so a host utility wins,
  and it may be a function of the part's state;
- the state is also on the element as data attributes (`data-layout="phone"`, a bare
  `data-busy` while true), for Tailwind `data-[…]:` variants;
- `render` swaps the element for the host's while keeping the part's props and behaviour.

| Part (export)            | `data-slot`                 | State attributes                                                                           | Sub-part slots                                                                                                                                                                                                                                            |
| ------------------------ | --------------------------- | ------------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `EditorRoot`             | `editor`                    | `data-layout`, `data-docked`, `data-busy`                                                  |                                                                                                                                                                                                                                                           |
| `EditorTopBar`           | `editor-top-bar`            | `data-layout`                                                                              | `editor-top-bar-title`, `editor-top-bar-name`, `editor-top-bar-actions`                                                                                                                                                                                   |
| `EditorWorkspace`        | `editor-workspace`          | `data-layout`                                                                              | `editor-notice` (what an edit came to, standalone)                                                                                                                                                                                                        |
| `EditorAssistantDock`    | `editor-assistant-dock`     | `data-focused`, `data-hidden`                                                              | `editor-assistant-dock-header`, `editor-assistant-dock-body`                                                                                                                                                                                              |
| `EditorDivider`          | `editor-divider`            | `data-side`, `data-dragging`                                                               |                                                                                                                                                                                                                                                           |
| `EditorPaneSwitch`       | `editor-pane-switch`        | `data-pane`, `data-unseen`                                                                 |                                                                                                                                                                                                                                                           |
| `EditorWorkPane`         | `editor-work-pane`          | `data-tab`, `data-split`                                                                   | `editor-work-pane-header`, `editor-work-pane-tabs`, `editor-work-pane-tab` (`data-active`), `editor-work-pane-tab-group`, `editor-work-pane-tab-close`, `editor-work-pane-add`, `editor-work-pane-panel`                                                  |
| `EditorCanvas`           | `editor-canvas`             | `data-zoom`, `data-device`, `data-target` (`email`, `web`)                                 | `editor-envelope`, `editor-preview-notice`                                                                                                                                                                                                                |
| `EditorCanvasBar`        | `editor-canvas-bar`         | `data-blocks`                                                                              |                                                                                                                                                                                                                                                           |
| `EditorPreviewBar`       | `editor-preview-bar`        | `data-busy`                                                                                | `editor-version-picker`, `editor-fixture-select`, `editor-preview-bar-center`, `editor-preview-bar-size`, `editor-preview-bar-progress`, `editor-preview-bar-target` (Email \| Web, when the host renders the web page), `editor-preview-bar-differences` |
| `EditorZoomControl`      | `editor-zoom-control`       | `data-fit`, `data-percent`                                                                 |                                                                                                                                                                                                                                                           |
| `EditorCanvasModeSwitch` | `editor-canvas-mode-switch` | `data-mode` (`point`, `design`, `pin`), `data-locked`                                      |                                                                                                                                                                                                                                                           |
| `EditorDesignDock`       | `editor-design-dock`        | `data-compare`                                                                             | `editor-design-dock-bar`                                                                                                                                                                                                                                  |
| `EditorPinTray`          | `editor-pin-tray`           | `data-count`, `data-open`, `data-confirming`, `data-pinning`                               | `editor-pin-tray-list`, `editor-pin-tray-row`                                                                                                                                                                                                             |
| `EditorViewSwitch`       | `editor-workspace-view`     | `data-view` (`visual`, `write`, `source`)                                                  |                                                                                                                                                                                                                                                           |
| `EditorMessageSwitch`    | `editor-message-switch`     |                                                                                            |                                                                                                                                                                                                                                                           |
| `EditorStatusBar`        | `editor-status-bar`         | `data-layout`, `data-save` (`idle`, `checking`, `saving`, `saved`, `error`, `unavailable`) | `editor-status-bar-start`, `editor-status-bar-end`                                                                                                                                                                                                        |

The panel beside a message is an `editor-side-panel` (`data-tab`: `edit`, `details`, `assistant` or
`sections`; `data-sheet` on a phone; `data-full` while it covers the message; `data-collapsed`). Its
sheet of controls ends in an `editor-sheet-footer`. A host's `panel` is an `editor-host-panel`
(`data-open`, `data-sheet`), and its `rail.footer` an `editor-rail-footer`. A phone's bar is an
`editor-dock` (`data-sheet` while a sheet stands in its place). An SMS or WhatsApp form and
what it makes are `editor-channel-panes` (`data-tabbed`). The text of a message in its preview is an
`editor-message-text`. `editor-saved-sections`,
`editor-typeface-field` and `editor-image-crop` mark those controls.

In Blocks each row is an `editor-block` (`data-role`, `data-owner`, `data-show`, `data-selected`). What
can be done with the picked one is `editor-block-tools` on the canvas, and in the panel
`editor-block-style` with an `editor-style-field` (`data-field`, `data-set`) for each value. Write is an
`editor-write` (`data-phone`) of `editor-passage`s (`data-role`, `data-selected`) over an
`editor-write-bar` (`data-sheet`). Explore is an `editor-explore` (`data-paired` with both sides on
show). In a message's inspector each value is an `editor-message-value` (`data-kind`:
`written`, `translated`, `sent`, `each`, `computed` or `rule`).

In Design the canvas shows `editor-design-properties` beside the email. Inside the inspector,
`editor-element-inspector`, `editor-design-properties-controls`, `editor-design-group`,
`editor-design-field` (`data-pending` while its edit is still rendering, with an
`editor-design-field-pending` spinner) and `editor-design-swatch` mark the controls, and each row of the layers
is an `editor-layer` with `data-selected`. The toolbar on the
selected element is drawn in the canvas beside the email (`editor-design-toolbar`, with
`data-side` for the edge of the element it sits on and `data-orientation` for its direction) and
keeps the `--editor-canvas-toolbar-bg` and `-fg` tokens; it carries
`data-testid="design-toolbar"`. With nothing selected the inspector shows `editor-document-panel`:
`editor-document-group` sections (Page, Preview with), `editor-document-disclosure` folds (Edit
sample data, Where it's written) and, when the preview cannot build, `editor-document-error`
with the reason and an Undo. The Design and Checks tabs render `editor-design-panel` (with `editor-layers`) and
`editor-checks-panel`, which opens with `editor-email-differences` (`data-count`, one
`editor-email-differences-row` per component) when the host renders the web page. Inside the parts, controls are the shadcn components, so they also carry
shadcn's own slots (`button`, `tabs-trigger`, `toggle-group-item`, `dropdown-menu-content`,
`popover-content`, `tooltip-content`, `alert-dialog-content`, `native-select`, `badge`, `kbd`).
A host targets any of them with Tailwind's arbitrary variants, for example
`**:data-[slot=editor-work-pane-tab]:rounded-full`.

`icons` replaces any of the editor's icons by name (`EditorIconName`); the rest keep the
defaults, the Hugeicons free set (Stroke Rounded, MIT). `<EditorGlyph name="moon" />` draws one
of those glyphs in host chrome beside the editor, so a host's own navigation follows the same
set. Persisted history and restore appear when the host supplies the optional `lifecycle`
capability. Publish appears only when its ready API includes `publish`; omit that method for
documents that are scheduled or sent without publication. The top bar then offers a secondary
Saved versions control. Save version appears when the host supplies `versions`; a draft can be saved where
nothing is published. The editor reports what a person does (`preview`, `export`, and
`version.save` with the number of `changes` it kept) through the host's `telemetry`. None of these are shell callbacks.

The shell dispatches directly on the host document's `channel`. Email mounts the
host's rendered HTML in a same-origin iframe. SMS and WhatsApp read their forms from the
authored source (`@samva/markup/edit`) and preview the host's render; a form change is an
exact source replacement saved like any other edit. Expressions, conditionals and elements
inside a body are locked segments, so a form edit cannot rewrite them, and an edit that would
invalidate the message is refused with its reason. A `WhatsAppRender` can carry `message`, the
rendered template in every form Meta has, which the preview draws; without it the preview shows the
text parts. A message with a part the form cannot hold, such as a carousel, is edited in Source.

A host's primary toolbar action uses the same button style as Publish:

```tsx
<EditorToolbarButton
  variant="default"
  icon={<CalendarIcon />}
  label="Schedule"
  onClick={schedule}
/>
```

The default variant remains `ghost` for secondary actions.

## Preparing preview documents

`EditorProvider` accepts `preparePreviewDocument?: (html: string) => PreparedPreviewDocument`.
Both the editing canvas and Preview call it before writing to the attached iframe. Only the
returned `html` reaches that parser. Canvas passes the original host HTML; Preview applies its
forced light/dark scheme before calling preparation. Either way the editor writes its own policy
ahead of the message, so the message runs no script and opens no frame, and a timed refresh in it
does not count. Only a complete standard doctype may come before that policy: a message that puts
anything else first is shown in quirks mode.

```tsx
import { EditorProvider, EditorShell, type PreparedPreviewDocument } from "@samva/editor/shell";

const preparePreviewDocument = (html: string): PreparedPreviewDocument => ({
  html,
  mount(document) {
    const style = document.createElement("style");
    style.textContent = "body { min-height: 200px; }";
    document.head.appendChild(style);
    return () => style.remove();
  },
});

<EditorProvider host={host} preparePreviewDocument={preparePreviewDocument}>
  <EditorShell />
</EditorProvider>;
```

Preparation must be pure and synchronous: React can repeat or discard it during render.
Install document resources in `mount`, which runs synchronously after `document.close()` and
before measurement, canvas overlays, or paint. Its returned cleanup belongs to that exact
document and runs on replacement, unmount, and StrictMode effect replay. Mount and cleanup must
support that replay. Asynchronous resource work remains the host's responsibility; the editor
does not wait for it before measuring or painting.

Keep the preparation callback stable while its policy stays the same. Changing its identity
replaces the frames and their resources without resetting the editor session. Without the prop,
the editor writes the host HTML as supplied (with Preview's existing scheme simulation).
Preparation affects iframe previews only; exported HTML and the HTML view retain host output.

## Host contract

Every host provides a scoped `DocumentReader`. Editable hosts additionally
provide a `DocumentWriter`; read-only hosts have no writer at the type level.
The document is a union over two independent concerns:

- `channel`: `email`, `sms` or `whatsapp`;
- `access`: editable or read-only, including the reason shown by the chrome.

Every document carries `origin.authoredSource`, the complete source of `origin.file`, and that
is the only file an `authoredSource` save writes. `origin.kind` is `"html"` for a message entry
(`email.html`, `whatsapp.html` or `sms.txt`) or `"markdown"` for a newsletter issue.
A Markdown origin also identifies its host-owned layout.

```ts
origin: {
  kind: "markdown",
  file: "issues/launch.md",
  authoredSource: "---\ntitle: Launch\nslug: launch\ntopic: product\n---\n\nHello",
  layout: { file: "layout.html" },
}
```

Use the `contractVersion` exported by `@samva/editor/host`. If your host follows the Vite
project layout, use the project-relative entry path for each document ID. For example, open
`templates/shipped/whatsapp.html` directly, without a channel suffix. Handle both email origins. For
a Markdown issue, the writer saves the prose and frontmatter to the open issue. Its layout
stays read-only. `render(entry, fixture, target)` receives the open issue path and the host
renders it against the declared layout.

For HTML, include the source of each component in `components`, keyed by project-relative path.
The editor uses those files to check the props and content at each call. It refuses an edit that
depends on a missing component file. Use the host’s `project` capability for changes to shared
files, example data and assets. Bind each change to the revision the author saw.

Every document additionally carries what the
host's compile produced at that revision: the fixture names the template
declares, which one is being viewed, the channel's render (`EmailRender`,
`SmsRender` or `WhatsAppRender`), and the build's diagnostics. A `render` of
`null` means the entry did not build, which the editor shows rather than reports.
The editor reads SMS and WhatsApp forms from the authored source and never compiles.

Selection in the email lane is read-only and resolves against one render: the
rendered HTML stamps `data-samva-instance` on every element, and a selection is
pinned to the revision and fixture it was taken in. When the input is reordered, a selection inside
a repeated row follows the row's `data-key`; it is dropped when the row is gone or has no key.
Switching fixtures is a
`fixtures` host capability — a re-render of the same revision, never a document
mutation.

`EditorProvider` accepts `onSelectElement`, called when the user selects an element through the
canvas or outline. Its `UserSelection` value, exported from `@samva/editor/shell`, contains
`instancePath`, `revision` and `fixture`, pinned to the render the user selected. Automatic
selection rebinding after a document change does not call it. Replacing the callback keeps the
same document session when `host` stays stable.

```tsx
import { EditorProvider, EditorShell, type UserSelection } from "@samva/editor/shell";

const selectElement = (selection: UserSelection) => {
  hostSelection(selection.instancePath, selection.revision, selection.fixture);
};

<EditorProvider host={host} onSelectElement={selectElement}>
  <EditorShell />
</EditorProvider>;
```

`onSelectContent` reports what is selected in terms of its source, for a host that edits it: a
`SelectedContent` with the template, revision and example, the authored element and its section, each
text with its exact range and whether it can be edited, the `actions` allowed there, the typeface and
who decides it, and the other messages that read the file. It is null while nothing is selected, while
the preview is behind the files, and for a message without a trace. `excerpt` is what the example
shows; never write it back.

A field's `text` is what it says; its `source` is what the file holds at `start` and `end`, which can
differ by an entity, a line break or, for `href`, `src` and `alt`, the whole attribute. A replacement
takes `source` as `before`, and its `after` is markup as well, so escape the words a person or a model
wrote with `escapeText` from `@samva/markup/render`.

An assistant gets the same value as `workspace.selected`. With `project` its controls also hold
`planEdit`, `applyEdit` and `undoEdit`, which make an edit as the author's own controls do, as one step
to undo:

```tsx
const suggest = async (controls: EditorAssistantControls, words: string) => {
  const selected = controls.workspace.selected;
  const text = selected?.fields.find((field) => field.id === "text" && field.editable);
  if (selected === null || text === undefined) return;
  const result = await controls.applyEdit?.({
    template: selected.template,
    revision: selected.revision,
    file: text.file,
    replacements: [
      { start: text.start, end: text.end, before: text.source, after: escapeText(words) },
    ],
  });
  // `stale`: something changed since the selection was read. Read it again rather than retry.
  if (result?.ok === false) report(result.diagnostics);
};
```

`openAssistant()` brings the assistant into view in every layout.

Pins reach the host two ways. `EditorProvider`'s `onPinsChange` is called with every pin, in
tray order, whenever one is dropped, noted, removed or cleared. The `rail.assistant` contribution
reads the same list as `workspace.pins` and gets `removePin` and `clearPins` in its controls, so a
chat can attach the pins to the next message and clear them once it is sent. An `EditorPin`
(exported from `@samva/editor/shell`) names one rendered instance the way a selection does:

| Field                                 | Meaning                                                  |
| ------------------------------------- | -------------------------------------------------------- |
| `id`                                  | Stable for the pin's lifetime                            |
| `number`                              | Its 1-based place in the tray, drawn on the email        |
| `instancePath`, `revision`, `fixture` | The rendered element and the render it was pinned in     |
| `tag`, `label`                        | The rendered tag and the label on its chip (`td 2 of 3`) |
| `origin`                              | Where the template wrote the element, or null            |
| `note`                                | The author's note, empty until written                   |

Before each send, a host's chat calls the assistant controls' `saveVersion()` and starts the turn
on the revision it resolves: it writes every edit still on its way, saves the draft as a version
unless the open revision already is one, and rejects with the reason when the save fails, so a
turn always builds on kept work. Design edits never hold the chat. `workspace.version` reads
`{ status, changes, number?, reason? }` with `status` one of `unavailable` (no `versions`),
`unsaved`, `saving`, `saved` or `failed`, as the status bar says it; `workspace.design` reads
`{ on }`. `workspace.pointedElement` follows a selection in point mode; in Design and pin mode
only the element panel's "Ask agent about this" sets it, and changing the canvas mode clears it.

Persisted publish/version/restore behavior is an optional `lifecycle`
capability. It is deliberately separate from the editor's local undo/redo
history, which represents unsaved interaction history rather than stored
template versions.

## Styling & tokens

The shell is authored in Tailwind v4 against a set of base design token names
(`--color-background`, `--color-muted`, `--color-border`, `--color-primary`,
`--color-surface-*`, `--color-placeholder`, `--color-status-*`, `--shadow-*`). The
host owns `@import "tailwindcss"` and either defines those base tokens or imports the optional
`@samva/editor/base.css` neutral light/dark theme. Hosts with their own tokens omit that
stylesheet. `@samva/vite`'s embedded editor (`packages/vite/editor/src/styles.css`) is a complete
example of a host theme.

`@samva/editor/styles.css` ships only the editor's own additions:

- the **editor-specific tokens** — `--accent-email` and the selection tints
  (`--sel-soft`, `--sel-mid`) — registered in `@theme` and defined for light +
  `.dark`; variable chips use the shadcn `outline` badge on the host's `foreground`
  and `border` tokens instead of maintaining a parallel color pair;
- `--editor-well-*`, the source panel's recessed field, defined on `.samva-editor-shell` with
  light and `.dark` values;
- the **chrome component CSS** — the workspace grid backdrop, scoped scrollbars, the preview
  progress line, and the invisible 44px hit area a phone-width editor gives its own controls
  (`[data-editor-control]`), all under a `samva-editor-*` prefix.

The chrome is styled with Tailwind utilities on shadcn's token names (`background`,
`foreground`, `card`, `popover`, `primary`, `secondary`, `muted`, `accent`, `destructive`,
`border`, `input`, `ring` and `--radius`). Its buttons, tabs, toggle groups, selects, menus,
popovers, tooltips, dialogs, inputs, badges and kbd are shadcn's Base UI components with the
`base-nova` style's classes (`src/ui`), so a host on shadcn — Samva's dashboard is one — draws
the editor in its own theme when its Tailwind compiles the editor's classes. Popups animate with
shadcn's `tw-animate-css` utilities; a host that does not load `tw-animate-css` gets popups that
appear without the animation.

The host imports it once, after its own Tailwind import and base tokens. The standalone dev
harness (`dev/styles.css`) imports the packaged neutral base theme so `bun run dev` renders fully.

## Host integration

The stylesheets contain `@theme` blocks that compile as part of the host's Tailwind graph. Wire
them into the Tailwind **root** CSS, not a React component. A host using the neutral theme imports:

```css
@import "tailwindcss";
@import "@samva/editor/base.css";
@import "@samva/editor/styles.css";
```

A host with its own base tokens imports:

```css
@import "tailwindcss";
/* …the host's own base tokens… */
@import "@samva/editor/styles.css";
```

The editor stylesheet import covers both concerns (and a shadcn host that already has
`@import "tw-animate-css";` gets the popup animations). The `@import` (resolved through the package exports, after
`@import "tailwindcss"`) registers the `@theme` block **and** the package-owned `@source`
glob so chrome utilities (`bg-accent-email`, `sel-*`, `samva-editor-*`) generate —
hosts do not hand-write content paths into `node_modules`.

Failure mode: importing `@samva/editor/styles.css` from a React component makes Vite
process it standalone, so its `@theme` never compiles into the host's Tailwind and
every editor-token utility silently renders as a no-op (transparent). `dev/styles.css`
is the reference implementation of the correct wiring.
