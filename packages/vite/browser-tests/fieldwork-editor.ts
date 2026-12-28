import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer as createHttpServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

import { samvaEditor } from "@samva/vite";
import { createServer } from "vite";

const FIELDWORK = resolve(import.meta.dirname, "../../../examples/fieldwork");

export interface FieldworkEditor {
  /** The copy of the project the editor writes to. */
  readonly root: string;
  readonly origin: string;
  readonly close: () => Promise<void>;
}

/** The local editor over a copy of the Fieldwork project. */
export const fieldworkEditor = async (): Promise<FieldworkEditor> => {
  const root = await mkdtemp(join(tmpdir(), "samva-fieldwork-"));
  await cp(FIELDWORK, root, {
    recursive: true,
    filter: (path) => !/\/(?:node_modules|dist)(?:\/|$)/.test(path.slice(FIELDWORK.length)),
  });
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
