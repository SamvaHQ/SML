import { jsx, Fragment, type EmailComponent } from "../../src/email/jsx-runtime";
import { JSX_SOURCE_LOCATION_PROP, type JsxSource } from "../../src/source-locations";
export { Fragment };
export type { JSX } from "../../src/email/jsx-runtime";
/** The JSX runtime tests of the email nodes are written in. It keeps where each element is written. */
export const jsxDEV = (
  type: string | EmailComponent<Record<string, unknown>> | typeof Fragment,
  props: Record<string, unknown> | null,
  _key?: unknown,
  _staticChildren?: boolean,
  source?: JsxSource,
) =>
  jsx(type, { ...props, [JSX_SOURCE_LOCATION_PROP]: props?.[JSX_SOURCE_LOCATION_PROP] ?? source });
