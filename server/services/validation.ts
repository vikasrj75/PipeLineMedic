export function validateLogPayload(filenameInput?: string, rawLogInput?: unknown): string | null {
  const cleanName = (filenameInput || 'pasted-pipeline.log').trim();
  const extMatch = cleanName.toLowerCase().match(/(\.[a-z0-9]+)$/);
  if (extMatch && !['.log', '.txt', '.json'].includes(extMatch[1])) {
    return `Unsupported file format "${extMatch[1]}". Only .log, .txt, and .json files are supported.`;
  }
  if (typeof rawLogInput !== 'string' || rawLogInput.trim().length === 0) {
    return 'Log content is empty. Please upload a non-empty file or paste CI/CD log output.';
  }
  if (/\u0000/.test(rawLogInput)) {
    return 'Invalid log payload: binary or null-byte data detected.';
  }
  if (cleanName.toLowerCase().endsWith('.json')) {
    try {
      JSON.parse(rawLogInput);
    } catch {
      return `Malformed JSON log file "${cleanName}": unable to parse JSON payload.`;
    }
  }
  return null;
}
