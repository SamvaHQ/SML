import { useShallow } from "zustand/react/shallow";

import type { GeneratedCase } from "../host/types";
import { useEditorStore } from "../state/context";
import { DEVICE_WIDTH } from "../state/store";

/** A stable empty list, so a document with no fixtures never mints a fresh snapshot. */
export const NO_FIXTURES: ReadonlyArray<string> = [];

/**
 * The generated inputs to offer. The one on show is always among them: the list is made again after
 * an edit, and what the author is looking at must not leave the picker while it is.
 */
export const useGeneratedCases = (): ReadonlyArray<GeneratedCase> => {
  const { listed, shown } = useEditorStore(
    useShallow((state) => ({ listed: state.generatedCases, shown: state.doc?.generated })),
  );
  return shown === undefined || listed.some(({ id }) => id === shown.id)
    ? listed
    : [shown, ...listed];
};

/** `of` is the example it came from, where there is more than one it could have. */
export const caseName = ({ label, example, outcome }: GeneratedCase, of: boolean): string =>
  `${label}${of ? ` · ${example}` : ""}${outcome === "rendered" ? "" : outcome === "refused" ? " · not accepted" : " · fails"}`;

/** One input the preview can be shown with. */
export interface ExampleChoice {
  readonly value: string;
  readonly label: string;
}

const NO_CHOICES: ReadonlyArray<ExampleChoice> = [];

/** The inputs to choose from, and the one on show. Empty where the host cannot switch. */
export const useExamples = () => {
  const { fixtures, fixture, available } = useEditorStore(
    useShallow((state) => ({
      fixtures: state.doc?.fixtures ?? NO_FIXTURES,
      fixture: state.doc?.fixture ?? null,
      available: state.fixtureCapability?.status === "ready",
    })),
  );
  const { viewFixture } = useEditorStore((state) => state.actions);
  const cases = useGeneratedCases();
  const offered = available && fixture !== null;
  return {
    examples: offered ? fixtures.map((name) => ({ value: name, label: name })) : NO_CHOICES,
    generated: offered
      ? cases.map((one) => ({ value: one.id, label: caseName(one, fixtures.length > 1) }))
      : NO_CHOICES,
    shown: fixture ?? "",
    choose: viewFixture,
  };
};

/**
 * The size of what the author is looking at. A host that knows the size of the email as sent
 * reports it; without one, the readout says it measures the preview, which can be larger.
 */
export function useSizeReadout(): { readonly text: string; readonly help: string } {
  const { sizeKb, sizeSource, deviceWidth, rendered } = useEditorStore(
    useShallow((state) => ({
      sizeKb: state.sizeKb,
      sizeSource: state.sizeSource,
      deviceWidth: DEVICE_WIDTH[state.previewDevice],
      rendered: state.render !== null,
    })),
  );
  // Without a preview there is nothing to weigh; a 0 KB readout would read as an empty email.
  if (!rendered) return { text: `${deviceWidth} px`, help: "Width shown" };
  return sizeSource === "sent"
    ? {
        text: `${deviceWidth} px · ${sizeKb} KB`,
        help: "Width shown, and the size of the email as sent",
      }
    : {
        text: `${deviceWidth} px · ${sizeKb} KB preview`,
        help: "Width shown, and the size of this preview. The email as sent can be smaller.",
      };
}
