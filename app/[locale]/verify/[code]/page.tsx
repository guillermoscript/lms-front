import { withSlug } from '@/lib/slug'
import { createAdminClient } from '@/lib/supabase/admin'
import { getTranslations, getLocale } from 'next-intl/server'
import { Button } from '@/components/ui/button'
import {
    IconShieldCheck,
    IconShieldX,
    IconDownload,
    IconExternalLink,
    IconCheck,
    IconX,
} from '@tabler/icons-react'
import Link from 'next/link'
import type { Metadata } from 'next'
import { getSeoContext, ogImageUrl } from '@/lib/seo'
import { resolveCertificateDesign } from '@/lib/certificates/default-design'
import { getSchoolBrand } from '@/lib/themes/school-brand'

interface PageProps {
    params: Promise<{ code: string; locale: string }>
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
    const { code, locale } = await params
    const supabase = createAdminClient()
    const t = await getTranslations({ locale, namespace: 'seo' })

    const { data: certificate } = await supabase
        .from('certificates')
        .select(`
      issued_at,
      revoked_at,
      credential_json,
      profiles!certificates_user_id_fkey(full_name),
      courses(title),
      certificate_templates(issuer_name)
    `)
        .eq('verification_code', code)
        .single()

    if (!certificate || certificate.revoked_at) {
        return { title: t('verify.notFoundTitle'), robots: { index: false, follow: false } }
    }

    const { siteName } = await getSeoContext()
    const credentialJson = certificate.credential_json as
        | { credentialSubject?: { achievement?: { name?: string } } }
        | null
    const student =
        (certificate.profiles as { full_name?: string } | null)?.full_name || 'Student'
    const course =
        (certificate.courses as { title?: string } | null)?.title ||
        credentialJson?.credentialSubject?.achievement?.name ||
        'Course'
    const issuer =
        (certificate.certificate_templates as { issuer_name?: string } | null)?.issuer_name ||
        siteName

    const title = t('verify.title', { student, course })
    const description = t('verify.description', { student, course, issuer })
    const image = ogImageUrl({
        type: 'certificate',
        student,
        course,
        issuer,
        site: siteName,
        eyebrow: t('verify.eyebrow'),
        verifiedLabel: t('verify.verifiedLabel'),
    })

    return {
        title,
        description,
        alternates: {
            canonical: `/${locale}/verify/${code}`,
            languages: { en: `/en/verify/${code}`, es: `/es/verify/${code}` },
        },
        openGraph: {
            title,
            description,
            type: 'profile',
            images: [{ url: image, width: 1200, height: 630 }],
        },
        twitter: {
            card: 'summary_large_image',
            title,
            description,
            images: [image],
        },
    }
}

export default async function VerificationPage({ params }: PageProps) {
    const { code } = await params
    const supabase = createAdminClient()
    const t = await getTranslations('verification')
    const locale = await getLocale()

    const dateLocale = locale === 'es' ? 'es-ES' : 'en-US'

    const { data: certificate, error } = await supabase
        .from('certificates')
        .select(`
      *,
      profiles!certificates_user_id_fkey(full_name, avatar_url),
      courses(course_id, title),
      certificate_templates(*)
    `)
        .eq('verification_code', code)
        .single()

    if (error || !certificate) {
        return (
            <div className="min-h-screen bg-background flex items-center justify-center p-4">
                <div className="max-w-sm w-full text-center">
                    <div className="inline-flex items-center justify-center w-16 h-16 rounded-full bg-destructive/10 mb-6">
                        <IconShieldX size={32} className="text-destructive" />
                    </div>
                    <h1 className="text-2xl font-semibold text-foreground mb-3">
                        {t('notFound.title')}
                    </h1>
                    <p className="text-sm text-muted-foreground mb-8 leading-relaxed">
                        {t('notFound.description')}
                    </p>
                    <Link href="/">
                        <Button variant="outline">
                            {t('notFound.returnHome')}
                        </Button>
                    </Link>
                </div>
            </div>
        )
    }

    const isRevoked = !!certificate.revoked_at
    const brand = await getSchoolBrand(certificate.tenant_id)
    const design = resolveCertificateDesign(certificate.certificate_templates?.design_settings, brand.outputs)
    const primaryColor = design.primary
    // The filled avatar badge below needs a fill+ink pair guaranteed to read —
    // `design.primary` alone (D3: decorative only) isn't. A custom template's
    // own colour keeps the white ink it always rendered with.
    const badgeBg = design.schoolBranded ? brand.outputs.button : design.primary
    const badgeInk = design.schoolBranded ? brand.outputs.buttonInk : '#FFFFFF'

    const courseTitle =
        certificate.courses?.title ||
        (certificate.credential_json as { credentialSubject?: { achievement?: { name?: string } } } | null)?.credentialSubject?.achievement?.name ||
        'Course'
    const courseStillExists = !!certificate.courses?.course_id

    const studentName = certificate.profiles?.full_name || 'Student'
    const issuerName = certificate.certificate_templates?.issuer_name || 'LMS Platform'
    const issuedDate = new Date(certificate.issued_at).toLocaleDateString(dateLocale, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    })
    const expiresAt = certificate.expires_at
        ? new Date(certificate.expires_at).toLocaleDateString(dateLocale, {
            year: 'numeric',
            month: 'long',
            day: 'numeric',
        })
        : null

    const score = certificate.completion_data?.averageExamScore ?? null
    const logoUrl = certificate.certificate_templates?.logo_url || certificate.certificate_templates?.design_settings?.logo_url || null
    const sigName = certificate.certificate_templates?.signature_name || null
    const sigTitle = certificate.certificate_templates?.signature_title || null

    return (
        <div className="min-h-screen bg-background">
            {/* Ambient background texture — the certificate template's own colour (content) */}
            <div
                className="fixed inset-0 opacity-[0.015] dark:opacity-[0.03] pointer-events-none"
                style={{
                    backgroundImage: `radial-gradient(${primaryColor} 0.5px, transparent 0.5px)`,
                    backgroundSize: '24px 24px',
                }}
            />

            <div className="relative max-w-2xl mx-auto px-4 py-12 sm:py-20">
                {/* Header — verification status */}
                <header className="text-center mb-12">
                    {isRevoked ? (
                        <div className="inline-flex items-center gap-2.5 px-5 py-2.5 rounded-full bg-destructive/10 border border-destructive/30 mb-6">
                            <IconShieldX size={18} className="text-destructive" />
                            <span className="text-sm font-medium text-destructive tracking-wide">
                                {t('certificateRevoked')}
                            </span>
                        </div>
                    ) : (
                        <div className="inline-flex items-center gap-2.5 px-5 py-2.5 rounded-full bg-success/10 border border-success/30 mb-6">
                            <IconShieldCheck size={18} className="text-success" />
                            <span className="text-sm font-medium text-success tracking-wide">
                                {t('verifiedCredential')}
                            </span>
                        </div>
                    )}

                    <h1
                        className={`text-4xl sm:text-5xl font-semibold tracking-tight leading-[1.1] mb-3${isRevoked ? '' : ' text-brand-text'}`}
                    >
                        {studentName}
                    </h1>

                    <p className="text-lg text-muted-foreground">
                        {t('completed')} <span className="font-medium text-foreground">{courseTitle}</span>
                    </p>
                </header>

                {/* Main credential card */}
                <div className="relative bg-card border border-border rounded-xl overflow-hidden shadow-xl">

                    {/* Top accent — thin gradient line */}
                    <div
                        className="h-[3px] w-full"
                        style={{
                            background: `linear-gradient(90deg, transparent 0%, ${primaryColor} 20%, ${primaryColor} 80%, transparent 100%)`,
                        }}
                    />

                    <div className="p-8 sm:p-10">
                        {/* Issuer info */}
                        <div className="flex items-center gap-4 mb-10">
                            {logoUrl ? (
                                <img
                                    src={logoUrl}
                                    alt={issuerName}
                                    className="h-11 w-11 rounded-lg object-contain"
                                />
                            ) : (
                                <div
                                    /* The certificate design's own fill+ink (content), not a theme surface */
                                    className="h-11 w-11 rounded-lg flex items-center justify-center font-semibold text-sm"
                                    style={{ backgroundColor: badgeBg, color: badgeInk }}
                                >
                                    {issuerName.substring(0, 2).toUpperCase()}
                                </div>
                            )}
                            <div>
                                <p className="font-medium text-foreground">{issuerName}</p>
                                <p className="text-sm text-muted-foreground">{t('issuingOrganization')}</p>
                            </div>
                        </div>

                        {/* Verification details */}
                        <div className="space-y-6">
                            <VerifyRow label={t('credential')} value={t('certificateOfCompletion')} />
                            <VerifyRow label={t('issued')} value={issuedDate} />
                            {expiresAt && <VerifyRow label={t('expires')} value={expiresAt} />}
                            {score != null && (
                                <VerifyRow label={t('score')} value={`${Math.round(score)}%`} />
                            )}
                            {sigName && (
                                <VerifyRow
                                    label={t('signedBy')}
                                    value={sigTitle ? `${sigName}, ${sigTitle}` : sigName}
                                />
                            )}

                            {/* Verification code — monospaced, with visual emphasis */}
                            <div className="pt-6 border-t border-border">
                                <div className="flex items-start justify-between gap-4">
                                    <div>
                                        <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-1.5">
                                            {t('verificationId')}
                                        </p>
                                        <p className="font-mono text-sm text-foreground tracking-wider">
                                            {certificate.verification_code}
                                        </p>
                                    </div>
                                    <div className="mt-4">
                                        {isRevoked ? (
                                            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-destructive/10">
                                                <IconX size={14} className="text-destructive" />
                                                <span className="text-xs font-medium text-destructive">{t('revoked')}</span>
                                            </div>
                                        ) : (
                                            <div className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-success/10">
                                                <IconCheck size={14} className="text-success" />
                                                <span className="text-xs font-medium text-success">{t('valid')}</span>
                                            </div>
                                        )}
                                    </div>
                                </div>
                            </div>
                        </div>
                    </div>
                </div>

                {/* Actions */}
                <div className="mt-6 flex flex-col sm:flex-row gap-3">
                    <a
                        href={certificate.pdf_url || `/api/certificates/view/${certificate.verification_code}?lang=${locale}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex-1"
                    >
                        <Button className="w-full h-11 font-medium gap-2">
                            <IconDownload size={16} />
                            {certificate.pdf_url ? t('downloadPdf') : t('viewCertificate')}
                        </Button>
                    </a>
                    {courseStillExists && (
                        <Link
                            href={`/dashboard/student/courses/${withSlug(certificate.courses!.course_id, certificate.courses!.title)}`}
                            className="flex-1"
                        >
                            <Button variant="outline" className="w-full h-11 font-medium gap-2">
                                <IconExternalLink size={16} />
                                {t('viewCourse')}
                            </Button>
                        </Link>
                    )}
                </div>

                {/* Footer */}
                <footer className="mt-16 text-center">
                    <p className="text-xs text-muted-foreground">
                        {t('footerText', { date: issuedDate })}
                    </p>
                </footer>
            </div>
        </div>
    )
}

function VerifyRow({ label, value }: { label: string; value: string }) {
    return (
        <div className="flex items-baseline justify-between gap-4">
            <span className="text-sm text-muted-foreground shrink-0">{label}</span>
            <span className="text-sm font-medium text-foreground text-right">{value}</span>
        </div>
    )
}
