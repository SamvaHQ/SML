import { htmlProject } from "./project";

// A walking club's weekly message. `prepare.js` says whether there is a meeting point and gives its
// text a default, so an edit can move a read from the prepared value to the raw one and leave every
// example looking the same.

export const WEEK = "templates/week/email.html";
export const NOTICE = "templates/week/sms.txt";
export const PREPARE = "templates/week/prepare.js";
/** What the message shows, and what the edit shows in its place. */
export const PREPARED = "{{ view.meeting }}";
export const RAW = "{{ meeting }}";

const STANDARD = {
  club: "Alder Ramblers",
  week: "3 May",
  leader: "Noor",
  contact: { phone: "01632 960 001", email: "walks@example.com" },
  meeting: "Mill Lane car park",
  link: "https://example.com/walks?week=18&from=email",
  walks: [
    { id: "a", trail: "Heron Loop", distance: 6 },
    { id: "b", trail: "Quarry Edge", distance: 11 },
  ],
};

/** Seven examples, and `meeting` is in every one of them. */
export const EXAMPLES: Readonly<Record<string, Readonly<Record<string, unknown>>>> = {
  standard: STANDARD,
  blank: { ...STANDARD, meeting: "" },
  "no-walks": { ...STANDARD, walks: [] },
  "one-walk": { ...STANDARD, walks: STANDARD.walks.slice(0, 1) },
  long: { ...STANDARD, meeting: "The far end of the long-stay car park behind the old mill" },
  escaped: { ...STANDARD, club: "Alder & Ash <Ramblers>" },
  accents: { ...STANDARD, leader: "Zoë", meeting: "Café Übergang" },
};

/** The fields a send already had to hold. */
export const REQUIRED = [
  ["club"],
  ["week"],
  ["leader"],
  ["contact", "phone"],
  ["contact", "email"],
  ["link"],
  ["walks"],
  ["walks", 0, "trail"],
] as const;

export const walkingClub = (
  files: Readonly<Record<string, string>> = {},
): Readonly<Record<string, string | Uint8Array>> =>
  htmlProject({
    [PREPARE]: `export function prepare({ meeting }) {
  const place = meeting ?? "";
  return { hasMeeting: place !== "", meeting: place };
}
`,
    [WEEK]: `<title>{{ club }}, week of {{ week }}</title>
<h1>{{ club }}</h1>
<div data-if="view.hasMeeting">
  <p>${PREPARED}</p>
</div>
<ul>
  <li data-each="walk in walks" data-key="walk.id">{{ walk.trail }}</li>
</ul>
<p><a data-bind-href="link">All walks</a></p>
<p>{{ leader }}, {{ contact.phone }}, {{ contact.email }}</p>
`,
    [NOTICE]: "{{ club }}: walks for the week of {{ week }} are out.\n",
    ...Object.fromEntries(
      Object.entries(EXAMPLES).map(([name, input]) => [
        `templates/week/examples/${name}.json`,
        `${JSON.stringify(input, null, 2)}\n`,
      ]),
    ),
    ...files,
  });
