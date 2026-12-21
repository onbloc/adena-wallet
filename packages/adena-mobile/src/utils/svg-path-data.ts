// Android's react-native-svg path parser throws on malformed path data while the native
// view mounts, outside any React error boundary. Anything it could reject is rejected here
// first: this grammar is the SVG one, kept at or inside what that parser accepts.
const ARGUMENT_COUNT: Record<string, number> = { m: 2, l: 2, h: 1, v: 1, c: 6, s: 4, q: 4, t: 2, a: 7, z: 0 };
// Arc flags are the 4th and 5th of an arc's seven arguments.
const ARC_FLAGS = [3, 4];
const MAX_FLOAT = 3.4028234663852886e38;
const NUMBER = /[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/y;
const SPACE = /[ \t\n\r\f]*/y;

export const isValidPathData = (data: string): boolean => {
  let index = 0;

  const skipSpace = (): void => {
    SPACE.lastIndex = index;
    SPACE.test(data);
    index = SPACE.lastIndex;
  };

  const skipSeparator = (): void => {
    skipSpace();

    if (data[index] === ',') {
      index += 1;
    }

    skipSpace();
  };

  const readNumber = (): boolean => {
    NUMBER.lastIndex = index;

    const match = NUMBER.exec(data);

    if (match === null || !Number.isFinite(Number(match[0])) || Math.abs(Number(match[0])) > MAX_FLOAT) {
      return false;
    }

    index += match[0].length;
    skipSeparator();

    return true;
  };

  const readFlag = (): boolean => {
    if (data[index] !== '0' && data[index] !== '1') {
      return false;
    }

    index += 1;

    // Unlike after a number, a comma must follow the flag at once: Android's parser reads a
    // flag, an optional comma right after it, then the spaces, so "1 ,1" throws there.
    if (data[index] === ',') {
      index += 1;
    }

    skipSpace();

    return true;
  };

  let command = '';

  skipSpace();

  // The path must open with a move.
  if (index < data.length && data[index] !== 'M' && data[index] !== 'm') {
    return false;
  }

  while (index < data.length) {
    const letter = data[index];

    if (letter.toLowerCase() in ARGUMENT_COUNT) {
      command = letter;
      index += 1;
      skipSpace();
    }
    else if (command.toLowerCase() === 'z' || !/[\d.+-]/.test(letter)) {
      // Only a command may follow a close, and only a number may repeat one.
      return false;
    }
    else if (command === 'M' || command === 'm') {
      // Numbers after a move are line segments.
      command = command === 'M' ? 'L' : 'l';
    }

    const isArc = command.toLowerCase() === 'a';

    for (let argument = 0; argument < ARGUMENT_COUNT[command.toLowerCase()]; argument++) {
      if (!(isArc && ARC_FLAGS.includes(argument) ? readFlag() : readNumber())) {
        return false;
      }
    }

    skipSpace();
  }

  return true;
};
