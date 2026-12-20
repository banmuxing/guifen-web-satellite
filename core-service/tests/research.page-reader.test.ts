import assert from "node:assert/strict";
import test from "node:test";
import { htmlToText, isNavigationOnlyText, readPublicPage } from "../src/research/page-reader.js";
import type { PublicHttpOptions, PublicHttpResponse } from "../src/research/public-http.js";

test("extracts GitHub main content and removes global navigation, sidebars and repository tabs", () => {
  const page = htmlToText(`<!doctype html><html><head><title>Releases · example/project</title></head>
    <body><header>Global site header</header>
    <main id="repo-content-pjax-container">
      <nav>Repository Code Issues Pull requests Actions</nav>
      <div role="navigation" aria-label="Global navigation">Sign in Products Platform Copilot</div>
      <aside class="Layout-sidebar">Versions sidebar v0.1.0</aside>
      <article><h1>Releases</h1><h2>v1.2.3</h2><p>Fixes and improvements for the project.</p></article>
    </main><footer>Footer links</footer></body></html>`);
  assert.equal(page.title, "Releases · example/project");
  assert.equal(page.extractionMethod, "main");
  assert.match(page.text, /v1\.2\.3/);
  assert.match(page.text, /Fixes and improvements/);
  assert.doesNotMatch(page.text, /Global site header|Global navigation|Products Platform|Versions sidebar|Footer links|Repository Code Issues/);
});

test("falls back to an article or document when a main element is absent", () => {
  const article = htmlToText("<html><body><nav>Menu</nav><article><h1>Release notes</h1><p>Security fix details</p></article></body></html>");
  assert.equal(article.extractionMethod, "article");
  assert.match(article.text, /Security fix details/);
  assert.doesNotMatch(article.text, /Menu/);
  const document = htmlToText("<html><body><p>Plain body content</p></body></html>");
  assert.equal(document.extractionMethod, "document");
  assert.match(document.text, /Plain body content/);
});

 
test("falls back to document content when a GitHub main container exists but is empty", () => {
  const page = htmlToText(`<!doctype html><html><head><title>GitHub - example/project</title></head>
    <body>
      <header>Global header</header>
      <main id="js-repo-pjax-container"></main>
      <div id="repo-content-pjax-container">
        <h1>example/project</h1>
        <p>Define and run multi-container applications.</p>
      </div>
      <footer>Global footer</footer>
    </body></html>`);
  assert.equal(page.extractionMethod, "document");
  assert.match(page.text, /Define and run multi-container applications/);
  assert.doesNotMatch(page.text, /Global header|Global footer/);
  assert.equal(page.candidateCharacters.main, 0);
  assert.ok(page.candidateCharacters.document > 0);
});

test("classifies GitHub's skip-to-content-only response as navigation, not page content", () => {
  assert.equal(isNavigationOnlyText("Skip to content"), true);
  assert.equal(isNavigationOnlyText("  Skip   to content  "), true);
  assert.equal(isNavigationOnlyText("Jump to content"), true);
  assert.equal(isNavigationOnlyText("Skip to main content"), true);
  assert.equal(isNavigationOnlyText("No releases published"), false);
  assert.equal(isNavigationOnlyText("Releases v5.8.1 Fixes and improvements"), false);
});

test("ignores embedded script payloads before locating GitHub document containers", () => {
  const page = htmlToText(`<!doctype html><html><head><title>Releases · docker/compose · GitHub</title>
    <script>window.payload = { html: "</body><main>fake</main>" };</script></head>
    <body><a>Skip to content</a>
      <script type="application/json">{"cached":"</body>"}</script>
      <main id="repo-content-pjax-container">
        <h1>Releases</h1><h2>v5.8.1</h2>
        <p>Fixes and improvements for Docker Compose.</p>
      </main>
    </body></html>`);
  assert.equal(page.extractionMethod, "main");
  assert.match(page.text, /v5\.8\.1/);
  assert.match(page.text, /Fixes and improvements for Docker Compose/);
  assert.ok(page.candidateCharacters.main > 0);
});


test("filters common navigation wrappers even when a site does not use semantic nav elements", () => {
  const page = htmlToText(`<html><body>
    <div class="navbar">Home Products Tutorials Sign in</div>
    <div id="content">
      <h1>Docker Compose</h1>
      <p>Compose is a tool for defining and running multi-container Docker applications.</p>
      <p>Use a YAML file to configure application services.</p>
    </div>
    <div class="footer">Privacy Terms Contact</div>
  </body></html>`);
  assert.match(page.text, /Docker Compose/);
  assert.match(page.text, /multi-container Docker applications/);
  assert.doesNotMatch(page.text, /Home Products Tutorials|Privacy Terms Contact/);
});

test("accepts an HTML document with a mislabeled generic MIME type only when its body has an HTML signature", async () => {
  const response: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "application/octet-stream" },
    body: new TextEncoder().encode("<!doctype html><html><head><title>Docker Docs</title></head><body><main><h1>Compose</h1><p>Real documentation content.</p></main></body></html>"),
    url: "https://docs.example.test/compose/"
  };
  const request = async (_url: string, _options: PublicHttpOptions) => response;
  const page = await readPublicPage("https://docs.example.test/compose/", undefined, request);
  assert.equal(page.title, "Docker Docs");
  assert.equal(page.contentType, "application/octet-stream");
  assert.match(page.text, /Real documentation content/);
});

test("accepts text/markdown responses as Markdown documents and preserves their source text", async () => {
  const markdown = `# Docker Compose

Compose is a tool for defining and running multi-container Docker applications.

See the [Compose documentation](https://docs.docker.com/compose/).

\`\`\`yaml
services:
  web:
    image: nginx
\`\`\`
`;
  const response: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "text/markdown; charset=utf-8" },
    body: new TextEncoder().encode(markdown),
    url: "https://docs.docker.com/compose/"
  };
  let requestedAccept = "";
  const request = async (_url: string, options: PublicHttpOptions) => {
    requestedAccept = options.accept;
    return response;
  };
  const page = await readPublicPage("https://docs.docker.com/compose/", undefined, request);
  assert.equal(page.statusCode, 200);
  assert.equal(page.contentType, "text/markdown");
  assert.equal(page.rawContentType, "text/markdown; charset=utf-8");
  assert.equal(page.sourceType, "markdown");
  assert.equal(page.title, "Docker Compose");
  assert.equal(page.extractionMethod, "document");
  assert.equal(page.text, markdown.trim());
  assert.equal(page.contentCharacters, markdown.trim().length);
  assert.equal(page.responseBytes, response.body.byteLength);
  assert.deepEqual(page.candidateCharacters, { main: 0, article: 0, document: markdown.trim().length });
  assert.match(requestedAccept, /text\/markdown/);
});

test("reports MIME diagnostics for non-HTML responses instead of silently discarding response metadata", async () => {
  const response: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
    body: new TextEncoder().encode(JSON.stringify({ error: "upstream response" })),
    url: "https://docs.example.test/compose/"
  };
  const request = async (_url: string, _options: PublicHttpOptions) => response;
  await assert.rejects(
    () => readPublicPage("https://docs.example.test/compose/", undefined, request),
    (error: Error & { publicDiagnostics?: { publicPage?: Record<string, unknown> } }) => {
      assert.equal(error.message, "PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED");
      assert.equal(error.publicDiagnostics?.publicPage?.statusCode, 200);
      assert.equal(error.publicDiagnostics?.publicPage?.rawContentType, "application/json; charset=utf-8");
      assert.equal(error.publicDiagnostics?.publicPage?.responseBytes, response.body.byteLength);
      return true;
    }
  );
});
