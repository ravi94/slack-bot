const OpenAI = require("openai");

const model = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

async function generateReply(history) {
  const messages = [
    {
      role: "system",
      content:
        "You are a helpful Slack assistant. Keep answers clear, concise, and friendly.",
    },
    ...history,
  ];

  const response = await client.chat.completions.create({
    model,
    messages,
    temperature: 0.4,
  });

  return (
    response.choices?.[0]?.message?.content?.trim() ||
    "I could not generate a response right now."
  );
}

module.exports = { generateReply };
