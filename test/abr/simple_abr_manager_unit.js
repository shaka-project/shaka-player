/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('SimpleAbrManager', () => {
  const sufficientBWMultiplier = 1.06;
  const defaultBandwidthEstimate = 500e3; // 500kbps

  /** @type {shaka.extern.AbrConfiguration} */
  let config;
  /** @type {!jasmine.Spy} */
  let switchCallback;
  /** @type {!jasmine.Spy} */
  let restrictVideoCallback;
  /** @type {!shaka.abr.SimpleAbrManager} */
  let abrManager;
  /** @type {shaka.extern.Manifest} */
  let manifest;
  /** @type {!Array<shaka.extern.Variant>} */
  let variants;
  /**
   * The time, in milliseconds, of the clock the manager times switches with.
   * @type {number}
   */
  let nowMs;

  beforeEach(() => {
    nowMs = 0;
    spyOn(window.performance, 'now').and.callFake(() => nowMs);
    switchCallback = jasmine.createSpy('switchCallback');
    restrictVideoCallback = jasmine.createSpy('restrictVideoCallback');

    // Keep unsorted.
    manifest = shaka.test.ManifestGenerator.generate((manifest) => {
      manifest.addVariant(100, (variant) => {
        variant.bandwidth = 4e5;  // 400 kbps
        variant.addAudio(0);
        variant.addVideo(1);
      });
      manifest.addVariant(101, (variant) => {
        variant.bandwidth = 1e6;  // 1000 kbps
        variant.addAudio(2);
        variant.addVideo(3);
      });
      manifest.addVariant(102, (variant) => {
        variant.bandwidth = 5e5;  // 500 kbps
        variant.addAudio(4);
        variant.addVideo(5);
      });
      manifest.addVariant(103, (variant) => {
        variant.bandwidth = 2e6;
        variant.addAudio(6);
        variant.addVideo(7);
      });
      manifest.addVariant(104, (variant) => {
        variant.bandwidth = 2e6;  // Identical on purpose.
        variant.addAudio(8);
        variant.addVideo(9);
      });
      manifest.addVariant(105, (variant) => {
        variant.bandwidth = 6e5;
        variant.addAudio(10);
        variant.addVideo(11);
      });
      manifest.addTextStream(20);
      manifest.addTextStream(21);
    });

    config = shaka.util.PlayerConfiguration.createDefault().abr;
    config.defaultBandwidthEstimate = defaultBandwidthEstimate;
    config.useNetworkInformation = false;
    config.minTimeToSwitch = 0;

    variants = manifest.variants;

    abrManager = new shaka.abr.SimpleAbrManager();
    abrManager.init(shaka.test.Util.spyFunc(switchCallback),
        shaka.test.Util.spyFunc(restrictVideoCallback));
    abrManager.configure(config);
    abrManager.setVariants(variants, false);
  });

  afterEach(() => {
    abrManager.stop();
  });

  it('can choose audio and video Streams right away', () => {
    const chosen = abrManager.chooseVariant();
    expect(chosen).not.toBe(null);
  });

  it('uses custom default estimate', () => {
    config.defaultBandwidthEstimate = 3e6;
    abrManager.configure(config);
    const chosen = abrManager.chooseVariant();
    expect(chosen.id).toBe(103);
  });

  it('can handle empty variants', () => {
    abrManager.setVariants([], false);
    const chosen = abrManager.chooseVariant();
    expect(chosen).toBe(null);
  });

  it('can choose from audio only variants', () => {
    manifest = shaka.test.ManifestGenerator.generate((manifest) => {
      manifest.addVariant(0, (variant) => {
        variant.bandwidth = 4e5;
        variant.addAudio(0);
      });
      manifest.addVariant(1, (variant) => {
        variant.bandwidth = 1e6;
        variant.addAudio(2);
      });
    });

    abrManager.setVariants(manifest.variants, false);
    const chosen = abrManager.chooseVariant();
    expect(chosen).not.toBe(null);
    expect(chosen.audio).not.toBe(null);
    expect(chosen.video).toBe(null);
  });

  it('can choose from video only variants', () => {
    manifest = shaka.test.ManifestGenerator.generate((manifest) => {
      manifest.addVariant(0, (variant) => {
        variant.bandwidth = 4e5;
        variant.addVideo(0);
      });
      manifest.addVariant(1, (variant) => {
        variant.bandwidth = 1e6;
        variant.addVideo(2);
      });
    });

    abrManager.setVariants(manifest.variants, false);
    const chosen = abrManager.chooseVariant();
    expect(chosen).not.toBe(null);
    expect(chosen.audio).toBe(null);
    expect(chosen.video).not.toBe(null);
  });

  for (const bandwidth of [5e5, 6e5]) {
    // Simulate some segments being downloaded just above the desired
    // bandwidth.
    const bytesPerSecond = sufficientBWMultiplier * bandwidth / 8.0;

    const bandwidthKbps = bandwidth / 1000.0;
    const description = 'picks correct Variant at ' + bandwidthKbps + ' kbps';

    it(description, () => {
      abrManager.setVariants(variants, false);
      abrManager.chooseVariant();

      abrManager.segmentDownloaded(1000, bytesPerSecond, true);
      abrManager.segmentDownloaded(1000, bytesPerSecond, true);

      abrManager.enable();

      // Make another call to segmentDownloaded() so switchCallback() is
      // called.
      abrManager.segmentDownloaded(1000, bytesPerSecond, true);

      // Expect variants 2 to be chosen for bandwidth = 5e5
      // and variant 5 - for bandwidth = 6e5
      const expectedVariant = (bandwidth == 6e5) ? variants[5] : variants[2];

      expect(switchCallback).toHaveBeenCalledWith(expectedVariant, false, 0);
    });
  }

  it('can handle 0 duration segments', () => {
    // Makes sure bandwidth estimate doesn't get set to NaN
    // when a 0 duration segment is encountered.
    // https://github.com/shaka-project/shaka-player/issues/582
    const bandwidth = 5e5;
    const bytesPerSecond = sufficientBWMultiplier * bandwidth / 8.0;

    abrManager.setVariants(variants, false);
    abrManager.chooseVariant();

    // 0 duration segment shouldn't cause us to get stuck on the lowest variant
    abrManager.segmentDownloaded(0, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    abrManager.enable();

    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    expect(abrManager.getBandwidthEstimate()).toBeTruthy();
  });

  it('picks lowest variant when there is insufficient bandwidth', () => {
    const bandwidth = 2e6;

    abrManager.setVariants(variants, false);
    abrManager.chooseVariant();

    // Simulate some segments being downloaded just above the desired
    // bandwidth.
    const bytesPerSecond = sufficientBWMultiplier * bandwidth / 8.0;

    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    abrManager.enable();

    // Make another call to segmentDownloaded() so switchCallback() is
    // called.
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    // Expect variants 4 to be chosen
    const expectedVariant = variants[3];

    expect(switchCallback).toHaveBeenCalledWith(expectedVariant, false, 0);
  });

  it('does not call switchCallback() if not enabled', () => {
    const bandwidth = 5e5;
    const bytesPerSecond = sufficientBWMultiplier * bandwidth / 8.0;

    abrManager.setVariants(variants, false);
    abrManager.chooseVariant();

    // Don't enable AbrManager.
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    expect(switchCallback).not.toHaveBeenCalled();
  });

  it('does not call switchCallback() in switch interval', () => {
    let bandwidth = 5e5;
    let bytesPerSecond = sufficientBWMultiplier * bandwidth / 8.0;

    abrManager.setVariants(variants, false);
    abrManager.chooseVariant();

    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    abrManager.enable();

    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    expect(switchCallback).toHaveBeenCalled();
    switchCallback.calls.reset();

    // Simulate drop in bandwidth.
    bandwidth = 2e6;
    bytesPerSecond = sufficientBWMultiplier * bandwidth / 8.0;

    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    // Stay inside switch interval.
    nowMs = (config.switchInterval - 2) * 1e3;
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    expect(switchCallback).not.toHaveBeenCalled();

    // Move outside switch interval.
    nowMs = (config.switchInterval + 2) * 1e3;
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    expect(switchCallback).toHaveBeenCalled();
  });

  it('switches after the switch interval when the system clock is set back',
      () => {
        // Date.now() follows the system clock, which can be set back while
        // the content plays.
        let wallMs = Date.UTC(2026, 0, 1);
        spyOn(Date, 'now').and.callFake(() => wallMs);

        let bandwidth = 5e5;
        let bytesPerSecond = sufficientBWMultiplier * bandwidth / 8.0;

        abrManager.setVariants(variants, false);
        abrManager.chooseVariant();

        abrManager.segmentDownloaded(1000, bytesPerSecond, true);
        abrManager.segmentDownloaded(1000, bytesPerSecond, true);

        abrManager.enable();

        abrManager.segmentDownloaded(1000, bytesPerSecond, true);
        expect(switchCallback).toHaveBeenCalled();
        switchCallback.calls.reset();

        // Simulate a rise in bandwidth.
        bandwidth = 2e6;
        bytesPerSecond = sufficientBWMultiplier * bandwidth / 8.0;
        for (let i = 0; i < 7; i++) {
          abrManager.segmentDownloaded(1000, bytesPerSecond, true);
        }

        // The system clock is set back an hour, and then the switch interval
        // passes.
        wallMs -= 3600 * 1e3;
        nowMs = (config.switchInterval + 2) * 1e3;
        wallMs += nowMs;
        abrManager.segmentDownloaded(1000, bytesPerSecond, true);

        expect(switchCallback).toHaveBeenCalled();
      });

  it('does not clear the buffer on upgrade', () => {
    // Simulate some segments being downloaded at a high rate, to trigger an
    // upgrade.
    const bandwidth = 5e5;
    const bytesPerSecond = sufficientBWMultiplier * bandwidth / 8.0;

    abrManager.setVariants(variants, false);
    abrManager.chooseVariant();

    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    abrManager.enable();

    // Make another call to segmentDownloaded(). switchCallback() will be
    // called to upgrade.
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    // The second parameter is missing to indicate that the buffer should not be
    // cleared.
    expect(switchCallback).toHaveBeenCalledWith(jasmine.any(Object), false, 0);
  });

  it('does clear the buffer on upgrade with safeMargin to 4', () => {
    // Simulate some segments being downloaded at a high rate, to trigger an
    // upgrade.
    const bandwidth = 5e5;
    const bytesPerSecond = sufficientBWMultiplier * bandwidth / 8.0;

    // Set the clear buffer to true and the safe margin to 4.
    config.clearBufferSwitch = true;
    config.safeMarginSwitch = 4;
    abrManager.configure(config);

    abrManager.setVariants(variants, false);
    abrManager.chooseVariant();

    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    abrManager.enable();

    // Make another call to segmentDownloaded(). switchCallback() will be
    // called to upgrade.
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    // The second parameter is missing to indicate that the buffer should not be
    // cleared.
    expect(switchCallback).toHaveBeenCalledWith(jasmine.any(Object), true, 4);
  });

  it('does not clear the buffer on downgrade', () => {
    // Simulate some segments being downloaded at a low rate, to trigger a
    // downgrade.
    const bandwidth = 5e5;
    const bytesPerSecond = sufficientBWMultiplier * bandwidth / 8.0;

    // Set the default high so that the initial choice will be high-quality.
    config.defaultBandwidthEstimate = 4e6;
    abrManager.configure(config);

    abrManager.setVariants(variants, false);
    abrManager.chooseVariant();

    abrManager.segmentDownloaded(1000, bytesPerSecond, true);
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    abrManager.enable();

    // Make another call to segmentDownloaded(). switchCallback() will be
    // called to downgrade.
    abrManager.segmentDownloaded(1000, bytesPerSecond, true);

    // The second parameter is missing to indicate that the buffer should not be
    // cleared.
    expect(switchCallback).toHaveBeenCalledWith(jasmine.any(Object), false, 0);
  });

  it('will respect restrictions', () => {
    manifest = shaka.test.ManifestGenerator.generate((manifest) => {
      manifest.addVariant(10, (variant) => {
        variant.bandwidth = 1e5;
        variant.addVideo(0, (stream) => {
          stream.size(50, 50);
        });
      });
      manifest.addVariant(11, (variant) => {
        variant.bandwidth = 2e5;
        variant.addVideo(1, (stream) => {
          stream.size(200, 200);
        });
      });
    });

    abrManager.setVariants(manifest.variants, false);
    let chosen = abrManager.chooseVariant();
    expect(chosen.id).toBe(11);

    config.restrictions.maxWidth = 100;
    abrManager.configure(config);

    chosen = abrManager.chooseVariant();
    expect(chosen.id).toBe(10);
  });

  it('uses lowest-bandwidth variant when restrictions cannot be met', () => {
    manifest = shaka.test.ManifestGenerator.generate((manifest) => {
      manifest.addVariant(10, (variant) => {
        variant.bandwidth = 1e5;
        variant.addVideo(0, (stream) => {
          stream.size(50, 50);
        });
      });
      manifest.addVariant(11, (variant) => {
        variant.bandwidth = 2e5;
        variant.addVideo(1, (stream) => {
          stream.size(200, 200);
        });
      });
    });

    abrManager.setVariants(manifest.variants, false);
    let chosen = abrManager.chooseVariant();
    expect(chosen.id).toBe(11);

    // This restriction cannot be met, but we shouldn't fail.
    config.restrictions.maxWidth = 1;
    abrManager.configure(config);

    chosen = abrManager.chooseVariant();
    expect(chosen.id).toBe(10);
  });

  describe('restrictToElementSize', () => {
    /** @type {!HTMLVideoElement} */
    let mockVideo;

    /**
     * @param {number} width
     * @param {number} height
     */
    function setElementSize(width, height) {
      Object.defineProperty(mockVideo, 'clientWidth', {
        get: () => width,
        configurable: true,
      });
      Object.defineProperty(mockVideo, 'clientHeight', {
        get: () => height,
        configurable: true,
      });
    }

    /**
     * @param {!Array<!Array<number>>} sizes [width, height] per variant, in
     *   ascending order; the variant id is the index.
     */
    function setLadder(sizes) {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        sizes.forEach(([width, height], index) => {
          manifest.addVariant(index, (variant) => {
            variant.bandwidth = 1e5 * (index + 1);
            variant.addVideo(index, (stream) => {
              stream.size(width, height);
            });
          });
        });
      });
      abrManager.setVariants(manifest.variants, false);
    }

    beforeEach(() => {
      // The element size is only followed with a ResizeObserver.
      if (!('ResizeObserver' in window)) {
        pending('ResizeObserver is not available.');
      }
      mockVideo = /** @type {!HTMLVideoElement} */ (
        document.createElement('video'));
      // Plenty of bandwidth, so only the element size limits the choice.
      config.defaultBandwidthEstimate = 100e6;
      config.restrictToElementSize = true;
      config.ignoreDevicePixelRatio = true;
      abrManager.configure(config);
      abrManager.setMediaElement(mockVideo);
    });

    it('caps a landscape ladder at the smallest variant covering a ' +
       'landscape element', () => {
      setElementSize(500, 281);
      setLadder([[256, 144], [640, 360], [1280, 720], [1920, 1080]]);

      expect(abrManager.chooseVariant().id).toBe(1);
    });

    it('caps a portrait ladder at the smallest variant covering a ' +
       'portrait element', () => {
      setElementSize(281, 500);
      setLadder([[144, 256], [360, 640], [720, 1280], [1080, 1920]]);

      expect(abrManager.chooseVariant().id).toBe(1);
    });

    it('caps a landscape ladder at the smallest variant covering a ' +
       'portrait element', () => {
      setElementSize(281, 500);
      setLadder([[256, 144], [640, 360], [1280, 720], [1920, 1080]]);

      expect(abrManager.chooseVariant().id).toBe(2);
    });
  });

  describe('dropped frame protection', /** @suppress {accessControls} */ () => {
    /** @type {!HTMLVideoElement} */
    let mockVideo;

    beforeEach(() => {
      mockVideo = /** @type {!HTMLVideoElement} */ (
        document.createElement('video'));
      Object.defineProperty(mockVideo, 'paused', {
        get: () => false,
        configurable: true,
      });
      mockVideo.getVideoPlaybackQuality = () => ({
        droppedVideoFrames: 0,
        totalVideoFrames: 0,
        corruptedVideoFrames: 0,
        creationTime: 0,
        totalFrameDelay: 0,
      });

      config.droppedFrames = true;
      config.advanced.droppedFramesThreshold = 0.15;
      config.advanced.droppedFramesInterval = 2;
      config.advanced.droppedFramesBanDuration = 30;
      abrManager.configure(config);
      abrManager.enable();
      abrManager.setMediaElement(mockVideo);
    });

    /**
     * @param {number} dropped
     * @param {number} total
     * @return {!VideoPlaybackQuality}
     */
    function makeQuality(dropped, total) {
      return /** @type {!VideoPlaybackQuality} */ ({
        droppedVideoFrames: dropped,
        totalVideoFrames: total,
        corruptedVideoFrames: 0,
        creationTime: 0,
        totalFrameDelay: 0,
      });
    }

    it('calls disableStreamCallback when drop ratio exceeds threshold', () => {
      // Establish baseline counters.
      mockVideo.getVideoPlaybackQuality = () => makeQuality(0, 100);
      abrManager.checkDroppedFrames_();

      // 20/100 new frames dropped = 20% > 15% threshold.
      mockVideo.getVideoPlaybackQuality = () => makeQuality(20, 200);
      abrManager.checkDroppedFrames_();

      expect(restrictVideoCallback).toHaveBeenCalledWith('video', 30);
    });

    it('does not call disableStreamCallback when drop ratio is below threshold',
        () => {
          // Establish baseline counters.
          mockVideo.getVideoPlaybackQuality = () => makeQuality(0, 100);
          abrManager.checkDroppedFrames_();

          // 10/100 new frames dropped = 10% < 15% threshold.
          mockVideo.getVideoPlaybackQuality = () => makeQuality(10, 200);
          abrManager.checkDroppedFrames_();

          expect(restrictVideoCallback).not.toHaveBeenCalled();
        });

    it('skips ban logic when playbackRate > 1', () => {
      mockVideo.getVideoPlaybackQuality = () => makeQuality(0, 100);
      abrManager.checkDroppedFrames_();

      // High drop ratio at 2x speed — ban logic should be skipped.
      abrManager.playbackRateChanged(2);
      mockVideo.getVideoPlaybackQuality = () => makeQuality(50, 200);
      abrManager.checkDroppedFrames_();

      expect(restrictVideoCallback).not.toHaveBeenCalled();
    });

    it('resets counters when playbackRate > 1 and resumes to 1x', () => {
      mockVideo.getVideoPlaybackQuality = () => makeQuality(0, 100);
      abrManager.checkDroppedFrames_();

      // 2x speed: counters are reset to current values (50, 200).
      abrManager.playbackRateChanged(2);
      mockVideo.getVideoPlaybackQuality = () => makeQuality(50, 200);
      abrManager.checkDroppedFrames_();

      // Back to 1x: 5/100 new drops = 5% < 15% threshold.
      abrManager.playbackRateChanged(1);
      mockVideo.getVideoPlaybackQuality = () => makeQuality(55, 300);
      abrManager.checkDroppedFrames_();

      expect(restrictVideoCallback).not.toHaveBeenCalled();
    });

    it('skips check when paused', () => {
      Object.defineProperty(mockVideo, 'paused', {
        get: () => true,
        configurable: true,
      });

      mockVideo.getVideoPlaybackQuality = () => makeQuality(0, 100);
      abrManager.checkDroppedFrames_();

      mockVideo.getVideoPlaybackQuality = () => makeQuality(50, 200);
      abrManager.checkDroppedFrames_();

      expect(restrictVideoCallback).not.toHaveBeenCalled();
    });

    it('does not start poller when droppedFrames config is disabled', () => {
      config.droppedFrames = false;
      abrManager.configure(config);
      abrManager.setMediaElement(mockVideo);

      // startDroppedFramePoller_() returns early, so no timer is created.
      expect(abrManager.droppedFramePoller_).toBeNull();
    });

    it('skips check when totalVideoFrames is 0', () => {
      mockVideo.getVideoPlaybackQuality = () => makeQuality(0, 0);
      abrManager.checkDroppedFrames_();

      expect(restrictVideoCallback).not.toHaveBeenCalled();
    });
  });

  describe('minimum buffer ahead', /** @suppress {accessControls} */ () => {
    /** @type {(number|null)} */
    let currentBandwidth;

    /** @type {number} */
    let presentationTime;

    /** @type {!Array<!shaka.extern.BufferedRange>} */
    let bufferedRanges;

    beforeEach(() => {
      config.minBufferAheadToUpgrade = 15;
      abrManager.configure(config);

      currentBandwidth = 1e6;
      presentationTime = 100;
      bufferedRanges = [{start: 100, end: 120}];

      /** @type {shaka.extern.AbrManager.PlayerInterface} */
      const playerInterface = {
        getPresentationTime: () => presentationTime,
        getBufferedInfo: () => bufferedRanges,
        getCurrentVariantTotalBandwidth: () => currentBandwidth,
      };

      abrManager.setPlayerInterface(playerInterface);
    });

    it('allows upgrade with sufficient buffer ahead', () => {
      bufferedRanges = [{start: 100, end: 120}];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[3])).toBe(true);
    });

    it('blocks upgrade with insufficient buffer ahead', () => {
      bufferedRanges = [{start: 100, end: 110}];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[3])).toBe(false);
    });

    it('allows upgrade at the exact buffer threshold', () => {
      bufferedRanges = [{start: 100, end: 115}];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[3])).toBe(true);
    });

    it('allows downgrade regardless of buffer', () => {
      bufferedRanges = [];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[0])).toBe(true);
    });

    it('allows equivalent bandwidth regardless of buffer', () => {
      bufferedRanges = [];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[1])).toBe(true);
    });

    it('allows initial selection without a current variant', () => {
      currentBandwidth = null;
      bufferedRanges = [];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[3])).toBe(true);
    });

    it('blocks upgrade when buffer is empty', () => {
      bufferedRanges = [];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[3])).toBe(false);
    });

    it('blocks upgrade when playback is before the buffer', () => {
      bufferedRanges = [{start: 110, end: 140}];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[3])).toBe(false);
    });

    it('blocks upgrade when playback is after the buffer', () => {
      bufferedRanges = [{start: 70, end: 90}];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[3])).toBe(false);
    });

    it('does not count buffered data after a gap', () => {
      bufferedRanges = [
        {start: 100, end: 105},
        {start: 110, end: 140},
      ];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[3])).toBe(false);
    });

    it('uses the range containing playback position', () => {
      presentationTime = 115;
      bufferedRanges = [
        {start: 90, end: 105},
        {start: 110, end: 135},
      ];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[3])).toBe(true);
    });

    it('blocks upgrade when playback is inside a gap', () => {
      presentationTime = 107;
      bufferedRanges = [
        {start: 100, end: 105},
        {start: 110, end: 140},
      ];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[3])).toBe(false);
    });

    it('blocks upgrade at the end of a buffered range', () => {
      presentationTime = 120;
      bufferedRanges = [{start: 100, end: 120}];

      expect(abrManager.isBufferAheadToUpgradeEnough_(
          variants[3])).toBe(false);
    });
  });

  // https://github.com/shaka-project/shaka-player/issues/11101
  describe('when navigator.connection changes between reads', () => {
    let reads = 0;
    /** @type {?ObjectPropertyDescriptor|undefined} */
    let originalDescriptor;

    beforeEach(() => {
      reads = 0;
      const connection = {
        downlink: 10,
        saveData: true,
        addEventListener: () => {},
        removeEventListener: () => {},
      };
      // Usually undefined, since the real getter is on Navigator.prototype.
      originalDescriptor =
          Object.getOwnPropertyDescriptor(navigator, 'connection');
      // Every other read returns null, so a value checked by one read is gone
      // on the next one.
      Object.defineProperty(navigator, 'connection', {
        configurable: true,
        get: () => (reads++ % 2 == 0 ? connection : null),
      });
    });

    afterEach(() => {
      if (originalDescriptor) {
        Object.defineProperty(navigator, 'connection', originalDescriptor);
      } else {
        // Remove the override so the getter on Navigator.prototype is used
        // again.
        delete navigator['connection'];
      }
    });

    it('creates the default configuration', () => {
      expect(() => shaka.util.PlayerConfiguration.createDefault())
          .not.toThrow();
      expect(reads).toBeGreaterThan(0);
    });

    it('creates the AbrManager', () => {
      const manager = new shaka.abr.SimpleAbrManager();
      manager.stop();
      expect(reads).toBeGreaterThan(0);
    });

    it('gets the bandwidth estimate', () => {
      config.useNetworkInformation = true;
      config.preferNetworkInformationBandwidth = true;
      abrManager.configure(config);
      for (let i = 0; i < 4; i++) {
        expect(abrManager.getBandwidthEstimate()).toBeGreaterThan(0);
      }
    });
  });
});
