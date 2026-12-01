/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('LCEVC Integration', () => {
  const Util = shaka.test.Util;

  /** @type {!jasmine.Spy} */
  let onErrorSpy;

  /** @type {!HTMLCanvasElement} */
  let canvas;

  /** @type {!HTMLVideoElement} */
  let video;
  /** @type {shaka.Player} */
  let player;
  /** @type {!shaka.util.EventManager} */
  let eventManager;

  let compiledShaka;

  /** @type {!shaka.test.Waiter} */
  let waiter;

  const seiManifests = {
    FMP4_DASH: '/base/test/test/assets/lcevc-sei/lcevc-sei.mpd',
    FMP4_HLS: '/base/test/test/assets/lcevc-sei/master.m3u8',
    TS_HLS: '/base/test/test/assets/lcevc-sei-ts/master.m3u8',
  };

  const dualTrackScalableManifests = {
    DASH: '/base/test/test/assets/lcevc-dual-track/master.mpd',
    DASH_MULTI_PERIOD:
        '/base/test/test/assets/lcevc-dual-track/multi_period.mpd',
  };

  beforeAll(async () => {
    video = shaka.test.UiUtils.createVideoElement();
    canvas = shaka.test.UiUtils.createCanvasElement();

    document.body.appendChild(video);
    document.body.appendChild(canvas);

    compiledShaka =
        await shaka.test.Loader.loadShaka(getClientArg('uncompiled'));

    // The decoder is only loaded where these tests can run, since it takes
    // enough memory to crash some devices.
    if (!isPlatformUnsupported()) {
      // The decoder is a UMD module.  Hide the AMD loader while it loads, so
      // that it defines the LCEVCdec global instead of an AMD module.
      const define = window['define'];
      window['define'] = undefined;
      try {
        await loadScript('node_modules/lcevc_dec.js/dist/lcevc_dec.min.js');
      } finally {
        window['define'] = define;
      }
    }
  });

  beforeEach(async () => {
    await shaka.test.TestScheme.createManifests(compiledShaka, '_compiled');
    player = new compiledShaka.Player();

    player.attachCanvas(canvas);
    await player.attach(video);

    // Enable the LCEVC enhancement.
    player.configure('lcevc.enabled', true);
    player.configure('lcevc.drawLogo', true);
    player.configure('lcevc.dynamicPerformanceScaling', false);
    player.configure('lcevc.poster', false);

    // Grab event manager from the uncompiled library:
    eventManager = new shaka.util.EventManager();
    waiter = new shaka.test.Waiter(eventManager);
    waiter.setPlayer(player);

    onErrorSpy = jasmine.createSpy('onError');
    onErrorSpy.and.callFake((event) => fail(event.detail));
    eventManager.listen(player, 'error', Util.spyFunc(onErrorSpy));
  });

  afterEach(async () => {
    await player.unload();
    eventManager.release();
    await player.destroy();
  });

  afterAll(() => {
    document.body.removeChild(video);
    document.body.removeChild(canvas);
  });

  /**
   * @param {string} uri
   * @param {boolean=} scalable
   * @return {!Promise}
   */
  async function testPlayback(uri, scalable = false) {
    // Wait for LCEVCdec to finish loading
    await LCEVCdec.ready;

    await player.load(uri);
    await video.play();

    if (scalable) {
      const tracks = player.getVariantTracks();
      const dualScalableTrack = tracks.find((t) => t.codecs.includes('lvc1'));
      if (!dualScalableTrack) {
        throw new Error('Dual scalable track not found but should exist.');
      }
      // Otherwise ABR can switch back to the base-only variant when its
      // bandwidth estimate is low, and no LCEVC data would be decoded.
      player.configure('abr.enabled', false);
      player.selectVariantTrack(dualScalableTrack, /* clearBuffer= */ true);
    }

    // Wait for the video to start playback.  If it takes longer than 10
    // seconds, fail the test.
    await waiter.waitForMovementOrFailOnTimeout(video, 10);

    // Play for 6 seconds, but stop early if the video ends.  If it takes
    // longer than 45 seconds, fail the test.
    await waiter.waitUntilPlayheadReachesOrFailOnTimeout(video, 6, 45);

    // Expect LCEVCdec to be enabled and have detected LCEVC data in SEI
    expect(LCEVCdec.instance).toBeDefined();
    expect(LCEVCdec.instance.isLcevcEnabled).toBe(true);
    expect(LCEVCdec.instance.firstLcevcSegmentLoaded).toBe(true);
    expect(LCEVCdec.instance.lcevcDataDetected).toBe(true);
  }

  describe('Dual-Track Scalable Integration', () => {
    it('Should decode LCEVC in Dual-Track Scalable DASH manifest', async () => {
      if (isPlatformUnsupported()) {
        pending('Disabled on unsupported platform.');
      }

      if (!(canvas.getContext('webgl') ||
          canvas.getContext('experimental-webgl'))) {
        pending('Current platform does not offer WebGL support.');
      }

      await testPlayback(dualTrackScalableManifests.DASH, /* scalable= */ true);
    });

    // eslint-disable-next-line @stylistic/max-len
    it('Should decode LCEVC in Dual-Track Scalable DASH multi period manifest', async () => {
      if (isPlatformUnsupported()) {
        pending('Disabled on unsupported platform.');
      }

      if (!(canvas.getContext('webgl') ||
          canvas.getContext('experimental-webgl'))) {
        pending('Current platform does not offer WebGL support.');
      }

      // eslint-disable-next-line @stylistic/max-len
      await testPlayback(dualTrackScalableManifests.DASH_MULTI_PERIOD, /* scalable= */ true);
    });
  });

  describe('SEI Integration', () => {
    it('Should decode LCEVC in FMP4 DASH manifest', async () => {
      if (isPlatformUnsupported()) {
        pending('Disabled on unsupported platform.');
      }

      if (!(canvas.getContext('webgl') ||
          canvas.getContext('experimental-webgl'))) {
        pending('Current platform does not offer WebGL support.');
      }

      await testPlayback(seiManifests.FMP4_DASH);
    });

    it('Should decode LCEVC in FMP4 HLS manifest', async () => {
      if (isPlatformUnsupported()) {
        pending('Disabled on unsupported platform.');
      }

      if (!(canvas.getContext('webgl') ||
          canvas.getContext('experimental-webgl'))) {
        pending('Current platform does not offer WebGL support.');
      }

      await testPlayback(seiManifests.FMP4_HLS);
    });

    it('Should decode LCEVC in TS HLS manifest', async () => {
      if (isPlatformUnsupported()) {
        pending('Disabled on unsupported platform.');
      }

      if (!(canvas.getContext('webgl') ||
          canvas.getContext('experimental-webgl'))) {
        pending('Current platform does not offer WebGL support.');
      }

      await testPlayback(seiManifests.TS_HLS);
    });
  });

  /** @return {boolean} */
  function isPlatformUnsupported() {
    const DeviceType = shaka.device.IDevice.DeviceType;
    return deviceDetected.getDeviceType() === DeviceType.CAST ||
        (deviceDetected.getDeviceType() === DeviceType.TV &&
            deviceDetected.getDeviceName() === 'Tizen');
  }
});
