---
packages:
  group:authoring:
    type: patch
---

## Take local edits only from the editor page itself

The dev server changes project files only for a request from this machine whose `Origin` is the
server's own scheme, host and port. A page on another local port can no longer save over your
templates. A proxy that changes the scheme, host or port in front of the editor now stops it from
saving; open the address Vite prints instead.
