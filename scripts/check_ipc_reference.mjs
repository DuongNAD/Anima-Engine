// IPC reference check.
//
// docs/reference/IPC_CONTRACT.md lists every Tauri command and event. Before it existed, CLAUDE.md
// pointed at a PROJECT.md section that held no commands at all, and its own list named 7 of the 29
// registered commands and 5 of the 7 events -- so an agent changing the IPC surface was reading a
// partial map and could not tell. This keeps the reference and the code equal in both directions.
//
// Beyond the names it checks where each entry lives and what a caller has to send. A wrong parameter
// key is the dangerous case: Tauri reads it as `None` for an `Option<T>` and says nothing.
//
//   commands: `commands::<name>` entries of `tauri::generate_handler![...]` in src-tauri/src/lib.rs
//   events:   string literals passed to `.emit(` / `.emit_all(` / `.emit_to(` under src-tauri/src
//   doc:      the backticked first cell of every table row under "## Lệnh" / "## Event"
//   location: the `### ... `commands/x.rs`` heading of a command row must be the file that defines its
//             `#[tauri::command] fn`; the "Phát ở" cell of an event row must list exactly the files
//             that emit it. Both are relative to src-tauri/src.
//   params:   the "Tham số JS" cell must name the camelCase keys of the parameters the frontend
//             supplies ("—" for none), with `?` exactly on the `Option<T>` ones. Types are not checked.
//
// Line numbers are never stored in the document: `--anchors` prints them fresh from the code.
//
// Like check_docs_metadata.mjs it runs negative controls on its own parser first, so a regex that
// stopped matching cannot report a green "0 differences".
//
// Run:  node scripts/check_ipc_reference.mjs [--anchors]

import fs from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const DOC = 'docs/reference/IPC_CONTRACT.md';
const LIB = 'src-tauri/src/lib.rs';
const SRC = 'src-tauri/src';

export function registeredCommands(libText) {
  const m = libText.match(/generate_handler!\s*\[([\s\S]*?)\]/);
  if (!m) return null;
  return new Set([...m[1].matchAll(/(?:[a-z_][a-z0-9_]*::)*([a-z_][a-z0-9_]*)\s*(?:,|$)/g)].map((x) => x[1]));
}

export function emittedEvents(rsText) {
  return [...rsText.matchAll(/\.emit(?:_all|_to)?\(\s*(?:[^,()]+,\s*)?"([a-z0-9][a-z0-9-]*)"/g)].map((x) => x[1]);
}

/** Backticked first cells of table rows, per "## " section whose title starts with `prefix`. */
export function documented(docText, prefix) {
  const out = new Set();
  let inSection = false;
  for (const line of docText.split(/\r?\n/)) {
    if (/^## /.test(line)) inSection = line.startsWith(`## ${prefix}`);
    if (!inSection) continue;
    const m = line.match(/^\|\s*`([a-z0-9_-]+)`\s*\|/);
    if (m) out.add(m[1]);
  }
  return out;
}

/**
 * `src` with every Rust comment (and, with `strings`, every string and char literal body) replaced by
 * spaces. Newlines and offsets are kept, so an index into the result is an index into `src`.
 */
export function blankRust(src, { strings = false } = {}) {
  const token = /\/\/[^\n]*|\/\*|(?<![A-Za-z0-9_])b?r(#*)"[\s\S]*?"\1|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[^']+|\\'|[^\\'\n])'/g;
  const blank = (t) => t.replace(/[^\n]/g, ' ');
  let out = '';
  let last = 0;
  let m;
  while ((m = token.exec(src))) {
    let end = token.lastIndex;
    let comment = m[0].startsWith('//');
    if (m[0] === '/*') {
      comment = true;
      // Rust block comments nest.
      const mark = /\/\*|\*\//g;
      mark.lastIndex = end;
      let depth = 1;
      let k;
      while (depth > 0 && (k = mark.exec(src))) depth += k[0] === '/*' ? 1 : -1;
      end = depth === 0 ? mark.lastIndex : src.length;
      token.lastIndex = end;
    }
    const text = src.slice(m.index, end);
    out += src.slice(last, m.index) + (comment || strings ? blank(text) : text);
    last = end;
  }
  return out + src.slice(last);
}

/** Index just past the bracket that closes the one at `open`; -1 if it never closes. */
function closing(text, open) {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const ch = text[i];
    if ('([{<'.includes(ch)) depth++;
    else if (')]}'.includes(ch) || (ch === '>' && text[i - 1] !== '-')) depth--;
    if (depth === 0) return i + 1;
  }
  return -1;
}

function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if ('([{<'.includes(ch)) depth++;
    else if (')]}'.includes(ch) || (ch === '>' && text[i - 1] !== '-')) depth--;
    else if (ch === ',' && depth === 0) {
      parts.push(text.slice(start, i));
      start = i + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((p) => p.trim()).filter(Boolean);
}

/** Types Tauri fills in itself; a parameter of one of these never appears in an `invoke` payload. */
const INJECTED = new Set(['State', 'AppHandle', 'Window', 'WebviewWindow', 'Webview', 'Request', 'CommandScope', 'GlobalScope']);

/** `&'a tauri::State<'_, T>` -> `State`. */
function typeName(type) {
  const bare = type.replace(/^(?:&\s*(?:'\w+\s+)?(?:mut\s+)?)+/, '');
  return bare.split('<')[0].trim().split('::').pop().trim();
}

const toCamel = (s) => s.replace(/^_+/, '').replace(/_+([a-z0-9])/g, (_, c) => c.toUpperCase());

/**
 * Every `#[tauri::command]` function of one Rust file: name, 1-based line of its `fn`, and the
 * parameters the frontend supplies. `params` is null when the signature cannot be read.
 */
export function parseCommands(rsText) {
  const code = blankRust(rsText, { strings: true });
  const out = [];
  const attr = /#\s*\[\s*tauri\s*::\s*command\b/g;
  let m;
  while ((m = attr.exec(code))) {
    let i = closing(code, code.indexOf('[', m.index));
    if (i < 0) continue;
    const snake = /rename_all\s*=\s*"snake_case"/.test(rsText.slice(m.index, i));
    // Skip any further attributes; comments are already blank.
    for (;;) {
      while (/\s/.test(code[i] ?? '')) i++;
      if (code[i] !== '#') break;
      i = closing(code, code.indexOf('[', i));
      if (i < 0) break;
    }
    if (i < 0) continue;
    const head = /^(?:pub(?:\s*\([^)]*\))?\s+)?(?:(?:async|unsafe|const)\s+)*fn\s+(?:r#)?(\w+)\s*/.exec(code.slice(i));
    if (!head) continue;
    const line = code.slice(0, i + head[0].indexOf('fn ')).split('\n').length;
    let open = i + head[0].length;
    if (code[open] === '<') open = closing(code, open);
    while (/\s/.test(code[open] ?? '')) open++;
    const end = code[open] === '(' ? closing(code, open) : -1;
    let params = end < 0 ? null : [];
    for (const raw of end < 0 ? [] : splitTopLevel(code.slice(open + 1, end - 1))) {
      const p = /^(?:#\s*\[[^\]]*\]\s*)*(?:mut\s+)?(?:r#)?(\w+)\s*:(?!:)\s*([\s\S]+)$/.exec(raw);
      if (!p) {
        params = null;
        break;
      }
      const [, rust, type] = p;
      if (INJECTED.has(typeName(type))) continue;
      params.push({ name: snake ? rust : toCamel(rust), optional: typeName(type) === 'Option' });
    }
    out.push({ name: head[1], line, params });
  }
  return out;
}

/** Name and 1-based line of every `.emit*("name", ...)` call that is not commented out. */
export function emitSites(rsText) {
  const code = blankRust(rsText);
  const out = [];
  const re = /\.emit(?:_all|_to)?\(\s*(?:[^,()]+,\s*)?"([a-z0-9][a-z0-9-]*)"/g;
  let m;
  while ((m = re.exec(code))) out.push({ name: m[1], line: code.slice(0, re.lastIndex).split('\n').length });
  return out;
}

/**
 * Table rows of the "## Lệnh" and "## Event" sections: name, the remaining cells and, for a command,
 * the file named by the "### " heading above it (null without one).
 */
export function documentedRows(docText) {
  const rows = { commands: [], events: [] };
  let into = null;
  let file = null;
  for (const line of docText.split(/\r?\n/)) {
    if (/^## /.test(line)) {
      into = line.startsWith('## Lệnh') ? rows.commands : line.startsWith('## Event') ? rows.events : null;
      file = null;
    } else if (/^### /.test(line)) {
      file = line.match(/`([^`]+\.rs)`/)?.[1] ?? null;
    }
    const m = into && line.match(/^\|\s*`([a-z0-9_-]+)`\s*\|(.*)$/);
    if (m) into.push({ name: m[1], file, cells: m[2].split(/(?<!\\)\|/).map((c) => c.trim()) });
  }
  return rows;
}

/** A "Tham số JS" cell as `{name, optional}` entries; null when it is not in that form. */
export function parseParamCell(cell) {
  if (cell === '—') return [];
  if (!/^`[^`]+`(?:\s*,\s*`[^`]+`)*$/.test(cell ?? '')) return null;
  const out = [];
  for (const [, entry] of cell.matchAll(/`([^`]+)`/g)) {
    const m = entry.match(/^([A-Za-z_$][\w$]*)(\?)?\s*:\s*\S/);
    if (!m) return null;
    out.push({ name: m[1], optional: m[2] === '?' });
  }
  return out;
}

/** `files` is `[{ rel, text }]` with `rel` relative to src-tauri/src. */
export function collect(files) {
  const commands = new Map();
  const events = new Map();
  const add = (map, key, value) => map.set(key, [...(map.get(key) ?? []), value]);
  for (const { rel, text } of files) {
    for (const c of parseCommands(text)) add(commands, c.name, { ...c, file: rel });
    for (const e of emitSites(text)) add(events, e.name, { file: rel, line: e.line });
  }
  return { commands, events };
}

const showParams = (params) => (params.length ? params.map((p) => `\`${p.name}${p.optional ? '?' : ''}\``).join(', ') : '—');
const paramKey = (params) => params.map((p) => `${p.name}${p.optional ? '?' : ''}`).sort().join(',');

/**
 * Location and parameter differences. Names present on one side only are `diff`'s job and are skipped
 * here. `registered` is the set from `generate_handler!`.
 */
export function placementErrors(docText, found, registered) {
  const errors = [];
  const rows = documentedRows(docText);
  const documentedNames = new Set(rows.commands.map((r) => r.name));
  for (const name of [...registered].sort()) {
    if (documentedNames.has(name) && !found.commands.has(name))
      errors.push(`command \`${name}\` is registered but no #[tauri::command] fn of that name was found under ${SRC}`);
  }
  for (const row of rows.commands) {
    const defs = found.commands.get(row.name);
    if (!registered.has(row.name) || !defs) continue;
    const here = defs.filter((d) => d.file === row.file);
    if (!here.length) {
      const where = row.file ? `is documented under \`${row.file}\`` : 'is documented under no `commands/...` heading';
      errors.push(`command \`${row.name}\` ${where} but is defined in \`${[...new Set(defs.map((d) => d.file))].join('`, `')}\``);
    }
    const listed = parseParamCell(row.cells[0]);
    if (!listed) {
      errors.push(`command \`${row.name}\` has a "Tham số JS" cell that is neither — nor a list of \`name: type\`: ${row.cells[0]}`);
      continue;
    }
    for (const def of here.length ? here : defs) {
      if (!def.params) errors.push(`command \`${row.name}\` has a signature in \`${def.file}\` that this check cannot read`);
      else if (paramKey(def.params) !== paramKey(listed))
        errors.push(`command \`${row.name}\` documents parameters ${showParams(listed)} but the code takes ${showParams(def.params)}`);
    }
  }
  for (const row of rows.events) {
    const sites = found.events.get(row.name);
    if (!sites) continue;
    const emitting = new Set(sites.map((s) => s.file));
    const listed = new Set([...(row.cells[0] ?? '').matchAll(/`([^`]+)`/g)].map((x) => x[1]));
    for (const f of [...listed].sort())
      if (!emitting.has(f)) errors.push(`event \`${row.name}\` is documented as emitted in \`${f}\` but that file does not emit it`);
    for (const f of [...emitting].sort())
      if (!listed.has(f)) errors.push(`event \`${row.name}\` is emitted in \`${f}\` but that file is not listed`);
  }
  return errors;
}

/** One line per command and event: `name  file:line[, file:line]`; `ok` is false if one has no site. */
export function anchorLines(commandNames, eventNames, found) {
  let ok = true;
  const lines = [];
  for (const [names, map] of [[commandNames, found.commands], [eventNames, found.events]]) {
    for (const name of [...names].sort()) {
      const sites = map.get(name) ?? [];
      if (!sites.length) ok = false;
      const at = sites.map((s) => `${SRC}/${s.file}:${s.line}`).join(', ');
      lines.push(`${name}  ${at || '(not found)'}`);
    }
  }
  return { ok, lines };
}

function selfTest() {
  const failures = [];
  const lib = 'x.invoke_handler(tauri::generate_handler![\n  commands::a_cmd,\n  commands::b_cmd\n])';
  const got = [...(registeredCommands(lib) ?? [])].sort().join(',');
  if (got !== 'a_cmd,b_cmd') failures.push(`registeredCommands parsed "${got}"`);
  if (registeredCommands('no handler here') !== null) failures.push('registeredCommands accepted a file with no handler');
  const ev = emittedEvents('h.emit("tick-a", &p); w.emit_to("main", "tick-b", x); h.emit_all("tick-c", y);').sort().join(',');
  if (ev !== 'tick-a,tick-b,tick-c') failures.push(`emittedEvents parsed "${ev}"`);
  const doc = '## Lệnh (2)\n| `a_cmd` | x |\n| Lệnh | h |\n## Event (1)\n| `tick-a` | y |\n## Khác\n| `nope` | z |';
  if ([...documented(doc, 'Lệnh')].join(',') !== 'a_cmd') failures.push('documented() misread the command table');
  if ([...documented(doc, 'Event')].join(',') !== 'tick-a') failures.push('documented() misread the event table');
  failures.push(...selfTestPlacement());
  return failures;
}

/** Negative controls for the location and parameter rules: every wrong input must be caught. */
function selfTestPlacement() {
  const failures = [];
  const rs = [
    '// #[tauri::command] pub fn ghost(a: u8) {}',
    '#[tauri::command(async)]',
    '// comment between',
    "pub async fn a_cmd<R: Runtime>(s: State<'_, Mutex<HashMap<K, V>>>, app: tauri::AppHandle<R>,",
    "    w: &'a Window, r: tauri::ipc::Request<'_>, file_path: String, /* c, d: */ max_n: Option<u8>,",
    ') {}',
  ].join('\n');
  const found = collect([
    { rel: 'commands/a.rs', text: rs },
    { rel: 'core/e.rs', text: '// h.emit("tick-a", 0);\nh.emit("tick-a", 1);' },
  ]);
  const def = found.commands.get('a_cmd')?.[0];
  if (found.commands.size !== 1 || def?.line !== 4 || paramKey(def?.params ?? []) !== 'filePath,maxN?')
    failures.push('parseCommands misread a command signature');
  if (found.events.get('tick-a')?.map((s) => s.line).join() !== '2') failures.push('emitSites misread a commented-out emit');

  const registered = new Set(['a_cmd']);
  const good = '`filePath: string`, `maxN?: number`';
  const doc = ({ head = '### A — `commands/a.rs`', cell = good, at = '`core/e.rs`' } = {}) =>
    `## Lệnh\n${head}\n| \`a_cmd\` | ${cell} | x |\n## Event\n| \`tick-a\` | ${at} | y |`;
  if (placementErrors(doc(), found, registered).length) failures.push('placementErrors rejected a correct document');
  const wrong = {
    'wrong section file': { head: '### A — `commands/b.rs`' },
    'no section heading': { head: '' },
    'wrong parameter name': { cell: '`path: string`, `maxN?: number`' },
    'snake_case parameter': { cell: '`file_path: string`, `maxN?: number`' },
    'missing parameter': { cell: '`filePath: string`' },
    'extra injected parameter': { cell: `${good}, \`app: AppHandle\`` },
    'no parameters': { cell: '—' },
    'missing ?': { cell: '`filePath: string`, `maxN: number`' },
    'extra ?': { cell: '`filePath?: string`, `maxN?: number`' },
    'unreadable cell': { cell: `${good} and more` },
    'wrong event file': { at: '`core/other.rs`' },
    'extra event file': { at: '`core/e.rs`, `core/other.rs`' },
    'unlisted emitting file': { at: '—' },
  };
  for (const [what, change] of Object.entries(wrong))
    if (!placementErrors(doc(change), found, registered).length) failures.push(`placementErrors accepted: ${what}`);
  if (!placementErrors(doc(), collect([]), registered).length) failures.push('placementErrors accepted a command with no definition');
  if (anchorLines(registered, [], collect([])).ok) failures.push('anchorLines accepted a command with no definition');
  return failures;
}

function walk(dir, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.name.endsWith('.rs')) out.push(p);
  }
  return out;
}

function diff(label, code, doc) {
  let n = 0;
  for (const x of [...code].sort()) if (!doc.has(x)) { n++; console.error(`${DOC}: ${label} \`${x}\` is in the code but not documented`); }
  for (const x of [...doc].sort()) if (!code.has(x)) { n++; console.error(`${DOC}: ${label} \`${x}\` is documented but not in the code`); }
  return n;
}

function main() {
  const st = selfTest();
  if (st.length) {
    for (const f of st) console.error(`self-test: ${f}`);
    console.error('ipc reference check: the checker itself is broken');
    process.exit(2);
  }
  const cmds = registeredCommands(fs.readFileSync(LIB, 'utf8'));
  if (!cmds || cmds.size === 0) {
    console.error(`${LIB}: no generate_handler![...] found -- the parser no longer matches the code`);
    process.exit(2);
  }
  const files = walk(SRC).map((f) => ({ rel: path.relative(SRC, f).split(path.sep).join('/'), text: fs.readFileSync(f, 'utf8') }));
  const events = new Set(files.flatMap((f) => emittedEvents(f.text)));
  const found = collect(files);
  if (found.commands.size === 0) {
    console.error(`${SRC}: no #[tauri::command] function found -- the parser no longer matches the code`);
    process.exit(2);
  }
  if (process.argv.includes('--anchors')) {
    const { ok, lines } = anchorLines(cmds, events, found);
    console.log(lines.join('\n'));
    process.exitCode = ok ? 0 : 1;
    return;
  }
  const docText = fs.readFileSync(DOC, 'utf8');
  const placement = placementErrors(docText, found, cmds);
  for (const e of placement) console.error(`${DOC}: ${e}`);
  const errors =
    diff('command', cmds, documented(docText, 'Lệnh')) + diff('event', events, documented(docText, 'Event')) + placement.length;
  console.log(`ipc reference check: ${cmds.size} commands, ${events.size} events, ${errors} differences`);
  process.exit(errors ? 1 : 0);
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) main();
