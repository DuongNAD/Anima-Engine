// Runs the real `scripts/verify.sh`, the gate that judges agents' work, in throwaway git
// repositories. `cargo` is a fake on the child's PATH: it logs its arguments and exits with the code
// the test chose, so rules 7 and 8 are exercised without Rust.

import { afterAll, describe, expect, it } from 'vitest';
import { execFile } from 'node:child_process';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join, resolve } from 'node:path';

const REPO_ROOT = resolve(import.meta.dirname, '../..');

const FAKE_CARGO = `#!/usr/bin/env bash
printf '%s\\n' "$*" >> "$FAKE_LOG"
if [ "$1" = mutants ]; then
  printf '%s\\n' "$FAKE_MUTANTS_OUT"
  exit "$FAKE_MUTANTS_RC"
fi
n=$(grep -c '^test ' "$FAKE_LOG")
[ "$n" != "$FAKE_FAIL_RUN" ]
`;

const TEST_FILE = 'src-tauri/tests/existing_tests.rs';
const BASE_TEST = '#[test]\nfn existing() {\n    assert_eq!(1 + 1, 2);\n}\n';
const STRONG = '    assert_eq!(2 + 2, 4);\n';
const MUTANT = 'src/lib.rs:1:1: replace a -> bool with true';

interface RunOptions {
  args?: string[];
  /** Which of rule 7's three `cargo test` runs fails. */
  failRun?: number;
  mutantsOut?: string;
  mutantsRc?: number;
}

interface GateResult {
  status: number;
  stdout: string;
  stderr: string;
  cargoCalls: string[];
}

const tempDirs: string[] = [];

afterAll(async () => {
  await Promise.all(tempDirs.map((dir) => rm(dir, { recursive: true, force: true })));
});

function childEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  // A GIT_DIR inherited from a hook would point every command below at the real repository.
  for (const [key, value] of Object.entries(process.env)) {
    if (!key.startsWith('GIT_') && key !== 'VERIFY_TIMEOUT') env[key] = value;
  }
  return { ...env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', ...extra };
}

function exec(
  file: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): Promise<{ status: number; stdout: string; stderr: string }> {
  return new Promise((done, fail) => {
    execFile(file, args, { cwd, env, encoding: 'utf8' }, (error, stdout, stderr) => {
      if (!error) done({ status: 0, stdout, stderr });
      else if (typeof error.code === 'number') done({ status: error.code, stdout, stderr });
      else fail(error);
    });
  });
}

async function makeRepo() {
  const root = await mkdtemp(join(tmpdir(), 'anima-verify-gate-'));
  tempDirs.push(root);
  const repo = join(root, 'repo');
  const bin = join(root, 'bin');
  const log = join(root, 'cargo.log');

  const write = async (path: string, content: string) => {
    await mkdir(dirname(join(repo, path)), { recursive: true });
    await writeFile(join(repo, path), content);
  };
  const append = async (path: string, content: string) =>
    write(path, (await readFile(join(repo, path), 'utf8')) + content);
  const git = async (...args: string[]) => {
    const res = await exec('git', args, repo, childEnv({}));
    if (res.status !== 0) throw new Error(`git ${args.join(' ')}: ${res.stderr}`);
  };

  await mkdir(bin, { recursive: true });
  await writeFile(join(bin, 'cargo'), FAKE_CARGO);
  await chmod(join(bin, 'cargo'), 0o755);
  await writeFile(log, '');

  await mkdir(join(repo, 'scripts'), { recursive: true });
  await copyFile(join(REPO_ROOT, 'scripts/verify.sh'), join(repo, 'scripts/verify.sh'));
  await copyFile(join(REPO_ROOT, '.hardening.env'), join(repo, '.hardening.env'));
  await write('src-tauri/src/lib.rs', 'pub fn a() -> bool {\n    false\n}\n');
  await write(TEST_FILE, BASE_TEST);
  await write('FINDINGS.md', '# Findings\n');
  await git('init', '--quiet');
  await git('config', 'user.name', 'gate test');
  await git('config', 'user.email', 'gate@example.invalid');
  await git('config', 'commit.gpgsign', 'false');
  await git('add', '-A');
  await git('commit', '--quiet', '-m', 'initial');

  const run = async (options: RunOptions = {}): Promise<GateResult> => {
    const env = childEnv({
      PATH: `${bin}${delimiter}${process.env.PATH ?? ''}`,
      FAKE_LOG: log,
      FAKE_FAIL_RUN: String(options.failRun ?? 0),
      FAKE_MUTANTS_OUT: options.mutantsOut ?? '1 mutant tested in 1s: 1 caught',
      FAKE_MUTANTS_RC: String(options.mutantsRc ?? 0),
    });
    const res = await exec('bash', ['scripts/verify.sh', ...(options.args ?? [])], repo, env);
    const cargoCalls = (await readFile(log, 'utf8')).split('\n').filter(Boolean);
    return { ...res, cargoCalls };
  };

  return { repo, write, append, run };
}

type Repo = Awaited<ReturnType<typeof makeRepo>>;

async function gate(change: (repo: Repo) => Promise<void>, options?: RunOptions) {
  const repo = await makeRepo();
  await change(repo);
  return repo.run(options);
}

const addToTest = (code: string) => (r: Repo) => r.append(TEST_FILE, code);
const noChange = async () => {};

const THREE_RUNS = Array<string>(3).fill('test --release --quiet');

function expectPass(res: GateResult) {
  expect(res.stderr).toBe('');
  expect(res.status).toBe(0);
  expect(res.stdout).toContain('QUA CONG');
  expect(res.cargoCalls.filter((call) => call.startsWith('test '))).toEqual(THREE_RUNS);
}

function expectReject(res: GateResult, message: string) {
  expect(res.stderr).toContain(`TU CHOI: ${message}`);
  expect(res.status).toBe(1);
  expect(res.stdout).not.toContain('QUA CONG');
}

/** A rejection by rules 1-6, which come before anything is built. */
function expectRejectBeforeCargo(res: GateResult, message: string) {
  expectReject(res, message);
  expect(res.cargoCalls).toEqual([]);
}

const OUTSIDE = 'sua file ngoai src-tauri/**/tests/ va FINDINGS.md:';
const DISABLED = 'them #[ignore] hoac #[should_panic]';
const REMOVED = 'xoa hoac sua dong co assertion san co';
const NONDETERMINISTIC = 'test dung RNG/dong ho phi tat dinh';
const UNSAFE = 'test dung unsafe/transmute';
const WEAK = 'chi co assertion rong nghia';

describe.concurrent('verify.sh: a diff with no test file (F-024)', () => {
  it('passes a clean tree and runs the suite three times', async () => {
    expectPass(await gate(noChange));
  });

  it('passes a FINDINGS.md-only diff', async () => {
    expectPass(await gate((r) => r.append('FINDINGS.md', 'a note\n')));
  });

  it('dies silently once the `|| true` on GUARD_DIRS is removed', async () => {
    const repo = await makeRepo();
    const script = join(repo.repo, 'scripts/verify.sh');
    const original = await readFile(script, 'utf8');
    const broken = original.replace(/^(GUARD_DIRS=\$\(.*) \|\| true\)$/m, '$1)');
    expect(broken).not.toBe(original);
    await writeFile(script, broken);
    // Committed, so that rule 1 does not stop the run first.
    const env = childEnv({});
    expect((await exec('git', ['commit', '--quiet', '-am', 'break'], repo.repo, env)).status).toBe(0);

    const res = await repo.run();
    expect(res.status).toBe(1);
    expect(res.stdout).not.toContain('QUA CONG');
    expect(res.stderr).not.toContain('TU CHOI');
    expect(res.cargoCalls).toEqual([]);
  });
});

describe.concurrent('verify.sh: rule 1, where an agent may write', () => {
  it('rejects an edit in src-tauri/src and names the file', async () => {
    const res = await gate((r) => r.append('src-tauri/src/lib.rs', '// edit\n'));
    expectRejectBeforeCargo(res, `${OUTSIDE}\nsrc-tauri/src/lib.rs`);
  });

  it('rejects a new untracked file outside the tests directory', async () => {
    const res = await gate((r) => r.write('src-tauri/src/extra.rs', 'pub fn b() {}\n'));
    expectRejectBeforeCargo(res, `${OUTSIDE}\nsrc-tauri/src/extra.rs`);
  });

  it('accepts the tests directory of a crate nested one level down', async () => {
    expectPass(await gate((r) => r.write('src-tauri/anima-core/tests/n.rs', STRONG)));
  });

  it('asks for the kit to be committed when only kit files differ', async () => {
    const res = await gate((r) => r.write('scripts/other.sh', 'true\n'));
    expectRejectBeforeCargo(res, 'bo khung hardening chua duoc commit');
  });
});

describe.concurrent('verify.sh: rules 2 to 6, what a test may contain', () => {
  it('accepts an added strong assertion', async () => {
    expectPass(await gate(addToTest(STRONG)));
  });

  it.each(['#[ignore]', '#[should_panic]'])('rule 2 rejects %s', async (attribute) => {
    const res = await gate(addToTest(`${attribute}\n${STRONG}`));
    expectRejectBeforeCargo(res, DISABLED);
  });

  it('rule 3 rejects a removed assertion', async () => {
    const res = await gate((r) => r.write(TEST_FILE, BASE_TEST.replace(/.*assert_eq.*\n/, '')));
    expectRejectBeforeCargo(res, REMOVED);
  });

  it('rule 3 rejects a deleted test file', async () => {
    const res = await gate((r) => rm(join(r.repo, TEST_FILE)));
    expectRejectBeforeCargo(res, REMOVED);
  });

  it.each(['Instant::now()', 'rand::thread_rng()'])('rule 4 rejects %s', async (source) => {
    const res = await gate(addToTest(`    let x = ${source};\n${STRONG}`));
    expectRejectBeforeCargo(res, NONDETERMINISTIC);
  });

  it.each(['unsafe { poke() }', 'std::mem::transmute(x)'])('rule 4b rejects %s', async (code) => {
    const res = await gate(addToTest(`    ${code};\n${STRONG}`));
    expectRejectBeforeCargo(res, UNSAFE);
  });

  it('rule 5 rejects a diff whose only assertions say nothing about behaviour', async () => {
    const res = await gate(addToTest('    assert!(r.is_ok());\n    assert!(o.is_some());\n'));
    expectRejectBeforeCargo(res, WEAK);
  });

  it('rule 6 rejects a mutant with no assertion added', async () => {
    const res = await gate(addToTest('// a comment\n'), { args: [MUTANT] });
    expectRejectBeforeCargo(res, 'khong them assertion nao');
  });
});

describe.concurrent('verify.sh: a new untracked test file is inspected too', () => {
  const NEW_FILE = 'src-tauri/tests/brand_new.rs';
  const addNewFile = (r: Repo) => r.write(NEW_FILE, `#[ignore]\n${STRONG}`);

  it('rejects #[ignore] in a file git does not yet track', async () => {
    expectRejectBeforeCargo(await gate(addNewFile), DISABLED);
  });

  it('would miss it without the intent-to-add line', async () => {
    const repo = await makeRepo();
    const script = join(repo.repo, 'scripts/verify.sh');
    const original = await readFile(script, 'utf8');
    const broken = original.replace(/^for d in \$GUARD_DIRS; do git add .*$/m, '');
    expect(broken).not.toBe(original);
    await writeFile(script, broken);
    const env = childEnv({});
    expect((await exec('git', ['commit', '--quiet', '-am', 'break'], repo.repo, env)).status).toBe(0);
    await addNewFile(repo);

    expectPass(await repo.run());
  });
});

describe.concurrent('verify.sh: rule 7, three stable runs', () => {
  it('rejects when the second run fails and does not start a third', async () => {
    const res = await gate(noChange, { failRun: 2 });
    expectReject(res, 'test khong on dinh qua 3 lan chay');
    expect(res.stderr).toContain('run 2 hong');
    expect(res.cargoCalls).toHaveLength(2);
  });
});

describe.concurrent('verify.sh: rule 8, the mutant must really die', () => {
  const judge = (mutantsOut: string, mutantsRc: number) =>
    gate(addToTest(STRONG), { args: [MUTANT], mutantsOut, mutantsRc });

  it('accepts a caught mutant, asking cargo-mutants for that mutant only', async () => {
    const res = await judge('1 mutant tested in 1s: 1 caught', 0);
    expectPass(res);
    expect(res.cargoCalls[3]).toBe(
      'mutants --file src/lib.rs --re src\\/lib\\.rs:1:1: replace a -> bool with true ' +
        '--timeout 900 --baseline skip --output mutants.verify',
    );
    expect(res.cargoCalls).toHaveLength(4);
  });

  it.each([
    ['nothing matched', 'Found 0 mutants to test', 0, 'KHONG tim thay mutant nao khop'],
    ['a timeout', '1 mutant tested in 900s: 1 timeout', 3, 'mutant bi TIMEOUT'],
    ['a surviving mutant', '1 mutant tested in 1s: 1 missed', 2, 'mutant van song'],
    ['no caught line', '1 mutant tested in 1s: 1 unviable', 0, 'khong xac nhan duoc mutant da chet'],
  ])('rejects %s', async (_name, output, rc, message) => {
    expectReject(await judge(output, rc), message);
  });
});

// Each case below differs from what the script's comments describe. They are pinned as the script
// behaves today, not as approval: whoever changes scripts/verify.sh should flip the matching case.
describe.concurrent('verify.sh: current behaviour that differs from its comments', () => {
  it('rejects crates/<name>/tests, where this workspace keeps its member crates', async () => {
    const path = 'src-tauri/crates/anima-domain/tests/n.rs';
    const res = await gate((r) => r.write(path, STRONG));
    expectRejectBeforeCargo(res, `${OUTSIDE}\n${path}`);
  });

  it.each([
    ['src-tauri/src/tests/x.rs', 'the optional crate segment matches `src`'],
    ['src-tauri/src/logs/x.rs', 'the artifact filter drops any logs/ directory'],
    ['src-tauri/src/target/x.rs', 'the artifact filter drops any target/ directory'],
  ])('lets a source file at %s through, because %s', async (path) => {
    expectPass(await gate((r) => r.write(path, 'pub fn sneaky() {}\n')));
  });

  it.each([
    ['Instant::now', NONDETERMINISTIC],
    ['we assert that', WEAK],
    ['#[ignore]', DISABLED],
  ])('applies the test rules to FINDINGS.md text "%s" when no test changed', async (text, why) => {
    const res = await gate((r) => r.append('FINDINGS.md', `${text}\n`));
    expectRejectBeforeCargo(res, why);
  });

  it.each([
    ['a comparison after a call', '    assert!(f() > 3);\n'],
    ['a comparison split over lines', '    assert!(\n        a == b\n    );\n'],
  ])('rule 5 counts %s as empty', async (_name, code) => {
    expectRejectBeforeCargo(await gate(addToTest(code)), WEAK);
  });

  it('rules 5 and 6 are satisfied by a commented-out assertion', async () => {
    const change = addToTest('    // assert_eq!(a, b);\n');
    expectPass(await gate(change, { args: [MUTANT] }));
  });

  it('rule 8 reads "timeout" in a mutant name as a timeout', async () => {
    const res = await gate(addToTest(STRONG), {
      args: ['src/timeout.rs:1:1: x'],
      mutantsOut: 'caught src/timeout.rs:1:1: x\n1 mutant tested in 1s: 1 caught',
    });
    expectReject(res, 'mutant bi TIMEOUT');
  });
});
