// CP-0007. Parse once per formula. Evaluating a point only calls arithmetic closures,
// never a JavaScript compiler or a method selected from the writer's input.
export type Formula = (values: Readonly<Record<string, number>>) => number;

const functions = new Map<string, (x: number) => number>([
  ['exp', Math.exp],
  ['log', Math.log],
  ['sqrt', Math.sqrt],
  ['abs', Math.abs],
  ['sin', Math.sin],
  ['cos', Math.cos],
  ['tan', Math.tan],
  ['tanh', Math.tanh],
  ['round', Math.round],
  ['floor', Math.floor],
  ['ceil', Math.ceil],
  ['sigmoid', (x) => 1 / (1 + Math.exp(-x))],
  ['relu', (x) => Math.max(0, x)],
  ['softplus', (x) => Math.max(0, x) + Math.log1p(Math.exp(-Math.abs(x)))],
]);

const number = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/;

export function parseFormula(source: string, variables: readonly string[]): Formula {
  // Bound the recursion and the work per sampled point on a reader's device.
  if (source.length > 1024) invalid();
  const tokens =
    source.match(/(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?|[a-zA-Z][a-zA-Z0-9_]*|\S/g) ?? [];
  if (tokens.length > 256) invalid();
  let index = 0;
  function take(token: string) {
    if (tokens[index] !== token) return false;
    index++;
    return true;
  }
  function invalid(): never {
    throw new SyntaxError('Invalid formula');
  }

  function primary(): Formula {
    if (take('(')) {
      const inner = sum();
      if (!take(')')) invalid();
      return inner;
    }
    const token = tokens[index++] ?? '';
    if (number.test(token)) {
      const value = Number(token);
      if (!Number.isFinite(value)) invalid();
      return () => value;
    }
    if (token === 'pi') return () => Math.PI;
    if (token === 'e') return () => Math.E;
    if (take('(')) {
      const first = sum();
      if (token === 'min' || token === 'max') {
        const operation = token === 'min' ? Math.min : Math.max;
        const args = [first];
        while (take(',')) args.push(sum());
        if (!take(')')) invalid();
        return (v) => operation(...args.map((arg) => arg(v)));
      }
      const fn = functions.get(token);
      if (!fn || !take(')')) invalid();
      return (v) => fn(first(v));
    }
    if (!variables.includes(token)) invalid();
    return (values) => values[token] ?? NaN;
  }

  // Exponentiation binds tighter than the sign on its left, but accepts a signed
  // expression on its right. Recursing into unary makes powers right-associative.
  function unary(): Formula {
    if (take('+')) return unary();
    if (take('-')) {
      const argument = unary();
      return (v) => -argument(v);
    }
    const base = primary();
    if (!take('^')) return base;
    const power = unary();
    return (v) => base(v) ** power(v);
  }

  function product(): Formula {
    let result = unary();
    while (tokens[index] === '*' || tokens[index] === '/') {
      const op = tokens[index++];
      const left = result;
      const right = unary();
      result = op === '*' ? (v) => left(v) * right(v) : (v) => left(v) / right(v);
    }
    return result;
  }

  function sum(): Formula {
    let result = product();
    while (tokens[index] === '+' || tokens[index] === '-') {
      const op = tokens[index++];
      const left = result;
      const right = product();
      result = op === '+' ? (v) => left(v) + right(v) : (v) => left(v) - right(v);
    }
    return result;
  }

  const formula = sum();
  if (index !== tokens.length) invalid();
  return formula;
}
