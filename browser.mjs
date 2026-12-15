import { existsSync } from 'node:fs'
import { join } from 'node:path'

process.env.PLAYWRIGHT_BROWSERS_PATH ??= join(import.meta.dirname, 'work', 'browsers')

const { chromium, devices } = await import('playwright-core')
const edgeOnWindows = [
  process.env['ProgramFiles(x86)'],
  process.env.ProgramFiles,
  process.env.LOCALAPPDATA,
].some((root) => root && existsSync(join(root, 'Microsoft', 'Edge', 'Application', 'msedge.exe')))
const channel = process.env.BROWSER_CHANNEL || (edgeOnWindows ? 'msedge' : 'chromium')

export { devices }
export const needsChromiumInstall = channel === 'chromium' && !existsSync(chromium.executablePath())
export function withoutOpenAIKey(environment = process.env) {
  return Object.fromEntries(
    Object.entries(environment).filter(([key]) => key.toUpperCase() !== 'OPENAI_API_KEY'),
  )
}
export const launchBrowser = (options) =>
  chromium.launch({ channel, ...options, env: withoutOpenAIKey(options?.env) })
