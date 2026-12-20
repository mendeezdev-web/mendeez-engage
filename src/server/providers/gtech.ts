// GTECH (outlet POS) client. Contract documented in docs/API.md ("GTECH contract").
import type { Env } from '../types'
import { httpFetch } from '../lib/http'

export interface GtechSale {
  invoice_id: string
  phone: string
  name?: string
  outlet?: string
  at: string
  total: number
  discount?: number
  items: Array<{ sku: string; title?: string; category?: string; quantity: number; price: number }>
  status?: 'completed' | 'returned'
}

export interface GtechStock { sku: string; quantity: number; size?: string }

async function g<T>(env: Env, path: string): Promise<T> {
  const res = await httpFetch(`${env.GTECH_BASE_URL.replace(/\/$/, '')}${path}`, { headers: { 'X-API-Key': env.GTECH_API_KEY } })
  if (!res.ok) throw new Error(`GTECH ${path} ${res.status}`)
  return (await res.json()) as T
}

export const fetchGtechSales = (env: Env, sinceIso: string, page = 1) => g<{ data: GtechSale[]; next_page: number | null }>(env, `/sales?since=${encodeURIComponent(sinceIso)}&page=${page}`)
export const fetchGtechStock = (env: Env) => g<{ data: GtechStock[] }>(env, '/stock')
