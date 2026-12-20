import assert from "node:assert/strict";
import test from "node:test";
import { htmlToText } from "../src/research/page-reader.js";

test("extracts GitHub main content instead of the global navigation shell", () => {
  const page = htmlToText(`<!doctype html><html><head><title>Releases · example/project</title></head>
    <body><nav>Sign in Products Platform Copilot global navigation</nav>
    <main id="repo-content-pjax-container"><h1>Releases</h1>
      <article><h2>v1.2.3</h2><p>Fixes and improvements for the project.</p></article>
    </main></body></html>`);
  assert.equal(page.title, "Releases · example/project");
  assert.match(page.text, /v1\.2\.3/);
  assert.match(page.text, /Fixes and improvements/);
  assert.doesNotMatch(page.text, /global navigation/);
});
