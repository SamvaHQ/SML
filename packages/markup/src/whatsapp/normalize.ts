import type {
  CompiledNode,
  CompiledValue,
  CompiledWhatsApp,
  CompiledWhatsAppButton,
  CompiledWhatsAppButtonNode,
} from "../compiled-template";
import { isObject } from "../internal/guards";
import type {
  CompiledWhatsAppHeader,
  CompiledWhatsAppMessage,
  CompiledWhatsAppMessageButton,
  CompiledWhatsAppTemplateMessage,
  CompiledWhatsAppText,
} from "./message";
import { whatsappText } from "./text";

// A plain WhatsApp template keeps the fields every reader of the compiled template knows, and any
// other form is one `message`. Both directions are here, so the send, the bindings and the
// registration read a single structure whichever way a template was stored.

const piecesOf = (value: CompiledValue): readonly CompiledValue[] =>
  isObject(value) && "concat" in value && Array.isArray(value.concat)
    ? (value.concat as readonly CompiledValue[]).flatMap(piecesOf)
    : [value];

const joined = (values: readonly CompiledValue[]): CompiledValue =>
  values.length === 1 ? values[0]! : { concat: values };

const isLiteral = (value: CompiledValue): value is string | number =>
  typeof value === "string" || typeof value === "number";

/**
 * The fields a version 2 template holds the message in, or `undefined` when they cannot. A version 2
 * reader joins the parts of an address as they are, so an address a send appends an encoded value to
 * is not one of them: it would name another page there.
 */
export const plainWhatsApp = (
  message: CompiledWhatsAppMessage,
): Pick<CompiledWhatsApp, "header" | "body" | "footer" | "buttons"> | undefined => {
  if (
    message.type !== "template" ||
    message.parameters !== "positional" ||
    message.offer !== undefined ||
    message.carousel !== undefined ||
    message.callPermission !== undefined
  )
    return undefined;
  const nodes = (text: CompiledWhatsAppText): CompiledNode[] =>
    text.map((piece) => (typeof piece === "string" ? piece : piece.value));
  const buttons: CompiledWhatsAppButton[] = [];
  for (const button of message.buttons ?? []) {
    if (button.type === "quick-reply" && button.payload === undefined)
      buttons.push({ type: button.type, text: button.text });
    else if (button.type === "url" && button.tapTarget === undefined && button.suffix === undefined)
      buttons.push({
        type: button.type,
        text: button.text,
        url: button.url,
      });
    else if (button.type === "phone" || button.type === "copy-code") buttons.push(button);
    else if (button.type === "flow" && button.token === undefined && button.data === undefined)
      buttons.push(button);
    else return undefined;
  }
  const { header } = message;
  if (header?.type === "location" || header?.type === "product") return undefined;
  return {
    ...(header === undefined
      ? {}
      : {
          header: {
            type: header.type,
            content: header.type === "text" ? nodes(header.text) : [header.url],
          },
        }),
    body: nodes(message.body),
    ...(message.footer === undefined ? {} : { footer: [message.footer] }),
    ...(buttons.length === 0 ? {} : { buttons }),
  };
};

const buttonOf = (
  button: CompiledWhatsAppButtonNode,
): CompiledWhatsAppMessageButton | { readonly problem: string } => {
  if (!("type" in button))
    return {
      problem: "The template shows a button only sometimes, and Meta registers every button once.",
    };
  if (button.type !== "url") return button;
  const [site, ...rest] = piecesOf(button.url);
  if (typeof site !== "string" || rest.slice(0, -1).some((piece) => !isLiteral(piece)))
    return { problem: "Meta accepts one variable in a button URL, at its end." };
  const last = rest.at(-1);
  const literal = [site, ...rest.slice(0, -1).map(String)].join("");
  return last === undefined || isLiteral(last)
    ? { type: "url", text: button.text, url: `${literal}${last ?? ""}` }
    : { type: "url", text: button.text, url: literal, suffix: last };
};

/** The one message a compiled channel holds, or why Meta could not have registered it. */
export const messageOf = (
  whatsapp: CompiledWhatsApp,
): CompiledWhatsAppMessage | { readonly problem: string } => {
  if (whatsapp.message !== undefined) return whatsapp.message;
  const structure = { problem: "A WhatsApp part holds structure Meta cannot register." };
  const body = whatsappText(whatsapp.body);
  if (body === undefined) return structure;
  let header: CompiledWhatsAppHeader | undefined;
  if (whatsapp.header !== undefined) {
    const { type, content } = whatsapp.header;
    const text = whatsappText(content);
    if (text === undefined) return structure;
    header =
      type === "text"
        ? { type, text }
        : {
            type,
            url: joined(text.map((piece) => (typeof piece === "string" ? piece : piece.value))),
          };
  }
  let footer: string | undefined;
  if (whatsapp.footer !== undefined) {
    const text = whatsappText(whatsapp.footer) ?? [];
    if (text.length === 0 || text.some((piece) => typeof piece !== "string"))
      return { problem: "Meta accepts no variable in a footer." };
    footer = text.join("");
  }
  const buttons: CompiledWhatsAppMessageButton[] = [];
  for (const node of whatsapp.buttons ?? []) {
    const button = buttonOf(node);
    if ("problem" in button) return button;
    buttons.push(button);
  }
  const message: CompiledWhatsAppTemplateMessage = {
    type: "template",
    parameters: "positional",
    ...(header === undefined ? {} : { header }),
    body,
    ...(footer === undefined ? {} : { footer }),
    ...(buttons.length === 0 ? {} : { buttons }),
  };
  return message;
};
