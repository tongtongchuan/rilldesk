export type FileChangeKind = "add" | "delete" | "update";
export type FileChange = { path: string; diff: string; kind?: FileChangeKind; movePath?: string };
export type ChangeSummary = FileChange & { added: number; removed: number };
export type DiffLine = { text: string; kind: "added" | "removed" | "context" };

export function fileChangeLabel(change: FileChange) {
  const path = change.path || "未命名文件";
  return change.movePath ? path + " → " + change.movePath : path;
}

export function summarizeChange(file: FileChange): ChangeSummary {
  const lines = diffLines(file.diff, file.kind);
  return {
    ...file,
    added: lines.filter(({ kind }) => kind === "added").length,
    removed: lines.filter(({ kind }) => kind === "removed").length,
  };
}

export function diffLines(diff: string, changeKind?: FileChangeKind): DiffLine[] {
  if (!diff) return [];
  const lines = diff.replace(/\n$/, "").split("\n");
  if (changeKind === "add") return lines.map((text) => ({ text: "+" + text, kind: "added" }));
  if (changeKind === "delete") return lines.map((text) => ({ text: "-" + text, kind: "removed" }));

  let inHunk = false;
  return lines.map((text) => {
    if (text.startsWith("diff --git ")) inHunk = false;
    if (text.startsWith("@@")) inHunk = true;
    const kind = inHunk && text.startsWith("+") ? "added"
      : inHunk && text.startsWith("-") ? "removed" : "context";
    return { text, kind };
  });
}

function readPath(path: string) {
  if (!path.startsWith('"') || !path.endsWith('"')) return path;
  const bytes: number[] = [];
  const encoder = new TextEncoder();
  // Git uses C quoting and octal UTF-8 byte escapes in file headers.
  const tokens = path.slice(1, -1).match(/\\[0-7]{3}|\\.|[\s\S]/gu) ?? [];
  for (const token of tokens) {
    if (/^\\[0-7]{3}$/.test(token)) bytes.push(parseInt(token.slice(1), 8));
    else if (token === "\\t") bytes.push(9);
    else if (token === "\\n") bytes.push(10);
    else if (token === "\\r") bytes.push(13);
    else bytes.push(...encoder.encode(token.startsWith("\\") ? token.slice(1) : token));
  }
  return new TextDecoder().decode(new Uint8Array(bytes));
}

function headerPath(lines: string[]) {
  for (const prefix of ["rename to ", "copy to ", "+++ ", "--- "]) {
    const header = lines.find((line) => line.startsWith(prefix));
    if (!header) continue;
    const path = readPath(header.slice(prefix.length).split("\t")[0]);
    if (path !== "/dev/null") return /^[+-]/.test(prefix) ? path.replace(/^[ab]\//, "") : path;
  }
  const header = lines[0];
  if (!header?.startsWith("diff --git ")) return "";
  const paths = header.slice("diff --git ".length).match(/^("(?:\\.|[^"])*"|a\/.*?) ("(?:\\.|[^"])*"|b\/.*)$/);
  return paths ? readPath(paths[2]).replace(/^b\//, "") : "";
}

export function splitDiff(diff: string): FileChange[] {
  if (!diff.trim()) return [];
  return diff.split(/(?=^diff --git )/m).filter((part) => part.trim()).map((part) => {
    const headers = part.split(/^@@/m, 1)[0].split("\n");
    return { path: headerPath(headers), diff: part };
  });
}
