import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { createConnection, createServer, type AddressInfo } from "node:net";
import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import { resolvePinnedAddresses, requestPublicHttps } from "../src/research/public-http.js";
import { createPinnedLookup, isPublicInternetAddress } from "../src/research/public-http.js";
import { readPublicPage } from "../src/research/page-reader.js";
import { SearXNGSearchProvider } from "../src/research/searxng.provider.js";

describe("public research network boundary", () => {
  it("allows globally routable IPv4 and IPv6 addresses", () => {
    assert.equal(isPublicInternetAddress("1.1.1.1"), true);
    assert.equal(isPublicInternetAddress("8.8.8.8"), true);
    assert.equal(isPublicInternetAddress("2606:4700:4700::1111"), true);
    assert.equal(isPublicInternetAddress("2a00:1450:4001:820::200e"), true);
    assert.equal(isPublicInternetAddress("2001:4860:4860::8888"), true);
  });

  it("rejects private, loopback, link-local, documentation and reserved addresses", () => {
    for (const address of [
      "0.0.0.0", "10.0.0.1", "100.64.0.1", "127.0.0.1", "169.254.1.1",
      "172.16.0.1", "192.0.2.1", "192.168.1.1", "198.18.0.1",
      "198.51.100.1", "203.0.113.1", "224.0.0.1", "255.255.255.255",
      "::", "::1", "fc00::1", "fd00::1", "fe80::1", "2001:db8::1", "2001:1::1",
      "2001:2::1", "2001:20::1", "2001:1ff::1", "2001:4:112::1", "2002::1", "3fff::1"
    ]) {
      assert.equal(isPublicInternetAddress(address), false, address);
    }
  });

  it("returns the pinned address in Node's all:true lookup callback format", () => {
    const lookup = createPinnedLookup("github.com", { address: "20.172.24.160", family: 4 });

    lookup("github.com", { all: true }, (error, addresses) => {
      assert.equal(error, null);
      assert.deepEqual(addresses, [{ address: "20.172.24.160", family: 4 }]);
    });

    lookup("github.com", { all: false }, (error, address, family) => {
      assert.equal(error, null);
      assert.equal(address, "20.172.24.160");
      assert.equal(family, 4);
    });
  });

  it("returns every validated pinned address for Node Happy Eyeballs without performing a second DNS lookup", () => {
    const lookup = createPinnedLookup("github.com", [
      { address: "2606:50c0:8000::153", family: 6 },
      { address: "20.172.24.160", family: 4 }
    ]);

    lookup("github.com", { all: true }, (error, addresses) => {
      assert.equal(error, null);
      assert.deepEqual(addresses, [
        { address: "2606:50c0:8000::153", family: 6 },
        { address: "20.172.24.160", family: 4 }
      ]);
    });

    lookup("github.com", { all: false }, (error, address, family) => {
      assert.equal(error, null);
      assert.equal(address, "2606:50c0:8000::153");
      assert.equal(family, 6);
    });
  });

  it("rejects a hostname mismatch in both lookup callback formats", () => {
    const lookup = createPinnedLookup("github.com", { address: "20.172.24.160", family: 4 });

    lookup("attacker.example", { all: true }, (error, addresses) => {
      assert.equal(error?.code, "PUBLIC_WEB_DNS_PIN_MISMATCH");
      assert.deepEqual(addresses, []);
    });

    lookup("attacker.example", { all: false }, (error, address, family) => {
      assert.equal(error?.code, "PUBLIC_WEB_DNS_PIN_MISMATCH");
      assert.equal(address, "");
      assert.equal(family, 0);
    });
  });

  it("rejects non-HTTPS page URLs before making a network request", async () => {
    await assert.rejects(() => readPublicPage("http://example.com/"), /EXTERNAL_URL_NOT_ALLOWED/);
    await assert.rejects(() => readPublicPage("file:///etc/passwd/"), /EXTERNAL_URL_NOT_ALLOWED|EXTERNAL_URL_INVALID/);
    await assert.rejects(() => readPublicPage("https://127.0.0.1/"), /EXTERNAL_URL_NOT_ALLOWED/);
    await assert.rejects(() => readPublicPage("https://example.com/?access_token=secret"), /PUBLIC_WEB_URL_CREDENTIALS_NOT_ALLOWED/);
  });

  it("requires a fixed trusted SearXNG endpoint", () => {
    assert.throws(() => new SearXNGSearchProvider("http://search.example.com"));
    assert.throws(() => new SearXNGSearchProvider("http://169.254.169.254"));
    assert.throws(() => new SearXNGSearchProvider("http://metadata.google.internal"));
    assert.doesNotThrow(() => new SearXNGSearchProvider("https://127.0.0.1"));
    assert.throws(() => new SearXNGSearchProvider("https://search.example.com/private/path"));
    assert.doesNotThrow(() => new SearXNGSearchProvider("https://search.example.com"));
    assert.doesNotThrow(() => new SearXNGSearchProvider("http://searxng:8080/"));
    assert.doesNotThrow(() => new SearXNGSearchProvider("http://192.168.0.2:8085/"));
  });
  it("actually falls back to the next pinned address when the first address refuses the connection", async () => {
    const server = createServer(socket => { socket.on("error", () => undefined); socket.end("connected"); });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", resolve);
    });
    const address = server.address() as AddressInfo;
    const socket = createConnection({
      host: "multi-address.test",
      port: address.port,
      autoSelectFamily: true,
      autoSelectFamilyAttemptTimeout: 100,
      lookup: createPinnedLookup("multi-address.test", [
        { address: "127.0.0.2", family: 4 },
        { address: "127.0.0.1", family: 4 }
      ])
    });
    try {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error("fallback connection timed out")), 2_000);
        socket.on("data", () => undefined);
        socket.once("end", () => { clearTimeout(timer); resolve(); });
        socket.once("error", error => { clearTimeout(timer); reject(error); });
      });
      assert.equal(socket.remoteAddress, "127.0.0.1");
    } finally {
      socket.destroy();
      await new Promise<void>(resolve => server.close(() => resolve()));
    }
  });

  it("bounds DNS resolution with its own deadline", async () => {
    const neverResolve = async () => new Promise<never>(() => undefined);
    await assert.rejects(
      resolvePinnedAddresses("example.com", 20, neverResolve),
      /PUBLIC_WEB_DNS_TIMEOUT/
    );
  });

  it("enforces one absolute deadline during connection setup and response-body reading", async () => {
    const createFakeRequest = (respond: boolean) => {
      const request = new EventEmitter() as EventEmitter & {
        setTimeout: (...args: unknown[]) => EventEmitter;
        destroy: (error?: Error) => EventEmitter;
        end: () => void;
      };
      let response: EventEmitter | undefined;
      let responseCallback: ((message: IncomingMessage) => void) | undefined;
      request.setTimeout = () => request;
      request.destroy = (error?: Error) => {
        queueMicrotask(() => {
          if (response) response.emit("error", error ?? new Error("destroyed"));
          request.emit("error", error ?? new Error("destroyed"));
        });
        return request;
      };
      request.end = () => {
        if (respond) {
          response = Object.assign(new EventEmitter(), {
            statusCode: 200,
            headers: { "content-type": "text/html" },
            complete: true
          });
          queueMicrotask(() => responseCallback?.(response as unknown as IncomingMessage));
        }
      };
      const fakeHttpsRequest = ((_url: URL, _options: unknown, callback: (message: IncomingMessage) => void) => {
        responseCallback = callback;
        return request as unknown as ClientRequest;
      }) as unknown as typeof import("node:https").request;
      return fakeHttpsRequest;
    };

    for (const respond of [false, true]) {
      await assert.rejects(
        requestPublicHttps("https://example.com/", {
          maxBytes: 1_000,
          timeoutMs: 25,
          accept: "text/html"
        }, {
          resolveAddresses: async () => [{ address: "93.184.216.34", family: 4 }],
          httpsRequest: createFakeRequest(respond)
        }),
        /PUBLIC_WEB_REQUEST_TIMEOUT/
      );
    }
  });

});
