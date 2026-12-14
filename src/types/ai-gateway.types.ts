export interface AIChatParams {
  feature: string
  model?: string // label only; the model comes from AI_MODELS.main
  messages: { role: "system" | "user" | "assistant"; content: string }[]
  orgId: string
  userId: string
  endpoint?: string
  metadata?: Record<string, any>
}

export interface AIChatResult {
  content: string
  promptTokens: number
  completionTokens: number
  totalTokens: number
  provider: string
  model: string
}
