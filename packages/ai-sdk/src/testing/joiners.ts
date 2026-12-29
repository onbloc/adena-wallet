/** Text with joiners the user can see the effect of: emoji sequences and Persian words. */
export const VISIBLE_JOINER_TEXTS = [
  '\u{1f468}\u200d\u{1f469}\u200d\u{1f467}',
  '\u{1f469}\u{1f3fd}\u200d\u{1f4bb}',
  '\u2764\ufe0f\u200d\u{1f525}',
  '\u0645\u06cc\u200c\u062e\u0648\u0627\u0647\u0645',
];

/** Text with a joiner that joins nothing visible, or with another hidden character. */
export const HIDDEN_JOINER_TEXTS = [
  '\u200d',
  '\u200c',
  'a\u200db',
  'a\u200cb',
  '1\u200d2',
  '1\u200c2',
  '\u200d\u{1f469}',
  '\u{1f468}\u200d',
  '\u200c\u0645\u06cc',
  '\u0645\u06cc\u200c',
  '\u{1f468}\u200d\u200d\u{1f469}',
  '\u0645\u06cc\u200c\u200c\u062e',
  '\u{1f468}\u200c\u{1f469}',
  '\u0645\u06cc\u200d\u062e',
  '\u{1f468}\u200d\u{1f469}\u200b',
  '\u0645\u06cc\u200c\u062e\u202e',
];
