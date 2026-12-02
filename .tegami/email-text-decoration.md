---
packages:
  npm:@samva/markup:
    type: patch
---

Inline a `text-decoration` shorthand for Tailwind's `no-underline`, `underline`,
`line-through`, and `overline` utilities so email viewers that ignore
`text-decoration-line` render the intended decoration. Preserve separately
specified decoration color, style, and thickness.

The compiler and HTML parity digests change because brand footer links now
include `text-decoration:underline`.
