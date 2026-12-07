// Server-sent events as text arrives (the call's event stream,
// /api/calls/stream): every "data:" line block becomes one JSON object;
// comments (": ping") and anything that is not a JSON object are dropped.
// The returned function takes the stream's whole text so far or just the
// new part – React Native's XMLHttpRequest hands the text received so far.
export function parseSse(onData: (data: Record<string, unknown>) => void, options: { cumulative?: boolean } = {}) {
  let buffer = "";
  let seen = 0;
  return (text: string) => {
    let chunk = text;
    if (options.cumulative) {
      // Only what is new since the last call.
      chunk = text.length >= seen ? text.slice(seen) : text;
      seen = text.length;
    }
    buffer += chunk;
    // At most 256 KB waiting for its end: a broken stream is no memory leak.
    if (buffer.length > 262_144) buffer = buffer.slice(-65_536);
    let end: RegExpExecArray | null;
    while ((end = /\r?\n\r?\n/.exec(buffer))) {
      const block = buffer.slice(0, end.index);
      buffer = buffer.slice(end.index + end[0].length);
      const data = block
        .split(/\r?\n/)
        .filter((line) => line.startsWith("data:"))
        .map((line) => line.slice(5).replace(/^ /, ""))
        .join("\n");
      if (!data) continue;
      try {
        const value = JSON.parse(data);
        if (value && typeof value === "object" && !Array.isArray(value)) onData(value as Record<string, unknown>);
      } catch {}
    }
  };
}
