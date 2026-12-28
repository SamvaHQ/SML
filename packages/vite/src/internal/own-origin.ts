import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";

// Who may change a project through the dev server. The server has no accounts, so a write is taken
// only from the page it served itself: a client on this machine, at the address the server was
// reached at, whose `Origin` is exactly that address. Other pages on this machine are other
// origins, whatever port or loopback name they use, and get no more than any website would.

/** `localhost`, a `*.localhost` name, `127.0.0.0/8` or `::1`, with or without URL brackets. */
const isLoopbackHostname = (hostname: string): boolean => {
  const name = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (name === "localhost" || name.endsWith(".localhost") || name === "::1") return true;
  return isIP(name) === 4 && name.startsWith("127.");
};

const isLoopbackAddress = (address: string): boolean =>
  isLoopbackHostname(address.replace(/^::ffff:/i, ""));

/** What a request says about where it came from and which address it reached. */
export interface RequestOrigin {
  /** The peer the connection is from. */
  readonly remoteAddress: string | undefined;
  /** Whether the connection to this server is TLS, which decides the server's own scheme. */
  readonly encrypted: boolean;
  /** The `Host` header, or HTTP/2's `:authority`. */
  readonly authority: string | undefined;
  /** The `Origin` header. */
  readonly origin: string | undefined;
}

/**
 * Whether a request comes from the editor page this server serves. The server's own origin is
 * worked out from the connection and the address asked for, never from forwarding headers, which
 * any client can send. The address has to be a loopback one, so a public name pointed at this
 * machine does not count. `Origin` has to be the serialized form a browser sends: `null`, a list,
 * or a URL with credentials or a path is refused rather than read generously.
 */
export const isOwnOrigin = (request: RequestOrigin): boolean => {
  const { remoteAddress, encrypted, authority, origin } = request;
  if (remoteAddress === undefined || authority === undefined || origin === undefined) return false;
  if (!isLoopbackAddress(remoteAddress)) return false;
  const address = `${encrypted ? "https" : "http"}://${authority}`;
  if (!URL.canParse(address)) return false;
  const own = new URL(address);
  // An authority with credentials, a path or a query is not one a browser sends.
  if (own.href !== `${own.origin}/`) return false;
  return isLoopbackHostname(own.hostname) && origin === own.origin;
};

export const isFromEditor = (req: IncomingMessage): boolean => {
  const authority = req.headers.host ?? req.headers[":authority"];
  return isOwnOrigin({
    remoteAddress: req.socket.remoteAddress,
    encrypted: "encrypted" in req.socket && req.socket.encrypted === true,
    authority: typeof authority === "string" ? authority : undefined,
    origin: req.headers.origin,
  });
};
