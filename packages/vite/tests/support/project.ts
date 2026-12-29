import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

// Template projects on disk for the tests. Nothing here needs a Samva credential
// or the network.

export const LOGO = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10, 1, 2, 3, 4]);

/**
 * An email and its two examples in `directory`. `copy` is its text, so a test can tell one build
 * from the next.
 */
export const emailMessage = (
  directory: string,
  copy = "Hello",
  options: { readonly body?: string } = {},
): Readonly<Record<string, string>> => ({
  [`${directory}/email.html`]: `<title>${copy}, {{ name }}</title>
<meta name="preheader" content="Preview">
${options.body ?? `<p class="text-brand">${copy}, {{ name }}</p>`}
`,
  [`${directory}/examples/first.json`]: '{ "name": "Ada" }\n',
  [`${directory}/examples/second.json`]: '{ "name": "Grace" }\n',
});

/** One message on all three channels, in `directory`. */
export const multiChannelMessage = (directory: string): Readonly<Record<string, string>> => ({
  [`${directory}/email.html`]: "<title>Order for {{ name }}</title>\n<p>Order for {{ name }}</p>\n",
  [`${directory}/sms.txt`]: "Hi {{ name }}, your order shipped.\n",
  [`${directory}/whatsapp.html`]: `<wa-template language="en_US" category="utility">
  <wa-body>Hi {{ name }}, your order shipped.</wa-body>
  <wa-reply>Thanks</wa-reply>
</wa-template>
`,
  [`${directory}/examples/first.json`]: '{ "name": "Ada" }\n',
});

/** A TSX template a project still holds. Nothing compiles it. */
export const LEGACY_TEMPLATE = `import { defineTemplate } from "@samva/markup";
import { Email } from "@samva/markup/email";

export default defineTemplate({
  id: "welcome",
  email: { subject: () => "Hi", body: () => <Email><p>Hi</p></Email> },
});
`;

export const THEME = `@theme { --color-brand: #123456; }
@media (prefers-color-scheme: dark) {
  @theme { --color-brand: #a5c8ff; }
}
`;

export const writeFiles = async (
  root: string,
  files: Readonly<Record<string, string | Uint8Array>>,
): Promise<void> => {
  for (const [path, content] of Object.entries(files)) {
    const full = join(root, path);
    // Sequential: each write may create the directory the next one needs.
    await mkdir(dirname(full), { recursive: true });
    await (typeof content === "string"
      ? writeFile(full, content, "utf8")
      : writeFile(full, content));
  }
};

const roots: string[] = [];

/** A temporary project holding `files`; `cleanup` removes every one this file made. */
export const tempProject = async (
  files: Readonly<Record<string, string | Uint8Array>>,
): Promise<string> => {
  const root = await mkdtemp(join(tmpdir(), "samva-vite-"));
  roots.push(root);
  await writeFiles(root, { "package.json": '{"name":"project","private":true}\n', ...files });
  return root;
};

export const cleanupProjects = async (): Promise<void> => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
};

/** A small HTML project: one message on three channels, a second email, and what they share. */
export const htmlProject = (
  files: Readonly<Record<string, string | Uint8Array>> = {},
): Readonly<Record<string, string | Uint8Array>> => ({
  "sml.json": '{ "profile": "html" }\n',
  "theme.css": THEME,
  "components/plain-shell.html": "<main><slot></slot><p>Written by hand.</p></main>\n",
  "templates/parcel/email.html": `<title>Parcel {{ parcel.code }}</title>
<plain-shell>
  <p data-if="reader.name">Hello, {{ reader.name }}.</p>
  <p data-each="line in parcel.lines" data-key="line.id">{{ line.label }}</p>
  <a data-bind-href="parcel.url">Open parcel</a>
</plain-shell>
`,
  "templates/parcel/whatsapp.html": `<wa-template language="en_US" category="utility">
  <wa-body>Hi {{ reader.name }}, parcel {{ parcel.code }} moved.</wa-body>
</wa-template>
`,
  "templates/parcel/sms.txt": "Parcel {{ parcel.code }} moved.\n",
  "templates/parcel/examples/usual.json": JSON.stringify({
    reader: { name: "Ada" },
    parcel: {
      code: "P-1",
      url: "https://example.com/p/1",
      lines: [
        { id: "a", label: "Lamp" },
        { id: "b", label: "Rope" },
      ],
    },
  }),
  "templates/notice/email.html":
    "<title>Notice</title>\n<plain-shell><p>Office closed.</p></plain-shell>\n",
  ...files,
});
