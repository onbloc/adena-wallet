// The assistant asks the user to confirm a swap by sending one exact line: `<amount> <input> -> <output>` (exact input)
// or `<input> -> <amount> <output>` (exact output); native GNOT is `GNOT`, any other asset its full token key.
const AMOUNT = '(?:0|[1-9][0-9]{0,40})(?:\\.[0-9]{1,40})?';
const TOKEN = '[^\\s`]{1,512}';
const EXACT_IN = new RegExp(`^${AMOUNT} ${TOKEN} -> ${TOKEN}$`);
const EXACT_OUT = new RegExp(`^${TOKEN} -> ${AMOUNT} ${TOKEN}$`);

const MAX_LINES = 2;

// The lines of an assistant reply the user can send back as their confirmation: an inline code span or a line of its
// own (a fenced block included) that is exactly that form. Prose around a line never makes it one.
export const swapConfirmationLines = (reply: string): string[] => {
  const candidates = reply.split('\n').flatMap(line => line.includes('`') ? [...line.matchAll(/`([^`\n]+)`/g)].map(match => match[1]) : [line]);
  const lines = candidates.map(line => line.trim()).filter(line => line.includes('->') && (EXACT_IN.test(line) || EXACT_OUT.test(line)));

  return [...new Set(lines)].slice(0, MAX_LINES);
};
