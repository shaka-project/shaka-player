/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

goog.provide('shaka.util.Mp4BoxParsers');

goog.require('shaka.log');
goog.require('shaka.util.DataViewReader');
goog.require('shaka.util.Mp4Parser');
goog.require('shaka.util.Obu');
goog.require('shaka.util.Uint8ArrayUtils');

shaka.util.Mp4BoxParsers = class {
  /**
   * Parses a TFHD Box.
   * @param {!shaka.util.DataViewReader} reader
   * @param {number} flags
   * @return {!shaka.util.ParsedTFHDBox}
   */
  static parseTFHD(reader, flags) {
    let defaultSampleDuration = null;
    let defaultSampleSize = null;
    let baseDataOffset = null;
    let sampleDescriptionIndex = null;
    let defaultSampleFlags = null;

    const trackId = reader.readUint32(); // Read "track_ID"

    // Read "base_data_offset" if present.
    if (flags & 0x000001) {
      baseDataOffset = reader.readUint64();
    }

    // Read "sample_description_index" if present.
    if (flags & 0x000002) {
      sampleDescriptionIndex = reader.readUint32();
    }

    // Read "default_sample_duration" if present.
    if (flags & 0x000008) {
      defaultSampleDuration = reader.readUint32();
    }

    // Read "default_sample_size" if present.
    if (flags & 0x000010) {
      defaultSampleSize = reader.readUint32();
    }

    // Read "default_sample_flags" if present.
    if (flags & 0x000020) {
      defaultSampleFlags = reader.readUint32();
    }

    return {
      trackId,
      defaultSampleDuration,
      defaultSampleSize,
      baseDataOffset,
      sampleDescriptionIndex,
      defaultSampleFlags,
    };
  }

  /**
   * Parses an ELST Box, up to the first edit that is not empty.
   * @param {!shaka.util.DataViewReader} reader
   * @param {number} version
   * @return {!shaka.util.ParsedELSTBox}
   */
  static parseELST(reader, version) {
    let emptyDuration = 0;
    const entryCount = reader.readUint32();
    for (let i = 0; i < entryCount; i++) {
      let segmentDuration;
      let mediaTime;
      if (version == 1) {
        segmentDuration = reader.readUint32() * Math.pow(2, 32);
        segmentDuration += reader.readUint32();
        mediaTime = reader.readInt32() * Math.pow(2, 32);
        mediaTime += reader.readUint32();
      } else {
        segmentDuration = reader.readUint32();
        mediaTime = reader.readInt32();
      }
      reader.skip(4); // Skip "media_rate"
      // An empty edit has a media time of -1.
      if (mediaTime >= 0) {
        return {emptyDuration, mediaTime};
      }
      emptyDuration += segmentDuration;
    }
    return {emptyDuration, mediaTime: 0};
  }

  /**
   * Gets how much earlier an edit list presents every frame.
   * @param {!shaka.util.ParsedELSTBox} editList
   * @param {number} trackTimescale
   * @param {number} movieTimescale
   * @return {number} In seconds.
   */
  static getEditListOffset(editList, trackTimescale, movieTimescale) {
    // Browsers convert the empty edits to the timescale of the track, rounding
    // down.  Without that, the first frame could end up just before the append
    // window, and its whole GOP would be dropped.
    const emptyDuration = Math.floor(
        editList.emptyDuration * trackTimescale / movieTimescale);
    return (editList.mediaTime - emptyDuration) / trackTimescale;
  }

  /**
   * Parses the timescale of a MVHD Box.
   * @param {!shaka.util.DataViewReader} reader
   * @param {number} version
   * @return {number}
   */
  static parseMVHDTimescale(reader, version) {
    // Skip "creation_time" and "modification_time"
    reader.skip(version == 1 ? 16 : 8);
    return reader.readUint32();
  }

  /**
   * Parses a TFDT Box.
   * @param {!shaka.util.DataViewReader} reader
   * @param {number} version
   * @return {!shaka.util.ParsedTFDTBox}
   */
  static parseTFDT(reader, version) {
    const baseMediaDecodeTime = version == 1 ?
        reader.readUint64() : reader.readUint32();

    return {
      baseMediaDecodeTime,
    };
  }

  /**
   * Parses a TFDT Box, with a loss of precision beyond 53 bits.
   * Use only when exact integers are not required, e.g. when
   * dividing by the timescale.
   *
   * @param {!shaka.util.DataViewReader} reader
   * @param {number} version
   * @return {!shaka.util.ParsedTFDTBox}
   */
  static parseTFDTInaccurate(reader, version) {
    if (version == 1) {
      const high = reader.readUint32();
      const low = reader.readUint32();
      return {
        baseMediaDecodeTime: (high * Math.pow(2, 32)) + low,
      };
    } else {
      return {
        baseMediaDecodeTime: reader.readUint32(),
      };
    }
  }

  /**
   * Parses a PRFT Box, with a loss of precision beyond 53 bits.
   * Use only when exact integers are not required, e.g. when
   * dividing by the timescale.
   *
   * @param {!shaka.util.DataViewReader} reader
   * @param {number} version
   * @return {!shaka.util.ParsedPRFTBox}
   */
  static parsePRFTInaccurate(reader, version) {
    reader.readUint32(); // Ignore referenceTrackId
    const ntpTimestampSec = reader.readUint32();
    const ntpTimestampFrac = reader.readUint32();
    const ntpTimestamp = ntpTimestampSec * 1000 +
        ntpTimestampFrac / 2**32 * 1000;

    let mediaTime;
    if (version === 0) {
      mediaTime = reader.readUint32();
    } else {
      const high = reader.readUint32();
      const low = reader.readUint32();
      mediaTime = (high * Math.pow(2, 32)) + low;
    }
    return {
      mediaTime,
      ntpTimestamp,
    };
  }

  /**
   * Parses a MDHD Box.
   * @param {!shaka.util.DataViewReader} reader
   * @param {number} version
   * @return {!shaka.util.ParsedMDHDBox}
   */
  static parseMDHD(reader, version) {
    if (version == 1) {
      reader.skip(8); // Skip "creation_time"
      reader.skip(8); // Skip "modification_time"
    } else {
      reader.skip(4); // Skip "creation_time"
      reader.skip(4); // Skip "modification_time"
    }

    const timescale = reader.readUint32();

    reader.skip(version == 1 ? 8 : 4); // Skip "duration"

    const language = reader.readUint16();

    // language is stored as an ISO-639-2/T code in an array of three
    // 5-bit fields each field is the packed difference between its ASCII
    // value and 0x60
    const languageString =
        String.fromCharCode((language >> 10) + 0x60) +
        String.fromCharCode(((language & 0x03e0) >> 5) + 0x60) +
        String.fromCharCode((language & 0x1f) + 0x60);

    return {
      timescale,
      language: languageString,
    };
  }

  /**
   * Parses a TREX Box.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedTREXBox}
   */
  static parseTREX(reader) {
    reader.skip(4); // Skip "track_ID"
    reader.skip(4); // Skip "default_sample_description_index"
    const defaultSampleDuration = reader.readUint32();
    const defaultSampleSize = reader.readUint32();

    return {
      defaultSampleDuration,
      defaultSampleSize,
    };
  }

  /**
   * Parses a TRUN Box.
   * @param {!shaka.util.DataViewReader} reader
   * @param {number} version
   * @param {number} flags
   * @return {!shaka.util.ParsedTRUNBox}
   */
  static parseTRUN(reader, version, flags) {
    const sampleCount = reader.readUint32();
    const sampleData = [];
    let dataOffset = null;
    let firstSampleFlags = null;

    // "data_offset"
    if (flags & 0x000001) {
      dataOffset = reader.readInt32();
    }

    // Read "first_sample_flags" if present.
    if (flags & 0x000004) {
      firstSampleFlags = reader.readUint32();
    }

    for (let i = 0; i < sampleCount; i++) {
      /** @type {shaka.util.ParsedTRUNSample} */
      const sample = {
        sampleDuration: null,
        sampleSize: null,
        sampleCompositionTimeOffset: null,
      };

      // Read "sample duration" if present.
      if (flags & 0x000100) {
        sample.sampleDuration = reader.readUint32();
      }

      // Read "sample_size" if present.
      if (flags & 0x000200) {
        sample.sampleSize = reader.readUint32();
      }

      // Read "sample_flags" if present.  Only the first ones are of use.
      if (flags & 0x000400) {
        const sampleFlags = reader.readUint32();
        if (i == 0) {
          firstSampleFlags = sampleFlags;
        }
      }

      // Read "sample_time_offset" if present.
      if (flags & 0x000800) {
        sample.sampleCompositionTimeOffset = version == 0 ?
              reader.readUint32() :
              reader.readInt32();
      }

      sampleData.push(sample);
    }

    return {
      sampleCount,
      sampleData,
      dataOffset,
      firstSampleFlags,
    };
  }

  /**
   * Parses a TKHD Box.
   * @param {!shaka.util.DataViewReader} reader
   * @param {number} version
   * @return {!shaka.util.ParsedTKHDBox}
   */
  static parseTKHD(reader, version) {
    if (version == 1) {
      reader.skip(8); // Skip "creation_time"
      reader.skip(8); // Skip "modification_time"
    } else {
      reader.skip(4); // Skip "creation_time"
      reader.skip(4); // Skip "modification_time"
    }

    const trackId = reader.readUint32();

    if (version == 1) {
      reader.skip(8); // Skip "reserved"
    } else {
      reader.skip(4); // Skip "reserved"
    }
    reader.skip(4); // Skip "duration"
    reader.skip(8); // Skip "reserved"
    reader.skip(2); // Skip "layer"
    reader.skip(2); // Skip "alternate_group"
    reader.skip(2); // Skip "volume"
    reader.skip(2); // Skip "reserved"
    reader.skip(36); // Skip "matrix_structure"

    const width = reader.readUint16() + (reader.readUint16() / 16);
    const height = reader.readUint16() + (reader.readUint16() / 16);

    return {
      trackId,
      width,
      height,
    };
  }


  /**
   * Parses an visual sample entry box.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedVisualSampleEntryBox}
   */
  static visualSampleEntry(reader) {
    // Skip 6 reserved bytes.
    // Skip 2-byte data reference index.
    // Skip 16 more reserved bytes.
    reader.skip(24);
    // 4 bytes for width/height.
    const width = reader.readUint16();
    const height = reader.readUint16();
    // Skip 8 bytes for horizontal/vertical resolution.
    // Skip 4 more reserved bytes (0)
    // Skip 2-byte frame count.
    // Skip 32-byte compressor name (length byte, then name, then 0-padding).
    // Skip 2-byte depth.
    // Skip 2 more reserved bytes (0xff)
    reader.skip(50);

    return {
      width: width,
      height: height,
    };
  }


  /**
   * Parses an audio sample entry box.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedAudioSampleEntryBox}
   */
  static audioSampleEntry(reader) {
    reader.skip(6); // Skip "reserved"
    reader.skip(2); // Skip "data_reference_index"
    reader.skip(8); // Skip "reserved"
    const channelCount = reader.readUint16();
    reader.skip(2); // Skip "sample_size"
    reader.skip(2); // Skip "pre_defined"
    reader.skip(2); // Skip "reserved"
    const sampleRate = reader.readUint16() + (reader.readUint16() / 65536);

    return {
      channelCount,
      sampleRate,
    };
  }

  /**
   * Parses a ESDS box.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedESDSBox}
   */
  static parseESDS(reader) {
    let codec = 'mp4a';
    let tag;
    let oti;
    while (reader.hasMoreData()) {
      tag = reader.readUint8();
      let byteRead = reader.readUint8();
      while (byteRead & 0x80) {
        byteRead = reader.readUint8();
      }
      if (tag == 0x03) {
        reader.readUint16();
        const flags = reader.readUint8();
        if (flags & 0x80) {
          reader.readUint16();
        }
        if (flags & 0x40) {
          reader.skip(reader.readUint8());
        }
        if (flags & 0x20) {
          reader.readUint16();
        }
      } else if (tag == 0x04) {
        oti = reader.readUint8();
        reader.skip(12);
      } else if (tag == 0x05) {
        break;
      }
    }
    if (oti) {
      codec += '.' + shaka.util.Mp4BoxParsers.toHex_(oti);
      if (tag == 0x05 && reader.hasMoreData()) {
        const firstData = reader.readUint8();
        let audioObjectType = (firstData & 0xF8) >> 3;
        if (audioObjectType === 31 && reader.hasMoreData()) {
          audioObjectType = 32 + ((firstData & 0x7) << 3) +
              ((reader.readUint8() & 0xE0) >> 5);
        }
        codec += '.' + audioObjectType;
      }
    }
    return {codec};
  }

  /**
   * Parses a AVCC box.
   * @param {string} codecBase
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedAVCCBox}
   */
  static parseAVCC(codecBase, reader) {
    const Mp4BoxParsers = shaka.util.Mp4BoxParsers;
    reader.skip(1); // Skip "configurationVersion"
    const codec = codecBase + '.' +
        Mp4BoxParsers.toHex_(reader.readUint8()) +
        Mp4BoxParsers.toHex_(reader.readUint8()) +
        Mp4BoxParsers.toHex_(reader.readUint8());
    return {codec};
  }

  /**
   * Parses a HVCC box.
   * @param {string} codecBase
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedHVCCBox}
   */
  static parseHVCC(codecBase, reader) {
    const Mp4BoxParsers = shaka.util.Mp4BoxParsers;
    reader.skip(1); // Skip "configurationVersion"
    const profileByte = reader.readUint8();
    const profileSpace = ['', 'A', 'B', 'C'][profileByte >> 6];
    const generalProfileIdc = profileByte & 0x1f;
    const profileCompat = reader.readUint32();
    const tierFlag = (profileByte & 0x20) >> 5 ? 'H' : 'L';
    const constraintIndicator = [
      reader.readUint8(),
      reader.readUint8(),
      reader.readUint8(),
      reader.readUint8(),
      reader.readUint8(),
      reader.readUint8(),
    ];
    const levelIDC = reader.readUint8();
    let codec = codecBase;
    codec += '.' + profileSpace + generalProfileIdc;
    codec += '.' + Mp4BoxParsers.toHex_(
        Mp4BoxParsers.reverseBits_(profileCompat),
        /* removeInitialZero= */ true);
    codec += '.' + tierFlag + levelIDC;
    let constraintString = '';
    for (let i = constraintIndicator.length; i--; ) {
      const byte = constraintIndicator[i];
      if (byte || constraintString) {
        const encodedByte = byte.toString(16).toUpperCase();
        constraintString = '.' + encodedByte + constraintString;
      }
    }
    codec += constraintString;

    return {codec};
  }

  /**
   * Parses a DVCC box.
   * @param {string} codecBase
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedDVCCBox}
   */
  static parseDVCC(codecBase, reader) {
    const Mp4BoxParsers = shaka.util.Mp4BoxParsers;
    reader.skip(2); // Skip "dv_version_major" and "dv_version_minor"
    const thirdByte = reader.readUint8();
    const fourthByte = reader.readUint8();
    const profile = (thirdByte >> 1) & 0x7f;
    const level = ((thirdByte << 5) & 0x20) | ((fourthByte >> 3) & 0x1f);
    const codec = codecBase + '.' +
        Mp4BoxParsers.addLeadingZero_(profile) + '.' +
        Mp4BoxParsers.addLeadingZero_(level);

    return {codec};
  }

  /**
   * Parses a DVVC box.
   * @param {string} codecBase
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedDVVCBox}
   */
  static parseDVVC(codecBase, reader) {
    const Mp4BoxParsers = shaka.util.Mp4BoxParsers;
    reader.skip(2); // Skip "dv_version_major" and "dv_version_minor"
    const thirdByte = reader.readUint8();
    const fourthByte = reader.readUint8();
    const profile = (thirdByte >> 1) & 0x7f;
    const level = ((thirdByte << 5) & 0x20) | ((fourthByte >> 3) & 0x1f);
    const codec = codecBase + '.' +
        Mp4BoxParsers.addLeadingZero_(profile) + '.' +
        Mp4BoxParsers.addLeadingZero_(level);

    return {codec};
  }

  /**
   * Parses a VPCC box.
   * @param {string} codecBase
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedVPCCBox}
   */
  static parseVPCC(codecBase, reader) {
    const Mp4BoxParsers = shaka.util.Mp4BoxParsers;
    const profile = reader.readUint8();
    const level = reader.readUint8();
    const bitDepth = (reader.readUint8() >> 4) & 0x0f;
    const codec = codecBase + '.' +
      Mp4BoxParsers.addLeadingZero_(profile) + '.' +
      Mp4BoxParsers.addLeadingZero_(level) + '.' +
      Mp4BoxParsers.addLeadingZero_(bitDepth);

    return {codec};
  }

  /**
   * Parses a AV1C box.
   * @param {string} codecBase
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedAV1CBox}
   */
  static parseAV1C(codecBase, reader) {
    const Mp4BoxParsers = shaka.util.Mp4BoxParsers;
    // More info https://aomediacodec.github.io/av1-isobmff/#av1codecconfigurationbox-syntax
    reader.skip(1); // Skip "marker" and "version"
    const secondByte = reader.readUint8();
    const thirdByte = reader.readUint8();
    const profile = secondByte >>> 5;
    const level = secondByte & 0x1f;
    const tierFlag = thirdByte >>> 7 ? 'H' : 'M';
    const highBitDepth = (thirdByte & 0x40) >> 6;
    const twelveBit = (thirdByte & 0x20) >> 5;
    const bitDepth = profile === 2 && highBitDepth ?
        (twelveBit ? 12 : 10) : (highBitDepth ? 10 : 8);
    const monochrome = (thirdByte & 0x10) >> 4;
    const chromaSubsamplingX = (thirdByte & 0x08) >> 3;
    const chromaSubsamplingY = (thirdByte & 0x04) >> 2;
    const chromaSamplePosition = thirdByte & 0x03;
    // TODO: parse color_description_present_flag
    // default it to BT.709/limited range for now
    const colorPrimaries = 1;
    const transferCharacteristics = 1;
    const matrixCoefficients = 1;
    const videoFullRangeFlag = 0;
    const codec = codecBase + '.' + profile +
      '.' + Mp4BoxParsers.addLeadingZero_(level) + tierFlag +
      '.' + Mp4BoxParsers.addLeadingZero_(bitDepth) +
      '.' + monochrome +
      '.' + chromaSubsamplingX + chromaSubsamplingY + chromaSamplePosition +
      '.' + Mp4BoxParsers.addLeadingZero_(colorPrimaries) +
      '.' + Mp4BoxParsers.addLeadingZero_(transferCharacteristics) +
      '.' + Mp4BoxParsers.addLeadingZero_(matrixCoefficients) +
      '.' + videoFullRangeFlag;

    return {codec};
  }

  /**
   * Parses an IACB (IA Configuration) box, which carries the IAMF
   * Descriptors needed to build the codecs parameter string.
   *
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedIACBBox}
   */
  static parseIACB(reader) {
    const Mp4BoxParsers = shaka.util.Mp4BoxParsers;
    const Obu = shaka.util.Obu;
    // More info https://aomediacodec.github.io/iamf/#iaconfigurationbox
    const configurationVersion = reader.readUint8();
    if (configurationVersion != 1) {
      // Parsers compliant with this version of the spec ignore the box.
      return {codec: null};
    }

    const rest = reader.readBytes(
        reader.getLength() - reader.getPosition(),
        // Don't clone.  The payload is temporary, and is parsed immediately.
        /* clone= */ false);
    const configOBUsSize = Obu.readLeb128(rest, 0);
    if (!configOBUsSize) {
      return {codec: null};
    }

    // configOBUs holds the Descriptors: an IA Sequence Header OBU, a Codec
    // Config OBU, and then the Audio Element and Mix Presentation OBUs, which
    // the codecs parameter string doesn't need.
    const obus = Obu.parseIamf(rest.subarray(
        configOBUsSize.size, configOBUsSize.size + configOBUsSize.value));

    /** @type {?string} */
    let profiles = null;
    /** @type {?string} */
    let codecId = null;

    for (const obu of obus) {
      switch (obu.type) {
        case 31: // OBU_IA_Sequence_Header
          if (obu.data.byteLength >= 6) {
            // The first four bytes are "ia_code", then the two profiles.
            profiles = Mp4BoxParsers.addLeadingZeros_(obu.data[4], 3) + '.' +
                Mp4BoxParsers.addLeadingZeros_(obu.data[5], 3);
          }
          break;
        case 0: { // OBU_IA_Codec_Config
          const codecConfigId = Obu.readLeb128(obu.data, 0);
          if (codecConfigId &&
              obu.data.byteLength >= codecConfigId.size + 4) {
            const i = codecConfigId.size;
            codecId = String.fromCharCode(obu.data[i], obu.data[i + 1],
                obu.data[i + 2], obu.data[i + 3]);
          }
          break;
        }
      }
      if (profiles && codecId) {
        break;
      }
    }

    if (!profiles || !codecId) {
      return {codec: null};
    }

    // The fourth element is the codecs parameter string that the coded audio
    // substreams would use in their own track.  IAMF only allows AAC-LC, so
    // mp4a always maps to mp4a.40.2.
    const subCodec = codecId == 'mp4a' ? 'mp4a.40.2' : codecId;
    return {codec: 'iamf.' + profiles + '.' + subCodec};
  }

  /**
   * Parses a FRMA box.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedFRMABox}
   */
  static parseFRMA(reader) {
    const fourcc = reader.readUint32();
    const codec = shaka.util.Mp4Parser.typeToString(fourcc);
    return {codec};
  }

  /**
   * Parses a TENC box.
   * @param {!shaka.util.DataViewReader} reader
   * @param {number} version
   * @return {!shaka.util.ParsedTENCBox}
   */
  static parseTENC(reader, version) {
    const Uint8ArrayUtils = shaka.util.Uint8ArrayUtils;

    // reserved (1 byte)
    reader.readUint8();

    // Version 1+ carries crypt/skip pattern in the second byte.
    // Version 0 treats it as reserved and it must be 0.
    const patternByte = reader.readUint8();
    const defaultCryptByteBlock = version >= 1 ? (patternByte >> 4) & 0x0f : 0;
    const defaultSkipByteBlock = version >= 1 ? patternByte & 0x0f : 0;

    const defaultIsProtected = reader.readUint8();  // 0 = clear, 1 = encrypted
    const defaultPerSampleIVSize = reader.readUint8();

    const defaultKIDData = reader.readBytes(16, /* clone= */ false);
    const defaultKID = Uint8ArrayUtils.toHex(defaultKIDData);

    // When isProtected == 1 and perSampleIVSize == 0 a constant IV is present.
    let defaultConstantIV = null;
    if (defaultIsProtected === 1 && defaultPerSampleIVSize === 0) {
      const ivSize = reader.readUint8();
      defaultConstantIV = reader.readBytes(ivSize, /* clone= */ true);
    }

    return {
      defaultKID,
      defaultIsProtected,
      defaultPerSampleIVSize,
      defaultCryptByteBlock,
      defaultSkipByteBlock,
      defaultConstantIV,
    };
  }

  /**
   * Parses a HDLR box.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedHDLRBox}
   */
  static parseHDLR(reader) {
    reader.skip(4); // Skip "pre_defined"

    // Read "handler_type" (4 bytes, e.g. 'soun', 'vide').
    // Use readBytes instead of readTerminatedString for Apple QuickTime.
    const data = reader.readBytes(4, /* clone= */ false);
    const handlerType = String.fromCharCode(data[0], data[1], data[2], data[3]);
    return {handlerType};
  }

  /**
   * Parses a PRJI box.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedPRJIBox}
   * @private
   */
  static parsePRJI_(reader) {
    const projection = reader.readTerminatedString();
    return {projection};
  }

  /**
   * Parses a HFOV box.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedHFOVBox}
   * @private
   */
  static parseHFOV_(reader) {
    const millidegrees = reader.readUint32();

    return {
      hfov: millidegrees / 1000,
    };
  }

  /**
   * Parses a ST3D box, defined by the Spherical Video V2 RFC of Google's
   * Spatial Media project.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedST3DBox}
   * @private
   */
  static parseST3D_(reader) {
    let stereoLayout = null;
    // 0: monoscopic, 1: left eye on top, 2: left eye on the left,
    // 3: stereo-custom, which is not supported.
    switch (reader.readUint8()) {
      case 0:
        stereoLayout = 'mono';
        break;
      case 1:
        stereoLayout = 'top-bottom';
        break;
      case 2:
        stereoLayout = 'left-right';
        break;
    }
    return {stereoLayout};
  }

  /**
   * Parses an EQUI box, defined by the Spherical Video V2 RFC of Google's
   * Spatial Media project.  Its bounds crop the sphere covered by the frames.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedEQUIBox}
   * @private
   */
  static parseEQUI_(reader) {
    // The bounds are 0.32 fixed point fractions of the frame.
    const top = reader.readUint32();
    const bottom = reader.readUint32();
    const left = reader.readUint32();
    const right = reader.readUint32();
    const full = 0x100000000;
    return {
      horizontalCoverage: 1 - (left + right) / full,
      verticalCoverage: 1 - (top + bottom) / full,
    };
  }

  /**
   * Parses a STRI (stereo view information) box.  Apple uses it in the
   * 'eyes' box of MV-HEVC content, where each eye is a separate view of the
   * same bitstream.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedSTRIBox}
   * @private
   */
  static parseSTRI_(reader) {
    const flags = reader.readUint8();
    return {
      hasLeftEyeView: (flags & 0x01) != 0,
      hasRightEyeView: (flags & 0x02) != 0,
    };
  }

  /**
   * Returns the spatial info of the video in an init segment.
   *
   * @param {!BufferSource} initSegment
   * @param {?string|undefined} videoLayout The video layout signaled in the
   *   manifest, for example in the REQ-VIDEO-LAYOUT attribute of HLS.  The
   *   init segment describes the frames that are rendered, so it takes
   *   precedence, and the manifest only fills what the init segment does not
   *   signal.
   * @return {!shaka.extern.SpatialVideoInfo}
   */
  static parseSpatialVideoInfo(initSegment, videoLayout) {
    /** @type {!shaka.extern.SpatialVideoInfo} */
    const info = {
      projection: null,
      hfov: null,
      stereoLayout: null,
    };

    const Mp4Parser = shaka.util.Mp4Parser;
    const Mp4BoxParsers = shaka.util.Mp4BoxParsers;
    new Mp4Parser()
        .boxes(Mp4Parser.SAMPLE_TABLE_PATH, Mp4Parser.children)
        .fullBox('stsd', Mp4Parser.sampleDescription)
        .boxes([
          ...Mp4Parser.AVC_HEVC_VVC_DV,
          ...Mp4Parser.AV1_DV,
          'vp09',
          'encv',
        ], Mp4Parser.visualSampleEntry)
        // Apple video extended usage.
        .boxes(['vexu', 'proj', 'eyes'], Mp4Parser.children)
        .fullBox('prji', (box) => {
          info.projection = Mp4BoxParsers.parsePRJI_(box.reader).projection;
        })
        .box('hfov', (box) => {
          info.hfov = Mp4BoxParsers.parseHFOV_(box.reader).hfov;
        })
        .fullBox('stri', (box) => {
          const stri = Mp4BoxParsers.parseSTRI_(box.reader);
          info.stereoLayout = stri.hasLeftEyeView && stri.hasRightEyeView ?
              'multiview' : 'mono';
        })
        // Spatial Media (Spherical Video V2).  Its 'proj' box holds 'equi'
        // instead of 'prji'.
        .box('sv3d', Mp4Parser.children)
        .fullBox('equi', (box) => {
          if (info.projection) {
            return;
          }
          const equi = Mp4BoxParsers.parseEQUI_(box.reader);
          const isClose = (a, b) => Math.abs(a - b) < 0.01;
          if (!isClose(equi.verticalCoverage, 1)) {
            shaka.log.warning('Unsupported equirectangular bounds', equi);
          } else if (isClose(equi.horizontalCoverage, 1)) {
            info.projection = 'equi';
            info.hfov = 360;
          } else if (isClose(equi.horizontalCoverage, 0.5)) {
            // 180 degree content, such as VR180.
            info.projection = 'hequ';
            info.hfov = 180;
          } else {
            shaka.log.warning('Unsupported equirectangular bounds', equi);
          }
        })
        .fullBox('st3d', (box) => {
          info.stereoLayout =
              Mp4BoxParsers.parseST3D_(box.reader).stereoLayout;
        })
        .parse(initSegment, /* partialOkay= */ true, /* stopOnPartial= */ true);

    if (videoLayout) {
      const layout = Mp4BoxParsers.parseVideoLayout_(videoLayout);
      info.projection = info.projection || layout.projection;
      info.stereoLayout = info.stereoLayout || layout.stereoLayout;
    }

    return info;
  }

  /**
   * Parses a video layout signaled in the manifest, such as the
   * REQ-VIDEO-LAYOUT attribute of HLS.
   *
   * @param {string} videoLayout
   * @return {{projection: ?string, stereoLayout: ?string}}
   * @private
   */
  static parseVideoLayout_(videoLayout) {
    let projection = null;
    let stereoLayout = null;
    const layouts = videoLayout.split('/');
    if (layouts.includes('PROJ-RECT')) {
      projection = 'rect';
    } else if (layouts.includes('PROJ-EQUI')) {
      projection = 'equi';
    } else if (layouts.includes('PROJ-HEQU')) {
      projection = 'hequ';
    } else if (layouts.includes('PROJ-PRIM')) {
      projection = 'prim';
    } else if (layouts.includes('PROJ-AIV')) {
      projection = 'aiv';
    }
    // In HLS, stereo video is MV-HEVC: each eye is a separate view of the
    // same bitstream.
    if (layouts.includes('CH-STEREO')) {
      stereoLayout = 'multiview';
    } else if (layouts.includes('CH-MONO')) {
      stereoLayout = 'mono';
    }
    return {projection, stereoLayout};
  }

  /**
   * Parses a COLR box.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedCOLRBox}
   */
  static parseCOLR(reader) {
    let colorGamut = null;
    let videoRange = null;
    const data = reader.readBytes(4,
        // Don't clone.
        // The payload is temporary, and is parsed immediately.
        /* clone= */ false);
    let colorType = '';
    colorType += String.fromCharCode(data[0]);
    colorType += String.fromCharCode(data[1]);
    colorType += String.fromCharCode(data[2]);
    colorType += String.fromCharCode(data[3]);
    if (colorType === 'nclx') {
      const colorPrimaries = reader.readUint16();
      switch (colorPrimaries) {
        case 1:
        case 5:
        case 6:
        case 7:
          colorGamut = 'srgb';
          break;
        case 9:
          colorGamut = 'rec2020';
          break;
        case 11:
        case 12:
          colorGamut = 'p3';
          break;
      }
      const transferCharacteristics = reader.readUint16();
      reader.readUint16(); // matrix_coefficients
      switch (transferCharacteristics) {
        case 1:
        case 6:
        case 13:
        case 14:
        case 15:
          videoRange = 'SDR';
          break;
        case 16:
          videoRange = 'PQ';
          break;
        case 18:
          videoRange = 'HLG';
          break;
      }
    }
    return {
      colorGamut,
      videoRange,
    };
  }

  /**
   * Parses AV1 codec string with COLR box information.
   *
   * AV1 codec info: https://aomediacodec.github.io/av1-isobmff/#codecsparam
   *
   * @param {string} codec
   * @param {!shaka.util.DataViewReader} reader
   * @return {string}
   */
  static updateAV1CodecWithCOLRBox(codec, reader) {
    const Mp4BoxParsers = shaka.util.Mp4BoxParsers;
    const initialPosition = reader.getPosition();
    const data = reader.readBytes(4,
        // Don't clone.
        // The payload is temporary, and is parsed immediately.
        /* clone= */ false);
    let colorType = '';
    colorType += String.fromCharCode(data[0]);
    colorType += String.fromCharCode(data[1]);
    colorType += String.fromCharCode(data[2]);
    colorType += String.fromCharCode(data[3]);
    if (colorType === 'nclx') {
      const colorPrimaries = reader.readUint16();
      const transferCharacteristics = reader.readUint16();
      const matrixCoefficients = reader.readUint16();
      const videoFullRangeFlag = reader.readUint8() >> 7;
      const codecParts = codec.split('.');
      if (codecParts.length == 10) {
        codecParts[6] = Mp4BoxParsers.addLeadingZero_(colorPrimaries);
        codecParts[7] = Mp4BoxParsers.addLeadingZero_(transferCharacteristics);
        codecParts[8] = Mp4BoxParsers.addLeadingZero_(matrixCoefficients);
        codecParts[9] = String(videoFullRangeFlag);
        codec = codecParts.join('.');
      }
    }
    reader.seek(initialPosition);
    return codec;
  }

  /**
   * Parses a SCHM box.
   * @param {!shaka.util.DataViewReader} reader
   * @return {!shaka.util.ParsedSCHMBox}
   */
  static parseSCHM(reader) {
    const Mp4Parser = shaka.util.Mp4Parser;
    const encryptionScheme = Mp4Parser.typeToString(reader.readUint32());
    return {encryptionScheme};
  }

  /**
   * Convert a number to hex
   * @param {number} x
   * @param {boolean=} removeInitialZero
   * @return {string}
   * @private
   */
  static toHex_(x, removeInitialZero = false) {
    const value = x.toString(16).toUpperCase();
    if (removeInitialZero) {
      return value;
    }
    return ('0' + value).slice(-2);
  }

  /**
   * Reverse a number bit to bit
   * @param {number} x
   * @return {number}
   * @private
   */
  static reverseBits_(x) {
    let val = x;
    let reversed = 0;
    for (let i = 0; i < 32; i++) {
      reversed |= val & 1;
      if (i == 31) {
        break;
      }
      reversed <<= 1;
      val >>= 1;
    }
    return reversed;
  }

  /**
   *
   * @param {number} x
   * @return {string}
   * @private
   */
  static addLeadingZero_(x) {
    return shaka.util.Mp4BoxParsers.addLeadingZeros_(x, 2);
  }

  /**
   * @param {number} x
   * @param {number} digits
   * @return {string}
   * @private
   */
  static addLeadingZeros_(x, digits) {
    let result = String(x);
    while (result.length < digits) {
      result = '0' + result;
    }
    return result;
  }

  /**
   * Parses a SENC (Sample Encryption) full box.
   *
   * @param {!shaka.util.DataViewReader} reader
   * @param {number} flags Box flags from the full-box header.
   * @param {number} perSampleIVSize IV size from tenc (0, 8 or 16).
   * @param {?Uint8Array} defaultConstantIV Constant IV from tenc when
   *   perSampleIVSize == 0.
   * @return {!shaka.util.ParsedSENCBox}
   */
  static parseSENC(reader, flags, perSampleIVSize, defaultConstantIV) {
    const overrideTrackEncryptionBoxParameters = !!(flags & 0x000001);
    const hasSubsamples = !!(flags & 0x000002);

    let ivSize = perSampleIVSize;
    let constantIV = defaultConstantIV;

    if (overrideTrackEncryptionBoxParameters) {
      // Skip AlgorithmID (24 bits) + IV_size (8 bits) + KID (16 bytes)
      // as defined by ISO/IEC 23001-7.
      reader.skip(3); // AlgorithmID
      ivSize = reader.readUint8();
      reader.skip(16); // KID

      if (ivSize === 0) {
        const constantIVSize = reader.readUint8();
        constantIV = reader.readBytes(
            constantIVSize, /* clone= */ true);
      }
    }

    const sampleCount = reader.readUint32();
    const samples = [];

    for (let i = 0; i < sampleCount; i++) {
      let ivToUse = constantIV;
      if (ivSize > 0) {
        ivToUse = reader.readBytes(ivSize, /* clone= */ true);
      } else if (!ivToUse) {
        throw new Error(
            'SENC specifies IV size 0 but no constant IV is available.');
      }

      const iv = new Uint8Array(16);
      iv.set(ivToUse.subarray(0, Math.min(ivToUse.length, 16)), 0);

      let subsamples = null;
      if (hasSubsamples) {
        const count = reader.readUint16();
        subsamples = [];
        for (let j = 0; j < count; j++) {
          subsamples.push({
            clearBytes: reader.readUint16(),
            encryptedBytes: reader.readUint32(),
          });
        }
      }
      samples.push({iv, subsamples});
    }

    return {
      samples,
    };
  }
};


/**
 * @typedef {{
 *   trackId: number,
 *   defaultSampleDuration: ?number,
 *   defaultSampleSize: ?number,
 *   baseDataOffset: ?number,
 *   sampleDescriptionIndex: ?number,
 *   defaultSampleFlags: ?number,
 * }}
 *
 * @property {number} trackId
 *   As per the spec: an integer that uniquely identifies this
 *   track over the entire life‐time of this presentation
 * @property {?number} defaultSampleDuration
 *   If specified via flags, this overrides the default sample
 *   duration in the Track Extends Box for this fragment
 * @property {?number} defaultSampleSize
 *   If specified via flags, this overrides the default sample
 *   size in the Track Extends Box for this fragment
 * @property {?number} baseDataOffset
 *   If specified via flags, this indicate the base data offset
 * @property {?number} sampleDescriptionIndex
 *   If specified via flags, this indicate the sample description index
 * @property {?number} defaultSampleFlags
 *   If specified via flags, this overrides the default sample
 *   flags in the Track Extends Box for this fragment
 * @exportDoc
 */
shaka.util.ParsedTFHDBox;

/**
 * @typedef {{
 *   emptyDuration: number,
 *   mediaTime: number,
 * }}
 *
 * @property {number} emptyDuration
 *   How long nothing is presented before the first edit that is not empty, in
 *   the timescale of the movie
 * @property {number} mediaTime
 *   Where in the media the first edit that is not empty starts, in the
 *   timescale of the track
 *
 * @exportDoc
 */
shaka.util.ParsedELSTBox;

/**
 * @typedef {{
 *   baseMediaDecodeTime: number,
 * }}
 *
 * @property {number} baseMediaDecodeTime
 *   As per the spec: the absolute decode time, measured on the media
 *   timeline, of the first sample in decode order in the track fragment
 *
 * @exportDoc
 */
shaka.util.ParsedTFDTBox;

/**
 * @typedef {{
 *   mediaTime: number,
 *   ntpTimestamp: number,
 * }}
 *
 * @exportDoc
 */
shaka.util.ParsedPRFTBox;

/**
 * @typedef {{
 *   timescale: number,
 *   language: string,
 * }}
 *
 * @property {number} timescale
 *   As per the spec: an integer that specifies the time‐scale for this media;
 *   this is the number of time units that pass in one second
 * @property {string} language
 *   Language code for this media
 *
 * @exportDoc
 */
shaka.util.ParsedMDHDBox;

/**
 * @typedef {{
 *   defaultSampleDuration: number,
 *   defaultSampleSize: number,
 * }}
 *
 * @property {number} defaultSampleDuration
 *   The default sample duration to be used in track fragments
 * @property {number} defaultSampleSize
 *   The default sample size to be used in track fragments
 *
 * @exportDoc
 */
shaka.util.ParsedTREXBox;

/**
 * @typedef {{
 *   sampleCount: number,
 *   sampleData: !Array<shaka.util.ParsedTRUNSample>,
 *   dataOffset: ?number,
 *   firstSampleFlags: ?number,
 * }}
 *
 * @property {number} sampleCount
 *   As per the spec: the number of samples being added in this run;
 * @property {!Array<shaka.util.ParsedTRUNSample>} sampleData
 *   An array of size <sampleCount> containing data for each sample
 * @property {?number} dataOffset
 *   If specified via flags, this indicate the offset of the sample in bytes.
 * @property {?number} firstSampleFlags
 *   If specified via flags, the flags of the first sample of the run
 *
 * @exportDoc
 */
shaka.util.ParsedTRUNBox;

/**
 * @typedef {{
 *   sampleDuration: ?number,
 *   sampleSize: ?number,
 *   sampleCompositionTimeOffset: ?number,
 * }}
 *
 * @property {?number} sampleDuration
 *   The length of the sample in timescale units.
 * @property {?number} sampleSize
 *   The size of the sample in bytes.
 * @property {?number} sampleCompositionTimeOffset
 *   The time since the start of the sample in timescale units. Time
 *   offset is based of the start of the sample. If this value is
 *   missing, the accumulated durations preceding this time sample will
 *   be used to create the start time.
 *
 * @exportDoc
 */
shaka.util.ParsedTRUNSample;

/**
 * @typedef {{
 *   trackId: number,
 *   width: number,
 *   height: number,
 * }}
 *
 * @property {number} trackId
 *   Unique ID indicative of this track
 * @property {number} width
 *   Width of this track in pixels
 * @property {number} height
 *   Height of this track in pixels.
 *
 * @exportDoc
 */
shaka.util.ParsedTKHDBox;

/**
 * @typedef {{
 *   codec: string,
 * }}
 *
 * @property {string} codec
 *   A fourcc for a codec
 *
 * @exportDoc
 */
shaka.util.ParsedFRMABox;

/**
 * @typedef {{
 *   defaultKID: string,
 *   defaultIsProtected: number,
 *   defaultPerSampleIVSize: number,
 *   defaultCryptByteBlock: number,
 *   defaultSkipByteBlock: number,
 *   defaultConstantIV: ?Uint8Array,
 * }}
 *
 * @property {string} defaultKID
 *   Hex string of the 16-byte default Key ID.
 * @property {number} defaultIsProtected
 *   0 = clear track, 1 = encrypted track.
 * @property {number} defaultPerSampleIVSize
 *   Size in bytes of the per-sample IV (8 or 16). 0 means a constant IV
 *   is used instead (present only when defaultIsProtected == 1).
 * @property {number} defaultCryptByteBlock
 *   Number of encrypted 16-byte blocks in the pattern (CBCS, version >= 1).
 *   0 for version-0 boxes or non-pattern encryption (CENC).
 * @property {number} defaultSkipByteBlock
 *   Number of unencrypted 16-byte blocks in the pattern (CBCS, version >= 1).
 *   0 for version-0 boxes or non-pattern encryption (CENC).
 * @property {?Uint8Array} defaultConstantIV
 *   Constant IV bytes, present only when defaultIsProtected == 1 and
 *   defaultPerSampleIVSize == 0 (CBCS pattern mode). Null otherwise.
 *
 * @exportDoc
 */
shaka.util.ParsedTENCBox;

/**
 * @typedef {{
 *   width: number,
 *   height: number,
 * }}
 *
 * @property {number} width
 * @property {number} height
 *
 * @exportDoc
 */
shaka.util.ParsedVisualSampleEntryBox;

/**
 * @typedef {{
 *   channelCount: number,
 *   sampleRate: number,
 * }}
 *
 * @property {number} channelCount
 * @property {number} sampleRate
 *
 * @exportDoc
 */
shaka.util.ParsedAudioSampleEntryBox;

/**
 * @typedef {{
 *   codec: string,
 * }}
 *
 * @property {string} codec
 *
 * @exportDoc
 */
shaka.util.ParsedESDSBox;

/**
 * @typedef {{
 *   codec: string,
 * }}
 *
 * @property {string} codec
 *
 * @exportDoc
 */
shaka.util.ParsedAVCCBox;

/**
 * @typedef {{
 *   codec: string,
 * }}
 *
 * @property {string} codec
 *
 * @exportDoc
 */
shaka.util.ParsedHVCCBox;

/**
 * @typedef {{
 *   codec: string,
 * }}
 *
 * @property {string} codec
 *
 * @exportDoc
 */
shaka.util.ParsedDVCCBox;

/**
 * @typedef {{
 *   codec: string,
 * }}
 *
 * @property {string} codec
 *
 * @exportDoc
 */
shaka.util.ParsedDVVCBox;

/**
 * @typedef {{
 *   codec: string,
 * }}
 *
 * @property {string} codec
 *
 * @exportDoc
 */
shaka.util.ParsedVPCCBox;

/**
 * @typedef {{
 *   codec: string,
 * }}
 *
 * @property {string} codec
 *
 * @exportDoc
 */
shaka.util.ParsedAV1CBox;

/**
 * @typedef {{
 *   handlerType: string,
 * }}
 *
 * @property {string} handlerType
 *   A four-character code that identifies the type of the media handler or
 *   data handler. For media handlers, this field defines the type of
 *   data—for example, 'vide' for video data, 'soun' for sound data.
 *
 * @exportDoc
 */
shaka.util.ParsedHDLRBox;

/**
 * @typedef {{
 *   projection: string,
 * }}
 *
 * @property {string} projection
 *   A four-character code that identifies the type of the projection.
 *   Possible values:
 *    - Rectangular: ‘rect’
 *    - Half equirectangular: ‘hequ’
 *    - Equirectangular: ?
 *    - Fisheye: ‘fish’
 *
 * @exportDoc
 */
shaka.util.ParsedPRJIBox;

/**
 * @typedef {{
 *   hfov: number,
 * }}
 *
 * @property {number} hfov
 *
 * @exportDoc
 */
shaka.util.ParsedHFOVBox;

/**
 * @typedef {{
 *   stereoLayout: ?string,
 * }}
 *
 * @property {?string} stereoLayout
 *   <code>'mono'</code>, <code>'top-bottom'</code> or
 *   <code>'left-right'</code>, or null for an unsupported layout.
 *
 * @exportDoc
 */
shaka.util.ParsedST3DBox;

/**
 * @typedef {{
 *   horizontalCoverage: number,
 *   verticalCoverage: number,
 * }}
 *
 * @property {number} horizontalCoverage
 *   The fraction of the 360 degrees of longitude covered by the frames.
 * @property {number} verticalCoverage
 *   The fraction of the 180 degrees of latitude covered by the frames.
 *
 * @exportDoc
 */
shaka.util.ParsedEQUIBox;

/**
 * @typedef {{
 *   hasLeftEyeView: boolean,
 *   hasRightEyeView: boolean,
 * }}
 *
 * @property {boolean} hasLeftEyeView
 * @property {boolean} hasRightEyeView
 *
 * @exportDoc
 */
shaka.util.ParsedSTRIBox;

/**
 * @typedef {{
 *   colorGamut: ?string,
 *   videoRange: ?string,
 * }}
 *
 * @property {?string} colorGamut
 * @property {?string} videoRange
 *
 * @exportDoc
 */
shaka.util.ParsedCOLRBox;

/**
 * @typedef {{
 *   codec: ?string,
 * }}
 *
 * @property {?string} codec
 *   The IAMF codecs parameter string, or null if the box could not be
 *   understood.
 *
 * @exportDoc
 */
shaka.util.ParsedIACBBox;

/**
 * @typedef {{
 *   encryptionScheme: string,
 * }}
 *
 * @property {string} encryptionScheme
 *
 * @exportDoc
 */
shaka.util.ParsedSCHMBox;


/**
 * @typedef {{
 *   samples: !Array<{
 *     iv: !Uint8Array,
 *     subsamples: ?Array<{clearBytes: number, encryptedBytes: number}>
 *   }>
 * }}
 *
 * @property {!Array} samples
 *   One entry per sample.  Each entry carries the 16-byte IV (zero-padded from
 *   the raw perSampleIVSize bytes) and an optional subsample map.
 *   subsamples is null when the whole sample is encrypted (no subsample table).
 *
 * @exportDoc
 */
shaka.util.ParsedSENCBox;
