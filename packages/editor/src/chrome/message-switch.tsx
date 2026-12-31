import type { TemplateChannel } from "@samva/editor/host";
import type { ComponentProps, ReactNode } from "react";

import { useEditorStore } from "../state/context";
import { NativeSelect, NativeSelectOption } from "../ui/native-select";
import { ChatBubble, ChevronDown, Envelope, Message } from "./editor-icons";
import { Segmented } from "./ui";

/** One channel and language of a message, as a host's catalog names it. */
export interface MessageVariant {
  readonly id: string;
  readonly channel: TemplateChannel;
  /** The language of the file, such as `fr`; absent for the one every other falls back to. */
  readonly locale?: string | undefined;
}

export interface EditorMessageSwitchProps {
  /** Every channel and language of the open message, itself included. */
  readonly variants: ReadonlyArray<MessageVariant>;
  readonly value: string;
  readonly onSelect: (id: string) => void;
}

const CHANNELS: ReadonlyArray<{ readonly value: TemplateChannel; readonly label: string }> = [
  { value: "email", label: "Email" },
  { value: "sms", label: "SMS" },
  { value: "whatsapp", label: "WhatsApp" },
];

const languages = new Intl.DisplayNames("en", { type: "language", fallback: "code" });

const languageName = (locale: string | undefined): string =>
  locale === undefined ? "Default language" : (languages.of(locale) ?? locale);

const CHANNEL_ICONS = { email: Envelope, sms: Message, whatsapp: ChatBubble } as const;

/** A choice drawn as small as its face, so the name of the message keeps its room on a phone. */
function SmallChoice({
  face,
  ...select
}: { readonly face: ReactNode } & Omit<ComponentProps<"select">, "className">) {
  return (
    <span
      data-editor-control=""
      className="text-muted-foreground hover:bg-muted has-focus-visible:ring-ring/50 relative inline-flex h-7 shrink-0 items-center gap-0.5 rounded-lg px-1 text-[11.5px] font-medium has-focus-visible:ring-3"
    >
      {face}
      <ChevronDown className="size-3" />
      <select {...select} className="absolute inset-0 w-full cursor-pointer opacity-0" />
    </span>
  );
}

/**
 * The channels and languages of one message, for the `document.switcher` slot. Changing the channel
 * keeps the language where the other channel has it. A message with one of each needs no switch and
 * draws none.
 */
export function EditorMessageSwitch({ variants, value, onSelect }: EditorMessageSwitchProps) {
  const { leave } = useEditorStore((state) => state.actions);
  const show = (id: string) => leave(() => onSelect(id));
  const narrow = useEditorStore((state) => state.layoutMode === "narrow");
  const open = variants.find(({ id }) => id === value);
  if (open === undefined) return null;
  const channels = CHANNELS.filter((channel) =>
    variants.some((variant) => variant.channel === channel.value),
  );
  // The language the others fall back to comes first.
  const inChannel = variants
    .filter(({ channel }) => channel === open.channel)
    .toSorted((left, right) => (left.locale ?? "").localeCompare(right.locale ?? ""));
  const choose = (channel: TemplateChannel) => {
    const there = variants.filter((variant) => variant.channel === channel);
    const next =
      there.find(({ locale }) => locale === open.locale) ??
      there.find(({ locale }) => locale === undefined) ??
      there[0];
    if (next !== undefined) show(next.id);
  };
  const ChannelIcon = CHANNEL_ICONS[open.channel];
  const languageOptions = inChannel.map((variant) => (
    <NativeSelectOption key={variant.id} value={variant.id}>
      {languageName(variant.locale)}
    </NativeSelectOption>
  ));
  return (
    <div data-slot="editor-message-switch" className="flex min-w-0 items-center gap-1.5">
      {channels.length > 1 &&
        (narrow ? (
          <SmallChoice
            face={<ChannelIcon className="size-4" />}
            aria-label="Channel"
            data-testid="message-switch.channel"
            value={open.channel}
            onChange={(event) => {
              const next = CHANNELS.find((channel) => channel.value === event.target.value);
              if (next !== undefined) choose(next.value);
            }}
          >
            {channels.map((channel) => (
              <NativeSelectOption key={channel.value} value={channel.value}>
                {channel.label}
              </NativeSelectOption>
            ))}
          </SmallChoice>
        ) : (
          <Segmented<TemplateChannel>
            ariaLabel="Channel"
            value={open.channel}
            onChange={choose}
            size="sm"
            options={channels.map((channel) => ({
              ...channel,
              testId: `message-switch.${channel.value}`,
            }))}
          />
        ))}
      {inChannel.length > 1 &&
        (narrow ? (
          <SmallChoice
            face={open.locale === undefined ? "Default" : open.locale}
            aria-label="Language"
            data-testid="message-switch.language"
            value={open.id}
            onChange={(event) => show(event.target.value)}
          >
            {languageOptions}
          </SmallChoice>
        ) : (
          <span data-editor-control="" className="inline-flex min-w-0">
            <NativeSelect
              size="sm"
              aria-label="Language"
              data-testid="message-switch.language"
              value={open.id}
              onChange={(event) => show(event.target.value)}
              className="max-w-36 min-w-0 [&_select]:text-xs"
            >
              {languageOptions}
            </NativeSelect>
          </span>
        ))}
    </div>
  );
}
