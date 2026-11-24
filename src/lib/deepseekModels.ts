import type { CodexModel, DeepSeekStatus } from './devwispClient'

/** Both chat composers consume the applied profile, never a saved draft. */
export function deepSeekModels(status: Pick<DeepSeekStatus, 'model' | 'models' | 'reasoningEffortsByModel'>): CodexModel[] {
  const models = status.models ?? [{ model: status.model, displayName: status.model }]
  return models.map(({ model, displayName }) => ({
    id: model, model, displayName: displayName || model, isDefault: model === status.model,
    supportedReasoningEfforts: (status.reasoningEffortsByModel?.[model] ?? ['default', 'high', 'max'])
      .map((effort) => ({ reasoningEffort: effort, description: effort })),
    defaultReasoningEffort: 'default', inputModalities: ['text', 'image'],
  }))
}
