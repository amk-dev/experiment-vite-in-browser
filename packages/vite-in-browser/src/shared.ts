/** Name of the channel between the service worker and a dev server. */
export const httpChannel = (base: string): string =>
  `vite-in-browser:http:${base}`
/** Name of the channel that replaces Vite's HMR web socket. */
export const hmrChannel = (base: string): string =>
  `vite-in-browser:hmr:${base}`

export type FileContent = string | Uint8Array

export interface HttpRequest {
  type: 'request'
  id: string
  url: string
  method: string
  headers: Record<string, string>
  body: ArrayBuffer | null
}
export interface HttpResponse {
  type: 'response'
  id: string
  status: number
  headers: Record<string, string>
  body: Uint8Array
}

/** Messages on the HMR channel. `client` identifies one page. */
export interface HmrMessage {
  from: 'client' | 'server'
  client: string
  type: 'open' | 'opened' | 'message' | 'close'
  data?: string
  ping?: boolean
}
