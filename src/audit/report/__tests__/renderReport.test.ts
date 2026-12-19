import { describe, expect, it } from 'vitest'
import { renderAuditReport } from '../renderReport'
import { report, section } from '../../__tests__/fixtures'

const brand = { name: 'Northwind Studio' }

describe('renderAuditReport', () => {
  it('escapes every text written by the model: it read a third-party page', () => {
    const attack = '<script>alert(1)</script><a href="https://evil.example">click</a>'
    const { html } = renderAuditReport(
      report({
        summary: attack,
        sections: {
          ...report().sections,
          seo: section({
            status: 'poor',
            findings: [{ title: attack, evidence: attack, fix: attack, impact: 'high' }],
          }),
        },
      }),
      { url: 'https://bakery.example', locale: 'en', brand },
    )
    expect(html).not.toContain('<script>')
    expect(html).not.toContain('href="https://evil.example"')
    expect(html).toContain('&lt;script&gt;')
  })

  it('uses the brand in the header and the call to action, never a built-in name', () => {
    const { html, text } = renderAuditReport(report(), { url: 'https://bakery.example', locale: 'en', brand })
    expect(html).toContain('Northwind Studio · Website audit')
    expect(text).toContain("Northwind Studio's specialists")
  })

  it('adds the button, the contact and the terms link only when given', () => {
    const bare = renderAuditReport(report(), { url: 'https://bakery.example', locale: 'en', brand })
    expect(bare.html).not.toContain('Start a project')
    expect(bare.html).not.toContain('mailto:')
    expect(bare.html).not.toContain('Terms of service')

    const full = renderAuditReport(report(), {
      url: 'https://bakery.example',
      locale: 'en',
      brand: {
        ...brand,
        contactEmail: 'hello@northwind.example',
        ctaUrl: 'https://northwind.example/?utm_source=audit#contact',
        termsUrl: 'https://northwind.example/terms',
        accentColor: '#0a7',
      },
    })
    expect(full.html).toContain('href="mailto:hello@northwind.example"')
    expect(full.html).toContain('href="https://northwind.example/?utm_source=audit#contact"')
    expect(full.html).toContain('href="https://northwind.example/terms"')
    expect(full.html).toContain('#0a7')
    expect(full.text).toContain('Start a project: https://northwind.example/?utm_source=audit#contact')
  })

  it('picks the call-to-action title by the result', () => {
    const good = renderAuditReport(report(), { url: 'bakery.example', locale: 'en', brand })
    expect(good.html).toContain('Want to take it further?')
    const weak = renderAuditReport(
      report({ sections: { ...report().sections, speed: section({ status: 'needs_work' }) } }),
      { url: 'bakery.example', locale: 'en', brand },
    )
    expect(weak.html).toContain('Need a hand with this?')
  })

  it('writes Spanish with the host of a bare domain in the subject', () => {
    const { subject, html } = renderAuditReport(report(), { url: 'www.panaderia.example', locale: 'es', brand })
    expect(subject).toBe('Auditoría de su sitio web: panaderia.example')
    expect(html).toContain('<html lang="es">')
    expect(html).toContain('Los especialistas de Northwind Studio')
  })
})
