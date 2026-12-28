import { spawnSync } from "node:child_process";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

import { expect, test } from "@playwright/test";

const FIELDWORK = resolve(import.meta.dirname, "../../../examples/fieldwork");
const SML = resolve(import.meta.dirname, "../dist/sml.js");

let root: string;

const sml = (...argv: readonly string[]) => {
  const { status, stderr } = spawnSync(process.execPath, [SML, ...argv, "--root", root], {
    encoding: "utf8",
  });
  expect(stderr).toBe("");
  expect(status).toBe(0);
};

test.beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), "samva report "));
  await cp(FIELDWORK, root, {
    recursive: true,
    filter: (path) => !/\/(?:node_modules|dist)(?:\/|$)/.test(path.slice(FIELDWORK.length)),
  });
});
test.afterEach(() => rm(root, { recursive: true, force: true }));

test("a report opened from disk shows both exports with their images", async ({ page }) => {
  sml("build", "--out", "before");
  sml("edit", "terms/email", "--replace", "Read the new terms", "--with", "See what changes");
  sml("build", "--out", "after");
  sml("compare", "before", "after", "--out", "report.html");
  await page.goto(pathToFileURL(join(root, "report.html")).href);
  await expect(page.locator("iframe")).toHaveCount(2);
  for (const frame of await page.locator("iframe").all()) {
    await expect(frame).toHaveAttribute("sandbox", "allow-same-origin");
    const mark = frame.contentFrame().locator("img").first();
    await expect
      .poll(() => mark.evaluate((image: HTMLImageElement) => image.naturalWidth))
      .toBeGreaterThan(0);
  }
});
