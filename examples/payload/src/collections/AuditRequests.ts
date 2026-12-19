import type { CollectionConfig } from 'payload'

// Audit requests from the site's form, and the AI report for each of them.
// Created only by the server action (Local API skips access control).
// The queue (../audit/runAuditQueue.ts) picks up rows with status "new", writes the report
// into the same row and emails it to the client. Rows older than 12 months are deleted.
//
// After adding this collection: `payload migrate:create` (production) and
// `payload generate:types` (the AuditRequest type used by the adapter).

// Filled by the pipeline, not by hand
const readOnly = { readOnly: true }

export const AuditRequests: CollectionConfig = {
  slug: 'audit-requests',
  admin: {
    group: 'Leads',
    useAsTitle: 'url',
    defaultColumns: ['url', 'email', 'locale', 'status', 'costUsd', 'createdAt'],
    description: 'Audit requests from the site form, with the AI report sent to the client.',
  },
  access: {
    create: () => false,
    read: ({ req: { user } }) => Boolean(user),
    update: ({ req: { user } }) => Boolean(user),
    delete: ({ req: { user } }) => Boolean(user),
  },
  fields: [
    { name: 'url', type: 'text', required: true },
    { name: 'email', type: 'email', required: true, index: true }, // per-email daily limit
    {
      // Abuse limit per visitor without storing the IP itself: an HMAC of the IP with
      // PAYLOAD_SECRET (see ../app/audit/actions.ts). Equal hashes = same IP; the address cannot be read back.
      name: 'ipHash',
      type: 'text',
      index: true,
      admin: { hidden: true },
    },
    {
      name: 'locale',
      type: 'select',
      required: true,
      options: [
        { label: 'English', value: 'en' },
        { label: 'Español', value: 'es' },
      ],
    },

    // --- sidebar: state of the request ---
    {
      name: 'status',
      type: 'select',
      required: true,
      defaultValue: 'new',
      index: true, // the queue looks rows up by status
      options: [
        { label: 'New', value: 'new' },
        { label: 'Processing', value: 'processing' },
        { label: 'Report sent', value: 'sent' },
        { label: 'Failed', value: 'failed' },
      ],
      admin: {
        position: 'sidebar',
        description: 'Set back to "New" to run the audit again.',
      },
    },
    {
      name: 'error',
      type: 'textarea',
      admin: { position: 'sidebar', ...readOnly, condition: (data) => Boolean(data?.error) },
    },
    {
      name: 'attempts',
      type: 'number',
      defaultValue: 0,
      admin: { position: 'sidebar', ...readOnly },
    },
    { name: 'processedAt', label: 'Report written', type: 'date', admin: { position: 'sidebar', ...readOnly, date: { pickerAppearance: 'dayAndTime' } } },
    { name: 'sentAt', label: 'Report sent', type: 'date', admin: { position: 'sidebar', ...readOnly, date: { pickerAppearance: 'dayAndTime' } } },
    {
      type: 'collapsible',
      label: 'AI usage',
      admin: { position: 'sidebar', initCollapsed: true },
      fields: [
        { name: 'costUsd', label: 'Cost, USD', type: 'number', admin: readOnly },
        { name: 'model', type: 'text', admin: readOnly },
        { name: 'inputTokens', type: 'number', admin: readOnly },
        { name: 'outputTokens', type: 'number', admin: readOnly },
        { name: 'reasoningTokens', type: 'number', admin: readOnly },
        { name: 'steps', type: 'number', admin: readOnly },
        { name: 'durationMs', label: 'Duration, ms', type: 'number', admin: readOnly },
      ],
    },

    // --- main area: the report ---
    {
      type: 'tabs',
      tabs: [
        {
          label: 'Report',
          description: 'Exactly what the client received by email.',
          fields: [
            {
              // Optional custom field: renders renderAuditReport(report, …).html in a
              // sandboxed <iframe srcDoc>. Remove this field if you do not need the preview.
              name: 'reportPreview',
              type: 'ui',
              admin: { components: { Field: '/components/admin/AuditReportPreview#AuditReportPreview' } },
            },
          ],
        },
        {
          label: 'Report data',
          fields: [
            {
              name: 'report',
              type: 'json',
              admin: { ...readOnly, description: 'The report after clean-up (lists trimmed, statuses made consistent).' },
            },
          ],
        },
        {
          label: 'Debug',
          description: 'What the model saw and returned. Used to investigate mistakes and for evals.',
          fields: [
            { name: 'rawReport', label: 'Raw model answer', type: 'json', admin: readOnly },
            { name: 'toolCalls', label: 'Checks the model ran', type: 'json', admin: readOnly },
            { name: 'page', label: 'Homepage facts', type: 'json', admin: readOnly },
          ],
        },
      ],
    },
  ],
}
