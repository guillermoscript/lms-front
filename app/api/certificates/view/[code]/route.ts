/**
 * Public Certificate HTML View
 * GET /api/certificates/view/[code]
 * No authentication required — renders the certificate HTML by verification code
 */

import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { generateCertificateHTML } from '@/lib/certificate-generator'
import { generateQRCode } from '@/lib/certificates/pdf-generator'
import { certificateLocale, certificateVerifyUrl } from '@/lib/certificates/certificate-i18n'
import { getSchoolBrand } from '@/lib/themes/school-brand'
import { resolveCertificateDesign } from '@/lib/certificates/default-design'

export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ code: string }> }
) {
  try {
    const { code } = await params
    const supabase = createAdminClient()

    const { data: certificate, error } = await supabase
      .from('certificates')
      .select(`
        *,
        profiles!certificates_user_id_fkey(full_name),
        courses(title, thumbnail_url),
        certificate_templates(
          template_name,
          issuer_name,
          design_settings,
          signature_name,
          signature_title,
          signature_image_url,
          logo_url
        )
      `)
      .eq('verification_code', code)
      .single()

    if (error || !certificate) {
      return new NextResponse('Certificate not found', { status: 404 })
    }

    if (certificate.revoked_at) {
      return new NextResponse('This certificate has been revoked', { status: 410 })
    }

    const studentName =
      certificate.profiles?.full_name ||
      certificate.credential_json?.credentialSubject?.name ||
      'Student'
    const courseTitle =
      certificate.courses?.title ||
      certificate.credential_json?.credentialSubject?.achievement?.name ||
      'Course'
    const issuerName =
      certificate.certificate_templates?.issuer_name ||
      certificate.credential_json?.issuer?.name ||
      'LMS Platform'
    const score = certificate.completion_data?.averageExamScore ?? undefined

    const template = certificate.certificate_templates
    const brand = await getSchoolBrand(certificate.tenant_id)
    const locale = certificateLocale(request)
    const html = generateCertificateHTML({
      locale,
      qrDataUrl:
        template?.design_settings?.show_qr_code === false
          ? null
          : await generateQRCode(certificateVerifyUrl(request, certificate.verification_code, locale)),
      certificateNumber: certificate.verification_code,
      studentName,
      courseTitle,
      courseImageUrl: certificate.courses?.thumbnail_url,
      completionDate: new Date(certificate.issued_at),
      score,
      issuerName,
      design: resolveCertificateDesign(template?.design_settings, brand.outputs),
      signatureName: template?.signature_name,
      signatureTitle: template?.signature_title,
      signatureImageUrl: template?.signature_image_url,
      logoUrl: template?.logo_url || template?.design_settings?.logo_url,
    })

    // Increment view count (fire-and-forget)
    supabase
      .from('certificates')
      .update({ view_count: (certificate.view_count || 0) + 1 })
      .eq('certificate_id', certificate.certificate_id)
      .then(() => {})

    return new NextResponse(html, {
      headers: {
        'Content-Type': 'text/html; charset=utf-8',
        // The wording follows the reader's language, so no shared cache.
        'Cache-Control': 'private, no-cache',
      },
    })
  } catch (error) {
    console.error('Public certificate view error:', error)
    return new NextResponse('Internal Server Error', { status: 500 })
  }
}
