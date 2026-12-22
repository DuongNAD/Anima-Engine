import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';
// @ts-expect-error -- check_ipc_reference.mjs has no .d.mts declaration
import { anchorLines, collect, parseCommands, parseParamCell, placementErrors } from '../../scripts/check_ipc_reference.mjs';

interface Param {
  name: string;
  optional: boolean;
}

interface Command {
  name: string;
  line: number;
  params: Param[] | null;
}

const REPO_ROOT = resolve(import.meta.dirname, '../..');
const SCRIPT_PATH = resolve(REPO_ROOT, 'scripts/check_ipc_reference.mjs');

const parse = (lines: string[]): Command[] => parseCommands(lines.join('\n'));

const SOURCE = [
  '#[tauri::command]',
  'pub fn a_cmd(',
  "    state: State<'_, Mutex<HashMap<K, V>>>,",
  '    file_path: String,',
  '    max_n: std::option::Option<Vec<(u8, u8)>>,',
  ') -> Result<(), String> {}',
].join('\n');
const EMITTER = 'fn f() {\n    handle.emit("tick-a", &p);\n}';
const FILES = [
  { rel: 'commands/a.rs', text: SOURCE },
  { rel: 'core/e.rs', text: EMITTER },
];
const GOOD = '`filePath: string`, `maxN?: number[] \\| null`';

function errors({ head = 'commands/a.rs', cell = GOOD, at = '`core/e.rs`', files = FILES } = {}): string[] {
  const doc = [
    '## Lệnh (1)',
    `### A — \`${head}\``,
    '| Lệnh | Tham số JS | Trả về |',
    '|---|---|---|',
    `| \`a_cmd\` | ${cell} | x |`,
    '## Event (1)',
    '| Event | Phát ở | Payload |',
    `| \`tick-a\` | ${at} | y |`,
  ].join('\n');
  return placementErrors(doc, collect(files), new Set(['a_cmd']));
}

describe('check_ipc_reference — command signatures', () => {
  it('reads multi-line parameters, nested generics, a trailing comma and Option', () => {
    expect(parse(SOURCE.split('\n'))).toEqual([
      {
        name: 'a_cmd',
        line: 2,
        params: [
          { name: 'filePath', optional: false },
          { name: 'maxN', optional: true },
        ],
      },
    ]);
  });

  it('reads async fn after an attribute with arguments, comments and another attribute', () => {
    const [cmd] = parse([
      '#[tauri::command(async)]',
      '/// Doc comment with a ) and a <',
      '/* block /* nested */ comment */',
      '#[allow(clippy::too_many_arguments)]',
      'pub(crate) async fn b_cmd<R: Runtime>(',
      "    app: tauri::AppHandle<R>, w: &'a Window, v: WebviewWindow, x: tauri::Webview,",
      "    r: tauri::ipc::Request<'_>, s: tauri::State<'_, AppState>, // trailing: comment, here",
      '    mut target_port: u16,',
      ') -> Result<(), String> {}',
    ]);
    expect(cmd).toEqual({ name: 'b_cmd', line: 5, params: [{ name: 'targetPort', optional: false }] });
  });

  it('keeps snake_case under rename_all and does not mistake a user type for an injected one', () => {
    const [cmd] = parse([
      '#[tauri::command(rename_all = "snake_case")]',
      'fn c_cmd(export_req: ScientificExportRequest) {}',
    ]);
    expect(cmd.params).toEqual([{ name: 'export_req', optional: false }]);
  });

  it('ignores commented-out and quoted attributes', () => {
    expect(parse(['// #[tauri::command]', '// fn x() {}', 'const S: &str = "#[tauri::command] fn y() {}";'])).toEqual([]);
  });

  it('reports a signature it cannot read instead of guessing', () => {
    expect(parse(['#[tauri::command]', 'fn d_cmd((a, b): (u8, u8)) {}'])[0].params).toBeNull();
  });

  it('parses the parameter cell and rejects other text', () => {
    expect(parseParamCell('—')).toEqual([]);
    expect(parseParamCell('`a: string`, `b?: number`')).toEqual([
      { name: 'a', optional: false },
      { name: 'b', optional: true },
    ]);
    expect(parseParamCell('`a`')).toBeNull();
    expect(parseParamCell('none')).toBeNull();
  });
});

describe('check_ipc_reference — location and parameter rules', () => {
  it('accepts a matching document', () => {
    expect(errors()).toEqual([]);
  });

  it('rejects the wrong section heading', () => {
    expect(errors({ head: 'commands/b.rs' })).toEqual([
      'command `a_cmd` is documented under `commands/b.rs` but is defined in `commands/a.rs`',
    ]);
  });

  it('rejects a registered command with no definition', () => {
    expect(errors({ files: [FILES[1]] })[0]).toMatch(/no #\[tauri::command\] fn of that name/);
  });

  it.each([
    ['a snake_case key', '`file_path: string`, `maxN?: number`'],
    ['a missing key', '`filePath: string`'],
    ['an injected key', `${GOOD}, \`state: AppState\``],
    ['no keys at all', '—'],
    ['a missing ?', '`filePath: string`, `maxN: number`'],
    ['an extra ?', '`filePath?: string`, `maxN?: number`'],
  ])('rejects %s', (_what, cell) => {
    const found = errors({ cell });
    expect(found).toHaveLength(1);
    expect(found[0]).toMatch(/documents parameters .* but the code takes/);
  });

  it('rejects an unreadable parameter cell', () => {
    expect(errors({ cell: 'filePath' })[0]).toMatch(/neither — nor a list/);
  });

  it('rejects an event file that does not emit, and an emitting file that is not listed', () => {
    expect(errors({ at: '`core/e.rs`, `core/x.rs`' })).toEqual([
      'event `tick-a` is documented as emitted in `core/x.rs` but that file does not emit it',
    ]);
    const second = { rel: 'core/f.rs', text: EMITTER };
    expect(errors({ files: [...FILES, second] })).toEqual([
      'event `tick-a` is emitted in `core/f.rs` but that file is not listed',
    ]);
  });
});

describe('check_ipc_reference — anchors and the real repository', () => {
  it('prints file:line per entry and fails when one has no site', () => {
    expect(anchorLines(['a_cmd'], ['tick-a'], collect(FILES))).toEqual({
      ok: true,
      lines: ['a_cmd  src-tauri/src/commands/a.rs:2', 'tick-a  src-tauri/src/core/e.rs:2'],
    });
    expect(anchorLines(['gone'], [], collect(FILES))).toEqual({ ok: false, lines: ['gone  (not found)'] });
  });

  it('exits 0 on this repository, with and without --anchors', () => {
    const check = spawnSync(process.execPath, [SCRIPT_PATH], { cwd: REPO_ROOT, encoding: 'utf8' });
    expect(check.stderr).toBe('');
    expect(check.status).toBe(0);
    expect(check.stdout).toMatch(/^ipc reference check: \d+ commands, \d+ events, 0 differences/);

    const anchors = spawnSync(process.execPath, [SCRIPT_PATH, '--anchors'], { cwd: REPO_ROOT, encoding: 'utf8' });
    expect(anchors.status).toBe(0);
    expect(anchors.stdout).toMatch(/^toggle_simulation {2}src-tauri\/src\/commands\/simulation\.rs:\d+$/m);
  });
});
