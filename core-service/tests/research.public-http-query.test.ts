import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import type { ClientRequest, IncomingMessage } from "node:http";
import { describe, it } from "node:test";
import { requestPublicHttps } from "../src/research/public-http.js";

describe("public research URL query preservation", () => {
  it("passes non-sensitive query parameters unchanged to the HTTPS request adapter", async () => {
    const requestedUrl = "https://example.com/redirect-to?url=https%3A%2F%2Fwww.iana.org%2Fdomains%2Freserved";
    let receivedUrl: URL | undefined;
    let responseCallback: ((message: IncomingMessage) => void) | undefined;

    const request = Object.assign(new EventEmitter(), {
      setTimeout: () => request,
      end: () => {
        const response = Object.assign(new EventEmitter(), {
          statusCode: 200,
          headers: { "content-type": "text/html" },
          complete: true
        });
        queueMicrotask(() => responseCallback?.(response as unknown as IncomingMessage));
        queueMicrotask(() => response.emit("end"));
      },
      destroy: (error?: Error) => {
        if (error) queueMicrotask(() => request.emit("error", error));
        return request;
      }
    });

    const fakeHttpsRequest = ((url: URL, _options: unknown, callback: (message: IncomingMessage) => void) => {
      receivedUrl = url;
      responseCallback = callback;
      return request as unknown as ClientRequest;
    }) as unknown as typeof import("node:https").request;

    const result = await requestPublicHttps(requestedUrl, {
      maxBytes: 1_000,
      timeoutMs: 1_000,
      accept: "text/html"
    }, {
      resolveAddresses: async () => [{ address: "93.184.216.34", family: 4 }],
      httpsRequest: fakeHttpsRequest
    });

    assert.ok(receivedUrl);
    assert.equal(receivedUrl.toString(), requestedUrl);
    assert.equal(result.url, requestedUrl);
    assert.equal(result.statusCode, 200);
  });

  it("rejects sensitive query parameters before invoking the HTTPS request adapter", async () => {
    let requestInvoked = false;
    const fakeHttpsRequest = (() => {
      requestInvoked = true;
      throw new Error("HTTPS adapter must not be invoked");
    }) as unknown as typeof import("node:https").request;

    await assert.rejects(
      requestPublicHttps("https://example.com/?access_token=secret", {
        maxBytes: 1_000,
        timeoutMs: 1_000,
        accept: "text/html"
      }, {
        resolveAddresses: async () => [{ address: "93.184.216.34", family: 4 }],
        httpsRequest: fakeHttpsRequest
      }),
      /PUBLIC_WEB_URL_CREDENTIALS_NOT_ALLOWED/
    );
    assert.equal(requestInvoked, false);
  });
});
