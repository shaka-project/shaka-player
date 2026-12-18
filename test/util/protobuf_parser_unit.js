/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

filterDescribe('ProtobufParser', isBigIntSupported, () => {
  const ProtobufParser = shaka.util.ProtobufParser;
  const MainDef = {
    1: 'int64',
    2: 'uint32',
    3: 'sint32',
    4: 'fixed32',
    5: 'double',
    6: 'bool',
    7: 'string',
    8: 'bytes',
    9: 'Sub',
    10: '*string',
    11: '*Sub',
    12: '*int32',
    13: '+int32',

    70000: 'int32',
  };
  const SubDef = {
    1: 'int32',
    2: 'int32',
  };

  it('parses positive numbers', () => {
    const buffer = shaka.util.Uint8ArrayUtils.fromHex(
        '0865106618ce012568000000290000000000405a4030016007600860096a030a0b0c');
    const parsed = ProtobufParser.parseProto(buffer, MainDef);
    expect(parsed[1]).toBe(BigInt(101));
    expect(parsed[2]).toBe(BigInt(102));
    expect(parsed[3]).toBe(BigInt(103));
    expect(parsed[4]).toBe(BigInt(104));
    expect(parsed[5]).toBe(105.0);
    expect(parsed[6]).toBe(true);

    expect(parsed[12]).toEqual([BigInt(7), BigInt(8), BigInt(9)]);
    expect(parsed[13]).toEqual([BigInt(10), BigInt(11), BigInt(12)]);
  });

  it('parses negative numbers', () => {
    const buffer = shaka.util.Uint8ArrayUtils.fromHex(
        '089bffffffffffffffff0118cd01290000000000405ac060f9ffffffffffffffff01' +
        '60f8ffffffffffffffff0160f7ffffffffffffffff016a1ef6ffffffffffffffff01' +
        'f5ffffffffffffffff01f4ffffffffffffffff01');
    const parsed = ProtobufParser.parseProto(buffer, MainDef);
    expect(parsed[1]).toBe(BigInt(-101));
    expect(parsed[3]).toBe(BigInt(-103));
    expect(parsed[5]).toBe(-105.0);

    expect(parsed[12]).toEqual([BigInt(-7), BigInt(-8), BigInt(-9)]);
    expect(parsed[13]).toEqual([BigInt(-10), BigInt(-11), BigInt(-12)]);
  });

  it('parses huge numbers', () => {
    const buffer = shaka.util.Uint8ArrayUtils.fromHex(
        '0884808080041087808080041892808080088097227b');
    const parsed = ProtobufParser.parseProto(buffer, MainDef);
    expect(parsed[1]).toBe(BigInt((1 << 30) + 4));
    expect(parsed[2]).toBe(BigInt((1 << 30) + 7));
    expect(parsed[3]).toBe(BigInt((1 << 30) + 9));
    expect(parsed[70000]).toBe(BigInt(123));
  });

  it('parses strings', () => {
    const buffer = shaka.util.Uint8ArrayUtils.fromHex(
        '3a03666f6f520141520142520143');
    const parsed = ProtobufParser.parseProto(buffer, MainDef);
    expect(parsed[7]).toBe('foo');
    expect(parsed[10]).toEqual(['A', 'B', 'C']);
  });

  it('parses messages', () => {
    const buffer = shaka.util.Uint8ArrayUtils.fromHex(
        '4a0608c90110ca015a04081510165a04081f1020');
    const parsed = ProtobufParser.parseProto(buffer, MainDef);
    expect(parsed).not.toBeNull();

    expect(ArrayBuffer.isView(parsed[9])).toBe(true);
    let nested = ProtobufParser.parseProto(
        /** @type {!Uint8Array} */ (parsed[9]), SubDef);
    expect(nested[1]).toBe(BigInt(201));
    expect(nested[2]).toBe(BigInt(202));

    expect(Array.isArray(parsed[11])).toBe(true);
    expect((/** @type {!Uint8Array} */ (parsed[11])).length).toBe(2);
    nested = ProtobufParser.parseProto(parsed[11][0], SubDef);
    expect(nested[1]).toBe(BigInt(21));
    expect(nested[2]).toBe(BigInt(22));

    nested = ProtobufParser.parseProto(parsed[11][1], SubDef);
    expect(nested[1]).toBe(BigInt(31));
    expect(nested[2]).toBe(BigInt(32));
  });
});
