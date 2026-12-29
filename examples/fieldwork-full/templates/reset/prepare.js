import { fmt } from "@samva/markup/fmt";

export function prepare({ reset }, { strings }) {
  const { until, tries } = strings.reset;
  const left = fmt.plural(reset.tries, tries);
  return {
    until: until.replace("{time}", fmt.time(reset.expiresAt)),
    tries: left.replace("{n}", String(reset.tries)),
  };
}
