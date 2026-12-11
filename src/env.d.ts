// Minimal ambient declarations for Node.js built-ins used by the trusted-worker
// so typecheck succeeds without shipping node_modules inside the plugin package.

declare module 'node:fs' {
  export function existsSync(path: string): boolean
  export function readdirSync(path: string): string[]
  export function readFileSync(path: string, encoding: 'utf8'): string
  export function writeFileSync(path: string, data: string, encoding: 'utf8'): void
  export function mkdirSync(path: string, options?: { recursive?: boolean }): void
  export function statSync(path: string): { isDirectory(): boolean; isFile(): boolean; size: number }
}

declare module 'node:path' {
  export function join(...paths: string[]): string
  export function resolve(...paths: string[]): string
  export function dirname(p: string): string
  export function basename(p: string, suffix?: string): string
  export function extname(p: string): string
  export function relative(from: string, to: string): string
  export const sep: string
}

declare module 'node:url' {
  export function fileURLToPath(url: string | URL): string
}

declare module 'node:crypto' {
  export function randomUUID(): string
}

declare module 'node:http' {
  export interface IncomingMessage {
    method?: string
    url?: string
    headers: Record<string, string | string[] | undefined>
    on(event: 'data', listener: (chunk: Uint8Array | string) => void): this
    on(event: 'end', listener: () => void): this
    on(event: 'error', listener: (err: Error) => void): this
  }
  export interface ServerResponse {
    statusCode: number
    setHeader(name: string, value: string | string[]): void
    writeHead(statusCode: number, headers?: Record<string, string>): this
    end(data?: string): this
  }
  export interface Server {
    listen(port: number, host: string, callback?: () => void): this
    close(callback?: (err?: Error) => void): this
    on(event: 'error', listener: (err: Error & { code?: string }) => void): this
    address(): { port: number; address: string } | string | null
  }
  export function createServer(
    listener: (req: IncomingMessage, res: ServerResponse) => void
  ): Server
}

declare const process: {
  env: Record<string, string | undefined>
  cwd(): string
}
