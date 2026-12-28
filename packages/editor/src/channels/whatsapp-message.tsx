import type { WhatsAppRender } from "@samva/editor/host";

type Message = NonNullable<WhatsAppRender["message"]>;
type Template = Extract<Message, { readonly type: "template" }>;
type Header = NonNullable<Template["header"]>;
type Button = Template["buttons"][number] | WhatsAppRender["buttons"][number];

/** The glyph before a flow button's label, marking that the button opens a WhatsApp Flow form. */
const FLOW_GLYPH = "\u25A4";

/**
 * The label shown for a WhatsApp copy-code button. Exported as the content contract:
 * the preview renders this exact copy for copy-code buttons (the code itself is
 * masked), and the test asserts against the same constant.
 */
export const COPY_CODE_LABEL = "Copy code";

function MessageHeader({ header }: { readonly header: Header }) {
  switch (header.type) {
    case "text":
      return header.text === "" ? null : <p className="mb-1 font-semibold">{header.text}</p>;
    case "image":
      return (
        <img src={header.url} alt="" className="mb-2 max-h-48 w-full rounded-lg object-cover" />
      );
    case "location":
      return (
        <p className="bg-muted mb-2 rounded-lg px-3 py-2 text-xs">
          {header.name ?? "Location"}
          {header.address === undefined ? "" : `, ${header.address}`} ({header.latitude},{" "}
          {header.longitude})
        </p>
      );
    case "product":
      return <p className="bg-muted mb-2 rounded-lg px-3 py-2 text-xs">Product {header.sku}</p>;
    default:
      return (
        <p className="bg-muted mb-2 truncate rounded-lg px-3 py-2 text-xs">
          <span className="capitalize">{header.type}</span> {header.url}
        </p>
      );
  }
}

function MessageButton({ button }: { readonly button: Button }) {
  return (
    <div className="border-border-subtle text-accent-email mt-2 border-t pt-2 text-center text-xs">
      {button.type === "copy-code" ? (
        COPY_CODE_LABEL
      ) : button.type === "flow" ? (
        <>
          <span aria-hidden="true">{FLOW_GLYPH} </span>
          {button.text}
        </>
      ) : (
        button.text
      )}
    </div>
  );
}

const headerOf = ({ header }: WhatsAppRender): Header | undefined =>
  header === undefined
    ? undefined
    : header.type === "text"
      ? { type: "text", text: header.text, parameters: [] }
      : { type: header.type, url: header.text };

/** One WhatsApp message as its recipient reads it, whichever form the template is written in. */
export function WhatsAppMessage({ render }: { readonly render: WhatsAppRender }) {
  const message = render.message?.type === "template" ? render.message : undefined;
  const header = message === undefined ? headerOf(render) : message.header;
  const otp = render.message?.type === "authentication" ? render.message.otp : undefined;
  const buttons: ReadonlyArray<Button> = message?.buttons ?? render.buttons;
  return (
    <div data-testid="whatsapp-message">
      <div className="bg-surface-inset rounded-xl p-3.5">
        {header !== undefined && <MessageHeader header={header} />}
        {message?.offer !== undefined && (
          <p className="bg-muted mb-2 rounded-lg px-3 py-2 text-xs font-medium">
            {message.offer.text}
          </p>
        )}
        <p className="whitespace-pre-wrap">{render.body}</p>
        {render.footer !== undefined && render.footer !== "" && (
          <p className="text-muted-foreground mt-2 text-xs">{render.footer}</p>
        )}
        {otp !== undefined ? (
          <div className="border-border-subtle text-accent-email mt-2 border-t pt-2 text-center text-xs">
            {otp.text}
          </div>
        ) : (
          buttons.map((button, index) => (
            <MessageButton key={`${button.type}-${index}`} button={button} />
          ))
        )}
        {message?.callPermission === true && (
          <p className="text-muted-foreground mt-2 text-xs">Asks for permission to call.</p>
        )}
      </div>
      {message?.cards !== undefined && (
        <div className="mt-2 flex gap-2 overflow-x-auto">
          {message.cards.map((card, index) => (
            <div key={index} className="bg-surface-inset w-52 shrink-0 rounded-xl p-3">
              <MessageHeader header={card.header} />
              {card.body !== undefined && (
                <p className="text-[13px] whitespace-pre-wrap">{card.body.text}</p>
              )}
              {card.buttons.map((button, at) => (
                <MessageButton key={`${button.type}-${at}`} button={button} />
              ))}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
