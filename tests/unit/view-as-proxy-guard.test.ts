import { describe, expect, it } from 'vitest'
import { NextRequest } from 'next/server'
import { viewAsVerdict } from '@/lib/view-as/proxy-guard'

const TENANT = 'tenant-a'
const NOW = 1_000_000

function request(path: string, { method = 'GET', viewAs = true, exp = NOW / 1000 + 60 } = {}) {
  const claims = { tenant_id: TENANT, ...(viewAs ? { view_as: { id: 'v1', exp } } : {}) }
  const token = `h.${Buffer.from(JSON.stringify(claims)).toString('base64url')}.s`
  return new NextRequest(`http://school.lvh.me${path}`, {
    method,
    headers: { authorization: `Bearer ${token}` },
  })
}

const verdict = (path: string, options?: Parameters<typeof request>[1], tenant = TENANT) =>
  viewAsVerdict(request(path, options), tenant, NOW)

describe('view-as proxy guard', () => {
  it('ignores ordinary sessions', () => {
    expect(verdict('/en/dashboard/student', { method: 'POST', viewAs: false })).toEqual({ kind: 'none' })
  })

  it('blocks every write, including server actions and API routes', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(verdict('/en/dashboard/student', { method }).kind).toBe('block')
      expect(verdict('/api/chat', { method }).kind).toBe('block')
    }
  })

  it('lets the exit route through', () => {
    expect(verdict('/api/view-as/exit', { method: 'POST' }).kind).toBe('exit-route')
  })

  it('allows dashboard reads and keeps the view inside the dashboard', () => {
    expect(verdict('/en/dashboard/student/courses').kind).toBe('none')
    expect(verdict('/en/checkout')).toEqual({ kind: 'redirect', to: 'dashboard' })
    expect(verdict('/en/auth/update-password')).toEqual({ kind: 'redirect', to: 'dashboard' })
  })

  it('ends an expired view or one taken to another school', () => {
    expect(verdict('/en/dashboard/student', { exp: NOW / 1000 - 1 })).toEqual({ kind: 'redirect', to: 'exit' })
    expect(verdict('/en/dashboard/student', {}, 'tenant-b')).toEqual({ kind: 'redirect', to: 'exit' })
  })
})
