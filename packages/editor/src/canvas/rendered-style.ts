import { INSTANCE_PATH_ATTRIBUTE } from "@samva/markup/edit";
import { useEffect, useState, type RefObject } from "react";

import { useEditorStore } from "../state/context";
import type { PreviewScheme } from "../state/store";
import { forceScheme } from "./force-scheme";

export interface RenderedBox {
  readonly padding: number;
  readonly inset: number;
  readonly above: number;
  readonly below: number;
  readonly radius: number;
  readonly border: number;
  readonly lineHeight: number;
}

/** What a selected element renders at in the canvas, read from the browser's computed style. */
export interface RenderedStyle {
  /** The text color as the browser serializes it (`rgb(23, 24, 28)`). */
  readonly color: string;
  readonly backgroundColor: string;
  /** Pixels. */
  readonly fontSize: number;
  /** 100–900. */
  readonly fontWeight: number;
  readonly fontFamily: string;
  /** Whether the canvas frame prefers the dark scheme. */
  readonly prefersDark: boolean;
  /** The element's text as rendered, whitespace collapsed. */
  readonly text: string;
  /** The room around and inside it, in pixels; the line height is a percentage of the type size. */
  readonly box: RenderedBox;
}

/** The editing canvas frames: the preview the author clicks in. */
const FRAME_SELECTOR = 'iframe[data-testid="canvas.frame"]';

/**
 * The rendered element for an instance path. A renderer can emit the same path on light/dark
 * twins of one element, one of which is `display:none`, so the first with a real box wins and
 * the first match stands in when none has laid out.
 */
export const renderedElement = (root: ParentNode, instancePath: string): Element | null => {
  const elements = root.querySelectorAll(
    `[${INSTANCE_PATH_ATTRIBUTE}="${CSS.escape(instancePath)}"]`,
  );
  for (const element of elements) {
    const box = element.getBoundingClientRect();
    if (box.width > 0 && box.height > 0) return element;
  }
  return elements[0] ?? null;
};

/** The computed style of `element`, in the units the inspector shows. */
export const renderedStyleOf = (element: Element): RenderedStyle | null => {
  const view = element.ownerDocument.defaultView;
  if (view === null) return null;
  const style = view.getComputedStyle(element);
  const size = Number.parseFloat(style.fontSize);
  const px = (value: string): number => Math.round(Number.parseFloat(value)) || 0;
  const weight = Number.parseInt(style.fontWeight, 10);
  return {
    color: style.color,
    backgroundColor: style.backgroundColor,
    fontSize: Number.isFinite(size) ? size : 0,
    fontWeight: Number.isFinite(weight) ? weight : style.fontWeight === "bold" ? 700 : 400,
    fontFamily: style.fontFamily,
    prefersDark: view.matchMedia("(prefers-color-scheme: dark)").matches,
    text: (element.textContent ?? "").replace(/\s+/g, " ").trim(),
    box: {
      padding: px(style.paddingTop),
      inset: px(style.paddingLeft),
      above: px(style.marginTop),
      below: px(style.marginBottom),
      radius: px(style.borderTopLeftRadius),
      border: px(style.borderTopWidth),
      // `normal` is about this much for the faces an email can count on.
      lineHeight: Math.round((Number.parseFloat(style.lineHeight) / (size || 16)) * 100) || 120,
    },
  };
};

/** The canvas frames beside `anchor`: those in its editor frame, or in its document without one. */
const canvasFrames = (anchor: Element): ReadonlyArray<HTMLIFrameElement> => {
  const scope = anchor.closest(".samva-editor-frame") ?? anchor.ownerDocument;
  return [...scope.querySelectorAll<HTMLIFrameElement>(FRAME_SELECTOR)];
};

/** The rendered element for an instance path in the canvas beside `anchor`. */
export const canvasElement = (anchor: Element, instancePath: string): Element | null => {
  for (const frame of canvasFrames(anchor)) {
    const document_ = frame.contentDocument;
    const element = document_ === null ? null : renderedElement(document_, instancePath);
    if (element !== null) return element;
  }
  return null;
};

const readStyle = (anchor: Element, instancePath: string): RenderedStyle | null => {
  const element = canvasElement(anchor, instancePath);
  return element === null ? null : renderedStyleOf(element);
};

/** The CSS a project writes itself: its stylesheets and the style elements of its markup. */
export const stylesheetsOf = (files: Readonly<Record<string, string>>): ReadonlyArray<string> =>
  Object.entries(files).flatMap(([file, text]) =>
    file.endsWith(".css")
      ? [text]
      : file.endsWith(".html")
        ? [...text.matchAll(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi)].map(([, open, css]) => {
            const media = /\smedia=(["'])(.*?)\1/i.exec(open ?? "")?.[2];
            return media === undefined ? (css ?? "") : `@media ${media} { ${css} }`;
          })
        : [],
  );

/** The rules that count where a document is shown, with those inside a query or another rule. */
const activeRules = (
  rules: CSSRuleList,
  view: Window,
  within?: string,
): ReadonlyArray<Pick<CSSStyleRule, "selectorText" | "style">> =>
  [...rules].flatMap((rule) => {
    if ("selectorText" in rule) {
      const { selectorText: own, style, cssRules } = rule as CSSStyleRule;
      const outer = `:is(${within})`;
      const selectorText =
        within === undefined
          ? own
          : own.includes("&")
            ? own.replaceAll("&", outer)
            : `${outer} ${own}`;
      return [
        { selectorText, style },
        ...(cssRules === undefined ? [] : activeRules(cssRules, view, selectorText)),
      ];
    }
    if ("media" in rule && "cssRules" in rule) {
      const { media, cssRules } = rule as CSSMediaRule;
      return view.matchMedia(media.mediaText).matches ? activeRules(cssRules, view, within) : [];
    }
    if (rule.cssText.startsWith("@supports")) {
      const { conditionText, cssRules } = rule as CSSSupportsRule;
      return CSS.supports(conditionText) ? activeRules(cssRules, view, within) : [];
    }
    // What a rule says after, or in a query inside, another one belongs to that rule.
    return within !== undefined && "style" in rule
      ? [{ selectorText: within, style: rule.style as CSSStyleDeclaration }]
      : [];
  });

/**
 * The properties a project's own rules set on an element as the preview shows it. Such a rule
 * stands outside the layer utility classes are in, so it wins over a class on the element unless
 * the class is important. One for another width or appearance does not, and is left to win there.
 */
export const propertiesSetBy = (
  stylesheets: ReadonlyArray<string>,
  element: Element,
  scheme: PreviewScheme,
): ReadonlySet<string> => {
  const properties = new Set<string>();
  const view = element.ownerDocument.defaultView;
  if (view === null) return properties;
  for (const css of stylesheets) {
    const sheet = new CSSStyleSheet();
    // A browser drops the parts only Tailwind reads, such as `@theme`, and keeps the rules.
    sheet.replaceSync(forceScheme(css, scheme));
    for (const { selectorText, style } of activeRules(sheet.cssRules, view))
      if (element.matches(selectorText)) for (const property of style) properties.add(property);
  }
  return properties;
};

/**
 * The computed style of the selected instance in the editing canvas, read again whenever the
 * render, the selection or the device width moves, and when the canvas's color scheme changes.
 * `anchor` is any element inside the editor, which scopes the lookup to that editor's canvas when
 * a page mounts two.
 */
export function useRenderedStyle(
  anchor: RefObject<Element | null>,
  instancePath: string | null,
): RenderedStyle | null {
  const revision = useEditorStore((state) => state.render?.revision ?? null);
  const epoch = useEditorStore((state) => state.previewEpoch);
  const device = useEditorStore((state) => state.previewDevice);
  const [style, setStyle] = useState<{
    readonly key: string;
    readonly style: RenderedStyle | null;
  } | null>(null);
  const key = `${revision ?? ""}\u0000${epoch}\u0000${device}\u0000${instancePath ?? ""}`;
  useEffect(() => {
    const element = anchor.current;
    if (element === null || instancePath === null) return;
    const read = () => setStyle({ key, style: readStyle(element, instancePath) });
    read();
    // The canvas installs a new render's document, or lays out at a new width, in the same
    // commit or the next frame.
    const frame = requestAnimationFrame(read);
    // A color scheme change repaints the email without a new render.
    const schemes = canvasFrames(element).flatMap((canvas) => {
      const query = canvas.contentWindow?.matchMedia("(prefers-color-scheme: dark)");
      return query === undefined ? [] : [query];
    });
    for (const query of schemes) query.addEventListener("change", read);
    return () => {
      cancelAnimationFrame(frame);
      for (const query of schemes) query.removeEventListener("change", read);
    };
  }, [anchor, instancePath, key]);
  return style?.key === key ? style.style : null;
}
