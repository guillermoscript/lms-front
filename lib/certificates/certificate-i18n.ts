/**
 * Wording, locale and verify link shared by the HTML and PDF certificates.
 * Both render outside next-intl (API routes), so the strings live here.
 */
import type { NextRequest } from 'next/server'
import { locales, type Locale } from '@/i18n'

export const CERTIFICATE_STRINGS = {
  en: {
    dateLocale: 'en-US',
    pageTitle: 'Certificate',
    title: 'Certificate of Completion',
    preamble: 'This is to certify that',
    description: 'has successfully completed all requirements for the course',
    scoreLabel: 'Achievement Score',
    score: (n: number) => `${n}%`,
    officialIssuer: 'Official Issuer',
    dateIssued: 'Date Issued',
    scanToVerify: 'Scan to verify',
    verificationCode: 'Verification code',
    print: 'Print / Save as PDF',
  },
  es: {
    dateLocale: 'es-ES',
    pageTitle: 'Certificado',
    title: 'Certificado de finalización',
    preamble: 'Se certifica que',
    description: 'ha completado satisfactoriamente todos los requisitos del curso',
    scoreLabel: 'Nota obtenida',
    score: (n: number) => `${n}/100`,
    officialIssuer: 'Entidad emisora',
    dateIssued: 'Fecha de emisión',
    scanToVerify: 'Escanea para verificar',
    verificationCode: 'Código de verificación',
    print: 'Imprimir / Guardar como PDF',
  },
} satisfies Record<Locale, unknown>

function asLocale(value: string | null | undefined): Locale | null {
  return (locales as readonly string[]).includes(value ?? '') ? (value as Locale) : null
}

/** `?lang=`, then the page the reader came from, their saved choice, their browser. */
export function certificateLocale(req: NextRequest): Locale {
  let referer: string | undefined
  try {
    referer = new URL(req.headers.get('referer') ?? '').pathname.split('/')[1]
  } catch {
    // no referer
  }
  return (
    asLocale(req.nextUrl.searchParams.get('lang')) ??
    asLocale(referer) ??
    asLocale(req.cookies.get('NEXT_LOCALE')?.value) ??
    asLocale(req.headers.get('accept-language')?.slice(0, 2).toLowerCase()) ??
    'en'
  )
}

/** The verify page on the school's own host, which is what the QR code opens. */
export function certificateVerifyUrl(req: NextRequest, code: string, locale: Locale): string {
  const host = req.headers.get('x-forwarded-host') ?? req.headers.get('host') ?? req.nextUrl.host
  const proto = req.headers.get('x-forwarded-proto') ?? req.nextUrl.protocol.replace(':', '')
  return `${proto}://${host}/${locale}/verify/${encodeURIComponent(code)}`
}
