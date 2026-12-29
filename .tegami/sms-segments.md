---
packages:
  group:authoring:
    type: patch
---

## Count SMS segments the way they are sent

`smsSegmentInfo` packs a message into parts of 153 septets or 67 UTF-16 code units, and starts a new
part where an escaped character or a surrogate pair would straddle two. A message in UCS-2 was
counted in code points, so 36 parcel emoji, which are 72 code units, were reported as one segment.
The result also carries `unitCount`, the septets or code units the text occupies.
