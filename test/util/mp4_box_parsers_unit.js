/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('Mp4BoxParsers', () => {
  const videoInitSegmentUri = '/base/test/test/assets/sintel-video-init.mp4';
  const videoSegmentUri = '/base/test/test/assets/sintel-video-segment.mp4';

  const audioInitSegmentXheAacUri = '/base/test/test/assets/audio-xhe-aac.mp4';
  const audioInitSegmentAC4Uri = '/base/test/test/assets/audio-ac-4.mp4';

  const multidrmVideoInitSegmentUri =
      '/base/test/test/assets/multidrm-video-init.mp4';

  /** @type {!ArrayBuffer} */
  let videoInitSegment;
  /** @type {!ArrayBuffer} */
  let videoSegment;
  /** @type {!ArrayBuffer} */
  let audioInitSegmentXheAac;
  /** @type {!ArrayBuffer} */
  let audioInitSegmentAC4;
  /** @type {!ArrayBuffer} */
  let multidrmVideoInitSegment;

  beforeAll(async () => {
    const responses = await Promise.all([
      shaka.test.Util.fetch(videoInitSegmentUri),
      shaka.test.Util.fetch(videoSegmentUri),
      shaka.test.Util.fetch(audioInitSegmentXheAacUri),
      shaka.test.Util.fetch(audioInitSegmentAC4Uri),
      shaka.test.Util.fetch(multidrmVideoInitSegmentUri),
    ]);
    videoInitSegment = responses[0];
    videoSegment = responses[1];
    audioInitSegmentXheAac = responses[2];
    audioInitSegmentAC4 = responses[3];
    multidrmVideoInitSegment = responses[4];
  });

  it('parses init segment', () => {
    let trexParsed = false;
    let tkhdParsed = false;
    let mdhdParsed = false;
    let defaultSampleDuration;
    let defaultSampleSize;
    let trackId;
    let width;
    let height;
    let timescale;
    let language;

    const expectedDefaultSampleDuration = 512;
    const expectedDefaultSampleSize = 0;
    const expectedTrackId = 1;
    const expectedWidth = 1685.9375;
    const expectedHeight = 110;
    const expectedTimescale = 12288;
    const expectedLanguage = 'eng';

    const Mp4Parser = shaka.util.Mp4Parser;
    new Mp4Parser()
        .boxes([
          'moov',
          'trak',
          'mdia',
          'mvex',
        ], Mp4Parser.children)
        .box('mvex', Mp4Parser.children)
        .fullBox('trex', (box) => {
          const parsedTREXBox = shaka.util.Mp4BoxParsers.parseTREX(
              box.reader);

          defaultSampleDuration = parsedTREXBox.defaultSampleDuration;
          defaultSampleSize = parsedTREXBox.defaultSampleSize;
          trexParsed = true;
        })
        .fullBox('tkhd', (box) => {
          goog.asserts.assert(
              box.version != null,
              'TKHD is a full box and should have a valid version.');
          const parsedTKHDBox = shaka.util.Mp4BoxParsers.parseTKHD(
              box.reader, box.version);
          trackId = parsedTKHDBox.trackId;
          width = parsedTKHDBox.width;
          height = parsedTKHDBox.height;
          tkhdParsed = true;
        })
        .fullBox('mdhd', (box) => {
          goog.asserts.assert(
              box.version != null,
              'MDHD is a full box and should have a valid version.');
          const parsedMDHDBox = shaka.util.Mp4BoxParsers.parseMDHD(
              box.reader, box.version);
          timescale = parsedMDHDBox.timescale;
          language = parsedMDHDBox.language;
          mdhdParsed = true;
        })
        .parse(videoInitSegment, /* partialOkay= */ true);

    expect(trexParsed).toBe(true);
    expect(tkhdParsed).toBe(true);
    expect(mdhdParsed).toBe(true);
    expect(defaultSampleDuration).toBe(expectedDefaultSampleDuration);
    expect(defaultSampleSize).toBe(expectedDefaultSampleSize);
    expect(trackId).toBe(expectedTrackId);
    expect(width).toBe(expectedWidth);
    expect(height).toBe(expectedHeight);
    expect(timescale).toBe(expectedTimescale);
    expect(language).toBe(expectedLanguage);
  });

  it('parses video segment', () => {
    let trunParsed = false;
    let tfhdParsed = false;
    let tfdtParsed = false;
    let sampleCount;
    let sampleData;
    let defaultSampleDuration;
    let baseMediaDecodeTime;

    const expectedSampleCount = 240;
    const expectedDefaultSampleDuration = 512;
    const expectedBaseMediaDecodeTime = 491520;

    const Mp4Parser = shaka.util.Mp4Parser;
    new Mp4Parser()
        .boxes([
          'moof',
          'traf',
        ], Mp4Parser.children)
        .fullBox('trun', (box) => {
          goog.asserts.assert(
              box.version != null,
              'TRUN is a full box and should have a valid version.');
          goog.asserts.assert(
              box.flags != null,
              'TRUN is a full box and should have valid flags.');

          const parsedTRUN = shaka.util.Mp4BoxParsers.parseTRUN(
              box.reader, box.version, box.flags);

          sampleCount = parsedTRUN.sampleCount;
          sampleData = parsedTRUN.sampleData;
          trunParsed = true;
        })

        .fullBox('tfhd', (box) => {
          goog.asserts.assert(
              box.flags != null,
              'TFHD is a full box and should have valid flags.');

          const parsedTFHD = shaka.util.Mp4BoxParsers.parseTFHD(
              box.reader, box.flags);
          defaultSampleDuration = parsedTFHD.defaultSampleDuration;
          tfhdParsed = true;
        })

        .fullBox('tfdt', (box) => {
          goog.asserts.assert(
              box.version != null,
              'TFDT is a full box and should have a valid version.');

          const parsedTFDT = shaka.util.Mp4BoxParsers.parseTFDT(
              box.reader, box.version);

          baseMediaDecodeTime = parsedTFDT.baseMediaDecodeTime;
          tfdtParsed = true;
        }).parse(videoSegment, /* partialOkay= */ false);

    expect(trunParsed).toBe(true);
    expect(tfhdParsed).toBe(true);
    expect(tfdtParsed).toBe(true);
    expect(sampleCount).toBe(expectedSampleCount);
    expect(sampleData).toBeDefined();
    expect(Array.isArray(sampleData)).toBe(true);
    expect(defaultSampleDuration).toBe(expectedDefaultSampleDuration);
    expect(baseMediaDecodeTime).toBe(expectedBaseMediaDecodeTime);
  });

  it('parses ESDS box for xHE-AAC segment', () => {
    let channelCount;
    let sampleRate;
    let codec;

    const Mp4Parser = shaka.util.Mp4Parser;
    new Mp4Parser()
        .boxes([
          'moov',
          'trak',
          'mdia',
          'minf',
          'stbl',
        ], Mp4Parser.children)
        .fullBox('stsd', Mp4Parser.sampleDescription)
        .box('mp4a', (box) => {
          const parsedAudioSampleEntryBox =
              shaka.util.Mp4BoxParsers.audioSampleEntry(box.reader);
          channelCount = parsedAudioSampleEntryBox.channelCount;
          sampleRate = parsedAudioSampleEntryBox.sampleRate;
          if (box.reader.hasMoreData()) {
            Mp4Parser.children(box);
          }
        })
        .box('esds', (box) => {
          const parsedESDSBox = shaka.util.Mp4BoxParsers.parseESDS(box.reader);
          codec = parsedESDSBox.codec;
        }).parse(audioInitSegmentXheAac, /* partialOkay= */ false);
    expect(channelCount).toBe(2);
    expect(sampleRate).toBe(48000);
    expect(codec).toBe('mp4a.40.42');
  });

  it('parses ac-4 box for ac-4 segment', () => {
    let channelCount;
    let sampleRate;

    const Mp4Parser = shaka.util.Mp4Parser;
    new Mp4Parser()
        .boxes([
          'moov',
          'trak',
          'mdia',
          'minf',
          'stbl',
        ], Mp4Parser.children)
        .fullBox('stsd', Mp4Parser.sampleDescription)
        .box('ac-4', (box) => {
          const parsedAudioSampleEntryBox =
              shaka.util.Mp4BoxParsers.audioSampleEntry(box.reader);
          channelCount = parsedAudioSampleEntryBox.channelCount;
          sampleRate = parsedAudioSampleEntryBox.sampleRate;
        }).parse(audioInitSegmentAC4, /* partialOkay= */ false);
    expect(channelCount).toBe(10);
    expect(sampleRate).toBe(48000);
  });

  /**
   *
   * Explanation on the Uint8Array:
   * [
   * <creation_time, 8 bytes>,
   * <modification_time, 8 bytes>,
   * <track_id, 4 bytes>,
   * <reserved, 8 bytes>,
   * <duration, 4 bytes>,
   * <reserved, 8 bytes>,
   * <layer, 2 bytes>,
   * <alternate_group, 2 bytes>,
   * <volume, 2 bytes>,
   * <reserved, 2 bytes>,
   * <matrix_structure, 36 bytes>,
   * <width, 4 bytes>,
   * <height, 4 bytes>
   * ]
   *
   * Time is a 32B integer expressed in seconds since Jan 1, 1904, 0000 UTC
   *
   */
  it('parses TKHD v1 box', () => {
    const tkhdBox = new Uint8Array([
      0x00, 0x00, 0x00, 0x00, 0xDC, 0xBF, 0x0F, 0xD7, // Creation time
      0x00, 0x00, 0x00, 0x00, 0xDC, 0xBF, 0x0F, 0xD7, // Modification time
      0x00, 0x00, 0x00, 0x01, // Track ID
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, // Reserved
      0x00, 0x00, 0x00, 0x00, // Duration
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, // Reserved
      0x00, 0x00, // Layer
      0x00, 0x00, // Alternate Group
      0x00, 0x00, // Volume
      0x00, 0x00, // Reserved
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, // Matrix Structure
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, // Matrix Structure
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, // Matrix Structure
      0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, 0x00, // Matrix Structure
      0x00, 0x00, 0x00, 0x00, // Matrix Structure
      0x00, 0x40, 0x00, 0x00, // Width
      0x00, 0x40, 0x00, 0x00, // Height
    ]);
    const reader = new shaka.util.DataViewReader(
        tkhdBox, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);
    const parsedTkhd = shaka.util.Mp4BoxParsers
        .parseTKHD(reader, /* version= */ 1);
    expect(parsedTkhd.trackId).toBe(1);
    expect(parsedTkhd.width).toBe(64);
    expect(parsedTkhd.height).toBe(64);
  });

  for (const version of [0, 1]) {
    it(`parses the language of MDHD boxes of version ${version}`, () => {
      // The number of bytes of the times and the duration.
      const size = version == 1 ? 8 : 4;
      for (const language of ['eng', 'deu', 'kor', 'por', 'und', 'zza']) {
        // Three 5-bit fields, each the difference with 0x60.
        const [first, second, third] =
            Array.from(language).map((char) => char.charCodeAt(0) - 0x60);
        const packed = (first << 10) | (second << 5) | third;
        const mdhdBox = new Uint8Array([
          ...new Array(2 * size).fill(0x00), // Creation & Modification Time
          0x00, 0x00, 0xbb, 0x80, // Timescale
          ...new Array(size).fill(0xff), // Duration
          packed >> 8, packed & 0xff, // Language
          0x00, 0x00, // Predefined
        ]);
        const reader = new shaka.util.DataViewReader(
            mdhdBox, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);
        const parsedMdhd =
            shaka.util.Mp4BoxParsers.parseMDHD(reader, version);
        expect(parsedMdhd.timescale).toBe(48000);
        expect(parsedMdhd.language).toBe(language);
      }
    });
  }

  it('parses SCHM box', () => {
    let encryptionScheme;

    const Mp4Parser = shaka.util.Mp4Parser;
    new Mp4Parser()
        .boxes([
          'moov',
          'trak',
          'mdia',
          'minf',
          'stbl',
        ], Mp4Parser.children)
        .fullBox('stsd', Mp4Parser.sampleDescription)
        .box('encv', Mp4Parser.visualSampleEntry)
        .box('sinf', Mp4Parser.children)
        .fullBox('schm', (box) => {
          const parsedSCHMBox =
              shaka.util.Mp4BoxParsers.parseSCHM(box.reader);
          encryptionScheme = parsedSCHMBox.encryptionScheme;
        })
        .parse(multidrmVideoInitSegment, /* partialOkay= */ false);
    expect(encryptionScheme).toBe('cenc');
  });

  /**
   * Tests for parseHDLR box parsing.
   *
   * HDLR box structure (after version/flags):
   * - 4 bytes: pre_defined (ISO) / component_type (QuickTime)
   * - 4 bytes: handler_type (e.g. 'soun', 'vide')
   * - 12 bytes: reserved (ISO) / manufacturer + flags (QuickTime)
   * - variable: name string
   */
  describe('parseHDLR', () => {
    it('parses ISO BMFF hdlr box', () => {
      // ISO BMFF format: pre_defined=0, handler_type='soun', reserved=0
      const hdlrBox = new Uint8Array([
        0x00, 0x00, 0x00, 0x00, // pre_defined (zeros)
        0x73, 0x6F, 0x75, 0x6E, // handler_type 'soun'
        0x00, 0x00, 0x00, 0x00, // reserved (zeros)
        0x00, 0x00, 0x00, 0x00, // reserved (zeros)
        0x00, 0x00, 0x00, 0x00, // reserved (zeros)
        0x00, // name (empty, null-terminated)
      ]);
      const reader = new shaka.util.DataViewReader(
          hdlrBox, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);
      const parsedHdlr = shaka.util.Mp4BoxParsers.parseHDLR(reader);
      expect(parsedHdlr.handlerType).toBe('soun');
    });

    it('parses Apple QuickTime hdlr box', () => {
      // Apple QuickTime format: component_type='mhlr', handler_type='soun',
      // manufacturer='appl'
      const hdlrBox = new Uint8Array([
        0x6D, 0x68, 0x6C, 0x72, // component_type 'mhlr'
        0x73, 0x6F, 0x75, 0x6E, // handler_type 'soun'
        0x61, 0x70, 0x70, 0x6C, // manufacturer 'appl'
        0x00, 0x00, 0x00, 0x00, // component_flags
        0x00, 0x00, 0x00, 0x00, // component_flags_mask
        0x00, // name (empty, null-terminated)
      ]);
      const reader = new shaka.util.DataViewReader(
          hdlrBox, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);
      const parsedHdlr = shaka.util.Mp4BoxParsers.parseHDLR(reader);
      expect(parsedHdlr.handlerType).toBe('soun');
    });

    it('parses video handler type', () => {
      // ISO BMFF format with 'vide' handler
      const hdlrBox = new Uint8Array([
        0x00, 0x00, 0x00, 0x00, // pre_defined (zeros)
        0x76, 0x69, 0x64, 0x65, // handler_type 'vide'
        0x00, 0x00, 0x00, 0x00, // reserved
        0x00, 0x00, 0x00, 0x00, // reserved
        0x00, 0x00, 0x00, 0x00, // reserved
        0x00, // name
      ]);
      const reader = new shaka.util.DataViewReader(
          hdlrBox, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);
      const parsedHdlr = shaka.util.Mp4BoxParsers.parseHDLR(reader);
      expect(parsedHdlr.handlerType).toBe('vide');
    });
  });

  describe('parseTENC', () => {
    it('parses version 0 tenc box with per-sample IV', () => {
      const tencBox = new Uint8Array([
        0x00, // reserved
        0x00, // patternByte
        0x01, // defaultIsProtected
        0x08, // defaultPerSampleIVSize
        // defaultKID (16 bytes)
        0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
        0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x0e, 0x0f, 0x10,
      ]);
      const reader = new shaka.util.DataViewReader(
          tencBox, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);
      const parsed =
          shaka.util.Mp4BoxParsers.parseTENC(reader, /* version= */ 0);

      expect(parsed.defaultCryptByteBlock).toBe(0);
      expect(parsed.defaultSkipByteBlock).toBe(0);
      expect(parsed.defaultIsProtected).toBe(1);
      expect(parsed.defaultPerSampleIVSize).toBe(8);
      expect(parsed.defaultKID).toBe('0102030405060708090a0b0c0d0e0f10');
      expect(parsed.defaultConstantIV).toBeNull();
    });

    // eslint-disable-next-line @stylistic/max-len
    it('parses version 1 tenc box with pattern encryption and constant IV', () => {
      const tencBox = new Uint8Array([
        0x00, // reserved
        0x12, // patternByte (crypt = 1 [0x1-], skip = 2 [-0x2])
        0x01, // defaultIsProtected
        0x00, // defaultPerSampleIVSize
        // defaultKID (16 bytes)
        0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa,
        0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa, 0xaa,
        0x04, // ivSize
        0x55, 0x66, 0x77, 0x88, // defaultConstantIV
      ]);
      const reader = new shaka.util.DataViewReader(
          tencBox, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);
      const parsed =
          shaka.util.Mp4BoxParsers.parseTENC(reader, /* version= */ 1);

      expect(parsed.defaultCryptByteBlock).toBe(1);
      expect(parsed.defaultSkipByteBlock).toBe(2);
      expect(parsed.defaultIsProtected).toBe(1);
      expect(parsed.defaultPerSampleIVSize).toBe(0);
      expect(parsed.defaultKID).toBe('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa');
      expect(parsed.defaultConstantIV)
          .toEqual(new Uint8Array([0x55, 0x66, 0x77, 0x88]));
    });
  });

  describe('parseIACB', () => {
    /**
     * Builds an OBU with the given type and payload.  All the flags in the
     * header are left at 0.
     *
     * @param {number} type
     * @param {!Array<number>} payload
     * @return {!Array<number>}
     */
    const obu = (type, payload) => [type << 3, payload.length].concat(payload);

    /**
     * Builds an IA Sequence Header OBU.
     *
     * @param {number} primaryProfile
     * @param {number} additionalProfile
     * @return {!Array<number>}
     */
    const sequenceHeaderObu = (primaryProfile, additionalProfile) => obu(31, [
      0x69, 0x61, 0x6d, 0x66, // ia_code ('iamf')
      primaryProfile,
      additionalProfile,
    ]);

    /**
     * Builds a Codec Config OBU for the given codec_id.
     *
     * @param {string} codecId
     * @return {!Array<number>}
     */
    const codecConfigObu = (codecId) => obu(0, [
      0x00, // codec_config_id
      codecId.charCodeAt(0), codecId.charCodeAt(1),
      codecId.charCodeAt(2), codecId.charCodeAt(3),
      0xc0, 0x07, // num_samples_per_frame (960)
      0xff, 0xfc, // audio_roll_distance (-4)
    ]);

    /**
     * Wraps the given OBUs in an iacb payload.
     *
     * @param {!Array<number>} configOBUs
     * @param {number=} configurationVersion
     * @return {!shaka.util.DataViewReader}
     */
    const makeReader = (configOBUs, configurationVersion = 1) => {
      const data = new Uint8Array(
          [configurationVersion, configOBUs.length].concat(configOBUs));
      return new shaka.util.DataViewReader(
          data, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);
    };

    it('parses the profiles and the codec of each codec_id', () => {
      const cases = {
        'Opus': 'iamf.000.000.Opus',
        // IAMF only allows AAC-LC, so mp4a always maps to mp4a.40.2.
        'mp4a': 'iamf.000.000.mp4a.40.2',
        'fLaC': 'iamf.000.000.fLaC',
        'ipcm': 'iamf.000.000.ipcm',
      };
      for (const codecId in cases) {
        const reader = makeReader(
            sequenceHeaderObu(0, 0).concat(codecConfigObu(codecId)));
        expect(shaka.util.Mp4BoxParsers.parseIACB(reader).codec)
            .toBe(cases[codecId]);
      }
    });

    it('pads the profiles to three digits', () => {
      let reader = makeReader(
          sequenceHeaderObu(1, 2).concat(codecConfigObu('Opus')));
      expect(shaka.util.Mp4BoxParsers.parseIACB(reader).codec)
          .toBe('iamf.001.002.Opus');

      reader = makeReader(
          sequenceHeaderObu(255, 255).concat(codecConfigObu('Opus')));
      expect(shaka.util.Mp4BoxParsers.parseIACB(reader).codec)
          .toBe('iamf.255.255.Opus');
    });

    it('skips reserved OBUs between the descriptors', () => {
      const reservedObu = obu(24, [0x01, 0x02, 0x03]);
      const reader = makeReader(sequenceHeaderObu(0, 0)
          .concat(reservedObu, codecConfigObu('Opus')));
      expect(shaka.util.Mp4BoxParsers.parseIACB(reader).codec)
          .toBe('iamf.000.000.Opus');
    });

    it('skips the optional fields of the OBU header', () => {
      // obu_extension_flag is set, so extension_header_size and the extension
      // header bytes precede the payload and count towards obu_size.
      const sequenceHeader = [
        (31 << 3) | 0x01, // obu_type, obu_extension_flag
        0x09, // obu_size
        0x02, // extension_header_size
        0xaa, 0xbb, // extension_header_bytes
        0x69, 0x61, 0x6d, 0x66, // ia_code ('iamf')
        0x00, 0x00, // profiles
      ];
      const reader = makeReader(
          sequenceHeader.concat(codecConfigObu('Opus')));
      expect(shaka.util.Mp4BoxParsers.parseIACB(reader).codec)
          .toBe('iamf.000.000.Opus');
    });

    it('reads multi-byte leb128 values', () => {
      // A codec_config_id of 300 takes two bytes as a leb128().
      const codecConfig = obu(0, [
        0xac, 0x02, // codec_config_id (300)
        0x4f, 0x70, 0x75, 0x73, // codec_id ('Opus')
        0xc0, 0x07, // num_samples_per_frame (960)
        0xff, 0xfc, // audio_roll_distance (-4)
      ]);
      const reader = makeReader(
          sequenceHeaderObu(0, 0).concat(codecConfig));
      expect(shaka.util.Mp4BoxParsers.parseIACB(reader).codec)
          .toBe('iamf.000.000.Opus');
    });

    it('ignores an unknown configurationVersion', () => {
      const reader = makeReader(
          sequenceHeaderObu(0, 0).concat(codecConfigObu('Opus')),
          /* configurationVersion= */ 2);
      expect(shaka.util.Mp4BoxParsers.parseIACB(reader).codec).toBeNull();
    });

    it('returns null without a Codec Config OBU', () => {
      const reader = makeReader(sequenceHeaderObu(0, 0));
      expect(shaka.util.Mp4BoxParsers.parseIACB(reader).codec).toBeNull();
    });

    it('returns null on truncated descriptors', () => {
      const configOBUs =
          sequenceHeaderObu(0, 0).concat(codecConfigObu('Opus'));
      for (let length = 0; length < configOBUs.length; length++) {
        const data = new Uint8Array(
            [1, configOBUs.length].concat(configOBUs.slice(0, length)));
        const reader = new shaka.util.DataViewReader(
            data, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);
        expect(shaka.util.Mp4BoxParsers.parseIACB(reader).codec).toBeNull();
      }
    });
  });

  describe('parseSENC', () => {
    it('parses senc box without subsamples or parameter overrides', () => {
      const sencBox = new Uint8Array([
        0x00, 0x00, 0x00, 0x01, // sampleCount
        // IV del sample (8 bytes)
        0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
      ]);
      const reader = new shaka.util.DataViewReader(
          sencBox, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);

      const parsed = shaka.util.Mp4BoxParsers.parseSENC(
          reader, /* flags= */ 0, /* perSampleIVSize= */ 8,
          /* defaultConstantIV= */ null);

      expect(parsed.samples.length).toBe(1);
      expect(parsed.samples[0].subsamples).toBeNull();

      const expectedIv = new Uint8Array(16);
      expectedIv.set([0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08], 0);
      expect(parsed.samples[0].iv).toEqual(expectedIv);
    });

    it('parses senc box with subsamples', () => {
      const sencBox = new Uint8Array([
        0x00, 0x00, 0x00, 0x01, // sampleCount
        0x01, 0x02, 0x03, 0x04, 0x05, 0x06, 0x07, 0x08,
        0x00, 0x01, // subsample count
        0x00, 0x05, // clearBytes
        0x00, 0x00, 0x00, 0x0a, // encryptedBytes
      ]);
      const reader = new shaka.util.DataViewReader(
          sencBox, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);

      const parsed = shaka.util.Mp4BoxParsers.parseSENC(
          reader, /* flags= */ 0x000002, /* perSampleIVSize= */ 8,
          /* defaultConstantIV= */ null);

      expect(parsed.samples.length).toBe(1);
      expect(parsed.samples[0].subsamples).toEqual([
        {clearBytes: 5, encryptedBytes: 10},
      ]);
    });

    it('parses senc box and overrides track encryption parameters', () => {
      const sencBox = new Uint8Array([
        0x00, 0x00, 0x00, // AlgorithmID
        0x00, // ivSize
        // KID
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
        0x04, // constantIVSize
        0x11, 0x22, 0x33, 0x44, // constantIV
        0x00, 0x00, 0x00, 0x01, // sampleCount
      ]);
      const reader = new shaka.util.DataViewReader(
          sencBox, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);

      const parsed = shaka.util.Mp4BoxParsers.parseSENC(
          reader, /* flags= */ 0x000001, /* perSampleIVSize= */ 8,
          /* defaultConstantIV= */ null);

      expect(parsed.samples.length).toBe(1);

      const expectedIv = new Uint8Array(16);
      expectedIv.set([0x11, 0x22, 0x33, 0x44], 0);
      expect(parsed.samples[0].iv).toEqual(expectedIv);
    });
  });
  describe('parseSpatialVideoInfo', () => {
    const Mp4BoxParsers = shaka.util.Mp4BoxParsers;

    /**
     * @param {string} type
     * @param {...!Uint8Array} children
     * @return {!Uint8Array}
     */
    function box(type, ...children) {
      const size = 8 + children.reduce((total, c) => total + c.length, 0);
      const out = shaka.util.BufferUtils.toUint8(new ArrayBuffer(size));
      shaka.util.BufferUtils.toDataView(out).setUint32(0, size);
      for (let i = 0; i < 4; i++) {
        out[4 + i] = type.charCodeAt(i);
      }
      let offset = 8;
      for (const child of children) {
        out.set(child, offset);
        offset += child.length;
      }
      return out;
    }

    /**
     * @param {string} type
     * @param {!Array<number>} payload Bytes after the version and flags.
     * @return {!Uint8Array}
     */
    function fullBox(type, payload) {
      return box(type, new Uint8Array([0, 0, 0, 0, ...payload]));
    }

    /**
     * @param {string} type The sample entry type, such as 'hvc1'.
     * @param {...!Uint8Array} children
     * @return {!Uint8Array} An init segment with that video sample entry.
     */
    function initSegment(type, ...children) {
      // The visual sample entry has 78 bytes before its child boxes.
      const sampleEntry = box(type, new Uint8Array(78), ...children);
      // The sample description has an entry count before its entries.
      const stsd = box('stsd', new Uint8Array([0, 0, 0, 0, 0, 0, 0, 1]),
          sampleEntry);
      return box('moov', box('trak', box('mdia', box('minf',
          box('stbl', stsd)))));
    }

    /**
     * @param {number} value A fraction of the frame.
     * @return {!Array<number>} The value as a 0.32 fixed point number.
     */
    function fixed32(value) {
      const n = Math.round(value * 0x100000000);
      return [n >>> 24, (n >>> 16) & 0xff, (n >>> 8) & 0xff, n & 0xff];
    }

    /**
     * @param {number} left
     * @param {number} right
     * @return {!Uint8Array} A Spatial Media 'sv3d' box with an 'equi'
     *   projection cropped by the given bounds.
     */
    function sv3d(left, right) {
      return box('sv3d',
          fullBox('svhd', [0]),
          box('proj',
              fullBox('prhd', new Array(12).fill(0)),
              fullBox('equi',
                  [...fixed32(0), ...fixed32(0),
                    ...fixed32(left), ...fixed32(right)])));
    }

    /**
     * @param {number} eyes The flags of the 'stri' box.
     * @param {string} projection
     * @return {!Uint8Array} An Apple 'vexu' box, as in MV-HEVC content.
     */
    function vexu(eyes, projection) {
      return box('vexu',
          box('eyes',
              fullBox('stri', [eyes]),
              fullBox('hero', [1])),
          box('proj',
              fullBox('prji',
                  Array.from(projection).map((c) => c.charCodeAt(0)))));
    }

    it('reads the Spatial Media boxes of VR180 content', () => {
      // Each eye on its own half, and the sphere cropped to 180 degrees.
      const init = initSegment('avc1',
          fullBox('st3d', [1]), sv3d(0.25, 0.25));
      expect(Mp4BoxParsers.parseSpatialVideoInfo(init, null)).toEqual({
        projection: 'hequ',
        hfov: 180,
        stereoLayout: 'top-bottom',
      });
    });

    it('reads the Spatial Media boxes of 360 content', () => {
      const init = initSegment('av01', fullBox('st3d', [2]), sv3d(0, 0));
      expect(Mp4BoxParsers.parseSpatialVideoInfo(init, null)).toEqual({
        projection: 'equi',
        hfov: 360,
        stereoLayout: 'left-right',
      });
    });

    it('ignores unsupported Spatial Media bounds and layouts', () => {
      // A third of the sphere, and the 'stereo-custom' mode.
      const init = initSegment('vp09',
          fullBox('st3d', [3]), sv3d(1 / 3, 1 / 3));
      expect(Mp4BoxParsers.parseSpatialVideoInfo(init, null)).toEqual({
        projection: null,
        hfov: null,
        stereoLayout: null,
      });
    });

    it('reads a monoscopic Spatial Media layout', () => {
      const init = initSegment('hvc1', fullBox('st3d', [0]));
      expect(Mp4BoxParsers.parseSpatialVideoInfo(init, null).stereoLayout)
          .toBe('mono');
    });

    it('reads the MV-HEVC stereo views of Apple content', () => {
      // Apple 180 content: both eyes, as in the "180Lighthouse" example.
      const init = initSegment('hvc1', vexu(0x03, 'hequ'));
      expect(Mp4BoxParsers.parseSpatialVideoInfo(init, null)).toEqual({
        projection: 'hequ',
        hfov: null,
        stereoLayout: 'multiview',
      });
    });

    it('reads a single MV-HEVC view as mono', () => {
      const init = initSegment('hvc1', vexu(0x01, 'rect'));
      expect(Mp4BoxParsers.parseSpatialVideoInfo(init, null).stereoLayout)
          .toBe('mono');
    });

    it('prefers the init segment over the manifest', () => {
      const init = initSegment('hvc1',
          fullBox('st3d', [1]), sv3d(0, 0));
      expect(Mp4BoxParsers.parseSpatialVideoInfo(
          init, 'CH-STEREO/PROJ-AIV')).toEqual({
        projection: 'equi',
        hfov: 360,
        stereoLayout: 'top-bottom',
      });
    });

    it('uses the manifest for what the init segment does not signal', () => {
      const init = initSegment('hvc1', sv3d(0, 0));
      expect(Mp4BoxParsers.parseSpatialVideoInfo(
          init, 'CH-STEREO/PROJ-AIV')).toEqual({
        projection: 'equi',
        hfov: 360,
        stereoLayout: 'multiview',
      });

      const plain = initSegment('hvc1', box('pasp', new Uint8Array(8)));
      expect(Mp4BoxParsers.parseSpatialVideoInfo(
          plain, 'CH-MONO/PROJ-AIV')).toEqual({
        projection: 'aiv',
        hfov: null,
        stereoLayout: 'mono',
      });
    });

    it('reads the field of view of Apple content', () => {
      const init = initSegment('hvc1', box('vexu',
          vexu(0x03, 'fish').subarray(8),
          box('hfov', new Uint8Array([0, 2, 0xbf, 0x20]))));
      expect(Mp4BoxParsers.parseSpatialVideoInfo(
          init, 'CH-STEREO/PROJ-AIV')).toEqual({
        projection: 'fish',
        hfov: 180,
        stereoLayout: 'multiview',
      });
    });

    it('returns nothing without spatial boxes', () => {
      const init = initSegment('avc1', box('pasp', new Uint8Array(8)));
      expect(Mp4BoxParsers.parseSpatialVideoInfo(init, null)).toEqual({
        projection: null,
        hfov: null,
        stereoLayout: null,
      });
      expect(Mp4BoxParsers.parseSpatialVideoInfo(init, undefined)).toEqual({
        projection: null,
        hfov: null,
        stereoLayout: null,
      });
    });
  });

  describe('edit lists', () => {
    /**
     * @param {!Array<number>} words
     * @return {!shaka.util.DataViewReader}
     */
    const makeReader = (words) => {
      const view = new DataView(new ArrayBuffer(words.length * 4));
      words.forEach((word, i) => view.setUint32(i * 4, word));
      return new shaka.util.DataViewReader(
          view, shaka.util.DataViewReader.Endianness.BIG_ENDIAN);
    };
    const Mp4BoxParsers = shaka.util.Mp4BoxParsers;
    const rate = 0x00010000;
    const empty = 0xffffffff;

    it('gets the start of the first edit', () => {
      const expected = {emptyDuration: 0, mediaTime: 1024};
      expect(Mp4BoxParsers.parseELST(
          makeReader([1, 0, 1024, rate]), /* version= */ 0))
          .toEqual(expected);
      expect(Mp4BoxParsers.parseELST(
          makeReader([1, 0, 0, 0, 1024, rate]), /* version= */ 1))
          .toEqual(expected);
    });

    it('gets how long the empty edits before it are', () => {
      const expected = {emptyDuration: 66, mediaTime: 1024};
      expect(Mp4BoxParsers.parseELST(
          makeReader([2, 66, empty, rate, 0, 1024, rate]), /* version= */ 0))
          .toEqual(expected);
      expect(Mp4BoxParsers.parseELST(
          makeReader([2, 0, 66, empty, empty, rate, 0, 0, 0, 1024, rate]),
          /* version= */ 1)).toEqual(expected);
    });

    it('handles a list without edits', () => {
      expect(Mp4BoxParsers.parseELST(makeReader([0]), /* version= */ 0))
          .toEqual({emptyDuration: 0, mediaTime: 0});
    });

    it('gets how much earlier frames are presented', () => {
      expect(Mp4BoxParsers.getEditListOffset(
          {emptyDuration: 0, mediaTime: 1024}, 15360, 1000))
          .toBe(1024 / 15360);
      // 66 ms are 1013.76 units of the track.
      expect(Mp4BoxParsers.getEditListOffset(
          {emptyDuration: 66, mediaTime: 1024}, 15360, 1000))
          .toBe((1024 - 1013) / 15360);
    });

    it('gets the timescale of the movie', () => {
      expect(Mp4BoxParsers.parseMVHDTimescale(
          makeReader([1, 2, 1000, 3]), /* version= */ 0)).toBe(1000);
      expect(Mp4BoxParsers.parseMVHDTimescale(
          makeReader([0, 1, 0, 2, 1000]), /* version= */ 1)).toBe(1000);
    });
  });
});
