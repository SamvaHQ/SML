export const ENTRY = "templates/visual-proof/email.html";

export const SOURCE = `<title>Visual editing</title>
<h1>Editable heading</h1>
<a href="https://example.com">Visit example</a>
<p>{{ name }}</p>
<shared-note label="shared content"></shared-note>
<shared-note label="second shared"></shared-note>
<div><p>Movable block</p></div>
<div>Destination</div>
`;

/** The project the spec edits: one message, a component it uses twice and two examples. */
export const FILES: Readonly<Record<string, string>> = {
  [ENTRY]: SOURCE,
  "components/shared-note.html": "<p>{{ props.label }}</p>\n",
  "templates/visual-proof/examples/first.json": '{ "name": "Ada" }\n',
  "templates/visual-proof/examples/second.json": '{ "name": "Grace" }\n',
};

export const COPY = {
  heading: "Editable heading",
  changedHeading: "Changed heading",
  ada: "Ada",
  grace: "Grace",
  movable: "Movable block",
  destination: "Destination",
  added: "Write your message here.",
} as const;
