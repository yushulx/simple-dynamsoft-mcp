import assert from "node:assert/strict";
import test from "node:test";
import { buildMatchFields, chunkMarkdown } from "../../src/rag/search-utils.js";
import { CODE_OMITTED_NOTE } from "../../src/server/helpers/delivery.js";
import { readSection, withCodeFreeExcerpt } from "../../src/server/helpers/doc-sections.js";

const LONG_CODE = Array.from({ length: 80 }, (_, i) => `DWTObject.Erase(${i}, 0, 0, 100, 100); // erase step ${i}`).join("\n");
const PAGE = [
  "Intro to editing.",
  "# Edit",
  "## Erase()",
  "Clear a rectangle on the image.",
  "```javascript",
  "# not a heading",
  LONG_CODE,
  "```",
  "The erased area uses the fill color.",
  "## BackgroundFillColor",
  "Return or set the fill color for the erased area.",
  "```typescript",
  "BackgroundFillColor: number;",
  "```",
  "### Remarks",
  "White by default.",
  "# Other",
  "## Remarks",
  "Unrelated."
].join("\n");

const hit = (passage, terms) => ({ type: "doc", uri: "doc://x", title: "Edit APIs", embedText: PAGE, ...buildMatchFields(passage, terms) });

test("a passage cut anywhere in a code example is rebuilt without any code", () => {
  const terms = ["erase"];
  const chunks = chunkMarkdown(PAGE, 1200, 200, 0).filter((chunk) => chunk.startsWith("Edit > Erase()\n"));
  // Starts before, entirely inside, and ends after the example.
  assert.ok(chunks.length >= 3);
  assert.ok(chunks.some((chunk) => !chunk.includes("```")), "fixture needs a chunk with no fence");
  for (const chunk of chunks) {
    const result = withCodeFreeExcerpt(hit(chunk, terms), "erase");
    for (const text of [result.matchedPassage, result.matchedSnippet]) {
      assert.ok(!text.includes("DWTObject"), text);
      assert.ok(!text.includes("```"), text);
    }
    assert.match(result.matchedPassage, /Clear a rectangle on the image\./);
    assert.ok(result.matchedPassage.includes(CODE_OMITTED_NOTE));
  }
});

test("the rebuilt passage comes from the section that matched", () => {
  const chunk = chunkMarkdown(PAGE, 1200, 200, 0).find((text) => text.startsWith("Edit > BackgroundFillColor\n"));
  const result = withCodeFreeExcerpt(hit(chunk, ["backgroundfillcolor"]), "BackgroundFillColor");
  assert.equal(result.matchedSection, "Edit > BackgroundFillColor");
  assert.match(result.matchedPassage, /Return or set the fill color/);
  assert.ok(!result.matchedPassage.includes("BackgroundFillColor: number"));
});

test("a hit whose section is gone, or a sample hit, gets no excerpt", () => {
  const lost = withCodeFreeExcerpt({ ...hit("Edit > Erase()\nerase", ["erase"]), matchedSection: "Edit > Removed" }, "erase");
  assert.equal(lost.matchedPassage, undefined);
  assert.equal(lost.matchedSnippet, undefined);
  const sample = withCodeFreeExcerpt({ ...hit("Edit > Erase()\nerase", ["erase"]), type: "sample" }, "erase");
  assert.equal(sample.matchedPassage, undefined);
});

const DOC = `# Edit APIs\n\n**URL:** https://example.com/edit.html\n\n---\n\n${PAGE}`;

test("readSection returns one section with subsections, title and URL", () => {
  const { text } = readSection(DOC, "Edit > BackgroundFillColor");
  assert.match(text, /^# Edit APIs\n\n\*\*URL:\*\* https:\/\/example\.com\/edit\.html/);
  assert.match(text, /BackgroundFillColor: number;/);
  assert.match(text, /White by default\./);
  assert.ok(!text.includes("Erase()"));
  assert.ok(!text.includes("Unrelated."));
  assert.equal(readSection(DOC, "`backgroundfillcolor`").text, text, "a bare heading works, whatever its case or decoration");
});

test("readSection finds a heading by its start, without mixing up versions", () => {
  const notes = "# Stable\n## 19.4.2 (07/30/2026)\nSecurity.\n## 19.4 (06/11/2026)\nPDF/A.";
  assert.equal(readSection(notes, "19.4").text, "## 19.4 (06/11/2026)\nPDF/A.");
  assert.equal(readSection(notes, "19.4.2").text, "## 19.4.2 (07/30/2026)\nSecurity.");
  assert.match(readSection(DOC, "Erase").text, /## Erase\(\)/);
});

test("readSection offers names when the section is ambiguous or unknown", () => {
  assert.deepEqual(readSection(DOC, "Remarks").candidates, ["Edit > BackgroundFillColor > Remarks", "Other > Remarks"]);
  const { candidates } = readSection(DOC, "Rotate()");
  assert.ok(candidates.includes("Edit > Erase()"));
  assert.ok(!candidates.some((path) => path.includes("not a heading")));
  assert.deepEqual(readSection("No headings here.", "x").candidates, []);
});
