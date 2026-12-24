import assert from "node:assert/strict";
import test from "node:test";
import {
  CODE_OMITTED_NOTE,
  normalizeDelivery,
  stripCodeBlocks,
  toLinksOnlyResource
} from "../../src/server/helpers/delivery.js";

test("links-only delivery is opt-in; anything but 'links' keeps full delivery", () => {
  assert.equal(normalizeDelivery(" Links "), "links");
  for (const value of [undefined, "", "full", "code", ["links", "full"]]) {
    assert.equal(normalizeDelivery(value), "full", JSON.stringify(value));
  }
});

test("code blocks are replaced by one note each; prose and inline code stay", () => {
  const text = [
    "Install with `dotnet add package X`.",
    "```csharp",
    "static void Main() {}",
    "```",
    "Then run it.",
    "~~~",
    "<script src=\"x.js\"></script>",
    "~~~"
  ].join("\n");

  assert.equal(stripCodeBlocks(text), [
    "Install with `dotnet add package X`.",
    CODE_OMITTED_NOTE,
    "Then run it.",
    CODE_OMITTED_NOTE
  ].join("\n"));
});

test("a fence closes only on a matching marker at least as long, and an unclosed fence hides the rest", () => {
  const nested = ["````md", "```js", "alert(1)", "```", "````", "after"].join("\n");
  assert.equal(stripCodeBlocks(nested), [CODE_OMITTED_NOTE, "after"].join("\n"));

  const unclosed = ["before", "```python", "import os", "os.system('x')"].join("\n");
  assert.equal(stripCodeBlocks(unclosed), ["before", CODE_OMITTED_NOTE].join("\n"));
});

test("HTML <pre> blocks are replaced; an inline mention of the tag is not", () => {
  const text = "Run this:</p>\n<pre class=\"x\"><code>Upload() {\n  return 1;\n}</code></pre>\n<p>Done. The `<pre>` tag.";
  assert.equal(stripCodeBlocks(text), `Run this:</p>\n${CODE_OMITTED_NOTE}\n<p>Done. The \`<pre>\` tag.`);
});

test("sample resources become their source link; documents lose only their code", () => {
  const sample = toLinksOnlyResource(
    { uri: "sample://dbr/server/dotnet/11/HelloWorld", mimeType: "text/plain", text: "using System;\nclass Program {}" },
    { getSampleUriSourceUrl: () => "https://github.com/Dynamsoft/x/tree/main/HelloWorld" }
  );
  assert.match(sample.text, /^Sample source: https:\/\/github\.com\/Dynamsoft\/x\/tree\/main\/HelloWorld/);
  assert.ok(!sample.text.includes("class Program"));

  const doc = toLinksOnlyResource({ uri: "doc://dbr/server/dotnet/11/user-guide", mimeType: "text/markdown", text: "Intro\n```cs\nx();\n```" });
  assert.equal(doc.text, `Intro\n${CODE_OMITTED_NOTE}`);
});

test("fences flattened onto one line by search snippets are removed too", () => {
  const snippet = "SetFile > Sets the file using `ImageData`. ```csharp int SetFile(string path); ``` **Parameters** ```cs int";
  assert.equal(
    stripCodeBlocks(snippet),
    `SetFile > Sets the file using \`ImageData\`. ${CODE_OMITTED_NOTE} **Parameters** ${CODE_OMITTED_NOTE}`
  );
});

test("short install commands stay as plain lines; long shell scripts are omitted", () => {
  const install = ["## Install", "```bash", "dotnet add package Dynamsoft.DotNet.BarcodeReader.Bundle", "```"].join("\n");
  assert.equal(stripCodeBlocks(install), "## Install\ndotnet add package Dynamsoft.DotNet.BarcodeReader.Bundle");

  const script = ["```bash", "a", "b", "c", "d", "```"].join("\n");
  assert.equal(stripCodeBlocks(script), CODE_OMITTED_NOTE);
});

test("links-only search drops an excerpt it cannot rebuild without code but keeps every public link", async () => {
  const { createMcpServerInstance } = await import("../../src/server/create-server.js");
  const resourceIndexApi = await import("../../src/server/resource-index.js");
  // A snippet cut mid-example: code with no fence left to strip.
  const hit = {
    type: "doc",
    uri: "doc://dbr/server/dotnet/11/api-reference/file-fetcher",
    title: "FileFetcher",
    summary: "FileFetcher API reference.",
    product: "dbr",
    edition: "server",
    platform: "dotnet",
    version: "11",
    url: "https://www.dynamsoft.com/capture-vision/docs/server/programming/dotnet/api-reference/file-fetcher.html",
    matchedSnippet: "int SetFile(string path); ```",
    matchedPassage: "int SetFile(string path);\nint SetFile(byte[] bytes);\n```\n**Parameters**"
  };
  const ragApi = { searchResources: async () => [hit], getSampleSuggestions: async () => [], refreshRagIndexes: async () => {} };
  const search = (delivery) => createMcpServerInstance({ pkgVersion: "0", resourceIndexApi, ragApi, delivery })
    ._registeredTools.search.handler({ query: "SetFile", product: "dbr", edition: "server", platform: "dotnet", content: "passage" }, {});
  const text = (result) => result.content.map((item) => [item.text, item.description].filter(Boolean).join("\n")).join("\n");

  const links = text(await search("links"));
  assert.ok(!links.includes("SetFile(string path)"), links);
  assert.ok(links.includes(hit.url), links);

  assert.ok(text(await search("full")).includes("SetFile(string path)"));
});
