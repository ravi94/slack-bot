const OpenAI = require("openai");
const { listModelTools, executeModelToolCall } = require("./mcp/client");

const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
const maxToolRounds = Number(process.env.OPENAI_MAX_TOOL_ROUNDS || 6);

const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });

const SYSTEM_INSTRUCTIONS = [
  "You are a helpful Slack assistant.",
  "Keep answers clear, concise, and friendly.",
  "Use tools when they are needed to answer with real external data.",
  "Do not claim you queried a tool unless a tool call succeeded.",
  "When tool results are large, summarize the important information for Slack.",
].join(" ");

/**
 * Generates an assistant reply from conversation history, including optional tool rounds.
 * @param {Array<{role: string, content: string}>} history - Prior conversation messages.
 * @returns {Promise<{text: string, metadata: Object}>} Final assistant text and execution metadata.
 */
async function generateReply(history) {
  const tools = await listModelTools();
  const metadata = {
    model,
    toolCount: tools.length,
    toolRounds: 0,
    toolCalls: [],
    responseId: null,
  };

  try {
    let response = await client.responses.create({
      model,
      instructions: SYSTEM_INSTRUCTIONS,
      input: toResponseInput(history),
      tools: tools.length > 0 ? tools : undefined,
    });

    metadata.responseId = response.id || null;

    for (let round = 0; round <= maxToolRounds; round += 1) {
      // Step 1: Collect tool calls requested by the model in this round.
      const toolCalls = extractFunctionCalls(response);

      if (toolCalls.length === 0) {
        return {
          text: getFinalText(response),
          metadata,
        };
      }

      if (round === maxToolRounds) {
        throw new Error(`Model exceeded the tool-call limit (${maxToolRounds})`);
      }

      metadata.toolRounds += 1;

      const toolOutputs = [];

      // Step 2: Execute each requested tool and package outputs for the next model turn.
      for (const toolCall of toolCalls) {
        const parsedArguments = parseToolArguments(toolCall);
        const toolResult = await executeModelToolCall({
          name: toolCall.name,
          arguments: parsedArguments,
          rawArguments: toolCall.arguments,
          callId: toolCall.call_id,
        });

        metadata.toolCalls.push({
          name: toolCall.name,
          callId: toolCall.call_id,
        });

        toolOutputs.push({
          type: "function_call_output",
          call_id: toolCall.call_id,
          output: serializeToolResult(toolResult),
        });
      }

      response = await client.responses.create({
        model,
        previous_response_id: response.id,
        input: toolOutputs,
      });

      metadata.responseId = response.id || metadata.responseId;
    }

    throw new Error("Model did not produce a final response");
  } catch (error) {
    const status = error?.status ? `status=${error.status} ` : "";
    const code = error?.code ? `code=${error.code} ` : "";
    const type = error?.type ? `type=${error.type} ` : "";
    const message = error?.message || "Unknown OpenAI error";
    throw new Error(`OpenAI request failed: ${status}${code}${type}${message}`.trim());
  }
}

/**
 * Converts internal chat history into OpenAI Responses API input format.
 * @param {Array<{role: string, content: string}>} history - Internal message history.
 * @returns {Array<{type: string, role: string, content: string}>} API-formatted messages.
 */
function toResponseInput(history) {
  return history.map((message) => ({
    type: "message",
    role: message.role,
    content: message.content,
  }));
}

/**
 * Extracts function call items from a model response.
 * @param {Object} response - Responses API output payload.
 * @returns {Array<Object>} Function call items emitted by the model.
 */
function extractFunctionCalls(response) {
  return (response.output || []).filter((item) => item.type === "function_call");
}

/**
 * Parses a tool call argument JSON string into an object.
 * @param {Object} toolCall - Tool call payload from the model.
 * @returns {Object} Parsed argument object.
 * @throws {Error} Throws when the argument payload is invalid JSON.
 */
function parseToolArguments(toolCall) {
  if (!toolCall.arguments) {
    return {};
  }

  try {
    return JSON.parse(toolCall.arguments);
  } catch (error) {
    throw new Error(
      `Tool call "${toolCall.name}" returned invalid JSON arguments: ${error.message}`
    );
  }
}

/**
 * Serializes tool output into a string accepted by the Responses API.
 * @param {*} toolResult - Raw tool execution result.
 * @returns {string} Serialized tool output.
 */
function serializeToolResult(toolResult) {
  if (typeof toolResult === "string") {
    return toolResult;
  }

  return JSON.stringify(toolResult);
}

/**
 * Extracts final assistant text from a Responses API payload.
 * @param {Object} response - Responses API output payload.
 * @returns {string} Human-readable assistant response text.
 */
function getFinalText(response) {
  const outputText = response.output_text?.trim();
  if (outputText) {
    return outputText;
  }

  const textFromMessages = (response.output || [])
    .filter((item) => item.type === "message")
    .flatMap((item) => item.content || [])
    .filter((content) => content.type === "output_text")
    .map((content) => content.text)
    .join("\n")
    .trim();

  return textFromMessages || "I could not generate a response right now.";
}

module.exports = { generateReply };
