/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// TransmuxerWorker is a worker-only entry point, not part of the main app
// dependency graph, so require it explicitly to load it in the test bundle.
goog.require('shaka.transmuxer.TransmuxerWorker');

describe('TransmuxerWorker', () => {
  const Util = shaka.test.Util;

  /** @type {!shaka.transmuxer.TransmuxerWorker} */
  let worker;

  /** @type {!Array<{message: ?, transfer: ?}>} */
  let posted;

  /** @type {?} */
  let originalPostMessage;

  /** @type {!MessageChannel} */
  let channel;

  beforeEach(() => {
    posted = [];
    // The worker replies via self.postMessage(). In a browser (not a real
    // Worker) self === window and window.postMessage has a different
    // signature, so capture the calls instead of dispatching them. They still
    // go through a MessageChannel so that transferred buffers are really
    // detached, as they are in a worker.
    channel = new MessageChannel();
    originalPostMessage = self.postMessage;
    self.postMessage = (message, transfer) => {
      channel.port1.postMessage(
          message, /** @type {!Array<!Transferable>} */(transfer || []));
      posted.push({message: message, transfer: transfer});
    };
    worker = new shaka.transmuxer.TransmuxerWorker();
  });

  afterEach(() => {
    self.postMessage = originalPostMessage;
    channel.port1.close();
    channel.port2.close();
  });

  /**
   * @param {number} id
   * @param {string} mimeType
   * @suppress {visibility}
   */
  function init(id, mimeType) {
    worker.onInit_({'id': id, 'mimeType': mimeType});
  }

  /**
   * @param {!Object} msg
   * @suppress {visibility}
   */
  function initWith(msg) {
    worker.onInit_(msg);
  }

  /**
   * @param {number} id
   * @return {?shaka.extern.Transmuxer}
   * @suppress {visibility}
   */
  function storedTransmuxer(id) {
    return worker.transmuxers_.get(id) || null;
  }

  /**
   * @param {!Object} msg
   * @return {!Promise}
   * @suppress {visibility}
   */
  function transmux(msg) {
    return worker.onTransmux_(msg);
  }

  /**
   * @param {number} id
   * @param {!ArrayBuffer} data
   * @param {string} contentType
   * @return {!Object}
   */
  function transmuxMessage(id, data, contentType) {
    return {
      'id': id,
      'reqId': 0,
      'data': data,
      'streamProps': {
        'id': 1,
        'codecs': 'mp4a.40.2',
        'channelsCount': null,
        'audioSamplingRate': null,
        'height': null,
        'width': null,
        'language': 'en',
      },
      'refProps': {
        'discontinuitySequence': 0,
        'startTime': 0,
        'endTime': 6,
        'uris': ['test.aac'],
      },
      'duration': 6,
      'contentType': contentType,
    };
  }

  // Regression test for issue #10347: raw AAC segments carry an Apple
  // `com.apple.streaming.transportStreamTimestamp` ID3 frame. Parsing it goes
  // through StringUtils.fromUTF8, which calls DeviceFactory.getDevice(). If the
  // worker bundle has no device registered, getDevice() returns undefined and
  // this throws. This drives that exact path with a real fixture.
  it('handles raw AAC that carries an ID3 timestamp frame', async () => {
    const data = await Util.fetch(
        '/base/test/test/assets/hls-raw-aac/fileSequence0.aac');

    init(1, 'audio/aac');
    await transmux(transmuxMessage(1, data, 'audio'));

    expect(posted.length).toBe(1);
    expect(posted[0].message['cmd']).toBe('transmuxed');
    expect(posted[0].message['reqId']).toBe(0);
  });

  // Regression test for issue #11100: the transmuxer caches each stream's init
  // segment and returns it again when ABR switches back to that stream. The
  // worker must not transfer it, or the cached buffer is detached and the next
  // reply for that stream fails.
  it('sends the init segment again when a stream is revisited', async () => {
    const data = await Util.fetch(
        '/base/test/test/assets/hls-raw-aac/fileSequence0.aac');

    init(1, 'audio/aac');
    const streamIds = [1, 2, 1];
    for (let i = 0; i < streamIds.length; i++) {
      // Each request transfers its data, so send a fresh copy every time.
      const copy = shaka.util.BufferUtils.toArrayBuffer(
          shaka.util.Uint8ArrayUtils.concat(data));
      const msg = transmuxMessage(1, copy, 'audio');
      msg['reqId'] = i;
      msg['streamProps']['id'] = streamIds[i];
      // eslint-disable-next-line no-await-in-loop
      await transmux(msg);
    }

    expect(posted.length).toBe(3);
    for (let i = 0; i < posted.length; i++) {
      const message = posted[i].message;
      expect(message['cmd']).toBe('transmuxed');
      expect(message['reqId']).toBe(i);
      expect(message['output']['init'].byteLength).toBeGreaterThan(0);
    }
  });

  describe('plugin selection', () => {
    const PluginPriority = shaka.transmuxer.TransmuxerEngine.PluginPriority;
    const TransmuxerEngine = shaka.transmuxer.TransmuxerEngine;
    const fakeMimeType = 'video/x-shaka-fake-worker-transmux';

    beforeEach(() => {
      TransmuxerEngine.registerTransmuxer(fakeMimeType, () => {
        throw new Error('optional runtime not loaded');
      }, PluginPriority.APPLICATION);
      TransmuxerEngine.registerTransmuxer(fakeMimeType,
          () => /** @type {!shaka.extern.Transmuxer} */ ({
            fallback: true,
            destroy: () => {},
          }),
          PluginPriority.FALLBACK);
    });

    afterEach(() => {
      TransmuxerEngine.unregisterTransmuxer(
          fakeMimeType, PluginPriority.APPLICATION);
      TransmuxerEngine.unregisterTransmuxer(
          fakeMimeType, PluginPriority.FALLBACK);
    });

    it('builds the plugin at the priority the main thread chose', () => {
      initWith({
        'id': 7,
        'mimeType': fakeMimeType,
        'priority': PluginPriority.FALLBACK,
      });

      expect(storedTransmuxer(7)).toEqual(
          jasmine.objectContaining({fallback: true}));
    });

    it('answers unavailable when the chosen plugin throws on construction',
        async () => {
          expect(() => initWith({
            'id': 8,
            'mimeType': fakeMimeType,
            'priority': PluginPriority.APPLICATION,
          })).not.toThrow();
          expect(storedTransmuxer(8)).toBe(null);

          await transmux(transmuxMessage(8, new ArrayBuffer(4), 'video'));

          expect(posted.length).toBe(1);
          expect(posted[0].message).toEqual(
              {'cmd': 'unavailable', 'id': 8, 'reqId': 0});
        });

    it('answers unavailable when no plugin is registered at the priority',
        async () => {
          initWith({
            'id': 9,
            'mimeType': fakeMimeType,
            'priority': PluginPriority.PREFERRED,
          });

          await transmux(transmuxMessage(9, new ArrayBuffer(4), 'video'));

          expect(posted.length).toBe(1);
          expect(posted[0].message['cmd']).toBe('unavailable');
        });
  });

  it('posts an error when transmuxing before init', async () => {
    await transmux(transmuxMessage(1, new ArrayBuffer(4), 'audio'));

    expect(posted.length).toBe(1);
    expect(posted[0].message['cmd']).toBe('error');
    expect(posted[0].message['error']['code'])
        .toBe(shaka.util.Error.Code.TRANSMUXING_FAILED);
  });
});
