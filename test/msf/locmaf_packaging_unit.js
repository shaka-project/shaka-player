/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

filterDescribe('shaka.msf.packaging.Locmaf', isMSFSupported, () => {
  const Field = shaka.msf.LOCMAFParser.Field;
  const Util = shaka.test.Util;
  const BufferUtils = shaka.util.BufferUtils;

  /**
   * A clear CMAF Header: one trak of AVC at a 90 kHz timescale, whose trex
   * declares track_ID 2 and no sample defaults.
   * @type {!Uint8Array}
   */
  let clearInit;

  /**
   * A protected CMAF Header: one trak at a 12288 timescale, whose trex
   * declares track_ID 1 and a 512-tick default duration, and whose tenc
   * declares an 8-byte per-sample IV.
   * @type {!Uint8Array}
   */
  let protectedInit;

  /** @type {!Uint8Array} */
  let audioInit;

  beforeAll(async () => {
    audioInit = BufferUtils.toUint8(
        await Util.fetch('/base/test/test/assets/sintel-audio-init.mp4'));
    clearInit = BufferUtils.toUint8(
        await Util.fetch('/base/test/test/assets/cea-init.mp4'));
    protectedInit = BufferUtils.toUint8(await Util.fetch(
        '/base/test/test/assets/encrypted-sintel-video-init.mp4'));
  });

  /**
   * @param {!Object=} overrides
   * @return {msfCatalog.Track}
   */
  function makeTrack(overrides) {
    return /** @type {msfCatalog.Track} */ (Object.assign({
      name: 'video-1080p_locmaf',
      packaging: 'locmaf',
      packagingMetadata: 'version=0.4',
      isLive: true,
      codec: 'avc1.42E01E',
    }, overrides || {}));
  }

  /**
   * @param {msfCatalog.Track} track
   * @param {!Uint8Array} initData
   * @return {{
   *   packaging: !shaka.extern.MsfPackaging,
   *   description: ?shaka.extern.MsfTrackDescription,
   * }}
   */
  function describe_(track, initData) {
    const packaging = shaka.msf.PackagingRegistry.create('locmaf');
    goog.asserts.assert(packaging, 'locmaf packaging must be registered');
    return {packaging, description: packaging.describeTrack(track, initData)};
  }

  /**
   * Encodes a draft-18 variable-length integer, the vi64 every supported MOQT
   * draft uses.
   *
   * @param {number} value
   * @return {!Uint8Array}
   */
  function varint(value) {
    const writer = new shaka.util.DataViewWriter(
        16, shaka.util.DataViewWriter.Endianness.BIG_ENDIAN);
    new shaka.msf.draft18.Codec().encodeVarInt(writer, BigInt(value));
    return writer.getBytes();
  }

  /**
   * Builds a full-header LOCMAF object payload. Fields are emitted in
   * ascending ID order, and every value here is small enough to be an
   * unsigned vi64 or a byte string.
   *
   * @param {!Object<number, (number|!Array<number>|!Uint8Array)>} fields
   * @param {number} payloadLength
   * @return {!Uint8Array}
   */
  function fullObject(fields, payloadLength) {
    const ids = Object.keys(fields).map(Number).sort((a, b) => a - b);
    /** @type {!Array<!Uint8Array>} */
    const tuples = [];
    for (const id of ids) {
      const value = fields[id];
      if (id % 2 === 0) {
        tuples.push(varint(id), varint(/** @type {number} */ (value)));
      } else {
        const bytes = ArrayBuffer.isView(value) ?
            /** @type {!Uint8Array} */ (value) :
            shaka.util.Uint8ArrayUtils.concat(
                ...(/** @type {!Array<number>} */ (value)).map(varint));
        tuples.push(varint(id), varint(bytes.byteLength), bytes);
      }
    }

    const block = shaka.util.Uint8ArrayUtils.concat(...tuples);
    return shaka.util.Uint8ArrayUtils.concat(
        varint(2), varint(block.byteLength), block,
        new Uint8Array(payloadLength));
  }

  /**
   * @param {!Uint8Array} data
   * @return {!shaka.extern.MsfObject}
   */
  function object(data) {
    return {
      trackAlias: BigInt(1),
      location: {
        group: BigInt(0),
        object: BigInt(0),
        subgroup: BigInt(0),
      },
      data,
      extensions: null,
      status: null,
      payloadReadStartMs: 0,
      receiveTimestampMs: 0,
    };
  }

  /**
   * @param {!Uint8Array} data
   * @return {!{order: !Array<string>, boxes: !Map<string, !Uint8Array>}}
   */
  function walk(data) {
    /** @type {!Array<string>} */
    const order = [];
    /** @type {!Map<string, !Uint8Array>} */
    const boxes = new Map();
    const view = BufferUtils.toDataView(data);
    const descend = (start, end) => {
      let offset = start;
      while (offset < end) {
        const size = view.getUint32(offset);
        const name = String.fromCharCode(
            data[offset + 4], data[offset + 5],
            data[offset + 6], data[offset + 7]);
        order.push(name);
        boxes.set(name, data.subarray(offset + 8, offset + size));
        if (name === 'moof' || name === 'traf') {
          descend(offset + 8, offset + size);
        }
        offset += size;
      }
    };
    descend(0, data.byteLength);
    return {order, boxes};
  }

  /**
   * @param {!Uint8Array} bytes
   * @param {number} offset
   * @return {number}
   */
  function uint32(bytes, offset) {
    return BufferUtils.toDataView(bytes).getUint32(offset);
  }

  /**
   * Returns a copy of a single-trak CMAF Header with an `edts` holding a
   * one-entry offset `elst` appended to its trak, growing the moov and trak
   * sizes to match.
   *
   * @param {!Uint8Array} init
   * @return {!Uint8Array}
   */
  function withEditList(init) {
    const edts = new Uint8Array([
      0x00, 0x00, 0x00, 0x24, 0x65, 0x64, 0x74, 0x73,
      0x00, 0x00, 0x00, 0x1c, 0x65, 0x6c, 0x73, 0x74,
      0x00, 0x00, 0x00, 0x00, // version 0, no flags
      0x00, 0x00, 0x00, 0x01, // one entry
      0x00, 0x00, 0x00, 0x00, // segment_duration
      0x00, 0x00, 0x0b, 0xb8, // media_time
      0x00, 0x01, 0x00, 0x00, // media_rate 1.0
    ]);

    /**
     * @param {number} start
     * @param {number} end
     * @param {string} name
     * @return {number}
     */
    const find = (start, end, name) => {
      let offset = start;
      while (offset < end) {
        const type = String.fromCharCode(...init.subarray(offset + 4,
            offset + 8));
        if (type === name) {
          return offset;
        }
        offset += uint32(init, offset);
      }
      throw new Error(`No ${name} box`);
    };
    const moov = find(0, init.byteLength, 'moov');
    const trak = find(moov + 8, moov + uint32(init, moov), 'trak');
    const trakEnd = trak + uint32(init, trak);

    const result = shaka.util.Uint8ArrayUtils.concat(
        init.subarray(0, trakEnd), edts, init.subarray(trakEnd));
    const view = BufferUtils.toDataView(result);
    view.setUint32(moov, uint32(init, moov) + edts.byteLength);
    view.setUint32(trak, uint32(init, trak) + edts.byteLength);
    return result;
  }

  describe('describeTrack', () => {
    it('describes the track the way a cmaf track is described', () => {
      const {description} = describe_(makeTrack(), clearInit);
      expect(description).not.toBe(null);
      expect(description.basicInfo.codecs).toBe('avc1.64001E');
      expect(description.basicInfo.timescale).toBe(90000);

      // A LOCMAF object is not self-describing, so unlike a LOC track this
      // one does carry an initialization segment -- the same one a cmaf
      // track of the same source would.
      const reference = description.initSegmentReference;
      expect(reference).not.toBe(null);
      expect(reference.timescale).toBe(90000);
      goog.asserts.assert(reference.segmentData, 'Null segmentData!');
      expect(BufferUtils.toUint8(reference.segmentData)).toEqual(clearInit);
    });

    it('skips a track whose LOCMAF version is unsupported', () => {
      // The wire bytes give no way to detect a version change that
      // reinterprets them, so the track is left to its cmaf twin.
      const {description} = describe_(
          makeTrack({packagingMetadata: 'version=0.3'}), clearInit);
      expect(description).toBe(null);
    });

    it('skips a track with no packagingMetadata at all', () => {
      const track = makeTrack();
      delete track['packagingMetadata'];
      expect(describe_(track, clearInit).description).toBe(null);
    });

    it('skips a track whose packagingMetadata has no version key', () => {
      const {description} = describe_(
          makeTrack({packagingMetadata: 'streamMapping=group'}), clearInit);
      expect(description).toBe(null);
    });

    it('ignores other keys and takes the first version', () => {
      const {description} = describe_(makeTrack({
        packagingMetadata: 'future=1;version=0.4;version=0.3',
      }), clearInit);
      expect(description).not.toBe(null);
    });

    it('ignores the retired locmafVersion field', () => {
      const track = makeTrack({locmafVersion: '0.4'});
      delete track['packagingMetadata'];
      expect(describe_(track, clearInit).description).toBe(null);
    });

    it('skips a track with no initialization data', () => {
      // Every omitted field falls back to a trex default, so there is nothing
      // to reconstruct against.
      const {description} = describe_(makeTrack(), new Uint8Array(0));
      expect(description).toBe(null);
    });
  });

  describe('the segmenter', () => {
    it('marks only the Group start as independently decodable video', () => {
      const {packaging} = describe_(makeTrack(), clearInit);
      const segmenter = packaging.createSegmenter();
      const data = fullObject({
        [Field.TFHD_DEFAULT_SAMPLE_DURATION]: 3000,
        [Field.TFDT_BASE_MEDIA_DECODE_TIME]: 90000,
        [Field.TRUN_SAMPLE_COUNT]: 1,
      }, /* payloadLength= */ 5);

      expect(segmenter.push(object(data))[0].independent).toBe(true);
      const following = object(data);
      following.location.object = BigInt(1);
      expect(segmenter.push(following)[0].independent).toBe(false);

      const nextGroup = object(data);
      nextGroup.location.group = BigInt(1);
      expect(segmenter.push(nextGroup)[0].independent).toBe(true);
    });

    it('keeps audio objects independently decodable within a Group', () => {
      const {packaging} = describe_(
          makeTrack({codec: 'mp4a.40.2'}), audioInit);
      const segmenter = packaging.createSegmenter();
      const data = fullObject({
        [Field.TFHD_DEFAULT_SAMPLE_DURATION]: 1024,
        [Field.TFDT_BASE_MEDIA_DECODE_TIME]: 0,
        [Field.TRUN_SAMPLE_COUNT]: 1,
      }, /* payloadLength= */ 5);

      expect(segmenter.push(object(data))[0].independent).toBe(true);
      const following = object(data);
      following.location.object = BigInt(1);
      expect(segmenter.push(following)[0].independent).toBe(true);
    });

    it('reconstructs a chunk using the trex track ID', () => {
      const {packaging, description} = describe_(makeTrack(), clearInit);
      expect(description).not.toBe(null);

      const segments = packaging.createSegmenter().push(object(fullObject({
        [Field.TFHD_DEFAULT_SAMPLE_DURATION]: 3000,
        [Field.TFDT_BASE_MEDIA_DECODE_TIME]: 90000,
        [Field.TRUN_SAMPLE_COUNT]: 1,
      }, /* payloadLength= */ 5)));

      expect(segments.length).toBe(1);
      const segment = segments[0];
      expect(segment.startTime).toBe(1);
      expect(segment.duration).toBeCloseTo(1 / 30, 6);
      // A CMAF chunk carries its own timing and cannot be discontinuous.
      expect(segment.timestampOffset).toBe(0);
      expect(segment.discontinuitySequence).toBe(-1);

      const {boxes} = walk(segment.data);
      // The track ID comes from the CMAF Header's trex, not the wire.
      expect(uint32(boxes.get('tfhd'), 4)).toBe(2);
      expect(uint32(boxes.get('tfhd'), 8)).toBe(3000);
      expect(boxes.get('mdat').byteLength).toBe(5);
    });

    it('falls back to the trex sample duration', () => {
      // The protected fixture's trex declares 512 ticks, so a chunk that
      // omits every duration field still has one.
      const {packaging, description} =
          describe_(makeTrack(), protectedInit);
      expect(description).not.toBe(null);

      const segments = packaging.createSegmenter().push(object(fullObject({
        [Field.SENC_INITIALIZATION_VECTOR]: new Uint8Array(
            [1, 2, 3, 4, 5, 6, 7, 8]),
        [Field.SENC_SUBSAMPLE_COUNT]: [1],
        [Field.SENC_BYTES_OF_CLEAR_DATA]: [16],
        [Field.SENC_BYTES_OF_PROTECTED_DATA]: [100],
        [Field.TFDT_BASE_MEDIA_DECODE_TIME]: 0,
        [Field.TRUN_SAMPLE_COUNT]: 1,
      }, /* payloadLength= */ 116)));

      expect(segments.length).toBe(1);
      expect(segments[0].duration).toBeCloseTo(512 / 12288, 6);
    });

    it('reconstructs the CENC boxes of a protected track', () => {
      const {packaging} = describe_(makeTrack(), protectedInit);
      const segments = packaging.createSegmenter().push(object(fullObject({
        [Field.SENC_INITIALIZATION_VECTOR]: new Uint8Array(
            [1, 2, 3, 4, 5, 6, 7, 8]),
        [Field.SENC_SUBSAMPLE_COUNT]: [1],
        [Field.SENC_BYTES_OF_CLEAR_DATA]: [16],
        [Field.SENC_BYTES_OF_PROTECTED_DATA]: [100],
        [Field.TFDT_BASE_MEDIA_DECODE_TIME]: 0,
        [Field.TRUN_SAMPLE_COUNT]: 1,
      }, /* payloadLength= */ 116)));

      const {order, boxes} = walk(segments[0].data);
      expect(order).toEqual(['moof', 'mfhd', 'traf', 'tfhd', 'tfdt', 'trun',
        'saiz', 'saio', 'senc', 'mdat']);

      // The IV size came from the CMAF Header's tenc, not from the object.
      const senc = boxes.get('senc');
      expect(uint32(senc, 4)).toBe(1);
      expect(Array.from(senc.subarray(8, 16))).toEqual([1, 2, 3, 4, 5, 6,
        7, 8]);
      expect(boxes.get('saiz')[4]).toBe(16);
      expect(uint32(boxes.get('saio'), 8)).toBe(145);
    });

    describe('trun version', () => {
      /**
       * @param {!Uint8Array} init
       * @param {string=} codec
       * @return {number}
       */
      function trunVersion(init, codec) {
        const {packaging, description} =
            describe_(makeTrack(codec ? {codec} : {}), init);
        expect(description).not.toBe(null);
        // Non-negative offsets, so only the track decides the version.
        const segments = packaging.createSegmenter().push(object(fullObject({
          [Field.TRUN_SAMPLE_SIZES]: [10],
          [Field.TRUN_SAMPLE_COMPOSITION_TIME_OFFSETS]: [3000, 0],
          [Field.TFHD_DEFAULT_SAMPLE_DURATION]: 3000,
          [Field.TFDT_BASE_MEDIA_DECODE_TIME]: 0,
          [Field.TRUN_SAMPLE_COUNT]: 2,
        }, /* payloadLength= */ 30)));
        return walk(segments[0].data).boxes.get('trun')[0];
      }

      it('is 1 for a video track without an edit list', () => {
        expect(trunVersion(clearInit)).toBe(1);
      });

      it('is 0 for a video track with an edit list', () => {
        expect(trunVersion(withEditList(clearInit))).toBe(0);
      });

      it('is 0 for an audio track', () => {
        expect(trunVersion(audioInit, 'mp4a.40.2')).toBe(0);
      });
    });

    it('produces no segment from a status object', () => {
      const {packaging} = describe_(makeTrack(), clearInit);
      expect(packaging.createSegmenter().push(object(new Uint8Array(0))))
          .toEqual([]);
    });
  });
});
