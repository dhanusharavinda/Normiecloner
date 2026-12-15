import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'

// The desktop app reads the encrypted blob. Only an anonymous pipe carries
// its decrypted bytes, never a command argument, environment variable or log.
const decrypt = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Security
$inputBytes = [IO.MemoryStream]::new()
[Console]::OpenStandardInput().CopyTo($inputBytes)
$key = [Security.Cryptography.ProtectedData]::Unprotect(
  $inputBytes.ToArray(), $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
try { [Console]::OpenStandardOutput().Write($key, 0, $key.Length) }
finally { [Array]::Clear($key, 0, $key.Length) }
`

async function desktopKey(file) {
  try {
    const encrypted = await readFile(file)
    if (!encrypted.length || encrypted.length > 8192) throw Error()
    const shell = join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe')
    const args = ['-NoProfile', '-NonInteractive', '-Command', decrypt]
    return await new Promise((resolve, reject) => {
      const child = execFile(
        shell,
        args,
        {
          encoding: 'buffer',
          windowsHide: true,
          timeout: 15000,
          maxBuffer: 8192,
        },
        (error, stdout) => {
          try {
            const key = stdout.toString('utf8')
            if (error || !/^sk-[A-Za-z0-9._-]{16,1021}$/.test(key)) return reject()
            resolve(key)
          } finally {
            stdout.fill(0)
          }
        },
      )
      child.stdin.on('error', () => reject())
      child.stdin.end(encrypted)
    })
  } catch {
    throw Object.assign(Error('Cannot unlock the saved OpenAI key.'), { status: 503 })
  }
}

// Resolve again when starting a match so setup and rotation work without
// restarting the server. Hosted processes never use a desktop credential.
export function studioProvider(hosted, env = process.env) {
  const key = env.OPENAI_API_KEY?.trim()
  if (key) return { id: 'openai', options: async () => ({ apiKey: key }) }
  if (!hosted && process.platform === 'win32' && env.LOCALAPPDATA) {
    const file = join(env.LOCALAPPDATA, 'Normie', 'openai.dpapi')
    if (existsSync(file)) return { id: 'openai', options: async () => ({ apiKey: await desktopKey(file) }) }
  }
  const ollamaModel = env.NORMIE_OLLAMA_MODEL?.trim()
  if (ollamaModel) return { id: 'ollama', options: async () => ({ ollamaModel, apiKey: '' }) }
  return { id: '' }
}
