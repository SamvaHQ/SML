// An estimate of what a message costs, shared by the editor's counter, the CLI and a send.
//
// A message whose characters are all in the GSM 03.38 basic or extension table is sent as GSM-7:
// 160 septets alone, or 153 in each part of a longer message, because the header that joins the
// parts (6 octets, an 8-bit reference) takes 7. Any other character sends the whole message as
// UCS-2: 70 UTF-16 code units alone, or 67 a part.
//
// An extension character is an escape and a code, and a character outside the Basic Multilingual
// Plane is two code units. Neither can straddle two parts, so a part that has room for only half
// of one ends early, and the parts are packed rather than divided.
//
// The estimate assumes no national language shift table, no 16-bit reference, no substitution of
// characters on the way ("smart encoding") and nothing appended by the provider. A carrier or an
// aggregator that does any of these bills something else.

const GSM7_EXTENDED = new Set(["[", "]", "{", "}", "\\", "~", "|", "€", "^", "\f"]);

const GSM7_BASIC_PATTERN =
  /^[@£$¥èéùìòÇ\nØø\rÅåΔ_ΦΓΛΩΠΨΣΘΞÆæßÉ !"#¤%&'()*+,\-./:;<=>?¡0-9ABCDEFGHIJKLMNOPQRSTUVWXYZÄÖÑÜ§¿abcdefghijklmnopqrstuvwxyzäöñüà]*$/;

/** The encoding a message needs: GSM-7 when every character fits, UCS-2 otherwise. */
export type SmsEncoding = "gsm7" | "ucs2";

export interface SmsSegmentInfo {
  readonly encoding: SmsEncoding;
  /** The length of the text in UTF-16 code units, as `text.length` counts it. */
  readonly characterCount: number;
  /** What the text occupies: septets for GSM-7, UTF-16 code units for UCS-2. */
  readonly unitCount: number;
  /** An empty text is one empty message. */
  readonly segmentCount: number;
}

const CAPACITY: Readonly<Record<SmsEncoding, { readonly alone: number; readonly part: number }>> = {
  gsm7: { alone: 160, part: 153 },
  ucs2: { alone: 70, part: 67 },
};

export const smsSegmentInfo = (text: string): SmsSegmentInfo => {
  const characters = [...text];
  const encoding = characters.every(
    (character) => GSM7_EXTENDED.has(character) || GSM7_BASIC_PATTERN.test(character),
  )
    ? "gsm7"
    : "ucs2";
  const costs = characters.map((character) =>
    encoding === "ucs2" ? character.length : GSM7_EXTENDED.has(character) ? 2 : 1,
  );
  const unitCount = costs.reduce((total, cost) => total + cost, 0);
  const { alone, part } = CAPACITY[encoding];
  let segmentCount = 1;
  if (unitCount > alone) {
    let used = 0;
    for (const cost of costs) {
      if (used + cost > part) {
        segmentCount += 1;
        used = 0;
      }
      used += cost;
    }
  }
  return { encoding, characterCount: text.length, unitCount, segmentCount };
};

// Recognizes "STOP", "reply STOP", "text STOP to ...", "STOP to cancel", etc.
const SMS_OPT_OUT_PATTERN = /\b(stop|unsubscribe|opt[\s-]?out|cancel|quit)\b/i;

export const hasSmsOptOut = (text: string): boolean => SMS_OPT_OUT_PATTERN.test(text);
