import type { LanguageModelUsage } from 'ai'
import type { AiProvider } from './model'

// Models the agent is tested with, with their provider and list prices (USD per 1M tokens).
// Used to pick a model by id and to estimate the cost of each audit.
// Adding a model: add a line here (any model the AI SDK provider supports will work;
// run the evals before switching a production setup to it).
export const AI_MODELS = [
  {
    id: 'claude-haiku-5-5',
    label: 'Claude Haiku 5.5 — fast and cheap',
    provider: 'anthropic',
    inputPerMTok: 0.1,
    outputPerMTok: 0.5,
  },
  {
    id: 'claude-sonnet-5-5',
    label: 'Claude Sonnet 5.5 — smarter, about 20× the price',
    provider: 'anthropic',
    inputPerMTok: 2,
    outputPerMTok: 10,
  },
] as const satisfies readonly AiModel[]

export type AiModel = {
  id: string
  label: string
  provider: AiProvider
  inputPerMTok: number
  outputPerMTok: number
}

export type AiModelId = (typeof AI_MODELS)[number]['id']

export const DEFAULT_MODEL: AiModelId = 'claude-haiku-5-5'

export function findModel(id: string): AiModel {
  const model = AI_MODELS.find((candidate) => candidate.id === id)
  if (!model) throw new Error(`Unknown AI model: ${id}`)
  return model
}

// Cost of one call in USD. Reasoning tokens are part of outputTokens and billed as output.
// Approximate: ignores prompt-cache discounts and Haiku's higher rate above 100K input
// tokens per request (an audit sends ~8–25K).
export function estimateCostUsd(usage: LanguageModelUsage, modelId: string): number {
  const model = findModel(modelId)
  const input = usage.inputTokens ?? 0
  const output = usage.outputTokens ?? 0
  return (input * model.inputPerMTok + output * model.outputPerMTok) / 1_000_000
}
