#!/usr/bin/env node
import { runCli } from "./cli";

process.exitCode = await runCli(process.argv.slice(2), process.cwd(), {
  out: (text) => void process.stdout.write(`${text}\n`),
  err: (text) => void process.stderr.write(`${text}\n`),
});
