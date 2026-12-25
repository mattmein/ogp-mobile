/**
 * JSON that comes out the way it went in. `JSON.parse` turns `2400.0` into `2400`, moves
 * integer-like keys to the front and rounds long numbers; a plan must not change that way.
 */

/** A number exactly as the file spells it. */
export class JNumber {
  constructor(readonly lexeme: string) {}
}

export type JObject = Map<string, JNode>;
export type JNode = null | boolean | string | JNumber | JNode[] | JObject;

const NUMBER = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const LITERALS = [
  ['true', true],
  ['false', false],
  ['null', null],
] as const;

export function parseLossless(text: string): JNode {
  let at = text.startsWith('\uFEFF') ? 1 : 0;

  const invalid = () => new SyntaxError(`Invalid JSON at position ${at}`);
  const skipSpace = () => {
    while (at < text.length && ' \t\n\r'.includes(text.charAt(at))) at++;
  };
  const take = (char: string): boolean => {
    if (text[at] !== char) return false;
    at++;
    return true;
  };

  /** After a member: true for a comma, false for the closing bracket. */
  const hasNext = (close: string): boolean => {
    if (take(',')) return true;
    if (take(close)) return false;
    throw invalid();
  };

  // A plain loop, not a regular expression: an embedded picture is one string of megabytes.
  const string = (): string => {
    const start = at;
    if (!take('"')) throw invalid();
    let escaped = false;
    for (;;) {
      const code = text.charCodeAt(at); // NaN at the end of the text
      if (!(code >= 0x20)) throw invalid();
      at++;
      if (code === 0x22) break;
      if (code === 0x5c) {
        escaped = true;
        at++;
      }
    }
    // The built-in reader resolves the escapes and refuses wrong ones.
    return escaped
      ? (JSON.parse(text.slice(start, at)) as string)
      : text.slice(start + 1, at - 1);
  };

  const array = (): JNode[] => {
    const items: JNode[] = [];
    skipSpace();
    if (take(']')) return items;
    do items.push(value());
    while (hasNext(']'));
    return items;
  };

  const object = (): JObject => {
    const members: JObject = new Map();
    skipSpace();
    if (take('}')) return members;
    do {
      skipSpace();
      const key = string();
      skipSpace();
      if (!take(':')) throw invalid();
      members.set(key, value()); // a repeated key: first position, last value, as in Python
    } while (hasNext('}'));
    return members;
  };

  const scalar = (): JNode => {
    if (text[at] === '"') return string();
    for (const [word, result] of LITERALS) {
      if (text.startsWith(word, at)) {
        at += word.length;
        return result;
      }
    }
    NUMBER.lastIndex = at;
    const lexeme = NUMBER.exec(text)?.[0];
    if (lexeme === undefined) throw invalid();
    at += lexeme.length;
    return new JNumber(lexeme);
  };

  const value = (): JNode => {
    skipSpace();
    const node = take('{') ? object() : take('[') ? array() : scalar();
    skipSpace();
    return node;
  };

  const root = value();
  if (at < text.length) throw invalid();
  return root;
}

const ESCAPES: Record<string, string> = {
  '"': '\\"',
  '\\': '\\\\',
  '\n': '\\n',
  '\r': '\\r',
  '\t': '\\t',
  '\f': '\\f',
  '\b': '\\b',
};

const quote = (value: string): string =>
  `"${value.replace(
    /["\\]|[^ -~]/g,
    (char) => ESCAPES[char] ?? `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`,
  )}"`;

function write(node: JNode, newline: string): string {
  if (node instanceof JNumber) return node.lexeme;
  if (typeof node === 'string') return quote(node);
  if (node === null || typeof node === 'boolean') return String(node);
  const inner = `${newline}  `;
  const isArray = Array.isArray(node);
  const members = isArray
    ? node.map((item) => write(item, inner))
    : Array.from(node, ([key, item]) => `${quote(key)}: ${write(item, inner)}`);
  const body = members.length ? inner + members.join(`,${inner}`) + newline : '';
  return isArray ? `[${body}]` : `{${body}}`;
}

/** The bytes of Python's `json.dumps(data, indent=2)`, which is how the desktop saves. */
export function stringifyLossless(node: JNode): string {
  return write(node, '\n');
}

/** Plain JavaScript for reading. Never write the result back. */
export function toValue(node: JNode): unknown {
  if (node instanceof JNumber) return Number(node.lexeme);
  if (Array.isArray(node)) return node.map(toValue);
  if (node instanceof Map) {
    return Object.fromEntries(Array.from(node, ([key, item]) => [key, toValue(item)]));
  }
  return node;
}

/** A number as Python writes a float: `2.5`, `2.0`, `1e-05`. */
export function pyFloat(value: number): JNumber {
  if (!Number.isFinite(value)) throw new RangeError(`Not a finite number: ${value}`);
  const [mantissa = '', exponent = ''] = value.toExponential().split('e');
  if (Number(exponent) < -4 || Number(exponent) >= 16) {
    return new JNumber(`${mantissa}e${exponent[0]}${exponent.slice(1).padStart(2, '0')}`);
  }
  const plain = Object.is(value, -0) ? '-0' : String(value);
  return new JNumber(plain.includes('.') ? plain : `${plain}.0`);
}

/**
 * An object with fixed field names, in the order given; `undefined` fields are left out.
 * Keys that come from data belong into a `Map`: a literal would reorder integer-like ones.
 */
export function jObject(fields: Record<string, JNode | undefined>): JObject {
  const members: JObject = new Map();
  for (const [key, node] of Object.entries(fields)) {
    if (node !== undefined) members.set(key, node);
  }
  return members;
}
