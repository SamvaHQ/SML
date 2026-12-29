import type { InputFact, InputUse, TraceSource } from "@samva/markup/compiler";

// What `sml inspect --inputs` says of each field a message reads: what a sender supplies, and what
// in the project says so.

const at = ({ file, line, column }: TraceSource): string => `${file}:${line}:${column}`;

const listed = (names: readonly string[]): string =>
  names.length > 3
    ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more`
    : names.join(", ");

const evidence = ({ typeFrom, declared, examples }: InputFact): string => {
  switch (typeFrom) {
    case "declared":
      return `declared in ${declared === undefined ? "the project" : declared.source === undefined ? declared.file : at(declared.source)}`;
    case "example":
      return `seen in ${listed(examples)}`;
    case "use":
      return "from how the message uses it";
    case "assumed":
      return "assumed";
  }
};

const limited = ([word, value]: readonly [string, unknown]): string =>
  `${word} ${Array.isArray(value) ? value.map((item) => JSON.stringify(item)).join(", ") : JSON.stringify(value)}`;

const needed = ({ source, conditions }: InputUse): string => {
  const checked = [...new Set(conditions.flatMap(({ reads }) => reads ?? []))];
  return `    needed at ${at(source)}${checked.length === 0 ? "" : `, where the condition checks ${checked.join(" and ")} instead`}`;
};

/** Why a sender has to supply a field that no place in the message needs. */
const promised = ({ presence, uses, declared }: InputFact): readonly string[] =>
  presence === "required" && uses.length === 0
    ? [
        `    required ${declared === undefined ? "with the field that holds it" : `by ${declared.source === undefined ? declared.file : at(declared.source)}`}`,
      ]
    : [];

export const inputText = (fact: InputFact): string =>
  [
    `  ${fact.path}  ${[fact.types.join(" or ") || "any type", fact.presence, ...(fact.nullable ? ["or null"] : []), ...Object.entries(fact.limits).map(limited)].join(", ")}  (${evidence(fact)})`,
    ...fact.uses.map(needed),
    ...promised(fact),
    ...(fact.uses.length > 0 || fact.presence === "required"
      ? []
      : fact.reads.map((source) => `    read at ${at(source)}, and not needed`)),
    ...(fact.unproven === undefined ? [] : [`    ${fact.unproven}`]),
  ].join("\n");

export const aboutInput = (target: string | undefined, { path }: InputFact): boolean =>
  target === undefined || path === target || path.startsWith(`${target}.`);
