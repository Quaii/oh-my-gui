import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseNativeHelp, nativeArguments, needsNativeTerminal, powershellLiteral, posixLiteral } from '../../shared/native-help.ts';

const installHelp = parseNativeHelp(`Usage:
  pi install <source> [-l] [--approve|--no-approve]

Install a package and add it to settings.

Options:
  -l, --local       Install project-locally (.pi/settings.json)
  -a, --approve     Trust project-local files for this command
  -na, --no-approve Ignore project-local files for this command

Examples:
  pi install npm:@foo/bar
  pi install git:github.com/user/repo
`);

const authHelp = parseNativeHelp(`Usage:
  pi auth login <provider> [--api-key] [--no-browser]
  pi auth logout <provider>
  pi auth check [--provider <provider>] [--model <model>] [--json]

Log in to and out of model providers, print their credentials for external clients, or check that they are ready.
Credentials are stored in ~/.pi/agent/auth.json.

Commands:
  login <provider>        Sign in with an account in the browser, or save an API key, then exit
  logout <provider>       Remove the stored credentials; environment variables and models.json stay
  check                   Print ready, not_ready, or invalid; exit with 0, 1, or 2

Options for login:
  --api-key               Save an API key instead of signing in with an account
  --no-browser            Do not open a browser; use another sign-in method, e.g. device code

Other options:
  --json                  Print the check result as JSON
  --env <KEY=VALUE>       Environment variable for a stdio server (repeatable)
`);

test('Pi help becomes named arguments, switches and subcommand choices', () => {
  assert.equal(installHelp.description, 'Install a package and add it to settings.');
  assert.equal(installHelp.arguments[0].name, 'source');
  assert.equal(installHelp.arguments[0].required, true);
  assert.deepEqual(installHelp.flags.map(flag => flag.name), ['--local', '--approve', '--no-approve']);
  assert.equal(installHelp.flags[0].value, false);
  assert.deepEqual(authHelp.commands.map(command => command.name), ['login', 'logout', 'check']);
  assert.equal(authHelp.description.startsWith('Log in to and out of model providers'), true);
  const env = authHelp.flags.find(flag => flag.name === '--env')!;
  assert.equal(env.value, true);
  assert.equal(env.repeatable, true);
  assert.equal(authHelp.flags.find(flag => flag.name === '--json')!.value, false);
});

test('guided arguments use space-separated values and argv rather than shell interpretation', () => {
  assert.deepEqual(nativeArguments(installHelp, { '--local': true }, ['npm:@foo/bar']), ['--local', 'npm:@foo/bar']);
  assert.deepEqual(nativeArguments(authHelp, { '--env': ['A=1', 'B=2'] }, ['server', '--', 'cmd', 'arg']), ['--env', 'A=1', '--env', 'B=2', 'server', '--', 'cmd', 'arg']);
  assert.throws(() => nativeArguments(installHelp, { '--unknown': true }, []), /advertise/);
  assert.throws(() => nativeArguments(authHelp, { '--api-key': 'secret' }, []), /terminal/);
  assert.throws(() => nativeArguments(installHelp, {}, ['--evil']), /look like flags/);
  assert.deepEqual(nativeArguments(installHelp, {}, ['--']), ['--']);
});

test('interactive and credential flows stay in the native terminal', () => {
  assert.equal(needsNativeTerminal([]), true);
  assert.equal(needsNativeTerminal(['auth', 'check']), true);
  assert.equal(needsNativeTerminal(['config']), true);
  assert.equal(needsNativeTerminal(['mcp', 'login']), true);
  assert.equal(needsNativeTerminal(['install']), false);
  assert.equal(needsNativeTerminal(['mcp', 'list']), false);
  assert.equal(needsNativeTerminal(['list']), false);
});

test('terminal command quoting treats apostrophes and substitutions as data', () => {
  assert.equal(powershellLiteral("it's $(literal)"), "'it''s $(literal)'");
  assert.equal(posixLiteral("it's $(literal)"), "'it'\\''s $(literal)'");
});
