/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

goog.provide('shaka.util.ProtobufParser');

goog.require('shaka.util.BufferUtils');
goog.require('shaka.util.Error');
goog.require('shaka.util.StringUtils');


/**
 * @summary A simplified Protocol Buffer parser.
 */
shaka.util.ProtobufParser = class {
  /**
   * Returns whether this platform can parse protobufs.  The parser returns
   * integers as `BigInt`, which some platforms (e.g. Tizen 3) lack.
   *
   * @return {boolean}
   */
  static isSupported() {
    return typeof BigInt === 'function';
  }

  /**
   * Parses the protobuf according to the definition.  This doesn't parse nested
   * messages, it just returns them as a `Uint8Array`.
   *
   * `definition` should be indexed by field ID; the values should be the field
   * type.  Any unknown type is treated as an enum (for integers) or a message
   * (for LEN fields).
   *
   * If the field type is prefixed with '*' it is a repeated field.  These will
   * be returned as an array.  If it is prefixed with a '+' it is a "packed"
   * integer field; using '*' with an integer is a non-packed repeated field.
   *
   * The returned object is keyed by the field ID and the values are the parsed
   * field.  Only fields present in the blob will appear in the returned object.
   * Integer types are returned as `BigInt`, float/double and string are
   * returned as those types, and all others are returned as a `Uint8Array`.
   *
   * ```
   * parseProto(blob, {
   *   4: 'int32',
   *   7: '+uint64',
   *   12: 'MyType',
   *   13: '*enum',
   * });
   * ```
   *
   * @param {!Uint8Array} data
   * @param {shaka.util.ProtobufParser.ProtoDefinition} definition
   * @return {shaka.util.ProtobufParser.ProtoResult}
   */
  static parseProto(data, definition) {
    const ProtobufParser = shaka.util.ProtobufParser;

    let offset = 0;
    const view = shaka.util.BufferUtils.toDataView(data);
    /** @type {shaka.util.ProtobufParser.ProtoResult} */
    const ret = {};
    while (offset < data.byteLength) {
      // https://protobuf.dev/programming-guides/encoding/#structure
      let varint = ProtobufParser.parseVarint_(data, offset);
      offset += Number(varint.size);

      const fieldId = Number(varint.value) >> 3;
      let fieldType = definition[fieldId] || '';
      const isRepeated = fieldType.startsWith('*');
      const isPacked = fieldType.startsWith('+');
      if (isRepeated || isPacked) {
        fieldType = fieldType.substr(1);
      }

      /** @type {shaka.util.ProtobufParser.FieldType} */
      let value;
      switch (Number(varint.value & BigInt(0x7))) {
        case 0:  // VARINT
          varint = ProtobufParser.parseVarint_(data, offset);
          value = ProtobufParser.convertInteger_(varint.value, fieldType);
          offset += varint.size;
          break;
        case 1:  // I64
          switch (fieldType) {
            case 'fixed64':
              value = view.getBigUint64(offset, /* littleEndian= */ true);
              break;
            case 'sfixed64':
              value = view.getBigInt64(offset, /* littleEndian= */ true);
              break;
            case 'double':
              value = view.getFloat64(offset, /* littleEndian= */ true);
              break;
            default:
              value = shaka.util.BufferUtils.toUint8(data, offset, 8);
              break;
          }
          offset += 8;
          break;
        case 2:  // LEN
          varint = ProtobufParser.parseVarint_(data, offset);
          offset += varint.size;
          value = shaka.util.BufferUtils.toUint8(
              data, offset, Number(varint.value));
          if (fieldType == 'string') {
            value = shaka.util.StringUtils.fromUTF8(value);
          }
          offset += Number(varint.value);
          break;
        case 5:  // I32
          switch (fieldType) {
            case 'fixed32':
              value = BigInt(view.getUint32(offset, /* littleEndian= */ true));
              break;
            case 'sfixed32':
              value = BigInt(view.getInt32(offset, /* littleEndian= */ true));
              break;
            case 'float':
              value = view.getFloat32(offset, /* littleEndian= */ true);
              break;
            default:
              value = shaka.util.BufferUtils.toUint8(data, offset, 4);
              break;
          }
          offset += 4;
          break;
        default:
          throw new shaka.util.Error(
              shaka.util.Error.Severity.CRITICAL,
              shaka.util.Error.Category.MEDIA,
              shaka.util.Error.Code.UNSUPPORTED_PROTOBUF_DATA);
      }

      if (fieldId in ret) {
        if (isPacked) {
          ret[fieldId] = (/** @type {?} */ (ret[fieldId])).concat(
              ProtobufParser.parsePacked_(
                  /** @type {!Uint8Array} */ (value), fieldType));
        } else if (isRepeated) {
          ret[fieldId] = (/** @type {?} */ (ret[fieldId])).concat([value]);
        } else {
          // Replace existing value.
          ret[fieldId] = value;
        }
      } else {
        if (isPacked) {
          ret[fieldId] = ProtobufParser.parsePacked_(
              /** @type {!Uint8Array} */ (value), fieldType);
        } else if (isRepeated) {
          ret[fieldId] = [value];
        } else {
          ret[fieldId] = value;
        }
      }
    }
    return ret;
  }

  /**
   * Parses the varint that starts at the given offset.
   *
   * @param {!Uint8Array} data
   * @param {number} start
   * @return {{value: bigint, size: number}}
   * @private
   */
  static parseVarint_(data, start) {
    // https://protobuf.dev/programming-guides/encoding/#varints
    let offset = start;
    let ret = BigInt(0);
    let shift = 0;
    while ((data[offset] & 0x80) && offset - start < 9) {
      ret |= BigInt(data[offset] & 0x7f) << BigInt(shift);
      shift += 7;
      offset++;
    }
    return {
      value: ret | (BigInt(data[offset] & 0x7f) << BigInt(shift)),
      size: offset - start + 1,
    };
  }

  /**
   * Parses a "packed" integer field.
   * @param {!Uint8Array} buffer
   * @param {string} fieldType
   * @return {!Array<shaka.util.ProtobufParser.FieldType>}
   * @private
   */
  static parsePacked_(buffer, fieldType) {
    const ProtobufParser = shaka.util.ProtobufParser;
    let offset = 0;
    const ret = [];
    while (offset < buffer.byteLength) {
      const varint = ProtobufParser.parseVarint_(buffer, offset);
      offset += varint.size;
      ret.push(
          ProtobufParser.convertInteger_(varint.value, fieldType));
    }
    return ret;
  }

  /**
   * Converts a raw varint into the given field type.
   * @param {bigint} value
   * @param {string} fieldType
   * @return {bigint|boolean}
   * @private
   */
  static convertInteger_(value, fieldType) {
    switch (fieldType) {
      case 'uint32':
      case 'uint64':
        // As-is
        return value;
      case 'sint32':
      case 'sint64':
        // Convert "zig-zag" encoding.
        if (value & BigInt(1)) {
          // enc => dec
          // 0   => 0
          // 1   => -1
          // 2   => 1
          // 3   => -2
          // 4   => 2
          // 5   => -3
          // 6   => 3
          // 7   => -4
          value = -(value >> BigInt(1)) - BigInt(1);
        } else {
          value >>= BigInt(1);
        }
        return value;
      case 'bool':
        return value ? true : false;
      case 'int32':
      case 'int64':
      default: {
        // Convert twos-complement into signed value.
        const is64 = fieldType == 'int64';
        const highBitMask =
            BigInt(is64 ? '0x8000000000000000' : '0x80000000');
        const valueMask =
            BigInt(is64 ? '0x7fffffffffffffff' : '0x7fffffff');
        if (value & highBitMask) {
          value = -((~value + BigInt(1)) & valueMask);
        }
        return value;
      }
    }
  }
};

/** @typedef {number|boolean|bigint|string|!Uint8Array} */
shaka.util.ProtobufParser.FieldType;

/**
 * @typedef {
 *   !shaka.util.ProtobufParser.FieldType|
 *   !Array<shaka.util.ProtobufParser.FieldType>}
 */
shaka.util.ProtobufParser.FieldArray;

/** @typedef {!Object<number, string>} */
shaka.util.ProtobufParser.ProtoDefinition;

/** @typedef {!Object<number, shaka.util.ProtobufParser.FieldArray>} */
shaka.util.ProtobufParser.ProtoResult;
