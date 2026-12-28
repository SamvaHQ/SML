---
packages:
  group:authoring:
    type: minor
---

## Lay an HTML email out with flex and grid

An HTML entry can use flex rows with gaps, columns and equal grids. Email clients that ignore them
get tables drawn from the resolved styles, with sized images, spacing and a stacked phone view, in
the order the author wrote. Gaps, fixed and shared widths, wrapping lines, auto margins and heights
take the space a browser gives them, or are reported. A row whose
words and pictures do not fit a 320 px phone stacks there. Text widths are estimated from the words
in the source. A web page keeps the authored CSS. A gradient gets a solid color behind it, and a padded link
keeps its space in Outlook. A layout that mail clients cannot show, such as an overlap, is reported
where it is written with a way to write it.

The compile result lists each of these under `adaptations`, as a fallback, a loss, or something a
client's behavior decides. A template that uses one compiles to version 3, which an older
`@samva/markup/render` refuses instead of showing the message without its layout.
