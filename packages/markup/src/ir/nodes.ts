import type {
  CompiledNode,
  CompiledRawPart,
  CompiledSource,
  CompiledStyle,
  StyleDeclarations,
  CompiledValue,
} from "../compiled-template";
import type { EmailBrand } from "../email/brand";
import type { BrandPlugin } from "../email/brand-plugin";
import type { SemanticComponentName } from "./degradations";

export type { SemanticComponentName } from "./degradations";

/** An authored component prop: values retain bindings, and object props retain their fields. */
export type SemanticProp =
  | CompiledValue
  | { readonly object: Readonly<Record<string, SemanticProp>> };

/** A component's identity and authored content, before any target introduces layout markup. */
export interface SemanticComponent {
  readonly type: "component";
  readonly name: SemanticComponentName;
  readonly props?: Readonly<Record<string, SemanticProp>>;
  readonly children?: readonly CompiledNode[];
  /** Resolved brand data, without its stylesheet, for brand components only. */
  readonly brand?: Omit<EmailBrand, "css">;
  /** Resolved where the component is written: a component file clears inherited cell layout. */
  readonly emailColumn?: {
    readonly width?: CompiledValue;
    readonly stack: boolean;
  };
  readonly src?: CompiledSource;
}

/** What one child of a drawn layout takes. The cells follow the children in source order. */
export interface EmailLayoutCell {
  /** Pixels, or a percentage of the row. */
  readonly width?: number | string;
  /** A width in pixels that what stands beside the cell may not squeeze. */
  readonly rigid?: true;
  /** Pixels a cell is tall at least, for a color that fills it. */
  readonly height?: number;
  readonly align?: "left" | "center" | "right";
  readonly valign?: "top" | "middle" | "bottom";
  /** Columns of a grid the cell covers. */
  readonly span?: number;
  /** The text of a narrow cell beside a growing one stays on its line. */
  readonly nowrap?: true;
  /** An empty cell before this one takes free space of the row. */
  readonly free?: true;
  /** The child stands at a side of the cell in a box as wide as its content, or as `width`. */
  readonly box?: {
    readonly width?: number | string;
    readonly align?: "left" | "center" | "right";
  };
  /** The child sits in the cell of the one before it, which shows where this one is hidden. */
  readonly joined?: true;
}

/** The space a container keeps around a layout that is smaller, and where in it the layout sits. */
export interface EmailLayoutFrame {
  readonly height: number;
  readonly valign: "top" | "middle" | "bottom";
}

/** Children side by side, in one row or in rows of columns. */
export interface EmailRowLayout {
  readonly kind: "row";
  readonly cells: readonly EmailLayoutCell[];
  /** The width of each column, when the cells fill rows of them; `null` when content decides. */
  readonly tracks?: readonly (number | string | null)[];
  /** Each row is a table of its own, as its cells cover other columns than the ones above. */
  readonly apart?: true;
  /** Pixels between two cells of a row, at least. */
  readonly gap?: number;
  /** An empty cell between any two takes free space of the row, beside `gap`. */
  readonly between?: true;
  /** An empty cell after the last one takes free space of the row. */
  readonly trail?: true;
  /** Pixels between two rows. */
  readonly rowGap?: number;
  /** The cells follow each other down the page on a phone. */
  readonly stack: boolean;
  /** Pixels between stacked cells, when they are not `gap`. */
  readonly stackGap?: number;
  /** The percentage of its container the row takes; otherwise it is as wide as its cells. */
  readonly width?: string;
  readonly align?: "left" | "center" | "right";
  readonly frame?: EmailLayoutFrame;
  /** The direction of the text, when the row runs against it. */
  readonly reverse?: "ltr" | "rtl";
}

/** Children below each other, with space between them. */
export interface EmailColumnLayout {
  readonly kind: "column";
  readonly cells: readonly EmailLayoutCell[];
  readonly gap?: number;
  /** It is as wide as what it holds. */
  readonly hugs?: true;
  readonly frame?: EmailLayoutFrame;
}

/** A padded link, whose padding Outlook has to be shown another way. */
export interface EmailButtonLayout {
  readonly kind: "button";
  readonly paddingX: number;
  readonly paddingY: number;
}

/** A layout only email draws; a web page keeps the author's CSS. */
export type EmailLayout = EmailRowLayout | EmailColumnLayout | EmailButtonLayout;

interface SemanticIntrinsicBase {
  readonly tag: string;
  readonly attrs?: Readonly<Record<string, CompiledValue>>;
  readonly style?: CompiledStyle;
  /** Checked individual declarations applied after the static cascade and layout. */
  readonly styleBindings?: StyleDeclarations;
  readonly children?: readonly CompiledNode[];
  readonly emailLayout?: EmailLayout;
  /** The surrounding email table cell fills this item's background and border. */
  readonly emailCellPaint?: true;
  readonly src?: CompiledSource;
}

export interface SemanticBlock extends SemanticIntrinsicBase {
  readonly type: "block";
}

export interface SemanticInline extends SemanticIntrinsicBase {
  readonly type: "inline";
}

/** The original tag retains the meaning of headings, lists, links, images and table cells. */
export type SemanticIntrinsic = SemanticBlock | SemanticInline;

/** Only presentation that differs from the primitives' deterministic expansion is recorded. */
export interface EmailPresentationOverride {
  readonly attrs?: Readonly<Record<string, CompiledValue>>;
  /** Empty means the cascade removed the primitive's authored declarations. */
  readonly style?: CompiledStyle;
  /** VML/conditional-comment markup after stylesheet token resolution. */
  readonly raw?: readonly CompiledRawPart[];
  /** Hidden at the width of a desktop in a light theme, so the text alternative leaves it out. */
  readonly silent?: true;
}

export interface EmailPresentation {
  /** Preorder ordinals of email elements and raw compatibility nodes, before head additions. */
  readonly nodes: Readonly<Record<string, EmailPresentationOverride>>;
  readonly headCss: string;
  readonly fontFaceCss: string;
  readonly brandPlugin: BrandPlugin;
}

/** Parsed CSS structure: the renderer validates each context before writing shell-owned CSS. */
export interface WebCssRule {
  readonly selector?: string;
  readonly at?: string;
  readonly style?: readonly (readonly [property: string, value: CompiledValue])[];
  readonly children?: readonly WebCssRule[];
}

export interface WebPresentation {
  readonly rules: readonly WebCssRule[];
  readonly componentLayer?: number;
  /** A generated class must outrank normal project selectors to retain authored style priority. */
  readonly inlineSpecificity?: number;
  /** Authored style elements in document traversal order, independent of project stylesheets. */
  readonly stylesheets?: readonly (readonly WebCssRule[])[];
}

export const isStaticScalar = (value: CompiledValue): value is string | number | boolean | null =>
  value === null ||
  typeof value === "string" ||
  typeof value === "number" ||
  typeof value === "boolean";

/** Structural discrimination of this package's IR, shared by compilation and target lowering. */
// oxlint-disable samva/no-hand-rolled-object-guard -- This discriminates internal IR, rather than validating external input.
export const isValueNode = (node: CompiledNode): node is CompiledValue => {
  if (typeof node !== "object" || node === null) return true;
  if ("type" in node || "el" in node || "each" in node || "raw" in node || "preheader" in node)
    return false;
  if ("if" in node && Array.isArray(node.then)) return false;
  return true;
};
