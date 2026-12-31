/** The rows of a CSV or TSV, with quotes, quoted line breaks and whichever separator it uses. */
export function readCsv(text: string, max = 200_000): string[][] {
  const separators = new Map([[",", 0], [";", 0], ["\t", 0], ["|", 0]]);
  let inQuotes = false;
  for (const char of text) {
    if (char === '"') inQuotes = !inQuotes;
    else if (!inQuotes) {
      if (char === "\n" || char === "\r") break;
      if (separators.has(char)) separators.set(char, (separators.get(char) ?? 0) + 1);
    }
  }
  const [separator] = [...separators].sort((a, b) => b[1] - a[1])[0];
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  for (let at = 0; at < text.length && rows.length < max; at++) {
    const c = text[at];
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[at + 1] === '"') {
        cell += '"';
        at++;
      } else quoted = false;
    } else if (c === '"' && cell === "") quoted = true;
    else if (c === separator) {
      row.push(cell);
      cell = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[at + 1] === "\n") at++;
      row.push(cell);
      rows.push(row);
      row = [];
      cell = "";
    } else cell += c;
  }
  if (cell || row.length > 0) rows.push([...row, cell]);
  return rows;
}
