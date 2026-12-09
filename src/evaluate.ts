/**
 * Integer arithmetic with standard precedence and left associativity.
 * Division that does not land on a whole number throws.
 */
export function evaluate(input: string): number {
  const source = input
    .replaceAll('×', '*')
    .replaceAll('÷', '/')
    .replaceAll('−', '-')
    .replaceAll('–', '-')
    .replace(/\s+/g, '');
  let index = 0;

  const peek = (): string => source[index] ?? '';

  const parseExpression = (): number => {
    let value = parseTerm();
    while (peek() === '+' || peek() === '-') {
      const op = peek();
      index += 1;
      const right = parseTerm();
      value = op === '+' ? value + right : value - right;
    }
    return value;
  };

  const parseTerm = (): number => {
    let value = parseFactor();
    while (peek() === '*' || peek() === '/') {
      const op = peek();
      index += 1;
      const right = parseFactor();
      if (op === '*') {
        value *= right;
      } else {
        if (right === 0 || value % right !== 0) {
          throw new Error(`Non-integer division: ${value} / ${right}`);
        }
        value /= right;
      }
    }
    return value;
  };

  const parseFactor = (): number => {
    if (peek() === '(') {
      index += 1;
      const value = parseExpression();
      if (peek() !== ')') {
        throw new Error('Missing closing parenthesis');
      }
      index += 1;
      return value;
    }
    const start = index;
    while (peek() >= '0' && peek() <= '9') {
      index += 1;
    }
    if (start === index) {
      throw new Error(`Expected a number at ${index}`);
    }
    return Number(source.slice(start, index));
  };

  const value = parseExpression();
  if (index !== source.length) {
    throw new Error(`Unexpected input at ${index}`);
  }
  return value;
}
