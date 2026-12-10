// Use UTF-8 for Python's dependency paths, including Chinese Windows usernames.
import { spawn } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const args = process.argv.slice(2)
const testing = args[0] === '--test'
if (testing) args.shift()
const localRings = new URL('./rings.local.txt', import.meta.url)
if (!testing && !args.includes('--scan') && !args.some(arg => arg === '--addresses' || arg.startsWith('--addresses=')) && existsSync(localRings)) {
  args.push('--addresses', ...readFileSync(localRings, 'utf8').trim().split(/\s+/))
}
const command = testing
  ? ['run', '--with', 'bleak>=0.22,<3', '--with', 'websockets>=14,<17', 'python',
    '-m', 'unittest', 'discover', '-s', 'tests', '-p', 'test_ble_bridge.py', '-v', ...args]
  : ['run', fileURLToPath(new URL('./ble_bridge.py', import.meta.url)), ...args]
const child = spawn('uv', command, {
  cwd: fileURLToPath(new URL('../', import.meta.url)),
  stdio: 'inherit', env: { ...process.env, PYTHONUTF8: '1' },
})
child.on('error', error => {
  console.error(error.code === 'ENOENT' ? '未找到 uv，请安装 uv 后重新运行 npm run ring。' : error.message)
  process.exitCode = 1
})
child.on('exit', code => { process.exitCode = code ?? 1 })
