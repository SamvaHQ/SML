import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { afterEach, expect, it } from "@effect/vitest";

import { runCli } from "../src/cli";

// `examples/fieldwork-full/sender-input.md`: its commands, in order, and the output it prints.

const PROJECT = resolve(import.meta.dirname, "../../../examples/fieldwork-full");
const INPUTS = "templates/walk/inputs.json";
const EMAIL = "templates/walk/email.html";

let root = "";
afterEach(() => rm(root, { recursive: true, force: true }));

/** The fenced blocks of a page, in the order they stand. */
const blocks = (page: string) =>
  [...page.matchAll(/^```(\w+)\n([\s\S]*?)^```$/gm)].map(([, language, text]) => ({
    language: language!,
    text: text!,
  }));

const words = (line: string): string[] =>
  [...line.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, bare]) => quoted ?? bare!);

it("does what the guide says", async () => {
  root = await mkdtemp(join(tmpdir(), "samva-sender-guide-"));
  await cp(PROJECT, root, {
    recursive: true,
    filter: (path) => !/\/(?:node_modules|dist|\.samva)(?:\/|$)/.test(path.slice(PROJECT.length)),
  });
  const read = (path: string) => readFile(join(root, path), "utf8");
  const original = await read(EMAIL);
  const answers: { readonly line: string; readonly code: number; readonly said: string }[] = [];

  for (const { language, text } of blocks(await read("sender-input.md"))) {
    if (language === "json") {
      expect(JSON.parse(text).walk.properties).toMatchObject(
        JSON.parse(await read(INPUTS)).walk.properties,
      );
      await writeFile(join(root, INPUTS), text);
    } else if (language === "text") {
      for (const line of text.trimEnd().split("\n")) expect(answers.at(-1)!.said).toContain(line);
    } else {
      expect(language).toBe("sh");
      for (const line of text.trim().split("\n")) {
        expect(line).toMatch(/^bunx --no-install sml /);
        const said: string[] = [];
        const io = {
          out: (part: string) => said.push(part),
          err: (part: string) => said.push(part),
        };
        const code = await runCli(words(line).slice(3), root, io);
        answers.push({ line, code, said: said.join("\n") });
        if (line.endsWith("--json")) {
          expect(await read(EMAIL)).not.toBe(original);
          const { patch } = JSON.parse(said.join("\n")).findings[0].repair;
          await writeFile(join(root, "patch.json"), JSON.stringify(patch));
        }
      }
    }
  }

  expect(answers.map(({ code }) => code)).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 1]);
  expect(await read(EMAIL)).toBe(original);
  const standard = JSON.parse(await read("templates/walk/examples/standard.json"));
  delete standard.walk.meeting;
  expect(JSON.parse(await read("templates/walk/examples/usual-place.json"))).toEqual(standard);
});
