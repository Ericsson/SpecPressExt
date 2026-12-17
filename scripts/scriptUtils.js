/**
 * Terminal helpers shared by scripts/release.js and scripts/deploy.js: colours, prompts, step headings, running npm
 * and git, and lowering the process priority for the long test runs.
 */
const os = require('node:os')
const { spawnSync } = require('node:child_process')
const { join } = require('node:path')
const { createInterface } = require('node:readline/promises')

const root = join(__dirname, '..')

const useColor = process.stdout.isTTY === true
const paint = (code, text) => (useColor ? `\u001b[${code}m${text}\u001b[0m` : text)
const bold = t => paint(1, t)
const red = t => paint(31, t)
const green = t => paint(32, t)
const yellow = t => paint(33, t)

/**
 * Prompts on stdin/stdout. `stop()` prints a warning and `notDoneMessage` (e.g. "No release was built."), closes
 * the input and exits with 1.
 */
function createPrompter(notDoneMessage) {
  const rl = createInterface({ input: process.stdin, output: process.stdout })
  let inputClosed = false
  rl.on('close', () => { inputClosed = true })

  function stop(message) {
    console.error(`\n${red(bold('WARNING:'))} ${message}\n${notDoneMessage}`)
    rl.close()
    process.exit(1)
  }

  async function ask(question) {
    if (inputClosed) stop('No more input available (the script needs an interactive terminal).')
    try {
      return (await rl.question(question)).trim()
    } catch {
      return stop('Input was closed.')
    }
  }

  /**
   * Yes/no question. Without `defaultYes`, anything but y/yes is a no ([y/N]); with it, Enter means yes and only
   * n/no is a no ([Y/n]).
   */
  async function confirm(question, defaultYes = false) {
    const answer = await ask(`${question} ${defaultYes ? '[Y/n]' : '[y/N]'} `)
    return defaultYes ? !/^n(o)?$/i.test(answer) : /^y(es)?$/i.test(answer)
  }

  return { ask, confirm, stop, close: () => rl.close() }
}

function step(title) {
  console.log(`\n${bold(`== ${title}`)}`)
}

/**
 * The command line for `npm <args>`. A single string with `shell: true` (npm is npm.cmd on Windows, which needs a
 * shell): passing an args array together with `shell: true` is deprecated in Node (DEP0190). The arguments are
 * fixed words from the scripts - nothing typed by the user ends up in the command.
 */
function npmCommand(args) {
  return ['npm', ...args].join(' ')
}

/** Runs `npm <args>` in the repository root; the output goes to the terminal. True if it succeeded. */
function npmVisible(args) {
  return spawnSync(npmCommand(args), { cwd: root, stdio: 'inherit', shell: true }).status === 0
}

/** Runs `npm <args>` and returns its output (npm outdated / audit exit with 1 when they find something, so the status is not an error here). */
function npmCaptured(args) {
  const result = spawnSync(npmCommand(args), { cwd: root, encoding: 'utf8', shell: true, maxBuffer: 64 * 1024 * 1024 })
  return { stdout: result.stdout ?? '', status: result.status }
}

/** Runs `git <args>` (no shell, the arguments are passed as they are). */
function git(args) {
  const result = spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  return { ok: result.status === 0, stdout: (result.stdout ?? '').trim(), stderr: (result.stderr ?? result.error?.message ?? '').trim() }
}

/** Runs `git <args>` with the output going to the terminal. True if it succeeded. */
function gitVisible(args) {
  return spawnSync('git', args, { cwd: root, stdio: 'inherit' }).status === 0
}

/**
 * Lowers the priority of this process to "below normal" so that the PC stays responsive during the tests. Processes
 * started afterwards (npm, the test runner and its node processes) inherit it on Windows, Linux and macOS.
 */
function lowerPriority() {
  try {
    os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL)
    console.log('Running at below-normal priority so that the PC stays responsive.')
  } catch (error) {
    console.log(yellow(`Could not lower the process priority (${error.message}) - running at normal priority.`))
  }
}

module.exports = { bold, createPrompter, git, gitVisible, green, lowerPriority, npmCaptured, npmVisible, red, root, step, yellow }