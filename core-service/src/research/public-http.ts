import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpsRequest } from "node:https";
import type { LookupAddress } from "node:dns";
import type { IncomingMessage } from "node:http";
import { validatePublicHttpsUrl } from "../external-tools/public-url-policy.js";

export interface PublicHttpResponse {
  readonly statusCode: number;
  readonly headers: IncomingMessage["headers"];
  readonly body: Uint8Array;
  readonly url: string;
}

export interface PublicHttpOptions {
  readonly maxBytes: number;
  readonly timeoutMs: number;
  readonly accept: string;
  readonly signal?: AbortSignal;
}

function ipv4Number(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const values = parts.map(Number);
  if (values.some(value => !Number.isInteger(value) || value < 0 || value > 255)) return null;
  return (((values[0]! * 256 + values[1]!) * 256 + values[2]!) * 256 + values[3]!) >>> 0;
}

function inIpv4Range(address: string, network: string, prefix: number): boolean {
  const value = ipv4Number(address);
  const base = ipv4Number(network);
  if (value === null || base === null) return true;
  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (value & mask) === (base & mask);
}

export function isPublicInternetAddress(address: string): boolean {
  const family = isIP(address);
  if (family === 4) {
    const blocked: ReadonlyArray<readonly [string, number]> = [
      ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
      ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24],
      ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16],
      ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24],
      ["224.0.0.0", 4], ["240.0.0.0", 4]
    ];
    return !blocked.some(([network, prefix]) => inIpv4Range(address, network, prefix));
  }
  if (family === 6) {
    const normalized = address.toLowerCase().split("%")[0] ?? "";
    if (!/^[23]/.test(normalized)) return false;
    const secondSegment = normalized.split(":")[1] ?? "";
    const secondSegmentValue = secondSegment ? Number.parseInt(secondSegment, 16) : 0;
    if ((normalized.startsWith("2001:") && Number.isFinite(secondSegmentValue) && secondSegmentValue <= 0x1ff) ||
        /^2001:db8:/i.test(normalized) || /^2002:/i.test(normalized) ||
        /^3fff:/i.test(normalized) || /^::ffff:/i.test(normalized)) return false;
    return true;
  }
  return false;
}

export type PublicDnsLookup = (hostname: string, options: { all: true; verbatim: true }) => Promise<LookupAddress[]>;

export async function resolvePinnedAddresses(
  hostname: string,
  timeoutMs: number,
  dnsLookup: PublicDnsLookup = lookup
): Promise<Array<{ address: string; family: 4 | 6 }>> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let answers: LookupAddress[];
  try {
    answers = await Promise.race([
      dnsLookup(hostname, { all: true, verbatim: true }),
      new Promise<never>((_resolve, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error("PUBLIC_WEB_DNS_TIMEOUT"), { code: "PUBLIC_WEB_DNS_TIMEOUT" })), timeoutMs);
      })
    ]);
  } catch (error) {
    if (error instanceof Error && error.message === "PUBLIC_WEB_DNS_TIMEOUT") throw error;
    const code = error && typeof error === "object" && "code" in error && typeof error.code === "string"
      ? error.code : "";
    if (["ENOTFOUND", "EAI_AGAIN", "ENODATA"].includes(code)) {
      throw Object.assign(new Error("PUBLIC_WEB_DNS_LOOKUP_FAILED"), { code: "PUBLIC_WEB_DNS_LOOKUP_FAILED", cause: error });
    }
    throw error;
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
  if (answers.length === 0 || answers.some(answer => !isPublicInternetAddress(answer.address))) {
    throw new Error("PUBLIC_WEB_DESTINATION_NOT_ALLOWED");
  }
  const pinned = answers.map(answer => {
    const family = isIP(answer.address);
    if (family !== 4 && family !== 6) throw new Error("PUBLIC_WEB_DNS_INVALID");
    return { address: answer.address, family: family as 4 | 6 };
  });
  return pinned;
}

export function createPinnedLookup(
  expectedHostname: string,
  pinnedInput: { readonly address: string; readonly family: 4 | 6 } |
    ReadonlyArray<{ readonly address: string; readonly family: 4 | 6 }>
): NonNullable<import("node:https").RequestOptions["lookup"]> {
  const pinned: ReadonlyArray<{ readonly address: string; readonly family: 4 | 6 }> =
    Array.isArray(pinnedInput) ? pinnedInput : [pinnedInput as { readonly address: string; readonly family: 4 | 6 }];
  return (hostname, options, callback) => {
    if (hostname.toLowerCase() !== expectedHostname.toLowerCase()) {
      const error = Object.assign(new Error("PUBLIC_WEB_DNS_PIN_MISMATCH"), {
        code: "PUBLIC_WEB_DNS_PIN_MISMATCH"
      });
      if (options.all) callback(error, []);
      else callback(error, "", 0);
      return;
    }
    if (options.all) {
      callback(null, pinned.map(item => ({ address: item.address, family: item.family })));
      return;
    }
    const selected = pinned[0];
    if (!selected) {
      callback(Object.assign(new Error("PUBLIC_WEB_DNS_INVALID"), { code: "PUBLIC_WEB_DNS_INVALID" }), "", 0);
      return;
    }
    callback(null, selected.address, selected.family);
  };
}

function readResponse(response: IncomingMessage, maxBytes: number): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    response.on("data", (chunk: Buffer | string) => {
      const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buffer.byteLength;
      if (total > maxBytes) {
        response.destroy(new Error("PUBLIC_WEB_RESPONSE_TOO_LARGE"));
        return;
      }
      chunks.push(buffer);
    });
    response.once("end", () => resolve(new Uint8Array(Buffer.concat(chunks, total))));
    response.once("error", reject);
    response.once("aborted", () => reject(Object.assign(new Error("PUBLIC_WEB_RESPONSE_ABORTED"), { code: "PUBLIC_WEB_RESPONSE_ABORTED" })));
    response.once("close", () => {
      if (!response.complete) reject(Object.assign(new Error("PUBLIC_WEB_RESPONSE_INCOMPLETE"), { code: "PUBLIC_WEB_RESPONSE_INCOMPLETE" }));
    });
  });
}

export interface PublicHttpDependencies {
  readonly resolveAddresses?: typeof resolvePinnedAddresses;
  readonly httpsRequest?: typeof httpsRequest;
}

/** Performs one HTTPS request and pins the socket to an address checked immediately before connect. */
export async function requestPublicHttps(
  rawUrl: string,
  options: PublicHttpOptions,
  dependencies: PublicHttpDependencies = {}
): Promise<PublicHttpResponse> {
  const url = validatePublicHttpsUrl(rawUrl);
  if ([...url.searchParams.keys()].some(key => /(?:^|[_-])(?:token|secret|key|auth|session|password|signature|credential|jwt|code)(?:$|[_-])/i.test(key))) {
    throw new Error("PUBLIC_WEB_URL_CREDENTIALS_NOT_ALLOWED");
  }
  if (options.signal?.aborted) throw new Error("PUBLIC_WEB_REQUEST_CANCELLED");
  const deadlineAt = Date.now() + options.timeoutMs;
  const dnsBudgetMs = Math.max(1, Math.min(3_000, deadlineAt - Date.now()));
  const resolveAddresses = dependencies.resolveAddresses ?? resolvePinnedAddresses;
  const pinned = await resolveAddresses(url.hostname, dnsBudgetMs);
  if (options.signal?.aborted) throw new Error("PUBLIC_WEB_REQUEST_CANCELLED");
  const remainingMs = Math.max(1, deadlineAt - Date.now());
  return await new Promise<PublicHttpResponse>((resolve, reject) => {
    let settled = false;
    let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
    const finishError = (error: Error): void => {
      if (settled) return;
      settled = true;
      if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
      reject(error);
    };
    const timeoutError = (): Error & { code: string } =>
      Object.assign(new Error("PUBLIC_WEB_REQUEST_TIMEOUT"), { code: "PUBLIC_WEB_REQUEST_TIMEOUT" });
    const sendHttpsRequest = dependencies.httpsRequest ?? httpsRequest;
    const req = sendHttpsRequest(url, {
      method: "GET",
      headers: { accept: options.accept, "accept-encoding": "identity", "user-agent": "GuifenCoreResearch/1.0" },
      lookup: createPinnedLookup(url.hostname, pinned),
      servername: url.hostname,
      rejectUnauthorized: true,
      maxHeaderSize: 16 * 1024,
      // Preserve the SSRF-safe DNS pin while allowing Node's Happy Eyeballs
      // connection strategy to try every validated public A/AAAA answer.
      autoSelectFamily: true,
      autoSelectFamilyAttemptTimeout: 250
    } as import("node:https").RequestOptions & { autoSelectFamily: boolean; autoSelectFamilyAttemptTimeout: number }, response => {
      void (async () => {
        try {
          const body = await readResponse(response, options.maxBytes);
          if (settled) return;
          settled = true;
          if (deadlineTimer !== undefined) clearTimeout(deadlineTimer);
          resolve({
            statusCode: response.statusCode ?? 0,
            headers: response.headers,
            body,
            url: url.toString()
          });
        } catch (error) {
          finishError(error instanceof Error ? error : new Error("PUBLIC_WEB_READ_FAILED"));
        }
      })();
    });
    const onAbort = (): void => { req.destroy(new Error("PUBLIC_WEB_REQUEST_CANCELLED")); };
    options.signal?.addEventListener("abort", onAbort, { once: true });
    // ClientRequest.setTimeout() only covers socket inactivity after a socket is
    // connected. It does not bound DNS-independent TCP/TLS connection setup.
    // Keep an absolute deadline from request creation through response-body read.
    deadlineTimer = setTimeout(() => req.destroy(timeoutError()), remainingMs);
    req.setTimeout(remainingMs, () => req.destroy(timeoutError()));
    req.once("error", error => finishError(error));
    req.once("close", () => options.signal?.removeEventListener("abort", onAbort));
    req.end();
  });
}
