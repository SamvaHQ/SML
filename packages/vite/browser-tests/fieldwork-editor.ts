import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { samvaEditor } from "@samva/vite";
import { createServer } from "vite";

import { writeFiles } from "../tests/support/project";

const EXAMPLES = resolve(import.meta.dirname, "../../../examples");

export interface FieldworkEditor {
  /** The copy of the project the editor writes to. */
  readonly root: string;
  readonly origin: string;
  readonly close: () => Promise<void>;
}

/** The local editor over a project of these files. */
export const projectEditor = async (
  files: Readonly<Record<string, string | Uint8Array>>,
): Promise<FieldworkEditor> => {
  const root = await mkdtemp(join(tmpdir(), "samva-project-"));
  await writeFiles(root, files);
  return served(root);
};

/** The local editor over a copy of a Fieldwork project. */
export const fieldworkEditor = async (
  project: "fieldwork" | "fieldwork-full" = "fieldwork",
): Promise<FieldworkEditor> => {
  const source = join(EXAMPLES, project);
  const root = await mkdtemp(join(tmpdir(), "samva-fieldwork-"));
  await cp(source, root, {
    recursive: true,
    filter: (path) => !/\/(?:node_modules|dist)(?:\/|$)/.test(path.slice(source.length)),
  });
  return served(root);
};

const served = async (root: string): Promise<FieldworkEditor> => {
  const server = await createServer({
    root,
    configFile: false,
    logLevel: "error",
    server: { middlewareMode: true, hmr: false },
    plugins: [samvaEditor()],
  });
  const http = createHttpServer(server.middlewares);
  await new Promise<void>((done) => http.listen(0, "127.0.0.1", done));
  return {
    root,
    origin: `http://127.0.0.1:${(http.address() as AddressInfo).port}`,
    close: async () => {
      await server.close();
      http.closeAllConnections();
      await new Promise<void>((done) => http.close(() => done()));
      await rm(root, { recursive: true, force: true });
    },
  };
};
