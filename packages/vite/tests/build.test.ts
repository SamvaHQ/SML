import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { afterEach, describe, expect, it } from "@effect/vitest";

import { buildTemplates, createTemplateBuildSession } from "../src/build";
import {
  cleanupProjects,
  emailMessage,
  LOGO,
  multiChannelMessage,
  tempProject,
  THEME,
  writeFiles,
} from "./support/project";

const themed = fileURLToPath(new URL("./fixtures/themed/", import.meta.url));

afterEach(cleanupProjects);

/** Real-time bound for a watcher notification, so a missed change fails with its reason. */
const WATCH_TIMEOUT_MS = 30_000;

const withTimeout = async <A>(promise: Promise<A>, reason: string): Promise<A> => {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`${reason} after ${WATCH_TIMEOUT_MS}ms`)),
          WATCH_TIMEOUT_MS,
        );
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
};

/** The next change to `path`; the OS may replay the events of the files a test just wrote. */
const changeTo = (
  session: { subscribe: (l: (path: string) => void) => () => void },
  path: string,
) =>
  new Promise<string>((resolve) => {
    const unsubscribe = session.subscribe((changed) => {
      if (changed !== path) return;
      unsubscribe();
      resolve(changed);
    });
  });

/** Rewrites a file until the session reports it: the OS starts to watch a moment after it is asked to. */
const watching = async (session: Parameters<typeof changeTo>[0], root: string, path: string) => {
  const seen = changeTo(session, path);
  const content = await readFile(join(root, path));
  const writes = setInterval(() => void writeFile(join(root, path), content), 100);
  await withTimeout(seen, "watcher never started").finally(() => clearInterval(writes));
};

describe("buildTemplates", () => {
  it("compiles every template and renders every fixture through every channel", async () => {
    const root = await tempProject({
      ...emailMessage("templates/welcome", "Welcome"),
      ...multiChannelMessage("templates/order"),
    });
    const result = await buildTemplates({ root });

    expect(result.ok).toBe(true);
    expect(result.compilerVersion).toMatch(/^@samva\/markup@/);
    expect(result.files.map((file) => file.id)).toEqual([
      "templates/order/email.html",
      "templates/order/sms.txt",
      "templates/order/whatsapp.html",
      "templates/welcome/email.html",
    ]);
    const welcome = result.files.find(
      (file) => file.id === "templates/welcome/email.html",
    )?.template;
    expect(welcome?.fixtures.map((fixture) => fixture.name)).toEqual(["first", "second"]);
    expect(welcome?.fixtures[1]?.email?.subject).toBe("Welcome, Grace");
    expect(welcome?.inputSchema).toMatchObject({ type: "object", required: ["name"] });
    const order = (file: string) =>
      result.files.find((built) => built.id === `templates/order/${file}`)?.template;
    expect(order("email.html")?.channels).toEqual(["email"]);
    expect(order("email.html")?.fixtures[0]?.email?.subject).toBe("Order for Ada");
    expect(order("sms.txt")?.channels).toEqual(["sms"]);
    expect(order("sms.txt")?.fixtures[0]?.sms).toBe("Hi Ada, your order shipped.");
    expect(order("whatsapp.html")?.channels).toEqual(["whatsapp"]);
    expect(order("whatsapp.html")?.fixtures[0]?.whatsapp?.body).toBe("Hi Ada, your order shipped.");
  });

  it("themes templates from the project root and compiles without a theme when disabled", async () => {
    const themedResult = await buildTemplates({ root: themed });
    const html = themedResult.files[0]?.template?.fixtures[0]?.email?.html ?? "";
    expect(html).toContain("#4f46e5");
    expect(html).toContain("#a5b4fc");
    expect(html).toContain("Hi Ada");

    const plain = await buildTemplates({ root: themed, theme: false });
    const unthemed = plain.files[0];
    expect(unthemed?.template?.fixtures[0]?.email?.html ?? "").not.toContain("#4f46e5");
  });

  it("reports a fixture the input schema rejects on its template", async () => {
    const root = await tempProject({
      ...emailMessage("templates/bad"),
      "templates/bad/schema.json": JSON.stringify({
        type: "object",
        required: ["name"],
        properties: { name: { type: "string" } },
      }),
      "templates/bad/examples/first.json": '{ "name": 3 }\n',
    });
    const result = await buildTemplates({ root });
    expect(result.ok).toBe(false);
    const file = result.files[0];
    expect(file?.ok).toBe(false);
    expect(file?.template?.fixtures[0]?.diagnostics.map((item) => item.code)).toContain(
      "fixture-invalid",
    );
  });

  it("requires an https asset base for imported assets and accepts one", async () => {
    const root = await tempProject({
      "assets/logo.png": LOGO,
      ...emailMessage("templates/logo", "Hello", {
        body: '<img src="../../assets/logo.png" alt="Samva" width="12" height="12">',
      }),
    });
    const without = await buildTemplates({ root });
    expect(without.files[0]?.diagnostics.map((item) => item.code)).toEqual(["missing-asset-base"]);
    const relative = await buildTemplates({ root, assetBase: "/assets" });
    expect(relative.files[0]?.diagnostics.map((item) => item.code)).toEqual(["invalid-asset-base"]);
    const served = await buildTemplates({ root, assetBase: "https://cdn.samva.test/a" });
    expect(served.ok).toBe(true);
    expect(served.files[0]?.template?.fixtures[0]?.email?.html).toContain(
      "https://cdn.samva.test/a/",
    );
  });

  it("builds neither components nor an app's React files, and reports ids used twice", async () => {
    const root = await tempProject({
      ...emailMessage("templates/one", "Hello", { body: "<team-signature></team-signature>" }),
      "components/team-signature.html": "<p>The Samva team</p>\n",
      "templates/helper.tsx": "export const Help = () => <p>Helper</p>;\n",
      "templates/default-helper.tsx":
        "export default function Shared() { return <p>Shared</p>; }\n",
    });
    const first = await buildTemplates({ root });
    expect(first.ok).toBe(true);
    expect(first.diagnostics).toEqual([]);
    expect(first.files.map((file) => file.id)).toEqual(["templates/one/email.html"]);
    await writeFiles(root, {
      ...emailMessage("templates/two"),
      "sml.json": '{ "ids": { "templates/two/email.html": "one-email" } }\n',
    });
    const duplicate = await buildTemplates({ root });
    expect(duplicate.ok).toBe(false);
    expect(duplicate.diagnostics.map((item) => item.code)).toEqual(["duplicate-template-id"]);
  });

  it("reports a broken theme on every template and keeps building the rest", async () => {
    const root = await tempProject({
      ...emailMessage("templates/email"),
      "theme.css": "@theme { --color-brand: #ffffff;",
    });
    const broken = await buildTemplates({ root });
    expect(broken.files[0]?.ok).toBe(false);
    expect(broken.files[0]?.diagnostics.length).toBeGreaterThan(0);
    await writeFile(join(root, "theme.css"), THEME);
    const fixed = await buildTemplates({ root });
    expect(fixed.files[0]?.ok).toBe(true);
  });
});

describe("createTemplateBuildSession", () => {
  it("rebuilds on a template change and on a component change, and closes its watcher", async () => {
    const signature = "<p>The Samva team</p>\n";
    const root = await tempProject({
      ...emailMessage("templates/watch", "one", {
        body: "<p>one, {{ name }}</p>\n<team-signature></team-signature>",
      }),
      "components/team-signature.html": signature,
    });
    const session = createTemplateBuildSession({ root });
    try {
      const initial = await session.build();
      expect(initial.files[0]?.template?.fixtures[0]?.email?.html).toContain("The Samva team");
      await watching(session, root, "templates/watch/email.html");

      const changed = changeTo(session, "components/team-signature.html");
      await writeFile(
        join(root, "components/team-signature.html"),
        signature.replace("The Samva team", "Someone else"),
      );
      expect(await withTimeout(changed, "watcher reported no change")).toBe(
        "components/team-signature.html",
      );
      const updated = await session.build();
      expect(updated.files[0]?.template?.fixtures[0]?.email?.html).toContain("Someone else");
    } finally {
      await session.close();
    }
    await expect(session.close()).resolves.toBeUndefined();
  });

  it("does not report the tool's own .samva output as a change", async () => {
    const root = await tempProject(emailMessage("templates/a"));
    const session = createTemplateBuildSession({ root });
    try {
      const seen: string[] = [];
      session.subscribe((path) => seen.push(path));
      await watching(session, root, "templates/a/email.html");
      await mkdir(join(root, ".samva/brands"), { recursive: true });
      await writeFile(join(root, ".samva/brands/acme.json"), "{}");
      const marker = changeTo(session, "templates/b/email.html");
      await writeFiles(root, emailMessage("templates/b"));
      await withTimeout(marker, "watcher reported no change");
      expect(seen.every((path) => !path.startsWith(".samva"))).toBe(true);
    } finally {
      await session.close();
    }
  });
});
