#!/usr/bin/env node
import { runCli } from "./cli";

// `sml check | head` closes the pipe before the answer ends. The command is still carried out.
process.stdout.on("error", (error: NodeJS.ErrnoException) => {
  if (error.code !== "EPIPE") process.exitCode = 1;
});

const code = await runCli(process.argv.slice(2), process.cwd(), {
  out: (text) => void process.stdout.write(`${text}\n`),
  err: (text) => void process.stderr.write(`${text}\n`),
});
process.exitCode ||= code;
