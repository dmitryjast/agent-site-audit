import { createAnthropic } from '@ai-sdk/anthropic'
import { createOpenAI } from '@ai-sdk/openai'
import type { LanguageModel } from 'ai'

export type AiProvider = 'anthropic' | 'openai'

// Everything the core needs to reach a model. The caller decides where the values
// come from (environment, a CMS, tests) — the core never reads process.env.
export type AiConfig = {
  provider: AiProvider
  model: string // e.g. 'claude-haiku-5-5'
  apiKey: string
}

export function getModel({ provider, model, apiKey }: AiConfig): LanguageModel {
  switch (provider) {
    case 'anthropic':
      return createAnthropic({ apiKey })(model)
    case 'openai':
      return createOpenAI({ apiKey })(model)
  }
}