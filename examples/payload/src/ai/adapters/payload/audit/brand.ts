import type { ReportBrand } from 'agent-site-audit/report'

// The sender of the report. Shared by the server (emails) and the admin preview (browser),
// so it reads only NEXT_PUBLIC_ variables: Next inlines them into the client bundle.
// None of them is secret: all of it is printed in every report email.
export const reportBrand: ReportBrand = {
  name: process.env.NEXT_PUBLIC_AUDIT_BRAND_NAME ?? 'Your Studio',
  accentColor: process.env.NEXT_PUBLIC_AUDIT_BRAND_COLOR, // e.g. #2436d8
  contactEmail: process.env.NEXT_PUBLIC_AUDIT_CONTACT_EMAIL, // shown in the report, also the Reply-To
}

const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ?? 'https://your-site.example'

// Links in the report. UTM tags show in analytics how many projects come from reports.
export const reportLinks = {
  ctaUrl: `${siteUrl}/?utm_source=audit&utm_medium=email#contact`,
  termsUrl: `${siteUrl}/terms`,
}
