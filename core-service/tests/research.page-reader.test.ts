import assert from "node:assert/strict";
import test from "node:test";
import { htmlToText, isNavigationOnlyText } from "../src/research/page-reader.js";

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
  assert.match(page.text, /v5\\.8\\.1/);
  assert.match(page.text, /Fixes and improvements for Docker Compose/);
  assert.ok(page.candidateCharacters.main > 0);
});
