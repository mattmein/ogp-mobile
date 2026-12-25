import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  jObject,
  JNumber,
  parseLossless,
  pyFloat,
  stringifyLossless,
  toValue,
} from '../src/core/lossless';

const dir = new URL('./fixtures/plans/', import.meta.url);
const roundTrip = (text: string) => stringifyLossless(parseLossless(text));

describe('parse → stringify', () => {
  it.each(readdirSync(dir))('keeps every byte of %s', (name) => {
    const text = readFileSync(new URL(name, dir), 'utf8');
    // Not `expect(…).toBe(…)`: a diff of half a megabyte helps nobody.
    expect(roundTrip(text) === text).toBe(true);
    expect(toValue(parseLossless(text))).toEqual(JSON.parse(text));
  });

  it('keeps what JSON.parse loses', () => {
    const text = [
      '{',
      '  "b": 2400.0,',
      '  "10": 12345678901234567890,',
      '  "2": 0.1000000000000000055511151231257827,',
      '  "__proto__": -0.0,',
      '  "exp": 1E+5',
      '}',
    ].join('\n');
    expect(roundTrip(text)).toBe(text);
  });

  it('writes the layout of json.dumps(indent=2)', () => {
    expect(roundTrip('{"a":[1,[],{}, [ {"b" :null} ]],"c":true,\r\n\t"d":false}')).toBe(
      '{\n  "a": [\n    1,\n    [],\n    {},\n    [\n      {\n        "b": null\n      }\n' +
        '    ]\n  ],\n  "c": true,\n  "d": false\n}',
    );
    expect(roundTrip('[]')).toBe('[]');
    expect(roundTrip(' {} ')).toBe('{}');
    expect(roundTrip('\uFEFF"x"')).toBe('"x"');
  });

  it('escapes like ensure_ascii', () => {
    expect(stringifyLossless('ä ß € 🍅 \u007f\u0001 \\ " / \b\f\n\r\t')).toBe(
      '"\\u00e4 \\u00df \\u20ac \\ud83c\\udf45 \\u007f\\u0001 \\\\ \\" / \\b\\f\\n\\r\\t"',
    );
    expect(roundTrip('{"\u00fc🍅\\u00E4\\/": "\\ud800"}')).toBe(
      '{\n  "\\u00fc\\ud83c\\udf45\\u00e4/": "\\ud800"\n}',
    );
  });

  it('takes the last value of a repeated key, at its first place', () => {
    expect(roundTrip('{"a": 1, "b": 2, "a": 3}')).toBe('{\n  "a": 3,\n  "b": 2\n}');
  });

  it('survives deep nesting and huge strings', () => {
    const deep = '['.repeat(900) + ']'.repeat(900);
    expect(roundTrip(deep).replace(/\s/g, '')).toBe(deep);
    const picture = JSON.stringify('A'.repeat(8_000_000));
    expect(roundTrip(picture) === picture).toBe(true);
  });
});

it.each([
  '',
  ' ',
  '{',
  '[1',
  '[1,]',
  '[,1]',
  '[1 2]',
  '{"a"}',
  '{"a":}',
  '{"a":1,}',
  '{a:1}',
  "{'a':1}",
  '{"a":1 "b":2}',
  '{1:2}',
  '[1}',
  '01',
  '1.',
  '.5',
  '+1',
  '-',
  '1e',
  '0x10',
  'NaN',
  '[Infinity]',
  '-Infinity',
  'nul',
  'True',
  'truex',
  '{} x',
  '{}{}',
  '"open',
  '"a\nb"',
  '"\\x41"',
  '"\\u12g4"',
  '"\\',
  '// c\n1',
])('refuses %j', (text) => {
  expect(() => JSON.parse(text)).toThrow(); // the case itself is right
  expect(() => parseLossless(text)).toThrow(SyntaxError);
});

describe('new values', () => {
  // Right-hand sides are CPython's json.dumps(float).
  it.each([
    [2.5, '2.5'],
    [2, '2.0'],
    [1234, '1234.0'],
    [0, '0.0'],
    [-0, '-0.0'],
    [-3, '-3.0'],
    [0.1 + 0.2, '0.30000000000000004'],
    [0.0001, '0.0001'],
    [0.00001, '1e-05'],
    [1.5e-7, '1.5e-07'],
    [-2.5e-10, '-2.5e-10'],
    [1e15, '1000000000000000.0'],
    [1234567890123456, '1234567890123456.0'],
    [1e16, '1e+16'],
    [1.7976931348623157e308, '1.7976931348623157e+308'],
    [5e-324, '5e-324'],
  ])('writes the float %d as %s', (value, text) => {
    expect(pyFloat(value).lexeme).toBe(text);
  });

  it('refuses a number JSON does not have', () => {
    expect(() => pyFloat(NaN)).toThrow(RangeError);
    expect(() => pyFloat(Infinity)).toThrow(RangeError);
  });

  it('builds objects without undefined fields and reads them back', () => {
    const node = jObject({ b: 'x', gone: undefined, a: [pyFloat(1), null], n: new JNumber('7') });
    expect(stringifyLossless(node)).toBe(
      '{\n  "b": "x",\n  "a": [\n    1.0,\n    null\n  ],\n  "n": 7\n}',
    );
    expect(toValue(node)).toEqual({ b: 'x', a: [1, null], n: 7 });
  });
});
