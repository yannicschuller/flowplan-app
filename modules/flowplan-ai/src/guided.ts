// Guided generation where the model has none (Android, Gemini Nano through
// ML Kit's Prompt API: text in, text out): the schema goes into the
// instructions as JSON Schema, and the answer is parsed and checked against
// it here. An answer that does not fit is the error "error" – the page then
// takes the server where it may, like after any failure on the device.
// Pure, so the tests run it without React Native.
import type { AiRequest, AiSchemaNode } from "./ai";

// The AiSchemaNode as plain JSON Schema, the properties in their order.
export function jsonSchema(node: AiSchemaNode): Record<string, unknown> {
  const extra = node.description ? { description: node.description } : {};
  switch (node.type) {
    case "object":
      return {
        type: "object",
        ...extra,
        properties: Object.fromEntries(node.properties.map((p) => [p.name, { ...jsonSchema(p.schema), ...(p.description ? { description: p.description } : {}) }])),
        required: node.properties.filter((p) => !p.optional).map((p) => p.name),
        additionalProperties: false,
      };
    case "array":
      return { type: "array", ...extra, items: jsonSchema(node.items), ...(node.minItems !== undefined ? { minItems: node.minItems } : {}), ...(node.maxItems !== undefined ? { maxItems: node.maxItems } : {}) };
    case "string":
      return node.enum ? { type: "string", ...extra, enum: node.enum } : { type: "string", ...extra };
    default:
      return { type: node.type, ...extra };
  }
}

// The request without a schema, the schema in the instructions.
export function guidedRequest(request: AiRequest): AiRequest {
  if (!request.schema) return request;
  const rule = `Answer with exactly one JSON value and nothing else – no Markdown, no code fence, no comment. It must match this JSON Schema:\n${JSON.stringify(jsonSchema(request.schema))}`;
  const { schema: _schema, ...rest } = request;
  return { ...rest, instructions: request.instructions ? `${request.instructions}\n\n${rule}` : rule };
}

const failure = (message: string) => Object.assign(new Error(message), { code: "error" });

// The JSON in the model's answer: the text itself, else what a code fence
// holds, else from the first { or [ to the last } or ].
function extract(text: string): unknown {
  const attempts = [text.trim()];
  const fence = /```(?:json)?\s*([\s\S]*?)```/i.exec(text);
  if (fence) attempts.push(fence[1].trim());
  const start = text.search(/[{[]/);
  const end = Math.max(text.lastIndexOf("}"), text.lastIndexOf("]"));
  if (start >= 0 && end > start) attempts.push(text.slice(start, end + 1));
  for (const attempt of attempts) {
    try {
      return JSON.parse(attempt);
    } catch {}
  }
  throw failure("No JSON in the answer");
}

// The value checked against the schema: unknown properties left out, too
// many array items cut off, a number for an integer rounded, a number or
// boolean for a string turned into one. Throws when it does not fit.
export function fitSchema(value: unknown, node: AiSchemaNode): unknown {
  switch (node.type) {
    case "object": {
      if (!value || typeof value !== "object" || Array.isArray(value)) throw failure("Not an object");
      const source = value as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const property of node.properties) {
        if (source[property.name] === undefined || source[property.name] === null) {
          if (!property.optional) throw failure(`Missing ${property.name}`);
          continue;
        }
        out[property.name] = fitSchema(source[property.name], property.schema);
      }
      return out;
    }
    case "array": {
      if (!Array.isArray(value)) throw failure("Not an array");
      const items = (node.maxItems !== undefined ? value.slice(0, node.maxItems) : value).map((item) => fitSchema(item, node.items));
      if (node.minItems !== undefined && items.length < node.minItems) throw failure("Too few items");
      return items;
    }
    case "string": {
      const text = typeof value === "string" ? value : typeof value === "number" || typeof value === "boolean" ? String(value) : null;
      if (text === null) throw failure("Not a string");
      if (node.enum && !node.enum.includes(text)) {
        const match = node.enum.find((choice) => choice.toLowerCase() === text.trim().toLowerCase());
        if (!match) throw failure("Not one of the choices");
        return match;
      }
      return text;
    }
    case "number":
    case "integer": {
      const number = typeof value === "number" ? value : typeof value === "string" && value.trim() ? Number(value) : NaN;
      if (!Number.isFinite(number)) throw failure("Not a number");
      return node.type === "integer" ? Math.round(number) : number;
    }
    case "boolean":
      if (typeof value === "boolean") return value;
      if (value === "true" || value === "false") return value === "true";
      throw failure("Not a boolean");
  }
}

// The model's text answer as the guided result { json }.
export function guidedResult(text: string, schema: AiSchemaNode): { json: unknown } {
  return { json: fitSchema(extract(text), schema) };
}
