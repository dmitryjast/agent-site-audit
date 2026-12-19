import type { AuditLocale } from '../analysis/prompt'
import type { AuditReport, AuditStatus } from '../analysis/schema'
import { normalizeSiteUrl } from '../page/siteUrl'

// The report as an email (HTML + plain text). The same HTML can be shown in an admin
// preview, so the site owner sees exactly what the client got.
//
// Branding (name, colour, contact, links) comes from the caller: the agent itself has none.
//
// Email-safe markup: tables, inline styles, no external CSS, images or scripts.
// SECURITY: every text in the report comes from a model that read a third-party page,
// so all of it is escaped. The model never controls markup or links.

const DEFAULT_ACCENT = '#2436d8'
const INK = '#111111'
const MUTED = '#5c5c5c'
const LINE = '#e4e4e4'

const STATUS_STYLE: Record<AuditStatus, { dot: string; color: string }> = {
  good: { dot: '🟢', color: '#15803d' },
  needs_work: { dot: '🟡', color: '#a16207' },
  poor: { dot: '🔴', color: '#b91c1c' },
  unknown: { dot: '⚪', color: MUTED },
}

const SECTION_ORDER = ['positioning', 'seo', 'mobile', 'speed', 'conversion'] as const

const TEXT = {
  en: {
    subject: (host: string) => `Your website audit: ${host}`,
    title: 'Website audit',
    summary: 'Summary',
    strengths: 'What already works',
    priorities: 'Top priorities',
    details: 'Details by area',
    noFindings: 'No problems found in this area.',
    evidence: 'What we saw',
    fix: 'What to do',
    sections: {
      positioning: 'Positioning',
      seo: 'SEO basics',
      mobile: 'Mobile',
      speed: 'Speed',
      conversion: 'Conversion and trust',
    },
    status: { good: 'Good', needs_work: 'Needs work', poor: 'Poor', unknown: 'Not enough data' },
    impact: { high: 'High impact', medium: 'Medium impact', low: 'Low impact' },
    disclaimer:
      'This report was generated automatically by an AI system from public data of the website (the homepage, up to two inner pages and technical checks). It may contain mistakes, is provided free of charge for information only and is not professional advice. Check before acting on it.',
    terms: 'Terms of service',
    // Call to action: the title depends on how the site did
    ctaTitleProblems: 'Need a hand with this?',
    ctaTitleGood: 'Want to take it further?',
    ctaText: (brand: string) =>
      `You don't have to fix it all yourself. ${brand}'s specialists can take care of everything in this report, from quick fixes to a full rebuild.`,
    ctaContact: (email: string) => `Write to us at ${email}, we usually answer within 24 hours.`,
    ctaNoEmail: 'Tell us about your project, we usually answer within 24 hours.',
    ctaButton: 'Start a project',
  },
  es: {
    subject: (host: string) => `Auditoría de su sitio web: ${host}`,
    title: 'Auditoría del sitio web',
    summary: 'Resumen',
    strengths: 'Lo que ya funciona',
    priorities: 'Prioridades',
    details: 'Detalle por áreas',
    noFindings: 'No se han encontrado problemas en esta área.',
    evidence: 'Lo que vimos',
    fix: 'Qué hacer',
    sections: {
      positioning: 'Posicionamiento',
      seo: 'SEO básico',
      mobile: 'Móvil',
      speed: 'Velocidad',
      conversion: 'Conversión y confianza',
    },
    status: { good: 'Bien', needs_work: 'Mejorable', poor: 'Deficiente', unknown: 'Sin datos suficientes' },
    impact: { high: 'Impacto alto', medium: 'Impacto medio', low: 'Impacto bajo' },
    disclaimer:
      'Este informe se ha generado automáticamente mediante un sistema de IA a partir de datos públicos del sitio web (la página de inicio, hasta dos páginas interiores y comprobaciones técnicas). Puede contener errores, se ofrece de forma gratuita solo con fines informativos y no constituye asesoramiento profesional. Compruébelo antes de actuar.',
    terms: 'Términos del servicio',
    ctaTitleProblems: '¿Necesita ayuda con esto?',
    ctaTitleGood: '¿Quiere ir más allá?',
    ctaText: (brand: string) =>
      `No tiene que resolverlo todo usted solo. Los especialistas de ${brand} pueden encargarse de todo lo que aparece en este informe, desde correcciones rápidas hasta un sitio nuevo.`,
    ctaContact: (email: string) =>
      `Escríbanos a ${email}, solemos contestar en menos de 24 horas.`,
    ctaNoEmail: 'Cuéntenos su proyecto, solemos contestar en menos de 24 horas.',
    ctaButton: 'Empezar un proyecto',
  },
} as const

export type RenderedReport = { subject: string; html: string; text: string }

// Who sends the report. Everything except the name is optional.
export type ReportBrand = {
  name: string // shown in the header and in the call to action
  accentColor?: string // headings, links and the button, e.g. '#2436d8'
  contactEmail?: string // shown in the call to action as a mailto link
  ctaUrl?: string // the "Start a project" button; tip: add UTM tags to count projects from reports
  termsUrl?: string // linked from the AI disclaimer at the bottom
}

export type RenderOptions = {
  url: string // the audited site
  locale: AuditLocale
  brand: ReportBrand
}

export function renderAuditReport(report: AuditReport, { url, locale, brand }: RenderOptions): RenderedReport {
  const t = TEXT[locale]
  const host = hostOf(url)
  const accent = esc(brand.accentColor ?? DEFAULT_ACCENT)
  const { contactEmail, ctaUrl, termsUrl } = brand
  const allGood = SECTION_ORDER.every((key) => report.sections[key].status === 'good')
  const ctaTitle = allGood ? t.ctaTitleGood : t.ctaTitleProblems
  const ctaContactText = contactEmail ? t.ctaContact(contactEmail) : t.ctaNoEmail
  const ctaContactHtml = contactEmail
    ? esc(t.ctaContact(contactEmail)).replace(
        esc(contactEmail),
        `<a href="mailto:${esc(contactEmail)}" style="color:${accent};font-weight:bold">${esc(contactEmail)}</a>`,
      )
    : t.ctaNoEmail

  const overview = SECTION_ORDER.map((key) => {
    const status = report.sections[key].status
    return `<tr>
      <td style="padding:6px 0;border-bottom:1px solid ${LINE};font-size:15px;color:${INK}">${STATUS_STYLE[status].dot}&nbsp; ${t.sections[key]}</td>
      <td style="padding:6px 0;border-bottom:1px solid ${LINE};font-size:14px;color:${STATUS_STYLE[status].color};text-align:right">${t.status[status]}</td>
    </tr>`
  }).join('')

  const sections = SECTION_ORDER.map((key) => {
    const section = report.sections[key]
    const findings = section.findings.length
      ? section.findings
          .map(
            (finding) => `<div style="margin:14px 0 0;padding:12px 14px;border-left:3px solid ${accent};background:#f6f7fb">
              <div style="font-size:15px;font-weight:bold;color:${INK}">${esc(finding.title)}</div>
              <div style="font-size:12px;color:${MUTED};margin:2px 0 8px">${t.impact[finding.impact]}</div>
              <div style="font-size:14px;color:${INK};margin:0 0 6px"><b>${t.evidence}:</b> ${esc(finding.evidence)}</div>
              <div style="font-size:14px;color:${INK}"><b>${t.fix}:</b> ${esc(finding.fix)}</div>
            </div>`,
          )
          .join('')
      : `<p style="font-size:14px;color:${MUTED};margin:10px 0 0">${t.noFindings}</p>`

    return `<div style="margin:28px 0 0">
      <h3 style="font-size:18px;color:${INK};margin:0">${STATUS_STYLE[section.status].dot}&nbsp; ${t.sections[key]}
        <span style="font-size:13px;font-weight:normal;color:${STATUS_STYLE[section.status].color}">· ${t.status[section.status]}</span></h3>
      <p style="font-size:14px;color:${INK};margin:8px 0 0;line-height:1.5">${esc(section.summary)}</p>
      ${findings}
    </div>`
  }).join('')

  const list = (items: string[], ordered: boolean) => {
    const tag = ordered ? 'ol' : 'ul'
    return `<${tag} style="margin:8px 0 0;padding-left:22px">${items
      .map((item) => `<li style="font-size:15px;color:${INK};margin:0 0 6px;line-height:1.5">${esc(item)}</li>`)
      .join('')}</${tag}>`
  }

  const html = `<!doctype html>
<html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(t.subject(host))}</title></head>
<body style="margin:0;padding:0;background:#ffffff">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:640px;font-family:Arial,Helvetica,sans-serif"><tr><td>
  <div style="font-size:13px;letter-spacing:.08em;text-transform:uppercase;color:${accent};font-weight:bold">${esc(brand.name)} · ${t.title}</div>
  <h1 style="font-size:26px;color:${INK};margin:6px 0 0;word-break:break-all">${esc(host)}</h1>

  <h2 style="font-size:17px;color:${INK};margin:24px 0 0">${t.summary}</h2>
  <p style="font-size:15px;color:${INK};margin:8px 0 0;line-height:1.55">${esc(report.summary)}</p>

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:18px 0 0">${overview}</table>

  ${report.topPriorities.length ? `<h2 style="font-size:17px;color:${INK};margin:26px 0 0">${t.priorities}</h2>${list(report.topPriorities, true)}` : ''}
  ${report.strengths.length ? `<h2 style="font-size:17px;color:${INK};margin:22px 0 0">${t.strengths}</h2>${list(report.strengths, false)}` : ''}

  <h2 style="font-size:17px;color:${INK};margin:30px 0 0;padding-top:18px;border-top:2px solid ${INK}">${t.details}</h2>
  ${sections}

  <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin:32px 0 0;background:#f3f4fd;border-radius:10px"><tr><td style="padding:22px 22px 24px">
    <div style="font-size:18px;font-weight:bold;color:${INK}">${ctaTitle}</div>
    <p style="font-size:15px;color:${INK};margin:8px 0 0;line-height:1.55">${esc(t.ctaText(brand.name))}</p>
    <p style="font-size:15px;color:${INK};margin:8px 0 ${ctaUrl ? '18px' : '0'};line-height:1.55">${ctaContactHtml}</p>
    ${ctaUrl ? `<a href="${esc(ctaUrl)}" style="display:inline-block;background:${accent};color:#ffffff;font-size:15px;font-weight:bold;text-decoration:none;padding:12px 22px;border-radius:8px">${t.ctaButton} →</a>` : ''}
  </td></tr></table>
  <p style="font-size:12px;color:${MUTED};margin:16px 0 0;line-height:1.5;border-top:1px solid ${LINE};padding-top:12px">${t.disclaimer}${termsUrl ? `
    <a href="${esc(termsUrl)}" style="color:${MUTED}">${t.terms}</a>.` : ''}</p>
</td></tr></table>
</td></tr></table>
</body></html>`

  const cta = [ctaTitle, t.ctaText(brand.name), ctaContactText, ...(ctaUrl ? [`${t.ctaButton}: ${ctaUrl}`] : [])]
  return { subject: t.subject(host), html, text: renderText(report, t, host, termsUrl, cta) }
}

// Plain-text part of the email: some clients show only it, and spam filters like having it
function renderText(
  report: AuditReport,
  t: (typeof TEXT)[AuditLocale],
  host: string,
  termsUrl: string | undefined,
  cta: string[],
): string {
  const lines = [`${t.title}: ${host}`, '', report.summary, '']
  for (const key of SECTION_ORDER) {
    lines.push(`${STATUS_STYLE[report.sections[key].status].dot} ${t.sections[key]}: ${t.status[report.sections[key].status]}`)
  }
  if (report.topPriorities.length) {
    lines.push('', `${t.priorities}:`, ...report.topPriorities.map((item, i) => `${i + 1}. ${item}`))
  }
  if (report.strengths.length) lines.push('', `${t.strengths}:`, ...report.strengths.map((item) => `- ${item}`))
  lines.push('', t.details.toUpperCase())
  for (const key of SECTION_ORDER) {
    const section = report.sections[key]
    lines.push('', `${t.sections[key]} — ${t.status[section.status]}`, section.summary)
    for (const finding of section.findings) {
      lines.push(
        '',
        `* ${finding.title} (${t.impact[finding.impact]})`,
        `  ${t.evidence}: ${finding.evidence}`,
        `  ${t.fix}: ${finding.fix}`,
      )
    }
  }
  lines.push('', ...cta, '', termsUrl ? `${t.disclaimer} ${t.terms}: ${termsUrl}` : t.disclaimer)
  return lines.join('\n')
}

function hostOf(url: string): string {
  try {
    return new URL(normalizeSiteUrl(url)).hostname.replace(/^www\./, '')
  } catch {
    return url
  }
}

function esc(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}
