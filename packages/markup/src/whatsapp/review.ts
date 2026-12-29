import type { CompiledValue } from "../compiled-template";
import { buildLineMap, lineColumn } from "../diagnostic-model";
import type { TraceSource } from "../html/trace";
import { isObject } from "../internal/guards";

// `whatsapp.review.json` beside an entry holds the examples Meta reviews, shaped like the input a
// send would carry. It is a file of its own so that what is submitted changes only when someone
// changes it: adding or reordering the preview examples leaves a registration as it was.

export const REVIEW_FILE = "whatsapp.review.json";

export interface WhatsAppReviewFile {
  readonly path: string;
  /** `undefined` when the project has no such file. */
  readonly text: string | undefined;
  /**
   * The values a preparation computes from an input, which `$view` paths read, as a template
   * registered in this language gives them.
   */
  readonly view?: ((input: unknown, language: string | undefined) => unknown) | undefined;
}

type Locate = (file: string, source: string) => TraceSource;
type Report = (range: Locate, message: string, fix: string) => void;

const VIEW = "$view";

const step = (value: unknown, segment: string): unknown =>
  isObject(value) && Object.hasOwn(value, segment) ? value[segment] : undefined;

const parsed = (
  { path, text }: WhatsAppReviewFile,
  report: Report,
): Readonly<Record<string, unknown>> => {
  if (text === undefined) return {};
  let value: unknown;
  let problem = "holds something other than one JSON object";
  // oxlint-disable-next-line samva/no-try-catch-or-throw -- JSON.parse is the platform's only synchronous JSON reader; its refusal becomes a located finding.
  try {
    value = JSON.parse(text);
  } catch (error) {
    problem = `is not JSON: ${String(error).replace(/^SyntaxError: /, "")}`;
  }
  if (isObject(value)) return value;
  report(
    (file, source) => ({ file, start: 0, end: source.length, line: 1, column: 1 }),
    `${path} ${problem}.`,
    "Write one JSON object shaped like the input a send would carry.",
  );
  return {};
};

/** Where a field's value is written in JSON, following its keys in order; else the whole file. */
const valueAt =
  (path: string): Locate =>
  (file, source) => {
    let after = 0;
    for (const segment of path.split(".")) {
      const key = JSON.stringify(segment);
      const found = source.indexOf(key, after);
      if (found >= 0) after = found + key.length;
    }
    const value = /^\s*:\s*([^\s,}\]]+)/.exec(source.slice(after));
    if (value === null) return { file, start: 0, end: source.length, line: 1, column: 1 };
    const end = after + value[0].length;
    const start = end - value[1]!.length;
    return { file, start, end, ...lineColumn(buildLineMap(source), start) };
  };

/**
 * Reads the submitted example of a compiled value: its text, or `undefined` when the file has none.
 * `strings` are the input paths whose value must be text.
 */
export const reviewExamples = (
  file: WhatsAppReviewFile,
  language: string | undefined,
  report: Report,
) => {
  const input = parsed(file, report);
  const resolve = (path: string): unknown => {
    const segments = path.split(".");
    if (segments[0] !== VIEW) return segments.reduce(step, input as unknown);
    return segments.slice(1).reduce(step, file.view?.(input, language));
  };
  const example = (value: CompiledValue, strings: ReadonlySet<string>): string | undefined => {
    if (typeof value === "string") return value;
    if (typeof value === "number") return String(value);
    if (!isObject(value)) return undefined;
    if ("concat" in value) {
      const pieces = value.concat.map((piece) => example(piece, strings));
      return pieces.includes(undefined) ? undefined : pieces.join("");
    }
    if (!("bind" in value)) return undefined;
    const { bind } = value;
    const found = resolve(bind);
    if (typeof found === "number" && strings.has(bind)) {
      report(
        valueAt(bind),
        `\`${bind}\` is a number, and a code or an id is text: a number loses its leading zeros.`,
        'Write it in quotes, as "048291".',
      );
      return undefined;
    }
    if (typeof found === "number" && Number.isFinite(found)) return String(found);
    return typeof found === "string" && found.trim() !== "" ? found : undefined;
  };
  return example;
};
