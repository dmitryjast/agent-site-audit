import nodemailer from 'nodemailer'

// Minimal SMTP sender for the example. Any email service works: the adapter only needs
// "send this subject, text and HTML to this address".
//
// SMTP_URL: smtps://user:password@smtp.example.com:465 — without it the email is only logged
// (handy in local development).

export type Email = { to: string; subject: string; text: string; html?: string; replyTo?: string }

const from = process.env.SMTP_FROM ?? 'Website audit <no-reply@your-site.example>'

export async function sendEmail(email: Email): Promise<void> {
  const url = process.env.SMTP_URL
  if (!url) {
    console.info(`SMTP not configured — email not sent:\nTo: ${email.to}\nSubject: ${email.subject}\n\n${email.text}`)
    return
  }
  // A send failure throws: the adapter marks the request "failed" and the queue retries it
  await nodemailer.createTransport(url).sendMail({ from, ...email })
}
