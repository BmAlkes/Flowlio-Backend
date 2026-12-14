const { test } = require("node:test");
const assert = require("node:assert/strict");

const { AI_MODELS, adaptChatParams } = require("../src/config/ai-models");

const messages = [{ role: "user", content: "Olá" }];

test("defaults use OpenAI's recommended replacements and no shut-down model", () => {
  const retired = ["gpt-3.5-turbo", "gpt-5", "gpt-4o", "gpt-4o-mini", "gpt-image-1", "gpt-4o-mini-transcribe"];
  // Spreading evaluates every getter.
  for (const model of Object.values({ ...AI_MODELS })) {
    assert.ok(!retired.includes(model), `${model} is retired`);
  }
});

test("each model can be replaced by an env var at call time", () => {
  process.env.OPENAI_MODEL_MAIN = "gpt-custom";
  try { assert.equal(AI_MODELS.main, "gpt-custom"); } finally { delete process.env.OPENAI_MODEL_MAIN; }
  assert.equal(AI_MODELS.main, "gpt-6-luna");
});

test("luna and terra keep temperature and disable reasoning", () => {
  for (const model of ["gpt-6-luna", "gpt-5.6-terra"]) {
    const out = adaptChatParams({ model, messages, max_tokens: 500, temperature: 0.7 });
    assert.equal(out.reasoning_effort, "none");
    assert.equal(out.temperature, 0.7);
    assert.equal(out.max_completion_tokens, 500);
    assert.equal("max_tokens" in out, false);
  }
});

test("sol reasons at low effort without sampling settings and gets token headroom", () => {
  const out = adaptChatParams({ model: "gpt-6.2-sol", messages, max_tokens: 500, temperature: 0.7, top_p: 1 });
  assert.equal(out.reasoning_effort, "low");
  assert.equal("temperature" in out, false);
  assert.equal("top_p" in out, false);
  assert.equal(out.max_completion_tokens, 2500);
});

test("older models overridden by env are sent without reasoning_effort", () => {
  const out = adaptChatParams({ model: "gpt-4o", messages, max_tokens: 100, temperature: 0.2 });
  assert.equal("reasoning_effort" in out, false);
  assert.equal(out.temperature, 0.2);
  assert.equal(out.max_completion_tokens, 100);
});
