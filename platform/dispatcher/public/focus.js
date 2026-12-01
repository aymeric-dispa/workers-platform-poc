/**
 * Resolves a code focus { start, end } to a 0-based [from, to] line range.
 *
 *   start  text contained in the FIRST line of the block (first occurrence wins)
 *   end    omitted   -> single line
 *          "close"   -> first later line whose trimmed text starts with } or ]
 *                       at the same indentation as the start line
 *          any text  -> first later line containing that text
 */
(function (root) {
  function resolveFocus(lines, focus) {
    if (!focus?.start) return null;
    const from = lines.findIndex((l) => l.includes(focus.start));
    if (from < 0) return null;

    if (!focus.end) return [from, from];

    if (focus.end === "close") {
      const indent = lines[from].match(/^\s*/)[0].length;
      for (let i = from + 1; i < lines.length; i++) {
        const t = lines[i].trim();
        if (!t) continue;
        const ind = lines[i].match(/^\s*/)[0].length;
        if (ind === indent && (t.startsWith("}") || t.startsWith("]") || t.startsWith("*/"))) return [from, i];
      }
      return null;
    }

    for (let i = from + 1; i < lines.length; i++) {
      if (lines[i].includes(focus.end)) return [from, i];
    }
    return null;
  }

  if (typeof module !== "undefined" && module.exports) module.exports = { resolveFocus };
  else root.resolveFocus = resolveFocus;
})(typeof window !== "undefined" ? window : globalThis);
