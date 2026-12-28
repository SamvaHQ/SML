import type { CompiledSms } from "../compiled-template";
import type { HtmlFindings } from "./findings";
import type { EntryLocale } from "./locale";
import type { HtmlLowerer, Scope } from "./lower";
import { plainText, readParts, type HtmlDocument } from "./parse";

export { lowerWhatsApp, type LoweredWhatsApp } from "../whatsapp/html/lower";

// Reads the channels that are not email. Each ends in the channel IR a TSX template compiles to, so
// what a send renders does not depend on the file the message was written in.

interface ChannelInput {
  readonly lowerer: HtmlLowerer;
  readonly findings: HtmlFindings;
  readonly scope: Scope;
  readonly locale: EntryLocale | undefined;
}

/** `sms.txt`: the message, character for character, with placeholders. */
export const lowerSms = (
  { lowerer, findings, scope, locale }: ChannelInput,
  document: HtmlDocument,
): CompiledSms | undefined => {
  const { source } = document;
  // The newline an editor adds at the end of a file is not part of the message.
  const end = source.trimEnd().length;
  const parts = readParts(source, 0, end, plainText, (finding) =>
    findings.add(document.at(finding), finding.code, finding.message, finding.fix),
  );
  if (parts.length === 0) {
    findings.add(
      document.at({ start: 0, end: source.length }),
      "missing-body",
      "The SMS has no text.",
      "Write the message as it should arrive.",
    );
    return undefined;
  }
  const own = locale === undefined ? parts : locale.parts(document, parts);
  return { body: lowerer.parts(scope, own, { field: "body" }) };
};
