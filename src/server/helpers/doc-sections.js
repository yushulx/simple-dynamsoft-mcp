import { buildMatchFields, chunkMarkdown, countQueryWords, passageHeadingPath } from "../../rag/search-utils.js";
import { stripCodeBlocks } from "./delivery.js";

// Same units as the search index, so a heading path found there is found here.
const PASSAGE_CHARS = 1200;
const PASSAGE_OVERLAP_CHARS = 200;

// Rebuilds a search hit's excerpts without code, for links-only delivery.
// The index cuts pages at character offsets, so its excerpts can start inside
// an example with no fence left to strip. Code is therefore removed from the
// whole page first, and the matched section is cut from what remains. A hit
// whose section cannot be found again gets no excerpt.
function withCodeFreeExcerpt({ matchedSnippet, matchedPassage, matchedSection, ...entry }, query) {
  if (entry.type !== "doc" || !matchedPassage || !entry.embedText) return entry;
  const terms = String(query || "").toLowerCase().split(/\s+/).filter(Boolean);
  let best = "";
  let bestCount = 0;
  for (const chunk of chunkMarkdown(stripCodeBlocks(entry.embedText), PASSAGE_CHARS, PASSAGE_OVERLAP_CHARS, 0)) {
    if (passageHeadingPath(chunk) !== (matchedSection || "")) continue;
    const count = countQueryWords(chunk, terms);
    if (count > bestCount) {
      best = chunk;
      bestCount = count;
    }
  }
  return best ? { ...entry, ...buildMatchFields(best, terms) } : entry;
}

// Headings are compared without Markdown decoration, so an agent can pass a
// heading path from search or just the heading's own text.
function headingKey(text) {
  return String(text || "")
    .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/[`*\\]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase();
}

function listSections(lines) {
  const stack = [];
  const sections = [];
  let inFence = false;
  lines.forEach((line, start) => {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      return;
    }
    const heading = inFence ? null : line.match(/^(#{1,6})\s+(.*)$/);
    if (!heading) return;
    const level = heading[1].length;
    while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
    stack.push({ level, title: heading[2].replace(/\s+/g, " ").trim() });
    const path = stack.map((item) => item.title).join(" > ");
    sections.push({ path, key: headingKey(path), level, start });
  });
  return sections;
}

// One section of a page, with its subsections and the page's title and URL.
// Returns { text }, or { candidates } when the name matches no section or
// several different ones.
function readSection(pageText, name) {
  const lines = String(pageText || "").split(/\r?\n/);
  const sections = listSections(lines);
  const key = headingKey(name);
  // The full path, then the heading alone, then a heading's start, so "Erase"
  // finds "Erase()" and "19.4" finds "19.4 (06/11/2026)" but not "19.4.2 (...)".
  const startsHeading = (section) => {
    const heading = section.key.split(" > ").pop();
    return heading.startsWith(key) && /^[\s(:]/.test(heading.slice(key.length));
  };
  let matches = [];
  for (const test of [(section) => section.key === key, (section) => section.key.endsWith(` > ${key}`), startsHeading]) {
    matches = sections.filter(test);
    if (matches.length > 0) break;
  }
  const paths = [...new Set(matches.map((section) => section.path))];
  if (paths.length !== 1) return { candidates: paths.length ? paths : sections.map((section) => section.path) };

  const bodies = matches.map((section) => {
    const next = sections.find((other) => other.start > section.start && other.level <= section.level);
    return lines.slice(section.start, next ? next.start : lines.length).join("\n").trim();
  });
  const headerEnd = lines.indexOf("---");
  const header = headerEnd > 0 && headerEnd < matches[0].start ? [lines.slice(0, headerEnd + 1).join("\n")] : [];
  return { text: [...header, ...bodies].join("\n\n") };
}

export { readSection, withCodeFreeExcerpt };
