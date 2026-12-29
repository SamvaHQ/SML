import { fmt } from "@samva/markup/fmt";

export function prepare({ trialEndsAt }) {
  return { trialEnds: fmt.date(trialEndsAt, "long") };
}
