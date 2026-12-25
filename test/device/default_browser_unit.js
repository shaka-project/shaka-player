/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('DefaultBrowser', () => {
  /* eslint-disable @stylistic/max-len */
  // Legacy Edge carries the token "Edge/"; Chromium-based Edge carries "Edg/".
  const legacyEdge = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/64.0.3282.140 Safari/537.36 Edge/18.17763';
  const chromiumEdge = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36 Edg/153.0.0.0';
  const chrome = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/153.0.0.0 Safari/537.36';
  const firefox = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:155.0) Gecko/20100101 Firefox/155.0';
  const firefoxAndroid = 'Mozilla/5.0 (Android 14; Mobile; rv:132.0) Gecko/132.0 Firefox/132.0';
  const chromeAndroid = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/132.0.0.0 Mobile Safari/537.36';
  const safari = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.6.2 Safari/605.1.15';
  /* eslint-enable @stylistic/max-len */

  const Util = shaka.test.Util;
  const originalUserAgent = navigator.userAgent;
  const originalVendor = navigator.vendor;
  const originalUserAgentData = navigator.userAgentData;
  const originalPlatform = navigator.platform;

  beforeEach(() => {
    // The device type falls back to the real navigator.userAgentData when the
    // fake user agent has no mobile token, so a desktop user agent would be
    // classified as MOBILE on a real Android device.  None of the faked
    // browsers below expose it consistently, so take it out of the picture.
    Util.setUserAgentData(null);
  });

  afterEach(() => {
    Util.setUserAgent(originalUserAgent);
    Util.setVendor(originalVendor);
    Util.setUserAgentData(originalUserAgentData);
    Util.setPlatform(originalPlatform);
  });

  describe('isApplePlatform', () => {
    it('is true for Chrome on a Mac', () => {
      Util.setUserAgent(chrome);
      Util.setVendor('Google Inc.');
      Util.setUserAgentData({platform: 'macOS'});
      expect(new shaka.device.DefaultBrowser().isApplePlatform()).toBe(true);
    });

    it('is true for Firefox on a Mac', () => {
      Util.setUserAgent(firefox);
      Util.setVendor('');
      Util.setPlatform('MacIntel');
      expect(new shaka.device.DefaultBrowser().isApplePlatform()).toBe(true);
    });

    it('is false for Chrome on Windows', () => {
      Util.setUserAgent(legacyEdge);
      Util.setVendor('Google Inc.');
      Util.setUserAgentData({platform: 'Windows'});
      expect(new shaka.device.DefaultBrowser().isApplePlatform()).toBe(false);
    });

    it('is false for Firefox on Linux', () => {
      Util.setUserAgent(firefox);
      Util.setVendor('');
      Util.setPlatform('Linux x86_64');
      expect(new shaka.device.DefaultBrowser().isApplePlatform()).toBe(false);
    });
  });

  // The 0.001 nudge that MediaSourceEngine applies to negative timestamp
  // offsets (https://github.com/shaka-project/shaka-player/issues/1281) keys
  // off BrowserEngine.EDGE, which must mean EdgeHTML and nothing else.  The
  // matching integration test measures the real SourceBuffer behaviour that
  // justifies leaving every other engine out.
  // Measured in the DASH @endNumber integration tests that detach the audio
  // of a video-only tail.
  describe('supportsSourceBufferRemoval', () => {
    it('is true for Chrome', () => {
      Util.setUserAgent(chrome);
      Util.setVendor('Google Inc.');
      expect(new shaka.device.DefaultBrowser().supportsSourceBufferRemoval())
          .toBe(true);
    });

    it('is false for Firefox', () => {
      Util.setUserAgent(firefox);
      Util.setVendor('');
      expect(new shaka.device.DefaultBrowser().supportsSourceBufferRemoval())
          .toBe(false);
    });

    it('is false for Safari', () => {
      Util.setUserAgent(safari);
      Util.setVendor('Apple Computer, Inc.');
      expect(new shaka.device.DefaultBrowser().supportsSourceBufferRemoval())
          .toBe(false);
    });
  });

  // Without the seek, Chromium freezes the video until the next keyframe when
  // the buffer is cleared on a quality switch.
  describe('requiresSeekAfterBufferReplacement', () => {
    const ContentType = shaka.util.ManifestParserUtils.ContentType;

    it('is false for audio, which has keyframes all the time', () => {
      Util.setUserAgent(chrome);
      Util.setVendor('Google Inc.');
      const device = new shaka.device.DefaultBrowser();
      expect(device.requiresSeekAfterBufferReplacement(
          ContentType.AUDIO)).toBe(false);
    });

    it('is true for Chrome', () => {
      Util.setUserAgent(chrome);
      Util.setVendor('Google Inc.');
      const device = new shaka.device.DefaultBrowser();
      expect(device.requiresSeekAfterBufferReplacement(
          ContentType.VIDEO)).toBe(true);
    });

    it('is true for Chrome on Android', () => {
      Util.setUserAgent(chromeAndroid);
      Util.setVendor('Google Inc.');
      const device = new shaka.device.DefaultBrowser();
      expect(device.requiresSeekAfterBufferReplacement(
          ContentType.VIDEO)).toBe(true);
    });

    it('is true for Chromium-based Edge', () => {
      Util.setUserAgent(chromiumEdge);
      Util.setVendor('Google Inc.');
      const device = new shaka.device.DefaultBrowser();
      expect(device.requiresSeekAfterBufferReplacement(
          ContentType.VIDEO)).toBe(true);
    });

    it('is false for Firefox', () => {
      Util.setUserAgent(firefox);
      Util.setVendor('');
      const device = new shaka.device.DefaultBrowser();
      expect(device.requiresSeekAfterBufferReplacement(
          ContentType.VIDEO)).toBe(false);
    });
  });

  describe('requiresTimestampOffsetFudge', () => {
    it('is true for legacy Edge', () => {
      Util.setUserAgent(legacyEdge);
      Util.setVendor('');
      const device = new shaka.device.DefaultBrowser();
      expect(device.getBrowserEngine())
          .toBe(shaka.device.IDevice.BrowserEngine.EDGE);
      expect(device.requiresTimestampOffsetFudge()).toBe(true);
    });

    it('is false for Chromium-based Edge', () => {
      Util.setUserAgent(chromiumEdge);
      Util.setVendor('Google Inc.');
      const device = new shaka.device.DefaultBrowser();
      expect(device.getBrowserEngine())
          .toBe(shaka.device.IDevice.BrowserEngine.CHROMIUM);
      expect(device.requiresTimestampOffsetFudge()).toBe(false);
    });

    it('is false for Chrome', () => {
      Util.setUserAgent(chrome);
      Util.setVendor('Google Inc.');
      expect(new shaka.device.DefaultBrowser().requiresTimestampOffsetFudge())
          .toBe(false);
    });

    it('is false for Firefox', () => {
      Util.setUserAgent(firefox);
      Util.setVendor('');
      expect(new shaka.device.DefaultBrowser().requiresTimestampOffsetFudge())
          .toBe(false);
    });

    it('is false for Safari', () => {
      Util.setUserAgent(safari);
      Util.setVendor('Apple Computer, Inc.');
      expect(new shaka.device.DefaultBrowser().requiresTimestampOffsetFudge())
          .toBe(false);
    });
  });

  // See: https://github.com/shaka-project/shaka-player/issues/6111
  describe('isStreamSupported', () => {
    /**
     * @param {string} codecs
     * @param {boolean} encrypted
     * @return {shaka.extern.Stream}
     */
    function audioStream(codecs, encrypted) {
      return /** @type {shaka.extern.Stream} */ ({
        type: 'audio',
        codecs,
        encrypted,
      });
    }

    it('rejects encrypted Opus on Firefox Android', () => {
      Util.setUserAgent(firefoxAndroid);
      Util.setVendor('');
      const device = new shaka.device.DefaultBrowser();
      expect(device.isStreamSupported(audioStream('opus', true))).toBe(false);
      expect(device.isStreamSupported(audioStream('opus', false))).toBe(true);
      expect(device.isStreamSupported(audioStream('mp4a.40.2', true)))
          .toBe(true);
    });

    it('accepts encrypted Opus elsewhere', () => {
      Util.setUserAgent(firefox);
      Util.setVendor('');
      expect(new shaka.device.DefaultBrowser().isStreamSupported(
          audioStream('opus', true))).toBe(true);
      Util.setUserAgent(chromeAndroid);
      Util.setVendor('Google Inc.');
      expect(new shaka.device.DefaultBrowser().isStreamSupported(
          audioStream('opus', true))).toBe(true);
    });

    it('accepts H.264 above FHD', () => {
      Util.setUserAgent(chrome);
      Util.setVendor('Google Inc.');
      const stream = /** @type {shaka.extern.Stream} */ ({
        type: 'video',
        codecs: 'avc1.640033',
        width: 3840,
        height: 2160,
      });
      expect(new shaka.device.DefaultBrowser().isStreamSupported(stream))
          .toBe(true);
    });
  });
});
