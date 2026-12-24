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

test("does not hide GitHub content because unrelated metadata contains the word hidden", () => {
  const html = "<!doctype html><html><body>" +
    "<main id=\"repo-content-pjax-container\" data-state=\"not-hidden\">" +
    "<h1>Docker Compose</h1>" +
    "<p>Docker Compose defines and runs multi-container applications using a declarative YAML file.</p>" +
    "<p>Teams can configure services, networks, volumes, and application dependencies in one project.</p>" +
    "</main></body></html>";
  const page = htmlToText(html);
  assert.equal(page.extractionMethod, "main");
  assert.match(page.text, /Docker Compose defines and runs multi-container applications/);
  assert.match(page.text, /configure services, networks, volumes/);
});

test("extracts meaningful HTML embedded in GitHub hydration fields", () => {
  const descriptionHTML = [
    "<p>Docker Compose is a tool for defining and running multi-container applications.</p>",
    "<p>A Compose file describes application services, networks, volumes, and their dependencies.</p>"
  ].join("");
  const bodyHTML = [
    "<h2>Release highlights</h2>",
    "<p>This release improves service lifecycle handling and reliability for multi-replica deployments.</p>",
    "<p>It also improves project configuration and cache behavior for supported build workflows.</p>"
  ].join("");
  const payload = JSON.stringify({ payload: { repository: { descriptionHTML }, release: { bodyHTML } } });
  const html = "<!doctype html><html><head><title>Docker Compose</title></head><body>" +
    "<div class=\"app-shell\">Sign in Products Platform Copilot</div>" +
    "<script id=\"react-app.embeddedData\" type=\"application/json\">" + payload + "</script>" +
    "</body></html>";
  const page = htmlToText(html);
  assert.equal(page.extractionMethod, "content");
  assert.match(page.text, /defining and running multi-container applications/);
  assert.match(page.text, /Release highlights/);
  assert.match(page.text, /service lifecycle handling/);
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
    body: new TextEncoder().encode("<!doctype html><html><head><title>Docker Docs</title></head><body><main><h1>Compose</h1><p>Docker Compose defines and runs multi-container applications. It uses a YAML file to configure services, networks, and persistent volumes. Teams can start and manage the complete application stack with a single command.</p></main></body></html>"),
    url: "https://docs.example.test/compose/"
  };
  const request = async (_url: string, _options: PublicHttpOptions) => response;
  const page = await readPublicPage("https://docs.example.test/compose/", undefined, request);
  assert.equal(page.title, "Docker Docs");
  assert.equal(page.contentType, "application/octet-stream");
  assert.match(page.text, /Docker Compose defines and runs/);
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


test("selects a generic documentation content container and excludes CMS navigation and sidebars", () => {
  const page = htmlToText(`<!doctype html><html><head><title>Docker Compose | Tutorial</title>
    <script>window.cache = { html: "</body><main>not real markup</main>" };</script></head><body>
    <div class="site-header">Home Products Tutorials Login</div>
    <div class="top-nav">Docker Linux MySQL Python Java</div>
    <div class="layout">
      <aside class="sidebar"><a>Docker install</a><a>Docker commands</a><a>Compose reference</a></aside>
      <div id="content" class="article-body">
        <h1>Docker Compose</h1>
        <p>Docker Compose 是用于定义和运行多容器 Docker 应用程序的工具。它通过 YAML 文件配置应用程序服务，并使用一个命令创建和启动所有服务。</p>
        <h2>使用步骤</h2>
        <p>首先创建 docker-compose.yml 文件，再定义 services、ports、volumes 和 depends_on。然后运行 docker compose up 启动服务。</p>
        <pre><code>services:
  web:
    image: nginx
    ports:
      - "8080:80"</code></pre>
        <p>完成配置后，可以使用 docker compose ps 查看服务状态，也可以使用 docker compose logs 检查运行日志。</p>
      </div>
    </div>
    <footer class="site-footer">Privacy Terms Contact Copyright</footer>
    </body></html>`);
  assert.equal(page.extractionMethod, "content");
  assert.match(page.text, /Docker Compose/);
  assert.match(page.text, /depends_on/);
  assert.match(page.text, /image: nginx/);
  assert.doesNotMatch(page.text, /Home Products Tutorials|Docker install|Privacy Terms Contact/);
  assert.equal(page.title, "Docker Compose | Tutorial");
});



test("caps oversized extracted pages and explicitly reports that the body was truncated", async () => {
  const body = "Docker Compose 用于定义和运行多容器应用程序，并通过 YAML 配置服务、网络与持久化卷。".repeat(3_000);
  const html = "<html><body><div id=\"content\"><p>" + body + "</p></div></body></html>";
  const response: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: new TextEncoder().encode(html),
    url: "https://docs.example.test/large/"
  };
  const request = async (_url: string, _options: PublicHttpOptions) => response;
  const page = await readPublicPage("https://docs.example.test/large/", undefined, request);
  assert.ok(page.contentCharacters > 96_000);
  assert.equal(page.text.length, 96_000);
  assert.equal(page.contentTruncated, true);
  assert.equal(page.extractionMethod, "content");
});


test("labels short but real HTML landing-page copy as limited instead of overstating its coverage", async () => {
  const html = `<!doctype html><html><head><title>Compose Specification</title></head><body>
    <main><h1>Docker Compose Specification</h1>
      <section><h2>Cloud Agnostic</h2><p>The Compose Specification works to utilize any cloud infrastructure or services you use - there is no vendor lock in.</p></section>
      <section><h2>Streamlined Workflow</h2><p>Define and configure complex app services into a single YAML - create and start all of your services with a single command.</p></section>
      <section><h2>Go from Code to Cloud Faster</h2><p>Go from scripting a single container on your local machine to running cloud native in the simplest and most logical format possible.</p></section>
      <section><h2>Complements Your Existing Tools</h2><p>The Compose Specification works with other tools such as Helm charts and Kubernetes YAML to make your user experiences simpler and portable.</p></section>
    </main></body></html>`;
  const response: PublicHttpResponse = {
    statusCode: 200, headers: { "content-type": "text/html; charset=utf-8" },
    body: new TextEncoder().encode(html), url: "https://compose-spec.example/"
  };
  const page = await readPublicPage(response.url, undefined, async () => response);
  assert.equal(page.contentQuality, "limited");
  assert.ok(page.contentQualityReasons?.includes("short_body"));
  assert.equal(page.contentTruncated, false);
  assert.match(page.text, /Cloud Agnostic/);
});

test("uses server-rendered structured application data when the HTML shell contains only navigation labels", () => {
  const description = [
    "The PostgreSQL Official Image provides a ready-to-run PostgreSQL database server for containerized applications.",
    "The image supports initialization through environment configuration and initialization scripts.",
    "Persistent database files must be stored in the configured data directory so container replacement does not discard database state.",
    "Operators should review the image documentation for supported variables, initialization behavior, and version-specific storage paths."
  ].join(" ");
  const payload = JSON.stringify({ props: { pageProps: { repository: { name: "postgres", description } } } });
  const html = "<!doctype html><html><head><title>postgres - Docker Official Image</title></head><body>" +
    "<div class=\"app-shell\">postgres Docker Official Image • 1B+ • 10K+ Databases &amp; storage Overview</div>" +
    "<script id=\"__NEXT_DATA__\" type=\"application/json\">" + payload + "</script></body></html>";
  const page = htmlToText(html);
  assert.equal(page.extractionMethod, "content");
  assert.match(page.text, /ready-to-run PostgreSQL database server/);
  assert.match(page.text, /Persistent database files/);
  assert.ok(page.text.length > 420);
});

test("rejects an HTTP-200 HTML shell when extraction contains only labels and a single short description", async () => {
  const html = "<!doctype html><html><head><title>postgres - Docker Official Image</title></head><body>" +
    "<div>postgres Docker Official Image • 1B+ • 10K+ The PostgreSQL object-relational database system provides reliability and data integrity. Databases &amp; storage Overview</div>" +
    "</body></html>";
  const response: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: new TextEncoder().encode(html),
    url: "https://hub.example.test/_/postgres"
  };
  const request = async (_url: string, _options: PublicHttpOptions) => response;
  await assert.rejects(
    () => readPublicPage("https://hub.example.test/_/postgres", undefined, request),
    (error: Error & { publicDiagnostics?: { publicPage?: Record<string, unknown> } }) => {
      assert.equal(error.message, "PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT");
      assert.equal(error.publicDiagnostics?.publicPage?.statusCode, 200);
      assert.equal(error.publicDiagnostics?.publicPage?.qualityStatus, "rejected");
      assert.ok(Number(error.publicDiagnostics?.publicPage?.extractedCharacters) > 0);
      return true;
    }
  );
});
test("keeps substantive DOM prose instead of a longer but non-prose hydration field", () => {
  const domText = "Docker Compose defines and runs multi-container applications. It uses a YAML file to configure services, networks, and persistent volumes. Teams can start the complete application stack with one command.";
  const payload = JSON.stringify({ props: { pageProps: { repository: { description: "x".repeat(520) } } } });
  const html = "<!doctype html><html><body><main><h1>Docker Compose</h1><p>" + domText + "</p></main>" +
    "<script id=\"__NEXT_DATA__\" type=\"application/json\">" + payload + "</script></body></html>";
  const page = htmlToText(html);
  assert.equal(page.extractionMethod, "main");
  assert.match(page.text, /Docker Compose defines and runs multi-container applications/);
  assert.doesNotMatch(page.text, /^x{100}/);
});

test("follows Docker Hub's explicit full-description link when its HTTP shell has no substantive body", async () => {
  const hubHtml = "<!doctype html><html><head><title>postgres - Official Image | Docker Hub</title></head><body>" +
    "<div>postgres Docker Official Image.</div>" +
    "<p>The full description can be found at <a href='https://github.com/docker-library/docs/tree/master/postgres/README.md'>README</a>.</p>" +
    "</body></html>";
  const officialReadme = [
    "# PostgreSQL Official Image",
    "The PostgreSQL image initializes a database when the data directory is empty.",
    "## PGDATA and persistent storage",
    "For PostgreSQL 18 and above, PGDATA is version-specific and defaults to /var/lib/postgresql/18/docker.",
    "The declared volume is /var/lib/postgresql. For PostgreSQL 17 and below, mount the data volume at /var/lib/postgresql/data.",
    "Mounting only /var/lib/postgresql for PostgreSQL 17 and below will not persist database data when the container is recreated.",
    "Initialization scripts under /docker-entrypoint-initdb.d run only when the data directory is empty."
  ].join("\n\n");
  const hubResponse: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: new TextEncoder().encode(hubHtml),
    url: "https://hub.docker.com/_/postgres"
  };
  const readmeResponse: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
    body: new TextEncoder().encode(officialReadme),
    url: "https://raw.githubusercontent.com/docker-library/docs/master/postgres/README.md"
  };
  const requested: string[] = [];
  const request = async (url: string, _options: PublicHttpOptions) => {
    requested.push(url);
    if (url === hubResponse.url) return hubResponse;
    if (url === readmeResponse.url) return readmeResponse;
    throw new Error("unexpected request URL");
  };
  const page = await readPublicPage(hubResponse.url, undefined, request);
  assert.deepEqual(requested, [hubResponse.url, readmeResponse.url]);
  assert.equal(page.url, hubResponse.url);
  assert.equal(page.statusCode, 200);
  assert.equal(page.extractionMethod, "linked-content");
  assert.equal(page.linkedContentSource?.url, readmeResponse.url);
  assert.equal(page.linkedContentSource?.statusCode, 200);
  assert.match(page.text, /Docker Hub 页面未在当前 HTTP 响应中提供完整说明/);
  assert.match(page.text, /PGDATA is version-specific/);
  assert.match(page.text, /will not persist database data/);
  assert.equal(page.contentTruncated, false);
});

test("does not follow unrelated or non-official links from a low-quality Docker Hub page", async () => {
  const html = "<!doctype html><html><body>" +
    "<div>postgres Docker Official Image • 1B+ • 10K+ A short description only.</div>" +
    "<p>The full description can be found at <a href=\"https://evil.example/postgres/README.md\">here</a>.</p>" +
    "</body></html>";
  const response: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: new TextEncoder().encode(html),
    url: "https://hub.docker.com/_/postgres"
  };
  let calls = 0;
  const request = async (_url: string, _options: PublicHttpOptions) => {
    calls += 1;
    return response;
  };
  await assert.rejects(
    () => readPublicPage(response.url, undefined, request),
    (error: Error) => error.message === "PUBLIC_WEB_CONTENT_QUALITY_INSUFFICIENT"
  );
  assert.equal(calls, 1);
});

test("uses the canonical docker-library docs path for an Official Image shell with no embedded link", async () => {
  const html = "<!doctype html><html><head><title>postgres - Official Image | Docker Hub</title></head><body>" +
    "<div>postgres Docker Official Image • 1B+ • 10K+ A short description only.</div></body></html>";
  const readme = "# PostgreSQL Official Image\n\n" +
    "The official PostgreSQL container image stores database files under PGDATA.\n\n" +
    "For PostgreSQL 18 and above, the default PGDATA is version-specific. " +
    "Mount /var/lib/postgresql to persist the database across container recreation. " +
    "For PostgreSQL 17 and below, mount /var/lib/postgresql/data instead.";
  const hub: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: new TextEncoder().encode(html),
    url: "https://hub.docker.com/_/postgres"
  };
  const docs: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
    body: new TextEncoder().encode(readme),
    url: "https://raw.githubusercontent.com/docker-library/docs/master/postgres/README.md"
  };
  const requested: string[] = [];
  const request = async (url: string, _options: PublicHttpOptions) => {
    requested.push(url);
    if (url === hub.url) return hub;
    if (url === docs.url) return docs;
    throw new Error("unexpected request URL");
  };
  const page = await readPublicPage(hub.url, undefined, request);
  assert.deepEqual(requested, [hub.url, docs.url]);
  assert.equal(page.extractionMethod, "linked-content");
  assert.equal(page.linkedContentSource?.discoveryMethod, "official-image-path");
  assert.match(page.text, /Mount \/var\/lib\/postgresql to persist the database/);
});



test("records the requested URL, each redirect, and the final response URL separately", async () => {
  const requestedUrl = "https://docs.example.test/compose/release-notes/";
  const finalUrl = "https://github.com/docker/compose/releases";
  const redirectResponse: PublicHttpResponse = {
    statusCode: 302,
    headers: { location: finalUrl },
    body: new Uint8Array(),
    url: requestedUrl
  };
  const finalResponse: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "text/plain; charset=utf-8" },
    body: new TextEncoder().encode("Docker Compose release notes contain substantive version and change details."),
    url: finalUrl
  };
  const requested: string[] = [];
  const page = await readPublicPage(requestedUrl, undefined, async url => {
    requested.push(url);
    return url === requestedUrl ? redirectResponse : finalResponse;
  });

  assert.deepEqual(requested, [requestedUrl, finalUrl]);
  assert.equal(page.requestedUrl, requestedUrl);
  assert.equal(page.url, finalUrl);
  assert.deepEqual(page.redirects, [{ statusCode: 302, from: requestedUrl, to: finalUrl }]);
  assert.equal(page.sourceEvidence?.[0]?.url, finalUrl);
});

test("preserves the redirect chain and final response metadata when a redirected page has a rejected content type", async () => {
  const requestedUrl = "https://docs.example.test/start";
  const finalUrl = "https://httpbin.org/get";
  const redirectResponse: PublicHttpResponse = {
    statusCode: 302,
    headers: { location: finalUrl },
    body: new Uint8Array(),
    url: requestedUrl
  };
  const finalResponse: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "application/json; charset=utf-8" },
    body: new TextEncoder().encode("{\"ok\":true}"),
    url: finalUrl
  };
  await assert.rejects(
    () => readPublicPage(requestedUrl, undefined, async url =>
      url === requestedUrl ? redirectResponse : finalResponse),
    (error: Error & { publicDiagnostics?: {
      requestedUrl?: string;
      redirects?: Array<{ statusCode: number; from: string; to: string }>;
      publicPage?: Record<string, unknown>;
    } }) => {
      assert.equal(error.message, "PUBLIC_WEB_CONTENT_TYPE_NOT_ALLOWED");
      assert.equal(error.publicDiagnostics?.requestedUrl, requestedUrl);
      assert.deepEqual(error.publicDiagnostics?.redirects, [{
        statusCode: 302, from: requestedUrl, to: finalUrl
      }]);
      assert.deepEqual(error.publicDiagnostics?.publicPage, {
        url: finalUrl,
        statusCode: 200,
        contentType: "application/json",
        rawContentType: "application/json; charset=utf-8",
        responseBytes: 11,
        htmlSignatureDetected: false
      });
      return true;
    }
  );
});

test("reads substantive HTML after a redirect and assigns source evidence to the final response URL", async () => {
  const requestedUrl = "https://httpbin.org/redirect-to?url=https%3A%2F%2Fexample.com%2F";
  const finalUrl = "https://example.com/";
  const html = "<!doctype html><html><head><title>Example Domain</title></head><body><main>" +
    "<h1>Example Domain</h1>" +
    "<p>This domain is for use in illustrative examples in documents. You may use this domain in literature without prior coordination or asking for permission.</p>" +
    "<p>More information is available about this domain and its reserved use for documentation, demonstrations, and examples across public internet services.</p>" +
    "</main></body></html>";
  const redirectResponse: PublicHttpResponse = {
    statusCode: 302,
    headers: { location: finalUrl },
    body: new Uint8Array(),
    url: requestedUrl
  };
  const finalResponse: PublicHttpResponse = {
    statusCode: 200,
    headers: { "content-type": "text/html; charset=utf-8" },
    body: new TextEncoder().encode(html),
    url: finalUrl
  };
  const requested: string[] = [];
  const page = await readPublicPage(requestedUrl, undefined, async url => {
    requested.push(url);
    return url === requestedUrl ? redirectResponse : finalResponse;
  });
  assert.deepEqual(requested, [requestedUrl, finalUrl]);
  assert.equal(page.requestedUrl, requestedUrl);
  assert.deepEqual(page.redirects, [{ statusCode: 302, from: requestedUrl, to: finalUrl }]);
  assert.equal(page.url, finalUrl);
  assert.equal(page.statusCode, 200);
  assert.equal(page.contentType, "text/html");
  assert.ok(page.text.length > 0);
  assert.equal(page.sourceEvidence?.[0]?.url, finalUrl);
});
