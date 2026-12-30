import { asRecord, JsonRecord } from './guards';

/**
 * The artifact of a successful tool result; its own `kind` says what it is.
 * Results of other servers are nested below it, and their `kind` is never read.
 */
export const readArtifact = (message: unknown): JsonRecord | null => {
  const tool = asRecord(message);
  if (tool?.type !== 'tool' || (tool.status !== undefined && tool.status !== 'success')) return null;
  return asRecord(tool.artifact);
};
