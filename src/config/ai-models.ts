import type OpenAI from "openai";

type ChatParams = OpenAI.Chat.Completions.ChatCompletionCreateParamsNonStreaming;

// Every OpenAI model the backend calls, in one place. Each one can be replaced on
// Railway with the env var named next to it, without a code change or redeploy of code.
// Defaults follow OpenAI's recommended replacements (developers.openai.com/api/docs/deprecations).
const pick = (name: string, fallback: string) => process.env[name]?.trim() || fallback;

export const AI_MODELS = {
  /** Lio, project planner, file and image analysis, task generation, summaries. Was gpt-4o. */
  get main() { return pick("OPENAI_MODEL_MAIN", "gpt-6-luna"); },
  /** Short, high-volume text such as client report blurbs. Was gpt-4o-mini. */
  get fast() { return pick("OPENAI_MODEL_FAST", "gpt-6-luna"); },
  /** Calendar time slots and event description polish. Was gpt-3.5-turbo. */
  get light() { return pick("OPENAI_MODEL_LIGHT", "gpt-5.6-terra"); },
  /** Calendar event suggestions, tags and categories. Was gpt-5. */
  get reasoning() { return pick("OPENAI_MODEL_REASONING", "gpt-6.2-sol"); },
  /** Image generation in AI Assist. Was gpt-image-1. */
  get image() { return pick("OPENAI_MODEL_IMAGE", "gpt-image-2.5-flare"); },
  /** Lio voice notes. Was gpt-4o-mini-transcribe. */
  get transcribe() { return pick("OPENAI_MODEL_TRANSCRIBE", "gpt-transcribe"); },
};

// Sol and Astra models always reason: they reject reasoning_effort "none" and sampling settings.
const alwaysReasons = (model: string) => /-(sol|astra)(\b|-)/.test(model);
// Luna and Terra accept "none", which keeps temperature and Chat Completions tool calls working.
const canDisableReasoning = (model: string) => /^gpt-(6|5\.6)/.test(model) && !alwaysReasons(model);
// Reasoning tokens count against max_completion_tokens, so reasoning models get extra room.
const REASONING_HEADROOM = 2000;

/** Adapts Chat Completions params written for gpt-4o to the model they are sent to. */
export function adaptChatParams<T extends ChatParams>(params: T): T {
  const model = String(params.model);
  const { max_tokens, ...rest } = params;
  const out: ChatParams = { ...rest };
  const limit = out.max_completion_tokens ?? max_tokens ?? undefined;
  if (limit != null) out.max_completion_tokens = limit;

  if (alwaysReasons(model)) {
    out.reasoning_effort = out.reasoning_effort ?? "low";
    delete out.temperature;
    delete out.top_p;
    if (limit != null) out.max_completion_tokens = limit + REASONING_HEADROOM;
  } else if (canDisableReasoning(model)) {
    out.reasoning_effort = out.reasoning_effort ?? "none";
  }
  return out as T;
}
