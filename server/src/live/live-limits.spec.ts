import {
  OpenSocketCounter,
  clientAddress,
  findUnsafeSocketKey,
  windowLimiter,
} from './live-limits';

describe('live connection limits', () => {
  it('ignores X-Forwarded-For unless proxies are trusted', () => {
    expect(clientAddress('10.0.0.1', '1.2.3.4', 0)).toBe('10.0.0.1');
    expect(clientAddress('10.0.0.1', '1.2.3.4', 1)).toBe('1.2.3.4');
    // A client-supplied first entry is not trusted when only one proxy is in front.
    expect(clientAddress('10.0.0.1', '6.6.6.6, 1.2.3.4', 1)).toBe('1.2.3.4');
    expect(clientAddress('10.0.0.1', '1.2.3.4, 10.0.0.9', 2)).toBe('1.2.3.4');
    expect(clientAddress(undefined, undefined, 1)).toBe('unknown');
  });

  it('counts open sockets per key', () => {
    const counter = new OpenSocketCounter(2);
    counter.add('a');
    counter.add('a');
    expect(counter.hasRoom('a')).toBe(false);
    expect(counter.hasRoom('b')).toBe(true);
    counter.remove('a');
    expect(counter.hasRoom('a')).toBe(true);
  });

  it('limits attempts per window', () => {
    let now = 0;
    const allow = windowLimiter(2, 1_000, () => now);
    expect([allow('ip'), allow('ip'), allow('ip')]).toEqual([
      true,
      true,
      false,
    ]);
    now = 1_000;
    expect(allow('ip')).toBe(true);
  });

  it('finds operator, dotted and prototype keys but skips binary data', () => {
    expect(
      findUnsafeSocketKey({ text: 'hi', points: [[1, 2]] }),
    ).toBeUndefined();
    expect(findUnsafeSocketKey({ filter: { $ne: null } })).toBe('$ne');
    expect(findUnsafeSocketKey({ 'a.b': 1 })).toBe('a.b');
    expect(findUnsafeSocketKey(JSON.parse('{"__proto__":{"x":1}}'))).toBe(
      '__proto__',
    );
    expect(
      findUnsafeSocketKey({ update: new Uint8Array(50_000) }),
    ).toBeUndefined();
  });
});
