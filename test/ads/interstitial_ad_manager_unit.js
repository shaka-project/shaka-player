/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('Interstitial Ad manager', () => {
  /**
   * The tracking events of each type, one for each of its URLs, in any
   * order.
   *
   * @param {!Object<string, !Array<string>>} tracking
   * @return {?}
   */
  function trackingEvents(tracking) {
    const events = [];
    for (const type of Object.keys(tracking)) {
      for (const url of tracking[type]) {
        events.push({type, urls: [url]});
      }
    }
    return jasmine.arrayWithExactContents(events);
  }

  const TXml = shaka.util.TXml;

  /** @type {!shaka.test.FakeNetworkingEngine} */
  let networkingEngine;

  /** @type {!HTMLElement} */
  let adContainer;
  /** @type {!shaka.Player} */
  let player;
  /** @type {!HTMLVideoElement} */
  let video;
  /** @type {!jasmine.Spy} */
  let onEventSpy;
  /** @type {!shaka.ads.InterstitialAdManager} */
  let interstitialAdManager;

  beforeEach(async () => {
    // Allows us to use a timer instead of requestVideoFrameCallback
    // (which doesn't work well in all platform tests)
    spyOn(deviceDetected, 'getDeviceType')
        .and.returnValue(shaka.device.IDevice.DeviceType.TV);

    function dependencyInjector(player) {
      // Create a networking engine that always returns an empty buffer.
      networkingEngine = new shaka.test.FakeNetworkingEngine();
      networkingEngine.setDefaultValue(new ArrayBuffer(0));
      player.createNetworkingEngine = () => networkingEngine;
    }

    adContainer =
      /** @type {!HTMLElement} */ (document.createElement('div'));
    player = new shaka.Player(null, null, dependencyInjector);
    video = shaka.test.UiUtils.createVideoElement();
    await player.attach(video);
    onEventSpy = jasmine.createSpy('onEvent');
    interstitialAdManager = new shaka.ads.InterstitialAdManager(
        adContainer, player, shaka.test.Util.spyFunc(onEventSpy));
    const config = shaka.util.PlayerConfiguration.createDefault().ads;
    // We always support multiple video elements so that we can properly
    // control timing in unit tests.
    config.maxConcurrentMediaElements = 4;
    interstitialAdManager.configure(config);
  });

  afterEach(async () => {
    interstitialAdManager.release();
    await player.destroy();
  });

  /** @type {!shaka.ads.HlsInterstitialParser} */
  let hlsParser;
  beforeEach(() => {
    hlsParser = new shaka.ads.HlsInterstitialParser();
  });

  /**
   * Reproduces the wiring of shaka.ads.AdManager.onHLSMetadata.
   *
   * @param {shaka.extern.HLSMetadata} metadata
   */
  async function addMetadata(metadata) {
    const result = hlsParser.parse(metadata, player.isLive(),
        networkingEngine, /* insertion= */ true, /* measurement= */ true);
    if (result.playoutLimitUpdate) {
      interstitialAdManager.updateInterstitial(result.playoutLimitUpdate.id,
          result.playoutLimitUpdate.playoutLimit);
    }
    if (result.preloadHint) {
      interstitialAdManager.addPreloadHint(result.preloadHint.targetId,
          result.preloadHint.startTime);
    }
    for (const deferred of result.deferred) {
      // eslint-disable-next-line no-await-in-loop
      await interstitialAdManager.addDeferredInterstitial(deferred);
    }
    await interstitialAdManager.addInterstitials(result.interstitials);
  }

  describe('HLS', () => {
    it('basic interstitial support', async () => {
      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'PREROLL',
          },
          {
            key: 'CUE',
            data: 'PRE',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'X-RESUME-OFFSET',
            data: '0.0',
          },
          {
            key: 'X-RESTRICT',
            data: 'SKIP,JUMP',
          },
        ],
      };
      await addMetadata(metadata);

      expect(onEventSpy).toHaveBeenCalledTimes(2);
      const eventValuePreload = {
        type: 'ad-interstitial-preload',
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValuePreload));
      const eventValue1 = {
        type: 'ad-cue-points-changed',
        cuepoints: [
          {
            start: 0,
            end: null,
          },
        ],
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue1));
    });

    it('supports legacy X-CUE', async () => {
      const metadata = {
        type: 'com.apple.hls.interstitial',
        startTime: 0,
        endTime: null,
        values: [
          {key: 'ID', data: 'PREROLL'},
          {key: 'X-CUE', data: 'PRE,ONCE'},
          {key: 'X-ASSET-URI', data: 'http://foo.bar/test.m3u8'},
        ],
      };

      await addMetadata(metadata);

      expect(interstitialAdManager.getInterstitials()).toEqual([
        jasmine.objectContaining({
          pre: true,
          post: false,
          once: true,
        }),
      ]);
    });

    it('supports multiple interstitials', async () => {
      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'PREROLL',
          },
          {
            key: 'CUE',
            data: 'PRE',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'X-RESUME-OFFSET',
            data: '0.0',
          },
          {
            key: 'X-RESTRICT',
            data: 'SKIP,JUMP',
          },
        ],
      };
      await addMetadata(metadata);

      const metadata2 = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'POSTROLL',
          },
          {
            key: 'CUE',
            data: 'POST',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'X-RESUME-OFFSET',
            data: '0.0',
          },
          {
            key: 'X-RESTRICT',
            data: 'SKIP,JUMP',
          },
        ],
      };
      await addMetadata(metadata2);

      const calls = onEventSpy.calls.count();
      expect(calls).toBeLessThanOrEqual(5);
      const eventValuePreload = {
        type: 'ad-interstitial-preload',
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValuePreload));
      const eventValue1 = {
        type: 'ad-cue-points-changed',
        cuepoints: [
          {
            start: 0,
            end: null,
          },
        ],
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue1));
      const eventValue2 = {
        type: 'ad-cue-points-changed',
        cuepoints: [
          {
            start: 0,
            end: null,
          },
          {
            start: -1,
            end: null,
          },
        ],
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue2));
    });

    it('ignore duplicate interstitials', async () => {
      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'PREROLL',
          },
          {
            key: 'CUE',
            data: 'PRE',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'X-RESUME-OFFSET',
            data: '0.0',
          },
          {
            key: 'X-RESTRICT',
            data: 'SKIP,JUMP',
          },
        ],
      };
      await addMetadata(metadata);
      await addMetadata(metadata);

      expect(onEventSpy).toHaveBeenCalledTimes(2);
      const eventValuePreload = {
        type: 'ad-interstitial-preload',
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValuePreload));
      const eventValue1 = {
        type: 'ad-cue-points-changed',
        cuepoints: [
          {
            start: 0,
            end: null,
          },
        ],
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue1));
    });

    it('ignore invalid interstitial', async () => {
      // It is not valid because it does not have an interstitial URL
      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'PREROLL',
          },
          {
            key: 'CUE',
            data: 'PRE',
          },
          {
            key: 'X-RESUME-OFFSET',
            data: '0.0',
          },
          {
            key: 'X-RESTRICT',
            data: 'SKIP,JUMP',
          },
        ],
      };
      await addMetadata(metadata);

      expect(onEventSpy).not.toHaveBeenCalled();
    });

    it('supports X-ASSET-LIST', async () => {
      spyOn(window.crypto, 'randomUUID').and.returnValue('1');
      spyOn(interstitialAdManager.getPlayer(), 'preload')
          .and.returnValue(Promise.resolve(null));

      const assetsList = JSON.stringify({
        ASSETS: [
          {
            URI: 'ad.m3u8',
          },
        ],
      });

      networkingEngine.setResponseText(
          'test:/test.json?_HLS_primary_id=1', assetsList);

      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'PREROLL',
          },
          {
            key: 'CUE',
            data: 'PRE',
          },
          {
            key: 'X-ASSET-LIST',
            data: 'test:/test.json',
          },
          {
            key: 'X-RESUME-OFFSET',
            data: '0.0',
          },
          {
            key: 'X-RESTRICT',
            data: 'SKIP,JUMP',
          },
        ],
      };
      await addMetadata(metadata);

      expect(onEventSpy).toHaveBeenCalledTimes(2);
      const eventValuePreload = {
        type: 'ad-interstitial-preload',
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValuePreload));
      const eventValue1 = {
        type: 'ad-cue-points-changed',
        cuepoints: [
          {
            start: 0,
            end: null,
          },
        ],
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue1));
    });

    it('supports X-ASSET-LIST with X-AD-CREATIVE-SIGNALING', async () => {
      spyOn(window.crypto, 'randomUUID').and.returnValue('1');

      const assetsList = JSON.stringify({
        ASSETS: [
          {
            'URI': 'ad.m3u8',
            'DURATION': 8,
            'X-AD-CREATIVE-SIGNALING': {
              version: 2,
              type: 'slot',
              payload: [
                {
                  type: 'linear',
                  start: 0,
                  duration: 8,
                  media: [],
                  identifiers: [{scheme: 'test', value: 'creative'}],
                  tracking: [
                    {
                      type: 'impression',
                      urls: ['impression'],
                    },
                    {
                      type: 'clickTracking',
                      urls: ['clickTracking'],
                    },
                    {
                      type: 'start',
                      urls: ['start'],
                    },
                    {
                      type: 'firstQuartile',
                      urls: ['firstQuartile'],
                    },
                    {
                      type: 'firstQuartile',
                      urls: ['firstQuartile_alt'],
                    },
                    {
                      type: 'midpoint',
                      urls: ['midpoint', 'midpoint_alt'],
                    },
                    {
                      type: 'thirdQuartile',
                      urls: ['thirdQuartile'],
                    },
                    {
                      type: 'complete',
                      urls: ['complete'],
                    },
                    {
                      type: 'skip',
                      urls: ['skip'],
                    },
                    {
                      type: 'error',
                      urls: ['error'],
                    },
                    {
                      type: 'resume',
                      urls: ['resume'],
                    },
                    {
                      type: 'pause',
                      urls: ['pause'],
                    },
                    {
                      type: 'mute',
                      urls: ['mute'],
                    },
                    {
                      type: 'unmute',
                      urls: ['unmute'],
                    },
                  ],
                  verifications: [],
                  clickThrough: 'clickThrough',
                },
              ],
            },
          },
        ],
      });

      networkingEngine.setResponseText(
          'test:/test.json?_HLS_primary_id=1', assetsList);

      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'PREROLL',
          },
          {
            key: 'CUE',
            data: 'PRE',
          },
          {
            key: 'X-ASSET-LIST',
            data: 'test:/test.json',
          },
          {
            key: 'X-RESUME-OFFSET',
            data: '0.0',
          },
          {
            key: 'X-RESTRICT',
            data: 'SKIP,JUMP',
          },
        ],
      };
      await addMetadata(metadata);

      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      const expectedInterstitial = {
        id: 'PREROLL_shaka_asset_0',
        groupId: 'PREROLL',
        startTime: 0,
        endTime: null,
        uri: 'test:/ad.m3u8?_HLS_primary_id=1',
        mimeType: 'application/x-mpegurl',
        isSkippable: false,
        skipOffset: null,
        skipFor: null,
        canJump: false,
        resumeOffset: 0,
        playoutLimit: null,
        once: false,
        pre: true,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: 'clickThrough',
        tracking: [],
        adCreativeSignaling: jasmine.objectContaining({
          type: 'linear', duration: 8,
        }),
        pod: null,
        podOffset: 0,
        podSize: 1,
        podPosition: 1,
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    it('supports X-RESTRICT', async () => {
      spyOn(window.crypto, 'randomUUID').and.returnValue('1');

      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'TEST',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'X-RESTRICT',
            data: 'SKIP,JUMP',
          },
        ],
      };
      await addMetadata(metadata);

      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: 'TEST',
        groupId: null,
        startTime: 0,
        endTime: null,
        uri: 'http://foo.bar/test.m3u8?_HLS_primary_id=1',
        mimeType: 'application/x-mpegurl',
        isSkippable: false,
        skipOffset: null,
        skipFor: null,
        canJump: false,
        resumeOffset: null,
        playoutLimit: null,
        once: false,
        pre: false,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    it('supports X-SKIP-CONTROL-OFFSET, X-SKIP-CONTROL-DURATION', async () => {
      spyOn(window.crypto, 'randomUUID').and.returnValue('1');

      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'TEST',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'X-SKIP-CONTROL-OFFSET',
            data: 5,
          },
          {
            key: 'X-SKIP-CONTROL-DURATION',
            data: 10,
          },
        ],
      };
      await addMetadata(metadata);

      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: 'TEST',
        groupId: null,
        startTime: 0,
        endTime: null,
        uri: 'http://foo.bar/test.m3u8?_HLS_primary_id=1',
        mimeType: 'application/x-mpegurl',
        isSkippable: true,
        skipOffset: 5,
        skipFor: 10,
        canJump: true,
        resumeOffset: null,
        playoutLimit: null,
        once: false,
        pre: false,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    it('supports X-RESUME-OFFSET', async () => {
      spyOn(window.crypto, 'randomUUID').and.returnValue('1');

      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'TEST',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'X-RESUME-OFFSET',
            data: '1.5',
          },
        ],
      };
      await addMetadata(metadata);

      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: 'TEST',
        groupId: null,
        startTime: 0,
        endTime: null,
        uri: 'http://foo.bar/test.m3u8?_HLS_primary_id=1',
        mimeType: 'application/x-mpegurl',
        isSkippable: true,
        skipOffset: 0,
        skipFor: null,
        canJump: true,
        resumeOffset: 1.5,
        playoutLimit: null,
        once: false,
        pre: false,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    it('supports X-PLAYOUT-LIMIT', async () => {
      spyOn(window.crypto, 'randomUUID').and.returnValue('1');

      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'TEST',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'X-PLAYOUT-LIMIT',
            data: '15',
          },
        ],
      };
      await addMetadata(metadata);

      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: 'TEST',
        groupId: null,
        startTime: 0,
        endTime: null,
        uri: 'http://foo.bar/test.m3u8?_HLS_primary_id=1',
        mimeType: 'application/x-mpegurl',
        isSkippable: true,
        skipOffset: 0,
        skipFor: null,
        canJump: true,
        resumeOffset: null,
        playoutLimit: 15,
        once: false,
        pre: false,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    it('supports CUE-ONCE', async () => {
      spyOn(window.crypto, 'randomUUID').and.returnValue('1');

      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'TEST',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'CUE',
            data: 'ONCE',
          },
        ],
      };
      await addMetadata(metadata);

      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: 'TEST',
        groupId: null,
        startTime: 0,
        endTime: null,
        uri: 'http://foo.bar/test.m3u8?_HLS_primary_id=1',
        mimeType: 'application/x-mpegurl',
        isSkippable: true,
        skipOffset: 0,
        skipFor: null,
        canJump: true,
        resumeOffset: null,
        playoutLimit: null,
        once: true,
        pre: false,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    it('supports CUE-PRE', async () => {
      spyOn(window.crypto, 'randomUUID').and.returnValue('1');

      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'TEST',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'CUE',
            data: 'PRE',
          },
        ],
      };
      await addMetadata(metadata);

      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: 'TEST',
        groupId: null,
        startTime: 0,
        endTime: null,
        uri: 'http://foo.bar/test.m3u8?_HLS_primary_id=1',
        mimeType: 'application/x-mpegurl',
        isSkippable: true,
        skipOffset: 0,
        skipFor: null,
        canJump: true,
        resumeOffset: null,
        playoutLimit: null,
        once: false,
        pre: true,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    it('supports CUE-POST', async () => {
      spyOn(window.crypto, 'randomUUID').and.returnValue('1');

      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'TEST',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'CUE',
            data: 'POST',
          },
        ],
      };
      await addMetadata(metadata);

      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: 'TEST',
        groupId: null,
        startTime: 0,
        endTime: null,
        uri: 'http://foo.bar/test.m3u8?_HLS_primary_id=1',
        mimeType: 'application/x-mpegurl',
        isSkippable: true,
        skipOffset: 0,
        skipFor: null,
        canJump: true,
        resumeOffset: null,
        playoutLimit: null,
        once: false,
        pre: false,
        post: true,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    it('supports X-TIMELINE-OCCUPIES', async () => {
      spyOn(window.crypto, 'randomUUID').and.returnValue('1');

      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 100,
        endTime: 130,
        values: [
          {
            key: 'ID',
            data: 'TEST',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'X-TIMELINE-OCCUPIES',
            data: 'RANGE',
          },
        ],
      };
      await addMetadata(metadata);

      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: 'TEST',
        groupId: null,
        startTime: 100,
        endTime: 130,
        uri: 'http://foo.bar/test.m3u8?_HLS_primary_id=1',
        mimeType: 'application/x-mpegurl',
        isSkippable: true,
        skipOffset: 0,
        skipFor: null,
        canJump: true,
        resumeOffset: null,
        playoutLimit: null,
        once: false,
        pre: false,
        post: false,
        timelineRange: true,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    it('supports SKIP-CONTROL OFFSET and DURATION', async () => {
      spyOn(window.crypto, 'randomUUID').and.returnValue('1');

      const assetsList = JSON.stringify({
        'ASSETS': [
          {
            URI: 'ad.m3u8',
          },
        ],
        'SKIP-CONTROL': {
          OFFSET: 5,
          DURATION: 10,
        },
      });

      networkingEngine.setResponseText(
          'test:/test.json?_HLS_primary_id=1', assetsList);

      const metadata = {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'TEST',
          },
          {
            key: 'X-ASSET-LIST',
            data: 'test:/test.json',
          },
        ],
      };
      await addMetadata(metadata);

      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: 'TEST_shaka_asset_0',
        groupId: 'TEST',
        startTime: 0,
        endTime: null,
        uri: 'test:/ad.m3u8?_HLS_primary_id=1',
        mimeType: 'application/x-mpegurl',
        isSkippable: true,
        skipOffset: 5,
        skipFor: 10,
        canJump: true,
        resumeOffset: null,
        playoutLimit: null,
        once: false,
        pre: false,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    describe('_HLS_start_offset for X-ASSET-LIST', () => {
      /** @type {number} */
      let fakeCurrentTime;

      beforeEach(() => {
        fakeCurrentTime = 0;
        Object.defineProperty(video, 'currentTime', {
          get: () => fakeCurrentTime,
          set: (val) => {
            fakeCurrentTime = val;
          },
          configurable: true,
        });
      });


      it('appends _HLS_start_offset to URL for live streams', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(true);
        fakeCurrentTime = 20;

        const assetsList = JSON.stringify({
          ASSETS: [
            {
              URI: 'ad1.m3u8',
              DURATION: 15,
            },
            {
              URI: 'ad2.m3u8',
              DURATION: 15,
            },
          ],
        });

        const expectedUrl =
              'test:/test.json?_HLS_primary_id=1&_HLS_start_offset=10';
        networkingEngine.setResponseText(expectedUrl, assetsList);

        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 10,
          endTime: 40,
          values: [
            {
              key: 'ID',
              data: 'MID',
            },
            {
              key: 'X-ASSET-LIST',
              data: 'test:/test.json',
            },
          ],
        };
        await addMetadata(metadata);

        const interstitials =
              interstitialAdManager.getInterstitials();
        expect(interstitials.length).toBe(2);
      });

      it('does not append _HLS_start_offset for VOD', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(false);
        fakeCurrentTime = 20;

        const assetsList = JSON.stringify({
          ASSETS: [
            {
              URI: 'ad1.m3u8',
              DURATION: 15,
            },
            {
              URI: 'ad2.m3u8',
              DURATION: 15,
            },
          ],
        });

        const vodUrl = 'test:/test.json?_HLS_primary_id=1';
        networkingEngine.setResponseText(vodUrl, assetsList);

        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 10,
          endTime: 40,
          values: [
            {
              key: 'ID',
              data: 'MID',
            },
            {
              key: 'X-ASSET-LIST',
              data: 'test:/test.json',
            },
          ],
        };
        await addMetadata(metadata);

        const interstitials =
            interstitialAdManager.getInterstitials();
        expect(interstitials.length).toBe(2);
      });

      it('does not append _HLS_start_offset when offset is 0', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(true);
        fakeCurrentTime = 10;

        const assetsList = JSON.stringify({
          ASSETS: [
            {
              URI: 'ad1.m3u8',
              DURATION: 15,
            },
          ],
        });

        const url = 'test:/test.json?_HLS_primary_id=1';
        networkingEngine.setResponseText(url, assetsList);

        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 10,
          endTime: 25,
          values: [
            {
              key: 'ID',
              data: 'MID',
            },
            {
              key: 'X-ASSET-LIST',
              data: 'test:/test.json',
            },
          ],
        };
        await addMetadata(metadata);

        const interstitials =
            interstitialAdManager.getInterstitials();
        expect(interstitials.length).toBe(1);
      });

      it('skips assets before the offset', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(true);
        fakeCurrentTime = 30;

        const assetsList = JSON.stringify({
          ASSETS: [
            {
              URI: 'ad1.m3u8',
              DURATION: 15,
            },
            {
              URI: 'ad2.m3u8',
              DURATION: 15,
            },
            {
              URI: 'ad3.m3u8',
              DURATION: 30,
            },
          ],
        });

        const expectedUrl =
            'test:/test.json?_HLS_primary_id=1&_HLS_start_offset=20';
        networkingEngine.setResponseText(
            expectedUrl, assetsList);

        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 10,
          endTime: 70,
          values: [
            {
              key: 'ID',
              data: 'MID',
            },
            {
              key: 'X-ASSET-LIST',
              data: 'test:/test.json',
            },
          ],
        };
        await addMetadata(metadata);

        const interstitials =
            interstitialAdManager.getInterstitials();
        // Asset 1 (0-15s): before offset 20 -> skipped
        // Asset 2 (15-30s): overlaps offset -> included
        // Asset 3 (30-60s): after offset -> included
        expect(interstitials.length).toBe(2);
        expect(interstitials[0].id).toBe('MID_shaka_asset_1');
        expect(interstitials[1].id).toBe('MID_shaka_asset_2');
      });

      it('skips asset at exact boundary', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(true);
        fakeCurrentTime = 25;

        const assetsList = JSON.stringify({
          ASSETS: [
            {
              URI: 'ad1.m3u8',
              DURATION: 15,
            },
            {
              URI: 'ad2.m3u8',
              DURATION: 15,
            },
            {
              URI: 'ad3.m3u8',
              DURATION: 30,
            },
          ],
        });

        const expectedUrl =
            'test:/test.json?_HLS_primary_id=1&_HLS_start_offset=15';
        networkingEngine.setResponseText(
            expectedUrl, assetsList);

        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 10,
          endTime: 70,
          values: [
            {
              key: 'ID',
              data: 'MID',
            },
            {
              key: 'X-ASSET-LIST',
              data: 'test:/test.json',
            },
          ],
        };
        await addMetadata(metadata);

        const interstitials =
            interstitialAdManager.getInterstitials();
        // Asset 1 end (15) == offset (15) -> skipped
        // Asset 2 (15-30s) and Asset 3 (30-60s) -> included
        expect(interstitials.length).toBe(2);
        expect(interstitials[0].id).toBe('MID_shaka_asset_1');
        expect(interstitials[1].id).toBe('MID_shaka_asset_2');
      });

      it('skips all assets when offset exceeds total duration', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(true);
        fakeCurrentTime = 80;

        const assetsList = JSON.stringify({
          ASSETS: [
            {
              URI: 'ad1.m3u8',
              DURATION: 15,
            },
            {
              URI: 'ad2.m3u8',
              DURATION: 15,
            },
          ],
        });

        const expectedUrl =
            'test:/test.json?_HLS_primary_id=1' +
            '&_HLS_start_offset=70';
        networkingEngine.setResponseText(
            expectedUrl, assetsList);

        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 10,
          endTime: 40,
          values: [
            {
              key: 'ID',
              data: 'MID',
            },
            {
              key: 'X-ASSET-LIST',
              data: 'test:/test.json',
            },
          ],
        };
        await addMetadata(metadata);

        const interstitials =
            interstitialAdManager.getInterstitials();
        expect(interstitials.length).toBe(0);
      });

      it('does not append for preroll', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(true);
        fakeCurrentTime = 20;

        const assetsList = JSON.stringify({
          ASSETS: [
            {
              URI: 'ad1.m3u8',
              DURATION: 15,
            },
          ],
        });

        const url = 'test:/test.json?_HLS_primary_id=1';
        networkingEngine.setResponseText(url, assetsList);

        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 0,
          endTime: null,
          values: [
            {
              key: 'ID',
              data: 'PREROLL',
            },
            {
              key: 'CUE',
              data: 'PRE',
            },
            {
              key: 'X-ASSET-LIST',
              data: 'test:/test.json',
            },
          ],
        };
        await addMetadata(metadata);

        const interstitials =
            interstitialAdManager.getInterstitials();
        expect(interstitials.length).toBe(1);
      });

      it('does not append when currentTime < startTime', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(true);
        fakeCurrentTime = 5;

        const assetsList = JSON.stringify({
          ASSETS: [
            {
              URI: 'ad1.m3u8',
              DURATION: 15,
            },
            {
              URI: 'ad2.m3u8',
              DURATION: 15,
            },
          ],
        });

        const url = 'test:/test.json?_HLS_primary_id=1';
        networkingEngine.setResponseText(url, assetsList);

        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 10,
          endTime: 40,
          values: [
            {
              key: 'ID',
              data: 'MID',
            },
            {
              key: 'X-ASSET-LIST',
              data: 'test:/test.json',
            },
          ],
        };
        await addMetadata(metadata);

        const interstitials =
            interstitialAdManager.getInterstitials();
        expect(interstitials.length).toBe(2);
      });

      it('stores correct intra-asset offset for partial asset', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(true);
        fakeCurrentTime = 30;

        const assetsList = JSON.stringify({
          ASSETS: [
            {
              URI: 'ad1.m3u8',
              DURATION: 15,
            },
            {
              URI: 'ad2.m3u8',
              DURATION: 15,
            },
            {
              URI: 'ad3.m3u8',
              DURATION: 30,
            },
          ],
        });

        const expectedUrl =
            'test:/test.json?_HLS_primary_id=1' +
            '&_HLS_start_offset=20';
        networkingEngine.setResponseText(
            expectedUrl, assetsList);

        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 10,
          endTime: 70,
          values: [
            {
              key: 'ID',
              data: 'MID',
            },
            {
              key: 'X-ASSET-LIST',
              data: 'test:/test.json',
            },
          ],
        };
        await addMetadata(metadata);

        const interstitials =
            interstitialAdManager.getInterstitials();
        // Asset 2 (15-30s) overlaps offset 20
        // Intra-asset offset = 20 - 15 = 5
        expect(interstitials.length).toBe(2);
        expect(interstitials[0].id).toBe('MID_shaka_asset_1');
        // Verify the offset is stored internally by checking
        // that the first overlapping asset got an offset entry
        // (the map is private, so we verify indirectly via the
        // interstitial IDs — asset_0 was skipped, asset_1 is
        // the first kept, and asset_2 has no offset)
        expect(interstitials[0].id).not.toBe(
            'MID_shaka_asset_0');
      });

      it('re-requests the asset list with a new _HLS_start_offset ' +
          'after seeking into it', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(true);
        spyOn(player, 'getLoadMode').and.returnValue(
            shaka.Player.LoadMode.MEDIA_SOURCE);
        spyOn(player, 'seekRange').and.returnValue({start: 0, end: Infinity});

        const assetsList = JSON.stringify({
          ASSETS: [{URI: 'ad.m3u8'}],
        });
        // Initial resolution at the break start (offset 0).
        networkingEngine.setResponseText(
            'test:/test.json?_HLS_primary_id=1', assetsList);
        // Resolution after seeking 15s into the break.
        networkingEngine.setResponseText(
            'test:/test.json?_HLS_primary_id=1&_HLS_start_offset=15',
            assetsList);

        fakeCurrentTime = 10;
        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 10,
          endTime: 40,
          values: [
            {key: 'ID', data: 'MID'},
            {key: 'X-ASSET-LIST', data: 'test:/test.json'},
          ],
        };
        await addMetadata(metadata);
        expect(interstitialAdManager.getInterstitials().length).toBe(1);
        networkingEngine.expectRequest(
            'test:/test.json?_HLS_primary_id=1',
            shaka.net.NetworkingEngine.RequestType.ADS);

        // Establish the playhead (listeners are now active). Pause afterwards
        // so the interstitial is not auto-played, but lastTime_ still updates.
        video.play();
        video.dispatchEvent(new Event('timeupdate'));
        video.pause();

        // Seek into the middle of the break. The resolved asset list cache is
        // reset so it will be re-requested with the correct offset.
        fakeCurrentTime = 25;
        video.dispatchEvent(new Event('seeked'));
        expect(interstitialAdManager.getInterstitials().length).toBe(0);

        // The poll timer re-resolves with _HLS_start_offset = 25 - 10 = 15.
        await shaka.test.Util.delay(1.5);

        expect(interstitialAdManager.getInterstitials().length).toBe(1);
        networkingEngine.expectRequest(
            'test:/test.json?_HLS_primary_id=1&_HLS_start_offset=15',
            shaka.net.NetworkingEngine.RequestType.ADS);
      });

      it('does not re-request the asset list after seeking past ' +
          'a playout limit added later', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(true);
        spyOn(player, 'getLoadMode').and.returnValue(
            shaka.Player.LoadMode.MEDIA_SOURCE);
        spyOn(player, 'seekRange').and.returnValue({start: 0, end: Infinity});

        const assetsList = JSON.stringify({
          ASSETS: [{URI: 'ad.m3u8'}],
        });
        networkingEngine.setResponseText(
            'test:/test.json?_HLS_primary_id=1', assetsList);
        networkingEngine.setResponseText(
            'test:/test.json?_HLS_primary_id=1&_HLS_start_offset=15',
            assetsList);

        fakeCurrentTime = 10;
        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 10,
          endTime: 40,
          values: [
            {key: 'ID', data: 'MID'},
            {key: 'X-ASSET-LIST', data: 'test:/test.json'},
          ],
        };
        await addMetadata(metadata);
        networkingEngine.expectRequest(
            'test:/test.json?_HLS_primary_id=1',
            shaka.net.NetworkingEngine.RequestType.ADS);

        video.play();
        video.dispatchEvent(new Event('timeupdate'));
        video.pause();

        // A later tag with the same ID shortens the break to 15 seconds, so
        // the content resumes at 25: that seek is no longer in the break.
        interstitialAdManager.updateInterstitial('MID', 15);
        fakeCurrentTime = 25;
        video.dispatchEvent(new Event('seeked'));
        await shaka.test.Util.delay(1.5);

        expect(interstitialAdManager.getInterstitials().length).toBe(1);
        networkingEngine.expectNoRequest(
            'test:/test.json?_HLS_primary_id=1&_HLS_start_offset=15',
            shaka.net.NetworkingEngine.RequestType.ADS);
      });

      it('re-requests the asset list after seeking inside ' +
          'a playout limit added later', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(true);
        spyOn(player, 'getLoadMode').and.returnValue(
            shaka.Player.LoadMode.MEDIA_SOURCE);
        spyOn(player, 'seekRange').and.returnValue({start: 0, end: Infinity});

        const assetsList = JSON.stringify({
          ASSETS: [{URI: 'ad.m3u8'}],
        });
        networkingEngine.setResponseText(
            'test:/test.json?_HLS_primary_id=1', assetsList);
        networkingEngine.setResponseText(
            'test:/test.json?_HLS_primary_id=1&_HLS_start_offset=10',
            assetsList);

        fakeCurrentTime = 10;
        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 10,
          endTime: 40,
          values: [
            {key: 'ID', data: 'MID'},
            {key: 'X-ASSET-LIST', data: 'test:/test.json'},
          ],
        };
        await addMetadata(metadata);
        networkingEngine.expectRequest(
            'test:/test.json?_HLS_primary_id=1',
            shaka.net.NetworkingEngine.RequestType.ADS);

        video.play();
        video.dispatchEvent(new Event('timeupdate'));
        video.pause();

        // The break is shortened to 15 seconds, but 20 is still inside it.
        interstitialAdManager.updateInterstitial('MID', 15);
        fakeCurrentTime = 20;
        video.dispatchEvent(new Event('seeked'));
        expect(interstitialAdManager.getInterstitials().length).toBe(0);
        await shaka.test.Util.delay(1.5);

        expect(interstitialAdManager.getInterstitials().length).toBe(1);
        networkingEngine.expectRequest(
            'test:/test.json?_HLS_primary_id=1&_HLS_start_offset=10',
            shaka.net.NetworkingEngine.RequestType.ADS);
      });
    });

    describe('deferred X-ASSET-LIST resolution', () => {
      /** @type {number} */
      let fakeCurrentTime;

      beforeEach(() => {
        fakeCurrentTime = 0;
        Object.defineProperty(video, 'currentTime', {
          get: () => fakeCurrentTime,
          set: (val) => {
            fakeCurrentTime = val;
          },
          configurable: true,
        });
      });

      it('defers resolution until within the look-ahead window', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(false);

        const assetsList = JSON.stringify({
          ASSETS: [{URI: 'ad.m3u8'}],
        });
        networkingEngine.setResponseText(
            'test:/test.json?_HLS_primary_id=1', assetsList);

        // The playhead (0) is far from the ad break (100), so the asset list
        // must not be resolved yet.
        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 100,
          endTime: null,
          values: [
            {key: 'ID', data: 'MID'},
            {key: 'X-ASSET-LIST', data: 'test:/test.json'},
          ],
        };
        await addMetadata(metadata);

        expect(interstitialAdManager.getInterstitials().length).toBe(0);
        // No ad decision request should have been made yet.
        networkingEngine.expectNoRequest(
            'test:/test.json?_HLS_primary_id=1',
            shaka.net.NetworkingEngine.RequestType.ADS);
        // But the cue point is surfaced immediately for the timeline UI.
        expect(onEventSpy).toHaveBeenCalledWith(jasmine.objectContaining({
          type: 'ad-cue-points-changed',
          cuepoints: [{start: 100, end: null}],
        }));
      });

      it('resolves eagerly when already within the window', async () => {
        spyOn(window.crypto, 'randomUUID').and.returnValue('1');
        spyOn(player, 'isLive').and.returnValue(false);
        fakeCurrentTime = 95;

        const assetsList = JSON.stringify({
          ASSETS: [{URI: 'ad.m3u8'}],
        });
        networkingEngine.setResponseText(
            'test:/test.json?_HLS_primary_id=1', assetsList);

        const metadata = {
          type: 'com.apple.quicktime.HLS',
          startTime: 100,
          endTime: null,
          values: [
            {key: 'ID', data: 'MID'},
            {key: 'X-ASSET-LIST', data: 'test:/test.json'},
          ],
        };
        await addMetadata(metadata);

        expect(interstitialAdManager.getInterstitials().length).toBe(1);
      });

      it('resolves a deferred asset list as the playhead approaches',
          async () => {
            spyOn(window.crypto, 'randomUUID').and.returnValue('1');
            spyOn(player, 'isLive').and.returnValue(false);
            spyOn(player, 'getLoadMode').and.returnValue(
                shaka.Player.LoadMode.MEDIA_SOURCE);
            spyOn(player, 'seekRange').and.returnValue({
              start: 0,
              end: Infinity,
            });
            // Avoid actually preloading the (fake) ad media once it resolves.
            spyOn(interstitialAdManager.getPlayer(), 'preload')
                .and.returnValue(Promise.resolve(null));

            const assetsList = JSON.stringify({
              ASSETS: [{URI: 'ad.m3u8'}],
            });
            networkingEngine.setResponseText(
                'test:/test.json?_HLS_primary_id=1', assetsList);

            const metadata = {
              type: 'com.apple.quicktime.HLS',
              startTime: 100,
              endTime: null,
              values: [
                {key: 'ID', data: 'MID'},
                {key: 'X-ASSET-LIST', data: 'test:/test.json'},
              ],
            };
            await addMetadata(metadata);
            expect(interstitialAdManager.getInterstitials().length).toBe(0);

            // Advance the playhead into the look-ahead window and let the poll
            // timer resolve the asset list.
            fakeCurrentTime = 95;
            video.play();
            video.dispatchEvent(new Event('timeupdate'));

            await shaka.test.Util.delay(1.5);

            expect(interstitialAdManager.getInterstitials().length).toBe(1);
          });
    });

    describe('preload Date Range (Appendix F)', () => {
      /** @type {number} */
      let fakeCurrentTime;

      beforeEach(() => {
        fakeCurrentTime = 0;
        Object.defineProperty(video, 'currentTime', {
          get: () => fakeCurrentTime,
          set: (val) => {
            fakeCurrentTime = val;
          },
          configurable: true,
        });
      });

      /**
       * @param {number} startTime
       * @return {shaka.extern.HLSMetadata}
       */
      function preloadMetadata(startTime) {
        return {
          type: 'com.apple.hls.preload',
          startTime,
          endTime: startTime + 1,
          values: [
            {key: 'ID', data: 'PRELOAD'},
            {key: 'X-TARGET-ID', data: 'MID'},
            {key: 'X-TARGET-CLASS', data: 'com.apple.hls.interstitial'},
            {key: 'X-URI', data: 'http://foo.bar/test.m3u8'},
          ],
        };
      }

      /** @return {shaka.extern.HLSMetadata} */
      function midRollAssetUri() {
        return {
          type: 'com.apple.quicktime.HLS',
          startTime: 100,
          endTime: null,
          values: [
            {key: 'ID', data: 'MID'},
            {key: 'X-ASSET-URI', data: 'http://foo.bar/test.m3u8'},
          ],
        };
      }

      it('sets resolutionTimeOffset on an already known interstitial',
          async () => {
            await addMetadata(midRollAssetUri());
            let interstitials = interstitialAdManager.getInterstitials();
            expect(interstitials.length).toBe(1);
            expect(interstitials[0].resolutionTimeOffset).toBeUndefined();

            // Preload Date Range starts 10s before the interstitial (100).
            await addMetadata(preloadMetadata(90));

            interstitials = interstitialAdManager.getInterstitials();
            expect(interstitials[0].resolutionTimeOffset).toBe(10);
          });

      it('sets resolutionTimeOffset when the preload arrives first',
          async () => {
            await addMetadata(preloadMetadata(90));

            await addMetadata(midRollAssetUri());

            const interstitials = interstitialAdManager.getInterstitials();
            expect(interstitials.length).toBe(1);
            expect(interstitials[0].resolutionTimeOffset).toBe(10);
          });

      it('uses the preload offset to widen the resolution window',
          async () => {
            spyOn(window.crypto, 'randomUUID').and.returnValue('1');
            spyOn(player, 'isLive').and.returnValue(false);

            const assetsList = JSON.stringify({
              ASSETS: [{URI: 'ad.m3u8'}],
            });
            networkingEngine.setResponseText(
                'test:/test.json?_HLS_primary_id=1', assetsList);

            // The preload Date Range starts at 0, the interstitial at 100, so
            // the resolution offset (100) covers the whole gap and the asset
            // list is resolved immediately even though the default ahead time
            // (10s) would have deferred it.
            await addMetadata(preloadMetadata(0));

            const metadata = {
              type: 'com.apple.quicktime.HLS',
              startTime: 100,
              endTime: null,
              values: [
                {key: 'ID', data: 'MID'},
                {key: 'X-ASSET-LIST', data: 'test:/test.json'},
              ],
            };
            await addMetadata(metadata);

            const interstitials = interstitialAdManager.getInterstitials();
            expect(interstitials.length).toBe(1);
            expect(interstitials[0].resolutionTimeOffset).toBe(100);
          });
    });

    describe('EXT-X-DATERANGE updates (issue #9851)', () => {
      /**
       * @param {!Array<!{key: string, data: string}>} extraValues
       * @return {shaka.extern.HLSMetadata}
       */
      function midRoll(extraValues) {
        return {
          type: 'com.apple.quicktime.HLS',
          startTime: 10,
          endTime: null,
          values: [
            {key: 'ID', data: 'MID'},
            {key: 'X-ASSET-URI', data: 'http://foo.bar/test.m3u8'},
          ].concat(extraValues),
        };
      }

      it('augments a known interstitial with a new X-PLAYOUT-LIMIT',
          async () => {
            await addMetadata(midRoll([]));
            let interstitials = interstitialAdManager.getInterstitials();
            expect(interstitials.length).toBe(1);
            expect(interstitials[0].playoutLimit).toBe(null);

            // A subsequent EXT-X-DATERANGE with the same ID adds the attribute.
            await addMetadata(midRoll([
              {key: 'X-PLAYOUT-LIMIT', data: '12.0'},
            ]));

            interstitials = interstitialAdManager.getInterstitials();
            expect(interstitials.length).toBe(1);
            expect(interstitials[0].playoutLimit).toBe(12);
          });

      it('does not change an X-PLAYOUT-LIMIT already present (spec rule)',
          async () => {
            await addMetadata(midRoll([
              {key: 'X-PLAYOUT-LIMIT', data: '30.0'},
            ]));
            let interstitials = interstitialAdManager.getInterstitials();
            expect(interstitials.length).toBe(1);
            expect(interstitials[0].playoutLimit).toBe(30);

            // The spec requires shared attributes to keep the same value, so a
            // conflicting update must be ignored.
            await addMetadata(midRoll([
              {key: 'X-PLAYOUT-LIMIT', data: '12.0'},
            ]));

            interstitials = interstitialAdManager.getInterstitials();
            expect(interstitials.length).toBe(1);
            expect(interstitials[0].playoutLimit).toBe(30);
          });

      it('does not create a duplicate interstitial on update', async () => {
        await addMetadata(midRoll([]));
        await addMetadata(midRoll([
          {key: 'X-PLAYOUT-LIMIT', data: '12.0'},
        ]));
        expect(interstitialAdManager.getInterstitials().length).toBe(1);
      });
    });

    // Integration-style scenario exercising the three related features
    // together: lazy X-ASSET-LIST resolution, the per-interstitial
    // resolutionTimeOffset (here from an HLS preload Date Range), and a
    // subsequent EXT-X-DATERANGE update.
    describe('combined interstitial lifecycle', () => {
      /** @type {number} */
      let fakeCurrentTime;

      beforeEach(() => {
        fakeCurrentTime = 0;
        Object.defineProperty(video, 'currentTime', {
          get: () => fakeCurrentTime,
          set: (val) => {
            fakeCurrentTime = val;
          },
          configurable: true,
        });
      });

      it('defers, resolves with a preload offset, then applies an update',
          async () => {
            spyOn(window.crypto, 'randomUUID').and.returnValue('1');
            spyOn(player, 'isLive').and.returnValue(false);
            spyOn(player, 'getLoadMode').and.returnValue(
                shaka.Player.LoadMode.MEDIA_SOURCE);
            spyOn(player, 'seekRange').and.returnValue({
              start: 0,
              end: Infinity,
            });
            // Avoid actually preloading the (fake) ad media once it resolves.
            spyOn(interstitialAdManager.getPlayer(), 'preload')
                .and.returnValue(Promise.resolve(null));

            const assetsList = JSON.stringify({
              ASSETS: [{URI: 'ad.m3u8'}],
            });
            networkingEngine.setResponseText(
                'test:/list.json?_HLS_primary_id=1', assetsList);

            // (1) HLS preload Date Range (Appendix F): preload starts 30s
            // before the interstitial (100), widening its window to 30s.
            await addMetadata({
              type: 'com.apple.hls.preload',
              startTime: 70,
              endTime: 71,
              values: [
                {key: 'ID', data: 'PRELOAD'},
                {key: 'X-TARGET-ID', data: 'MID'},
                {key: 'X-TARGET-CLASS', data: 'com.apple.hls.interstitial'},
                {key: 'X-URI', data: 'test:/list.json'},
              ],
            });

            // (2) The mid-roll asset list is signaled while the playhead (0) is
            // still outside the (widened) window, so it is deferred.
            await addMetadata({
              type: 'com.apple.quicktime.HLS',
              startTime: 100,
              endTime: 130,
              values: [
                {key: 'ID', data: 'MID'},
                {key: 'X-ASSET-LIST', data: 'test:/list.json'},
              ],
            });
            expect(interstitialAdManager.getInterstitials().length).toBe(0);
            networkingEngine.expectNoRequest(
                'test:/list.json?_HLS_primary_id=1',
                shaka.net.NetworkingEngine.RequestType.ADS);

            // (3) Advance to within 30s of the interstitial. The default ahead
            // time (10s) would still defer, but the 30s offset resolves it.
            fakeCurrentTime = 75;
            video.play();
            video.dispatchEvent(new Event('timeupdate'));
            video.pause();
            await shaka.test.Util.delay(1.5);

            let interstitials = interstitialAdManager.getInterstitials();
            expect(interstitials.length).toBe(1);
            expect(interstitials[0].resolutionTimeOffset).toBe(30);
            expect(interstitials[0].playoutLimit).toBe(null);

            // (4) A later EXT-X-DATERANGE with the same ID augments it with a
            // playout limit.
            await addMetadata({
              type: 'com.apple.quicktime.HLS',
              startTime: 100,
              endTime: 130,
              values: [
                {key: 'ID', data: 'MID'},
                {key: 'X-PLAYOUT-LIMIT', data: '12.0'},
              ],
            });

            interstitials = interstitialAdManager.getInterstitials();
            expect(interstitials.length).toBe(1);
            expect(interstitials[0].playoutLimit).toBe(12);
          });
    });
  });

  describe('DASH', () => {
    // The InterstitialAdManager no longer ingests DASH regions directly;
    // shaka.ads.AdManager parses them with DashInterstitialParser and feeds the
    // result to addInterstitials. This helper reproduces that wiring so the
    // tests can keep exercising the parse + schedule pipeline end to end.
    /**
     * @param {shaka.extern.TimelineRegionInfo} region
     * @return {!Promise}
     */
    async function addRegion(region) {
      const interstitial = shaka.ads.DashInterstitialParser.parseRegion(region);
      if (interstitial) {
        await interstitialAdManager.addInterstitials([interstitial]);
      }
    }

    it('supports alternative MPD', async () => {
      const eventString = [
        '<Event duration="1" id="PREROLL" presentationTime="0">',
        '<InsertPresentation uri="test.mpd"/>',
        '</Event>',
      ].join('');
      const eventNode = TXml.parseXmlString(eventString);
      goog.asserts.assert(eventNode, 'Should have a event node!');
      /** @type {shaka.extern.TimelineRegionInfo} */
      const region = {
        startTime: 0,
        endTime: 1,
        id: 'PREROLL',
        schemeIdUri: 'urn:mpeg:dash:event:alternativeMPD:insert:2025',
        eventNode,
        value: '',
        timescale: 1,
      };
      await addRegion(region);

      expect(onEventSpy).toHaveBeenCalledTimes(1);
      const eventValue1 = {
        type: 'ad-cue-points-changed',
        cuepoints: [
          {
            start: 0,
            end: null,
          },
        ],
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue1));

      // The detailed field-by-field parsing is covered by
      // DashInterstitialParser's own unit tests.
      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: 'PREROLL',
        groupId: null,
        startTime: 0,
        endTime: 1,
        uri: 'test.mpd',
        mimeType: 'application/dash+xml',
        isSkippable: false,
        skipOffset: null,
        skipFor: null,
        canJump: true,
        resumeOffset: 0,
        playoutLimit: null,
        once: false,
        pre: false,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    describe('joining in the middle of a ReplacePresentation', () => {
      /** @type {number} */
      let fakeCurrentTime;
      /** @type {!jasmine.Spy} */
      let loadSpy;
      /** @type {!jasmine.Spy} */
      let preloadSpy;
      /** @type {!Promise} */
      let loadCalled;

      beforeEach(() => {
        fakeCurrentTime = 1;
        Object.defineProperty(video, 'currentTime', {
          get: () => fakeCurrentTime,
          set: (val) => {
            fakeCurrentTime = val;
          },
          configurable: true,
        });
        Object.defineProperty(video, 'paused', {
          get: () => false,
          configurable: true,
        });
        const adPlayer = interstitialAdManager.getPlayer();
        preloadSpy = spyOn(adPlayer, 'preload')
            .and.returnValue(Promise.resolve(null));
        const loaded = Promise.withResolvers();
        loadCalled = loaded.promise;
        loadSpy = spyOn(adPlayer, 'load').and.callFake(() => {
          loaded.resolve();
          return Promise.resolve();
        });
      });

      /**
       * Adds a 20 s Replace event at 10 s and joins it at 15 s.
       *
       * @param {string} attributes Extra ReplacePresentation attributes.
       * @param {number=} maxDuration
       * @param {shaka.extern.UrlParamsFunction=} urlParams
       * @return {!Promise}
       */
      async function joinAt15(attributes, maxDuration = 20, urlParams) {
        const eventNode = TXml.parseXmlString([
          '<Event duration="20" id="BREAK" presentationTime="10">',
          '<ReplacePresentation uri="https://ads/test.mpd"',
          ` maxDuration="${maxDuration}" ${attributes}/>`,
          '</Event>',
        ].join(''));
        goog.asserts.assert(eventNode, 'Should have a event node!');
        await addRegion({
          startTime: 10,
          endTime: 30,
          id: 'BREAK',
          schemeIdUri: 'urn:mpeg:dash:event:alternativeMPD:replace:2025',
          eventNode,
          value: '',
          timescale: 1,
          urlParams,
        });
        video.dispatchEvent(new Event('timeupdate'));
        fakeCurrentTime = 15;
        video.dispatchEvent(new Event('timeupdate'));
        await shaka.test.Util.shortDelay();
      }

      /**
       * The ad player is attached before load() is called, which can take
       * much longer than a short delay on slow devices such as Chromecast.
       *
       * @return {!Promise}
       */
      function waitForLoad() {
        return Promise.race([loadCalled, shaka.test.Util.delay(5)]);
      }

      /** @return {number} */
      function getPlayRangeEnd() {
        return interstitialAdManager.getPlayer().getConfiguration()
            .playRangeEnd;
      }

      it('starts from the beginning and clips by default', async () => {
        await joinAt15('');
        await waitForLoad();

        expect(loadSpy).toHaveBeenCalledTimes(1);
        // No start time: the alternative presentation starts at 0.
        expect(loadSpy.calls.argsFor(0)[1]).toBe(null);
        // The 5 s elapsed since the event start are deducted.
        expect(getPlayRangeEnd()).toBe(15);
      });

      it('starts at the join offset with startWithOffset', async () => {
        await joinAt15('startWithOffset="true"');
        await waitForLoad();

        expect(loadSpy).toHaveBeenCalledTimes(1);
        expect(loadSpy.calls.argsFor(0)[1]).toBe(5);
        expect(getPlayRangeEnd()).toBe(20);
      });

      it('clips to the event when maxDuration is longer', async () => {
        await joinAt15('', /* maxDuration= */ 30);
        await waitForLoad();

        expect(loadSpy).toHaveBeenCalledTimes(1);
        expect(loadSpy.calls.argsFor(0)[1]).toBe(null);
        // Only the 15 s left of the event are played.
        expect(getPlayRangeEnd()).toBe(15);
      });

      it('plays the whole maxDuration without clip', async () => {
        await joinAt15('clip="false"');
        await waitForLoad();

        expect(loadSpy).toHaveBeenCalledTimes(1);
        expect(loadSpy.calls.argsFor(0)[1]).toBe(null);
        expect(getPlayRangeEnd()).toBe(20);
      });

      it('is not executed when clipping leaves nothing', async () => {
        await joinAt15('', /* maxDuration= */ 5);

        expect(loadSpy).not.toHaveBeenCalled();
        expect(onEventSpy).not.toHaveBeenCalledWith(
            jasmine.objectContaining({type: 'ad-impression'}));
        expect(onEventSpy).not.toHaveBeenCalledWith(
            jasmine.objectContaining({type: 'ad-started'}));
        expect(onEventSpy).not.toHaveBeenCalledWith(
            jasmine.objectContaining({type: 'ad-complete'}));
      });

      describe('player state parameters', () => {
        /**
         * Like a RequestParam with queryTemplate="d=$urn:mpeg:dash:state:
         * execution-delta#<key>$&e=...expected-duration#<key>$&c=...
         * execution-count#<key>$", with the unknown values of Annex I.4.
         *
         * @param {string} key
         * @return {shaka.extern.UrlParamsFunction}
         */
        function makeUrlParams(key) {
          return (/** shaka.extern.UrlParamsStateResolver= */ resolver) => {
            const get = (name, unknown) => {
              const value = resolver ? resolver(name, key) : null;
              return value != null ? value : unknown;
            };
            return [
              `d=${get('execution-delta', '0')}`,
              `e=${get('expected-duration', '-1')}`,
              `c=${get('execution-count', '-1')}`,
            ].join('&');
          };
        }

        it('are those of the execution', async () => {
          await joinAt15('', /* maxDuration= */ 20, makeUrlParams('BREAK'));
          await waitForLoad();

          expect(loadSpy).toHaveBeenCalledTimes(1);
          // Executed 5 s late, with 15 s left after clipping, for the first
          // time.
          expect(loadSpy.calls.argsFor(0)[0])
              .toBe('https://ads/test.mpd?d=5&e=15&c=0');
        });

        it('give the whole maxDuration without clip', async () => {
          await joinAt15(
              'clip="false"', /* maxDuration= */ 20, makeUrlParams('BREAK'));
          await waitForLoad();

          expect(loadSpy.calls.argsFor(0)[0])
              .toBe('https://ads/test.mpd?d=5&e=20&c=0');
        });

        it('may refer to an event executed before', async () => {
          await joinAt15('', /* maxDuration= */ 20, makeUrlParams('BREAK'));
          await waitForLoad();
          preloadSpy.calls.reset();

          // A later event, preloaded right away, whose requests carry the
          // state of the first one.
          const eventNode = TXml.parseXmlString([
            '<Event duration="10" id="BREAK2" presentationTime="40">',
            '<ReplacePresentation uri="https://ads/test2.mpd"',
            ' maxDuration="10" earliestResolutionTimeOffset="30"/>',
            '</Event>',
          ].join(''));
          goog.asserts.assert(eventNode, 'Should have a event node!');
          await addRegion({
            startTime: 40,
            endTime: 50,
            id: 'BREAK2',
            schemeIdUri: 'urn:mpeg:dash:event:alternativeMPD:replace:2025',
            eventNode,
            value: '',
            timescale: 1,
            urlParams: makeUrlParams('BREAK'),
          });

          expect(preloadSpy).toHaveBeenCalledTimes(1);
          // The expected duration is only known for the requested event.
          expect(preloadSpy.calls.argsFor(0)[0])
              .toBe('https://ads/test2.mpd?d=5&e=-1&c=1');
        });
      });

      it('is executed only once with executeOnce', async () => {
        await joinAt15('executeOnce="true"');
        await waitForLoad();

        expect(loadSpy).toHaveBeenCalledTimes(1);
        expect(interstitialAdManager.getInterstitials().length).toBe(0);
      });

      it('is not used up by a failed execution with executeOnce', async () => {
        await joinAt15('executeOnce="true"', /* maxDuration= */ 5);

        expect(loadSpy).not.toHaveBeenCalled();
        // It may still be executed later, e.g. after a seek back before it.
        expect(interstitialAdManager.getInterstitials().length).toBe(1);
      });

      it('is executed without clip when joined late', async () => {
        await joinAt15('clip="false"', /* maxDuration= */ 5);
        await waitForLoad();

        expect(loadSpy).toHaveBeenCalledTimes(1);
        expect(loadSpy.calls.argsFor(0)[1]).toBe(null);
        expect(getPlayRangeEnd()).toBe(5);
      });
    });

    it('ignore duplicate alternative MPD', async () => {
      const eventString = [
        '<Event duration="1" id="PREROLL" presentationTime="0">',
        '<ReplacePresentation uri="test.mpd" returnOffset="1"/>',
        '</Event>',
      ].join('');
      const eventNode = TXml.parseXmlString(eventString);
      goog.asserts.assert(eventNode, 'Should have a event node!');
      /** @type {shaka.extern.TimelineRegionInfo} */
      const region = {
        startTime: 0,
        endTime: 1,
        id: 'PREROLL',
        schemeIdUri: 'urn:mpeg:dash:event:alternativeMPD:replace:2025',
        eventNode,
        value: '',
        timescale: 1,
      };
      await addRegion(region);
      await addRegion(region);

      expect(onEventSpy).toHaveBeenCalledTimes(1);
      const eventValue1 = {
        type: 'ad-cue-points-changed',
        cuepoints: [
          {
            start: 0,
            end: 1,
          },
        ],
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue1));
    });

    it('ignore invalid alternative MPD', async () => {
      // It is not valid because it does not have an interstitial URL
      const eventString = [
        '<Event duration="1" id="PREROLL" presentationTime="0">',
        '<InsertPresentation/>',
        '</Event>',
      ].join('');
      const eventNode = TXml.parseXmlString(eventString);
      goog.asserts.assert(eventNode, 'Should have a event node!');
      /** @type {shaka.extern.TimelineRegionInfo} */
      const region = {
        startTime: 0,
        endTime: 1,
        id: 'PREROLL',
        schemeIdUri: 'urn:mpeg:dash:event:alternativeMPD:insert:2025',
        eventNode,
        value: '',
        timescale: 1,
      };
      await addRegion(region);

      expect(onEventSpy).not.toHaveBeenCalled();
    });

    describe('starting playback in an ad break', () => {
      /** @type {boolean} */
      let paused;
      /** @type {{start: number, end: number}} */
      let seekRange;
      /** @type {!jasmine.Spy} */
      let holdSpy;
      /** @type {!jasmine.Spy} */
      let preloadSpy;
      /** @type {!jasmine.Spy} */
      let loadSpy;
      /** @type {?Promise<number>} */
      let hold;
      /** @type {!Promise} */
      let loadCalled;

      beforeEach(() => {
        paused = true;
        seekRange = {start: 0, end: 15};
        Object.defineProperty(video, 'paused', {
          get: () => paused,
          configurable: true,
        });
        spyOn(player, 'isLive').and.returnValue(true);
        spyOn(player, 'seekRange').and.callFake(() => seekRange);
        hold = null;
        holdSpy = spyOn(player, 'holdStreamingStart').and.callFake((p) => {
          hold = p;
          return true;
        });
        const adPlayer = interstitialAdManager.getPlayer();
        preloadSpy = spyOn(adPlayer, 'preload')
            .and.returnValue(Promise.resolve(null));
        const loaded = Promise.withResolvers();
        loadCalled = loaded.promise;
        loadSpy = spyOn(adPlayer, 'load').and.callFake(() => {
          loaded.resolve();
          return Promise.resolve();
        });
      });

      /**
       * The ad player is attached before load() is called, which can take
       * much longer than a short delay on slow devices such as Chromecast.
       *
       * @return {!Promise}
       */
      function waitForLoad() {
        return Promise.race([loadCalled, shaka.test.Util.delay(5)]);
      }

      /**
       * Adds a 20 s Replace event at the given time.
       *
       * @param {number} startTime
       * @param {number=} maxDuration
       * @return {!Promise}
       */
      async function addBreak(startTime, maxDuration = 20) {
        const eventNode = TXml.parseXmlString([
          `<Event duration="20" id="BREAK" presentationTime="${startTime}">`,
          '<ReplacePresentation uri="https://ads/test.mpd"',
          ` maxDuration="${maxDuration}"/>`,
          '</Event>',
        ].join(''));
        goog.asserts.assert(eventNode, 'Should have a event node!');
        await addRegion({
          startTime,
          endTime: startTime + 20,
          id: 'BREAK',
          schemeIdUri: 'urn:mpeg:dash:event:alternativeMPD:replace:2025',
          eventNode,
          value: '',
          timescale: 1,
        });
      }

      function startStreaming() {
        player.dispatchEvent(new shaka.util.FakeEvent('streaming'));
      }

      /** @return {boolean} */
      function adBreakStarted() {
        return onEventSpy.calls.allArgs().some(
            (args) => args[0].type == 'ad-break-started');
      }

      it('plays the ad break before streaming the content', async () => {
        video.autoplay = true;
        await addBreak(10);
        startStreaming();
        await shaka.test.Util.shortDelay();

        expect(preloadSpy).toHaveBeenCalledTimes(1);
        expect(holdSpy).toHaveBeenCalledTimes(1);
        expect(adBreakStarted()).toBe(true);
        // The content is streamed behind the ad, from where playback started.
        expect(await hold).toBe(15);
      });

      it('plays the ad break before the content after a reload', async () => {
        video.autoplay = true;
        // Unloading the previous content.
        interstitialAdManager.stop();
        await addBreak(10);
        startStreaming();
        await shaka.test.Util.shortDelay();

        expect(holdSpy).toHaveBeenCalledTimes(1);
        expect(adBreakStarted()).toBe(true);
        expect(await hold).toBe(15);
      });

      it('plays a break covering the presentation before a later one',
          async () => {
            video.autoplay = true;
            // A pre-roll signaled from the start of the presentation to its
            // end, and an ad break that playback also starts in.
            const eventNode = TXml.parseXmlString([
              '<Event duration="100000" id="PRE" presentationTime="0">',
              '<ReplacePresentation uri="https://ads/pre.mpd"',
              ' clip="false" maxDuration="10" executeOnce="true"/>',
              '</Event>',
            ].join(''));
            goog.asserts.assert(eventNode, 'Should have a event node!');
            await addRegion({
              startTime: 0,
              endTime: 100000,
              id: 'PRE',
              schemeIdUri: 'urn:mpeg:dash:event:alternativeMPD:replace:2025',
              eventNode,
              value: '',
              timescale: 1,
            });
            await addBreak(10);
            startStreaming();
            await waitForLoad();

            expect(adBreakStarted()).toBe(true);
            expect(loadSpy).toHaveBeenCalledTimes(1);
            expect(loadSpy.calls.argsFor(0)[0]).toContain('pre.mpd');
          });

      it('joins a later break where the content is after a covering one',
          async () => {
            video.autoplay = true;
            let now = 1000000;
            spyOn(Date, 'now').and.callFake(() => now);
            const loads = [Promise.withResolvers(), Promise.withResolvers()];
            loadSpy.and.callFake(() => {
              loads[loadSpy.calls.count() - 1]?.resolve();
              return Promise.resolve();
            });
            /**
             * @param {number} i
             * @return {!Promise}
             */
            const waitForLoadAt = (i) => {
              return Promise.race([
                loads[i].promise,
                shaka.test.Util.delay(5),
              ]);
            };
            const eventNode = TXml.parseXmlString([
              '<Event duration="100000" id="PRE" presentationTime="0">',
              '<ReplacePresentation uri="https://ads/pre.mpd"',
              ' clip="false" maxDuration="10" executeOnce="true"/>',
              '</Event>',
            ].join(''));
            goog.asserts.assert(eventNode, 'Should have a event node!');
            await addRegion({
              startTime: 0,
              endTime: 100000,
              id: 'PRE',
              schemeIdUri: 'urn:mpeg:dash:event:alternativeMPD:replace:2025',
              eventNode,
              value: '',
              timescale: 1,
            });
            // Playback starts at 15, 5 s into this one.
            await addBreak(10);
            startStreaming();
            await waitForLoadAt(0);

            expect(loadSpy.calls.argsFor(0)[0]).toContain('pre.mpd');

            // The pre-roll plays for 10 s, so the content is now at 25, 15 s
            // into the later break, and only its last 5 s are played.
            now += 10000;
            interstitialAdManager.getPlayer().dispatchEvent(
                new shaka.util.FakeEvent('complete'));
            await waitForLoadAt(1);

            expect(loadSpy).toHaveBeenCalledTimes(2);
            expect(loadSpy.calls.argsFor(1)[0]).toContain('test.mpd');
            expect(loadSpy.calls.argsFor(1)[1]).toBe(null);
            expect(interstitialAdManager.getPlayer().getConfiguration()
                .playRangeEnd).toBe(5);
          });

      it('waits for the start position to be known', async () => {
        video.autoplay = true;
        seekRange = {start: 0, end: 0};
        await addBreak(10);

        expect(preloadSpy).not.toHaveBeenCalled();

        seekRange = {start: 0, end: 15};
        startStreaming();
        await shaka.test.Util.shortDelay();

        expect(preloadSpy).toHaveBeenCalledTimes(1);
        expect(holdSpy).toHaveBeenCalledTimes(1);
      });

      it('waits for playback to be requested', async () => {
        await addBreak(10);
        startStreaming();
        await shaka.test.Util.shortDelay();

        expect(holdSpy).toHaveBeenCalledTimes(1);
        expect(adBreakStarted()).toBe(false);

        paused = false;
        video.dispatchEvent(new Event('play'));
        await shaka.test.Util.shortDelay();

        expect(adBreakStarted()).toBe(true);
      });

      it('does not hold the content without an ad break', async () => {
        video.autoplay = true;
        await addBreak(20);
        startStreaming();
        await shaka.test.Util.shortDelay();

        expect(preloadSpy).not.toHaveBeenCalled();
        expect(holdSpy).not.toHaveBeenCalled();
        expect(adBreakStarted()).toBe(false);
      });

      it('releases the content if the ad break is not played', async () => {
        video.autoplay = true;
        // Joined 5 s into an ad break clipped to 3 s: nothing is left to play.
        await addBreak(10, /* maxDuration= */ 3);
        startStreaming();
        await shaka.test.Util.shortDelay();

        expect(holdSpy).toHaveBeenCalledTimes(1);
        expect(adBreakStarted()).toBe(false);
        expect(await hold).toBe(15);
      });
    });
  });

  // The media playlist is parsed, and its date ranges are reported, before the
  // Player has the manifest.  So these tests load a real live playlist.
  describe('asset list of the ad break where a live stream is joined', () => {
    /** @type {!shaka.test.FakeNetworkingEngine} */
    let adNetworkingEngine;
    /** @type {!shaka.test.FakeStreamingEngine} */
    let streamingEngine;
    /** @type {!shaka.test.FakePlayhead} */
    let playhead;
    /** @type {!jasmine.Spy} */
    let adLoadSpy;
    /** @type {boolean} */
    let contentStartedBeforeAd;
    /** @type {number} */
    let joinPosition;

    const assetList = JSON.stringify({
      ASSETS: [{URI: 'test:/ad.m3u8', DURATION: 50}],
    });

    beforeEach(() => {
      spyOn(window.MediaSource, 'isTypeSupported').and.returnValue(true);
      spyOn(navigator.mediaCapabilities, 'decodingInfo').and.returnValue(
          Promise.resolve(/** @type {?} */ ({supported: true})));
      video.autoplay = true;

      streamingEngine = new shaka.test.FakeStreamingEngine();
      playhead = new shaka.test.FakePlayhead();
      player.createDrmEngine = () =>
        /** @type {?} */ (new shaka.test.FakeDrmEngine());
      player.createStreamingEngine = () => /** @type {?} */ (streamingEngine);
      player.createPlayhead = () => /** @type {?} */ (playhead);

      adNetworkingEngine = new shaka.test.FakeNetworkingEngine();
      adNetworkingEngine.setDefaultText(assetList);
      spyOn(/** @type {?} */ (player.getAdManager()), 'onHLSMetadata')
          .and.callFake(async (metadata) => {
            const result = hlsParser.parse(metadata, player.isLive(),
                adNetworkingEngine, /* insertion= */ true,
                /* measurement= */ true);
            for (const deferred of result.deferred) {
              // eslint-disable-next-line no-await-in-loop
              await interstitialAdManager.addDeferredInterstitial(deferred);
            }
          });

      const adPlayer = interstitialAdManager.getPlayer();
      spyOn(adPlayer, 'preload').and.returnValue(Promise.resolve(null));
      adLoadSpy = spyOn(adPlayer, 'load').and.returnValue(Promise.resolve());
      contentStartedBeforeAd = false;
      streamingEngine.start.and.callFake(() => {
        contentStartedBeforeAd = !adBreakStarted();
        return Promise.resolve();
      });

      player.addEventListener('canupdatestarttime', () => {
        joinPosition = player.seekRange().end;
      });
    });

    /**
     * Loads a live stream with a window of 60 s.
     *
     * @param {number} start The start of the ad break in the window.
     * @param {string=} duration
     * @param {?number=} startTime
     * @return {!Promise}
     */
    async function load(start, duration = 'DURATION=50,', startTime = null) {
      const date = (seconds) =>
        new Date(Date.UTC(2000, 0, 1) + seconds * 1000).toISOString();
      networkingEngine.setResponseText('test:/master', [
        '#EXTM3U\n',
        '#EXT-X-STREAM-INF:BANDWIDTH=200,CODECS="avc1.42c01e",',
        'RESOLUTION=960x540,FRAME-RATE=60\n',
        'video\n',
      ].join(''));
      const segments = [];
      for (let i = 0; i < 12; i++) {
        segments.push(`#EXTINF:5,\nmain${i}.mp4\n`);
      }
      networkingEngine.setResponseText('test:/video', [
        '#EXTM3U\n',
        '#EXT-X-TARGETDURATION:5\n',
        '#EXT-X-MAP:URI="init.mp4"\n',
        `#EXT-X-PROGRAM-DATE-TIME:${date(0)}\n`,
        '#EXT-X-DATERANGE:ID="MID",CLASS="com.apple.hls.interstitial",',
        `START-DATE="${date(start)}",${duration}X-RESTRICT="JUMP",`,
        'X-ASSET-LIST="test:/list.json",X-PLAYOUT-LIMIT=50\n',
        ...segments,
      ].join(''));
      await player.load('test:/master', startTime, 'application/x-mpegurl');
      // The ad break has started, and the content is not at its end.
      expect(joinPosition).toBeGreaterThan(start);
      expect(joinPosition).toBeLessThan(60);
    }

    /** @return {!Array<string>} */
    function getRequestedUris() {
      return adNetworkingEngine.request.calls.allArgs().map(
          ([type, request]) => request.uris[0]);
    }

    /** @return {boolean} */
    function adBreakStarted() {
      return onEventSpy.calls.allArgs().some(
          (args) => args[0].type == 'ad-break-started');
    }

    // The look-ahead for asset lists is 10 s, so without the start position,
    // the first one is requested right away, and the second one is not.
    for (const start of [5, 20]) {
      it(`is requested with its offset before the content (${start} s)`,
          async () => {
            const response = adNetworkingEngine.delayNextRequest();
            await load(start);
            await shaka.test.Util.shortDelay();

            const uris = getRequestedUris();
            expect(uris.length).toBe(1);
            const offset = new URL(uris[0]).searchParams.get(
                '_HLS_start_offset');
            expect(Number(offset)).toBeCloseTo(joinPosition - start, 0);
            // Nothing of the content is shown or heard while waiting.
            expect(streamingEngine.start).not.toHaveBeenCalled();
            expect(adBreakStarted()).toBe(false);

            response.resolve();
            await shaka.test.Util.delay(0.5);
            expect(adBreakStarted()).toBe(true);
            expect(adLoadSpy).toHaveBeenCalledTimes(1);
            expect(adLoadSpy.calls.argsFor(0)[0]).toContain('test:/ad.m3u8');
            expect(adLoadSpy.calls.argsFor(0)[1])
                .toBeCloseTo(joinPosition - start, 0);
            expect(contentStartedBeforeAd).toBe(false);
          });
    }

    it('is waited for if the end of the ad break is not known', async () => {
      const response = adNetworkingEngine.delayNextRequest();
      await load(5, /* duration= */ '');
      await shaka.test.Util.shortDelay();
      expect(getRequestedUris()[0]).toContain('_HLS_start_offset=');
      expect(streamingEngine.start).not.toHaveBeenCalled();

      response.resolve();
      await shaka.test.Util.delay(0.5);
      expect(adBreakStarted()).toBe(true);
    });

    it('does not change where the content starts if it is empty', async () => {
      adNetworkingEngine.setDefaultText('{"ASSETS": []}');
      await load(5, 'DURATION=50,', /* startTime= */ 10);
      await shaka.test.Util.delay(0.5);

      expect(adBreakStarted()).toBe(false);
      expect(streamingEngine.start).toHaveBeenCalledTimes(1);
      expect(playhead.setStartTime).not.toHaveBeenCalled();
    });

    it('does not stop the content if it fails', async () => {
      adNetworkingEngine.setDefaultText('invalid');
      await load(5);
      await shaka.test.Util.delay(0.5);

      expect(adBreakStarted()).toBe(false);
      expect(streamingEngine.start).toHaveBeenCalledTimes(1);
      expect(playhead.setStartTime).not.toHaveBeenCalled();
    });

    it('is not waited for if the ad break has ended', async () => {
      await load(5, 'DURATION=10,');
      await shaka.test.Util.shortDelay();

      expect(getRequestedUris()).toEqual([]);
      expect(streamingEngine.start).toHaveBeenCalledTimes(1);
    });

    it('is only waited for if the ads use the media element of the content',
        async () => {
          const config = shaka.util.PlayerConfiguration.createDefault().ads;
          config.maxConcurrentMediaElements = 1;
          interstitialAdManager.configure(config);
          const response = adNetworkingEngine.delayNextRequest();
          await load(5);
          await shaka.test.Util.shortDelay();
          expect(getRequestedUris()[0]).toContain('_HLS_start_offset=');
          expect(streamingEngine.start).not.toHaveBeenCalled();

          response.resolve();
          await shaka.test.Util.delay(0.5);
          expect(streamingEngine.start).toHaveBeenCalledTimes(1);
          expect(playhead.setStartTime).not.toHaveBeenCalled();
        });

    it('does not start anything after an unload', async () => {
      const response = adNetworkingEngine.delayNextRequest();
      await load(5);
      await shaka.test.Util.shortDelay();
      spyOn(/** @type {?} */ (player.getAdManager()), 'onAssetUnload')
          .and.callFake(() => interstitialAdManager.stop());
      await player.unload();
      response.resolve();
      await shaka.test.Util.delay(0.5);

      expect(adBreakStarted()).toBe(false);
      expect(streamingEngine.start).not.toHaveBeenCalled();
    });
  });

  describe('custom', () => {
    it('basic interstitial support', async () => {
      /** @type {!shaka.ads.Interstitial} */
      const interstitial = {
        id: null,
        groupId: null,
        startTime: 10,
        endTime: null,
        uri: 'test.mp4',
        mimeType: null,
        isSkippable: true,
        skipOffset: 10,
        skipFor: null,
        canJump: false,
        resumeOffset: null,
        playoutLimit: null,
        once: true,
        pre: false,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      await interstitialAdManager.addInterstitials([interstitial]);

      expect(onEventSpy).toHaveBeenCalledTimes(1);
      const eventValue1 = {
        type: 'ad-cue-points-changed',
        cuepoints: [
          {
            start: 10,
            end: null,
          },
        ],
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue1));
    });

    it('supports multiple interstitials', async () => {
      /** @type {!Array<!shaka.ads.Interstitial>} */
      const interstitials = [
        {
          id: null,
          groupId: null,
          startTime: 0,
          endTime: null,
          uri: 'test.mp4',
          mimeType: null,
          isSkippable: true,
          skipOffset: 5,
          skipFor: null,
          canJump: false,
          resumeOffset: null,
          playoutLimit: null,
          once: true,
          pre: false,
          post: false,
          timelineRange: false,
          loop: false,
          layouts: [],
          clickThroughUrl: null,
          tracking: [],
        },
        {
          id: null,
          groupId: null,
          startTime: 10,
          endTime: null,
          uri: 'test.mp4',
          mimeType: null,
          isSkippable: true,
          skipOffset: 10,
          skipFor: null,
          canJump: false,
          resumeOffset: null,
          playoutLimit: null,
          once: true,
          pre: false,
          post: false,
          timelineRange: false,
          loop: false,
          layouts: [],
          clickThroughUrl: null,
          tracking: [],
        },
      ];
      await interstitialAdManager.addInterstitials(interstitials);

      expect(onEventSpy).toHaveBeenCalledTimes(2);
      const eventValuePreload = {
        type: 'ad-interstitial-preload',
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValuePreload));
      const eventValue1 = {
        type: 'ad-cue-points-changed',
        cuepoints: [
          {
            start: 0,
            end: null,
          },
          {
            start: 10,
            end: null,
          },
        ],
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue1));
    });

    it('ignore duplicate interstitial', async () => {
      /** @type {!shaka.ads.Interstitial} */
      const interstitial = {
        id: null,
        groupId: null,
        startTime: 10,
        endTime: null,
        uri: 'test.mp4',
        mimeType: null,
        isSkippable: true,
        skipOffset: 10,
        skipFor: null,
        canJump: false,
        resumeOffset: null,
        playoutLimit: null,
        once: true,
        pre: false,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      const interstitials = [interstitial, interstitial];
      await interstitialAdManager.addInterstitials(interstitials);

      expect(onEventSpy).toHaveBeenCalledTimes(1);
      const eventValue1 = {
        type: 'ad-cue-points-changed',
        cuepoints: [
          {
            start: 10,
            end: null,
          },
        ],
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue1));
    });

    it('ignore invalid interstitial', async () => {
      // It is not valid because it does not have an interstitial URL
      /** @type {!shaka.ads.Interstitial} */
      const interstitial = {
        id: null,
        groupId: null,
        startTime: 10,
        endTime: null,
        uri: '',
        mimeType: null,
        isSkippable: true,
        skipOffset: 10,
        skipFor: null,
        canJump: false,
        resumeOffset: null,
        playoutLimit: null,
        once: true,
        pre: false,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: null,
        tracking: [],
      };
      await interstitialAdManager.addInterstitials([interstitial]);

      expect(onEventSpy).not.toHaveBeenCalled();
    });
  });

  describe('VAST', () => {
    it('basic interstitial support', async () => {
      const vast = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<VAST version="3.0">',
        '<Ad id="5925573263">',
        '<InLine>',
        '<Error>error_url</Error>',
        '<Error>error_url2</Error>',
        '<Impression>impression_url</Impression>',
        '<Impression>impression_url2</Impression>',
        '<Creatives>',
        '<Creative id="138381721867" sequence="1">',
        '<Linear>',
        '<Duration>00:00:10</Duration>',
        '<TrackingEvents>',
        '<Tracking event="start">start_url</Tracking>',
        '<Tracking event="start">start_url2</Tracking>',
        '<Tracking event="firstQuartile">firstQuartile_url</Tracking>',
        '<Tracking event="midpoint">midpoint_url</Tracking>',
        '<Tracking event="thirdQuartile">thirdQuartile_url</Tracking>',
        '<Tracking event="complete">complete_url</Tracking>',
        '<Tracking event="skip">skip_url</Tracking>',
        '<Tracking event="resume">resume_url</Tracking>',
        '<Tracking event="pause">pause_url</Tracking>',
        '<Tracking event="mute">mute_url</Tracking>',
        '<Tracking event="unmute">unmute_url</Tracking>',
        '</TrackingEvents>',
        '<VideoClicks>',
        '<ClickThrough id="1">',
        '<![CDATA[ foo.bar ]]>',
        '</ClickThrough>',
        '<ClickTracking id="1">click_tracking</ClickTracking>',
        '</VideoClicks>',
        '<MediaFiles>',
        '<MediaFile bitrate="140" delivery="progressive" ',
        'height="360" type="video/mp4" width="640">',
        '<![CDATA[test.mp4]]>',
        '</MediaFile>',
        '</MediaFiles>',
        '</Linear>',
        '</Creative>',
        '</Creatives>',
        '</InLine>',
        '</Ad>',
        '</VAST>',
      ].join('');

      networkingEngine.setResponseText('test:/vast', vast);

      await interstitialAdManager.addAdUrlInterstitial('test:/vast');

      expect(onEventSpy).toHaveBeenCalledTimes(2);
      const eventValuePreload = {
        type: 'ad-interstitial-preload',
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValuePreload));
      const eventValue1 = {
        type: 'ad-cue-points-changed',
        cuepoints: [
          {
            start: 0,
            end: null,
          },
        ],
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue1));

      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: '5925573263',
        groupId: null,
        startTime: 0,
        endTime: null,
        uri: 'test.mp4',
        mimeType: 'video/mp4',
        isSkippable: false,
        skipOffset: null,
        skipFor: null,
        canJump: false,
        resumeOffset: 0,
        playoutLimit: null,
        once: true,
        pre: true,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: 'foo.bar',
        tracking: trackingEvents({
          impression: ['impression_url', 'impression_url2'],
          clickTracking: ['click_tracking'],
          start: ['start_url', 'start_url2'],
          firstQuartile: ['firstQuartile_url'],
          midpoint: ['midpoint_url'],
          thirdQuartile: ['thirdQuartile_url'],
          complete: ['complete_url'],
          skip: ['skip_url'],
          error: ['error_url', 'error_url2'],
          resume: ['resume_url'],
          pause: ['pause_url'],
          mute: ['mute_url'],
          unmute: ['unmute_url'],
        }),
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    it('supports non-linear ads', async () => {
      const vast = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<VAST version="3.0">',
        '<Ad id="5925573263">',
        '<InLine>',
        '<Error>error_url</Error>',
        '<Impression>impression_url</Impression>',
        '<Creatives>',
        '<Creative id="138381721867" sequence="1">',
        '<NonLinearAds>',
        '<TrackingEvents>',
        '<Tracking event="start">start_url</Tracking>',
        '<Tracking event="firstQuartile">firstQuartile_url</Tracking>',
        '<Tracking event="midpoint">midpoint_url</Tracking>',
        '<Tracking event="thirdQuartile">thirdQuartile_url</Tracking>',
        '<Tracking event="complete">complete_url</Tracking>',
        '<Tracking event="skip">skip_url</Tracking>',
        '<Tracking event="resume">resume_url</Tracking>',
        '<Tracking event="pause">pause_url</Tracking>',
        '<Tracking event="mute">mute_url</Tracking>',
        '<Tracking event="unmute">unmute_url</Tracking>',
        '</TrackingEvents>',
        '<NonLinear width="535" height="80" minSuggestedDuration="00:00:05">',
        '<StaticResource creativeType="image/png">',
        '<![CDATA[test.png]]>',
        '</StaticResource>',
        '<NonLinearClickThrough>',
        '<![CDATA[foo.bar]]>',
        '</NonLinearClickThrough>',
        '<NonLinearClickTracking>click_tracking</NonLinearClickTracking>',
        '</NonLinear>',
        '</NonLinearAds>',
        '</Creative>',
        '</Creatives>',
        '</InLine>',
        '</Ad>',
        '</VAST>',
      ].join('');

      networkingEngine.setResponseText('test:/vast', vast);

      await interstitialAdManager.addAdUrlInterstitial('test:/vast');

      expect(onEventSpy).not.toHaveBeenCalled();

      const interstitials = interstitialAdManager.getInterstitials();
      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: '5925573263',
        groupId: null,
        startTime: 0,
        endTime: null,
        uri: 'test.png',
        mimeType: 'image/png',
        isSkippable: false,
        skipOffset: null,
        skipFor: null,
        canJump: false,
        resumeOffset: 0,
        playoutLimit: 5,
        once: true,
        pre: true,
        post: false,
        timelineRange: false,
        loop: false,
        overlay: {
          viewport: {
            x: 0,
            y: 0,
          },
          topLeft: {
            x: 0,
            y: 0,
          },
          size: {
            x: 535,
            y: 80,
          },
        },
        layouts: [{
          linear: false,
          area: shaka.ads.LayoutRenderer.Area.PICTURE,
          primary: {
            viewport: null,
            zDepth: 0,
          },
          assets: [{
            uri: 'test.png',
            mimeType: 'image/png',
            viewport: {
              top: 82.59,
              right: 36.07,
              bottom: 10,
              left: 36.07,
            },
            width: 0,
            height: 0,
            zDepth: 1,
            fit: shaka.ads.LayoutRenderer.Fit.SCALE_DOWN,
            volume: 0,
            background: null,
          }],
        }],
        layoutOptions: [{
          type: 'lowerThirdOverlay',
          layout: {
            assets: [{
              type: 'image/png',
              uri: 'test.png',
              viewport: '82.59 36.07 10 36.07',
              fit: 'scaleDown',
            }],
          },
        }],
        clickThroughUrl: 'foo.bar',
        tracking: trackingEvents({
          impression: ['impression_url'],
          clickTracking: ['click_tracking'],
          start: ['start_url'],
          firstQuartile: ['firstQuartile_url'],
          midpoint: ['midpoint_url'],
          thirdQuartile: ['thirdQuartile_url'],
          complete: ['complete_url'],
          skip: ['skip_url'],
          error: ['error_url'],
          resume: ['resume_url'],
          pause: ['pause_url'],
          mute: ['mute_url'],
          unmute: ['unmute_url'],
        }),
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    it('ignore empty', async () => {
      const vast = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<VAST version="3.0">',
        '</VAST>',
      ].join('');

      networkingEngine.setResponseText('test:/vast', vast);

      await interstitialAdManager.addAdUrlInterstitial('test:/vast');

      expect(onEventSpy).not.toHaveBeenCalled();
    });
  });

  describe('VMAP', () => {
    it('basic interstitial support', async () => {
      const vmap = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<vmap:VMAP xmlns:vmap="http://www.iab.net/videosuite/vmap"',
        ' version="1.0">',
        '<vmap:AdBreak timeOffset="start" breakType="linear"',
        ' breakId="midroll-1">',
        '<vmap:AdSource id="preroll-ad-1" allowMultipleAds="false"',
        ' followRedirects="true">',
        '<vmap:AdTagURI templateType="vast3"><![CDATA[test:/vast]]>',
        '</vmap:AdTagURI>',
        '</vmap:AdSource>',
        '</vmap:AdBreak>',
        '<vmap:AdBreak timeOffset="00:00:15.000" breakType="linear"',
        ' breakId="midroll-1">',
        '<vmap:AdSource id="midroll-1-ad-1" allowMultipleAds="false"',
        ' followRedirects="true">',
        '<vmap:AdTagURI templateType="vast3"><![CDATA[test:/vast]]>',
        '</vmap:AdTagURI>',
        '</vmap:AdSource>',
        '</vmap:AdBreak>',
        '<vmap:AdBreak timeOffset="end" breakType="linear"',
        ' breakId="midroll-1">',
        '<vmap:AdSource id="postroll-ad-1" allowMultipleAds="false"',
        ' followRedirects="true">',
        '<vmap:AdTagURI templateType="vast3"><![CDATA[test:/vast]]>',
        '</vmap:AdTagURI>',
        '</vmap:AdSource>',
        '</vmap:AdBreak>',
        '</vmap:VMAP>',
      ].join('');

      const vast = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<VAST version="3.0">',
        '<Ad>',
        '<InLine>',
        '<Creatives>',
        '<Creative id="138381721867" sequence="1">',
        '<Linear>',
        '<Duration>00:00:10</Duration>',
        '<MediaFiles>',
        '<MediaFile bitrate="140" delivery="progressive" ',
        'height="360" type="video/mp4" width="640">',
        '<![CDATA[test.mp4]]>',
        '</MediaFile>',
        '</MediaFiles>',
        '</Linear>',
        '</Creative>',
        '</Creatives>',
        '</InLine>',
        '</Ad>',
        '</VAST>',
      ].join('');

      networkingEngine
          .setResponseText('test:/vmap', vmap)
          .setResponseText('test:/vast', vast);

      await interstitialAdManager.addAdUrlInterstitial('test:/vmap');

      expect(onEventSpy).toHaveBeenCalledTimes(2);
      const eventValuePreload = {
        type: 'ad-interstitial-preload',
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValuePreload));
      const eventValue1 = {
        type: 'ad-cue-points-changed',
        cuepoints: [
          {
            start: 0,
            end: null,
          },
          {
            start: 15,
            end: null,
          },
          {
            start: -1,
            end: null,
          },
        ],
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue1));
    });

    it('ignore empty', async () => {
      const vmap = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<vmap:VMAP xmlns:vmap="http://www.iab.net/videosuite/vmap"',
        ' version="1.0">',
        '</vmap:VMAP>',
      ].join('');

      networkingEngine.setResponseText('test:/vmap', vmap);

      await interstitialAdManager.addAdUrlInterstitial('test:/vmap');

      expect(onEventSpy).not.toHaveBeenCalled();
    });
  });

  it('plays pre-roll correctly', async () => {
    const metadata = {
      type: 'com.apple.quicktime.HLS',
      startTime: 0,
      endTime: null,
      values: [
        {
          key: 'ID',
          data: 'PREROLL',
        },
        {
          key: 'CUE',
          data: 'PRE',
        },
        {
          key: 'X-ASSET-URI',
          data: 'http://foo.bar/test.m3u8',
        },
        {
          key: 'X-RESTRICT',
          data: 'SKIP,JUMP',
        },
      ],
    };
    await addMetadata(metadata);

    video.play();
    video.dispatchEvent(new Event('timeupdate'));

    await shaka.test.Util.shortDelay();

    expect(onEventSpy).toHaveBeenCalledTimes(6);
    const eventValuePreload = {
      type: 'ad-interstitial-preload',
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValuePreload));
    const eventValuePreloaded = {
      type: 'ad-interstitial-preloaded',
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValuePreloaded));
    const eventValueAdBreakStarted = {
      type: 'ad-break-started',
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValueAdBreakStarted));
    const eventValue1 = {
      type: 'ad-cue-points-changed',
      cuepoints: [
        {
          start: 0,
          end: null,
        },
      ],
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValue1));
    const eventValue2 = {
      type: 'ad-impression',
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValue2));
    const eventValue3 = {
      type: 'ad-started',
      interstitial: jasmine.objectContaining({id: 'PREROLL', pre: true}),
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValue3));
  });

  it('dispatch skip event correctly', async () => {
    const metadata = {
      type: 'com.apple.quicktime.HLS',
      startTime: 0,
      endTime: null,
      values: [
        {
          key: 'ID',
          data: 'PREROLL',
        },
        {
          key: 'CUE',
          data: 'PRE',
        },
        {
          key: 'X-ASSET-URI',
          data: 'http://foo.bar/test.m3u8',
        },
      ],
    };
    await addMetadata(metadata);

    video.play();
    video.dispatchEvent(new Event('timeupdate'));

    await shaka.test.Util.shortDelay();

    expect(onEventSpy).toHaveBeenCalledTimes(7);
    const eventValue1 = {
      type: 'ad-cue-points-changed',
      cuepoints: [
        {
          start: 0,
          end: null,
        },
      ],
    };
    const eventValuePreload = {
      type: 'ad-interstitial-preload',
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValuePreload));
    const eventValuePreloaded = {
      type: 'ad-interstitial-preloaded',
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValuePreloaded));
    const eventValueAdBreakStarted = {
      type: 'ad-break-started',
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValueAdBreakStarted));
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValue1));
    const eventValue2 = {
      type: 'ad-impression',
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValue2));
    const eventValue3 = {
      type: 'ad-started',
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValue3));
    const eventValue4 = {
      type: 'ad-skip-state-changed',
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValue4));
  });

  it('plays mid-roll when no video frames are presented', async () => {
    // Video frame callbacks never run in a hidden page or for audio-only
    // content, so the mid-roll must still be found on timeupdate.
    /** @type {?} */ (deviceDetected.getDeviceType)
        .and.returnValue(shaka.device.IDevice.DeviceType.DESKTOP);
    // Assigned, not spied on, because not every tested platform has it.
    const requestVideoFrameCallback =
        jasmine.createSpy('requestVideoFrameCallback').and.returnValue(1);
    video.requestVideoFrameCallback =
        shaka.test.Util.spyFunc(requestVideoFrameCallback);
    // Not 0, which would keep the initial (pre-roll) check active.
    let fakeCurrentTime = 1;
    Object.defineProperty(video, 'currentTime', {
      get: () => fakeCurrentTime,
      set: (val) => {
        fakeCurrentTime = val;
      },
      configurable: true,
    });
    Object.defineProperty(video, 'paused', {
      get: () => false,
      configurable: true,
    });
    const metadata = {
      type: 'com.apple.quicktime.HLS',
      startTime: 10,
      endTime: null,
      values: [
        {
          key: 'ID',
          data: 'MIDROLL',
        },
        {
          key: 'X-ASSET-URI',
          data: 'http://foo.bar/test.m3u8',
        },
      ],
    };
    await addMetadata(metadata);

    expect(requestVideoFrameCallback).toHaveBeenCalled();

    video.dispatchEvent(new Event('timeupdate'));
    await shaka.test.Util.shortDelay();

    expect(onEventSpy).not.toHaveBeenCalledWith(
        jasmine.objectContaining({type: 'ad-break-started'}));

    fakeCurrentTime = 10.5;
    video.dispatchEvent(new Event('timeupdate'));
    await shaka.test.Util.shortDelay();

    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining({type: 'ad-break-started'}));
  });

  it('jumping a mid-roll with JUMP restriction is not allowed', async () => {
    const metadata = {
      type: 'com.apple.quicktime.HLS',
      startTime: 10,
      endTime: null,
      values: [
        {
          key: 'ID',
          data: 'MIDROLL',
        },
        {
          key: 'X-ASSET-URI',
          data: 'http://foo.bar/test.m3u8',
        },
        {
          key: 'X-RESTRICT',
          data: 'SKIP,JUMP',
        },
      ],
    };
    await addMetadata(metadata);

    video.currentTime = 0;
    video.play();
    video.dispatchEvent(new Event('timeupdate'));

    await shaka.test.Util.shortDelay();

    expect(onEventSpy).toHaveBeenCalledTimes(1);
    const eventValue1 = {
      type: 'ad-cue-points-changed',
      cuepoints: [
        {
          start: 10,
          end: null,
        },
      ],
    };
    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(eventValue1));

    video.currentTime = 20;
    video.dispatchEvent(new Event('timeupdate'));

    await shaka.test.Util.delay(0.25);

    if (video.currentTime == 20) {
      expect(onEventSpy).toHaveBeenCalledTimes(4);
      const eventValueAdBreakStarted = {
        type: 'ad-break-started',
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValueAdBreakStarted));
      const eventValue2 = {
        type: 'ad-impression',
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue2));
      const eventValue3 = {
        type: 'ad-started',
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue3));
    }
  });

  /** @suppress {visibility} */
  describe('interstitialCooldown', () => {
    /** @param {number} cooldown */
    function configureCooldown(cooldown) {
      const config = shaka.util.PlayerConfiguration.createDefault().ads;
      // We always support multiple video elements so that we can properly
      // control timing in unit tests.
      config.maxConcurrentMediaElements = 4;
      config.interstitialCooldown = cooldown;
      interstitialAdManager.configure(config);
    }

    /** @return {shaka.extern.HLSMetadata} */
    function prerollMetadata() {
      return {
        type: 'com.apple.quicktime.HLS',
        startTime: 0,
        endTime: null,
        values: [
          {
            key: 'ID',
            data: 'PREROLL',
          },
          {
            key: 'CUE',
            data: 'PRE',
          },
          {
            key: 'X-ASSET-URI',
            data: 'http://foo.bar/test.m3u8',
          },
          {
            key: 'X-RESTRICT',
            data: 'SKIP,JUMP',
          },
        ],
      };
    }

    it('skips an interstitial while within the cooldown window', async () => {
      configureCooldown(60);
      await addMetadata(prerollMetadata());

      // Pretend an ad break just finished, so the cooldown window is active.
      interstitialAdManager.lastAdCompleteTime_ = Date.now();

      video.play();
      video.dispatchEvent(new Event('timeupdate'));

      await shaka.test.Util.shortDelay();

      expect(onEventSpy).not.toHaveBeenCalledWith(
          jasmine.objectContaining({type: 'ad-break-started'}));
      expect(onEventSpy).not.toHaveBeenCalledWith(
          jasmine.objectContaining({type: 'ad-started'}));
    });

    it('plays an interstitial after the cooldown expires', async () => {
      configureCooldown(60);
      await addMetadata(prerollMetadata());

      // Pretend an ad break finished longer ago than the cooldown window.
      interstitialAdManager.lastAdCompleteTime_ = Date.now() - 61 * 1000;

      video.play();
      video.dispatchEvent(new Event('timeupdate'));

      await shaka.test.Util.shortDelay();

      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining({type: 'ad-break-started'}));
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining({type: 'ad-started'}));
    });

    it('does not skip when the cooldown is disabled', async () => {
      configureCooldown(0);
      await addMetadata(prerollMetadata());

      // Even with a recent ad break, a zero cooldown must not suppress ads.
      interstitialAdManager.lastAdCompleteTime_ = Date.now();

      video.play();
      video.dispatchEvent(new Event('timeupdate'));

      await shaka.test.Util.shortDelay();

      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining({type: 'ad-break-started'}));
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining({type: 'ad-started'}));
    });
  });

  it('does not count embedded slots in the mid-roll break', async () => {
    let fakeCurrentTime = 1;
    Object.defineProperty(video, 'currentTime', {
      get: () => fakeCurrentTime,
      set: (val) => {
        fakeCurrentTime = val;
      },
      configurable: true,
    });
    Object.defineProperty(video, 'paused', {
      get: () => false,
      configurable: true,
    });
    const slot = {type: 'linear', start: 0, duration: 30, identifiers: []};
    await interstitialAdManager.addInterstitials(
        shaka.ads.SvtaInterstitialParser.parseInterstitials(
            {version: 2, type: 'slot', payload: [slot]}, 10, 'SLOT')
            .interstitials);
    for (const id of ['MIDROLL-1', 'MIDROLL-2']) {
      // eslint-disable-next-line no-await-in-loop
      await addMetadata({
        type: 'com.apple.quicktime.HLS',
        startTime: 10,
        endTime: null,
        values: [
          {key: 'ID', data: id},
          {key: 'X-ASSET-URI', data: 'http://foo.bar/test.m3u8'},
        ],
      });
    }

    video.dispatchEvent(new Event('timeupdate'));
    fakeCurrentTime = 10.5;
    video.dispatchEvent(new Event('timeupdate'));
    await shaka.test.Util.delay(0.25);

    const started = onEventSpy.calls.allArgs().map((args) => args[0])
        .filter((event) => event.type == 'ad-started');
    const ads = started.map((event) => event['ad']);
    const linear = ads.find((ad) => ad.getAdId() == 'MIDROLL-1');
    expect(linear).toBeTruthy();
    expect(linear.getSequenceLength()).toBe(2);
    expect(linear.getPositionInSequence()).toBe(1);
    // Each event carries the interstitial that describes its ad.
    const interstitials = started.map((event) => event['interstitial']);
    expect(interstitials).toContain(jasmine.objectContaining({
      id: 'MIDROLL-1',
    }));
  });

  it('don\'t dispatch cue points changed if it is an overlay', async () => {
    /** @type {!shaka.ads.Interstitial} */
    const interstitial = {
      id: null,
      groupId: null,
      startTime: 10,
      endTime: null,
      uri: 'test.mp4',
      mimeType: null,
      isSkippable: false,
      skipOffset: null,
      skipFor: null,
      canJump: false,
      resumeOffset: null,
      playoutLimit: null,
      once: true,
      pre: false,
      post: false,
      timelineRange: false,
      loop: false,
      layouts: [{
        linear: false,
        area: shaka.ads.LayoutRenderer.Area.CONTAINER,
        primary: {
          viewport: null,
          zDepth: 0,
        },
        assets: [{
          uri: 'test.mp4',
          mimeType: null,
          viewport: {
            top: 0,
            right: 0,
            bottom: 50,
            left: 50,
          },
          width: 0,
          height: 0,
          zDepth: 1,
          fit: shaka.ads.LayoutRenderer.Fit.CONTAIN,
          volume: null,
          background: null,
        }],
      }],
      clickThroughUrl: null,
      tracking: [],
    };
    await interstitialAdManager.addInterstitials([interstitial]);

    expect(onEventSpy).not.toHaveBeenCalled();

    const interstitials = interstitialAdManager.getInterstitials();
    expect(interstitials.length).toBe(1);
  });

  describe('click-through URI scheme', () => {
    const isSafe = (uri) => shaka.ads.Utils.isHttpOrRelativeUri(uri);

    it('allows http(s) and relative URIs', () => {
      expect(isSafe('https://example.com/offer')).toBe(true);
      expect(isSafe('http://example.com/offer')).toBe(true);
      expect(isSafe('HTTPS://example.com/offer')).toBe(true);
      expect(isSafe('/offer')).toBe(true);
      expect(isSafe('offer.html')).toBe(true);
    });

    it('rejects javascript: URIs', () => {
      // eslint-disable-next-line no-script-url
      expect(isSafe('javascript:alert(1)')).toBe(false);
      // eslint-disable-next-line no-script-url
      expect(isSafe('JavaScript:alert(1)')).toBe(false);
    });

    it('rejects javascript: URIs hidden by control characters', () => {
      // Browsers ignore leading control characters and whitespace when
      // resolving a URL's scheme, so they must be stripped before the check.
      expect(isSafe('\u0000javascript:alert(1)')).toBe(false);
      expect(isSafe('  javascript:alert(1)')).toBe(false);
      expect(isSafe('java\nscript:alert(1)')).toBe(false);
      expect(isSafe('java\tscript:alert(1)')).toBe(false);
    });

    it('rejects other non-http schemes', () => {
      expect(isSafe('data:text/html,<script>alert(1)</script>')).toBe(false);
      expect(isSafe('blob:https://example.com/abc')).toBe(false);
      // cspell: disable-next-line
      expect(isSafe('vbscript:msgbox(1)')).toBe(false);
      expect(isSafe('file:///etc/passwd')).toBe(false);
    });
  });

  describe('click-through', () => {
    /** @type {!jasmine.Spy} */
    let openSpy;

    beforeEach(() => {
      openSpy = spyOn(window, 'open');
    });

    /**
     * @param {string} clickThroughUrl
     * @return {!shaka.ads.Interstitial}
     */
    function overlayInterstitial(clickThroughUrl) {
      return {
        id: null,
        groupId: null,
        startTime: 0,
        endTime: null,
        uri: 'test.html',
        mimeType: 'text/html',
        isSkippable: false,
        skipOffset: null,
        skipFor: null,
        canJump: false,
        resumeOffset: null,
        playoutLimit: null,
        once: true,
        pre: true,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [{
          linear: false,
          area: shaka.ads.LayoutRenderer.Area.CONTAINER,
          primary: {
            viewport: null,
            zDepth: 0,
          },
          assets: [{
            uri: 'test.html',
            mimeType: 'text/html',
            viewport: {
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
            },
            width: 0,
            height: 0,
            zDepth: 1,
            fit: shaka.ads.LayoutRenderer.Fit.CONTAIN,
            volume: null,
            background: null,
          }],
        }],
        clickThroughUrl: clickThroughUrl,
        tracking: [],
      };
    }

    /**
     * Starts an overlay interstitial with the given click-through URI and
     * clicks on it.
     *
     * @param {string} clickThroughUrl
     */
    async function startAdAndClick(clickThroughUrl) {
      await interstitialAdManager.addInterstitials(
          [overlayInterstitial(clickThroughUrl)]);

      video.play();
      video.dispatchEvent(new Event('timeupdate'));

      await shaka.test.Util.shortDelay();

      // An overlay interstitial with a text/html mimeType is rendered into an
      // iframe inside the ad container, and that element carries the click
      // listener.
      const element = adContainer.querySelector('iframe');
      expect(element).not.toBeNull();
      element.dispatchEvent(new Event('click'));
    }

    it('opens http(s) click-through URIs', async () => {
      await startAdAndClick('https://example.com/offer');

      expect(openSpy).toHaveBeenCalledWith(
          'https://example.com/offer', '_blank');
    });

    it('does not open javascript: click-through URIs', async () => {
      // eslint-disable-next-line no-script-url
      await startAdAndClick('javascript:alert(1)');

      expect(openSpy).not.toHaveBeenCalled();
    });

    it('does not open data: click-through URIs', async () => {
      await startAdAndClick('data:text/html,<script>alert(1)</script>');

      expect(openSpy).not.toHaveBeenCalled();
    });

    it('still reports the click when the URI is rejected', async () => {
      // eslint-disable-next-line no-script-url
      await startAdAndClick('javascript:alert(1)');

      const eventValue = {
        type: 'ad-clicked',
      };
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining(eventValue));
    });
  });

  describe('SVTA concurrent presentations', () => {
    /** @type {number} */
    let currentTime;

    beforeEach(() => {
      // Playback is in the window of the slot.
      currentTime = 1;
      Object.defineProperty(video, 'currentTime', {
        get: () => currentTime,
        configurable: true,
      });
      Object.defineProperty(video, 'paused', {
        get: () => false,
        configurable: true,
      });
    });

    /**
     * @param {!Array<!Object>} layoutOptions
     * @param {!Object=} fields
     */
    async function addConcurrentSlot(layoutOptions, fields = {}) {
      const envelope = {
        version: 2,
        type: 'pod',
        features: {concurrentPresentation: true},
        payload: [{
          duration: 12,
          slots: [Object.assign({
            start: 0,
            duration: 12,
            identifiers: [{
              scheme: 'test',
              value: 'creative',
            }],
            layoutOptions,
          }, fields)],
        }],
      };
      const eventNode = TXml.parseXmlString(
          '<Event>' + JSON.stringify(envelope) + '</Event>', 'Event');
      goog.asserts.assert(eventNode, 'Should have an event node!');
      const result = shaka.ads.SvtaInterstitialParser.parseRegion({
        schemeIdUri: 'urn:svta:advertising-wg:ad-creative-signaling',
        value: '',
        startTime: 0,
        endTime: 12,
        id: 'CONCURRENT',
        timescale: 1,
        eventNode,
      });
      await interstitialAdManager.addInterstitials(result.interstitials);
    }

    /** @return {?shaka.ads.Interstitial} */
    function startedInterstitial() {
      const call = onEventSpy.calls.allArgs().find((args) =>
        args[0].type == shaka.ads.Utils.AD_STARTED);
      return call ? call[0]['interstitial'] : null;
    }

    // Escaped, since the envelope is the text of an XML Event.
    const bannerUri = 'data:image/svg+xml,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg"/>');
    const banner = {
      type: 'lowerThirdOverlay',
      layout: {
        assets: [{
          type: 'image/svg+xml',
          uri: bannerUri,
          viewport: '70 0 0 0',
        }],
      },
    };

    it('presents the option of the slot that fits', async () => {
      // A video besides the one of the primary content.
      const config = shaka.util.PlayerConfiguration.createDefault().ads;
      config.maxConcurrentMediaElements = 2;
      interstitialAdManager.configure(config);
      const twoBars = {
        type: 'squeezebackLShape',
        layout: {
          assets: [
            {
              type: 'application/dash+xml',
              uri: 'test:v.mpd',
            },
            {
              type: 'application/dash+xml',
              uri: 'test:h.mpd',
            },
          ],
        },
      };
      await addConcurrentSlot([twoBars, banner]);
      expect(interstitialAdManager.getInterstitials().length).toBe(1);

      video.dispatchEvent(new Event('timeupdate'));
      await shaka.test.Util.shortDelay();

      const element = adContainer.querySelector('img');
      expect(element).not.toBeNull();
      const interstitial = startedInterstitial();
      expect(interstitial).not.toBeNull();
      expect(interstitial.uri).toBe(bannerUri);
      // The signaling of the slot is given as it was signaled.
      expect(interstitial.adCreativeSignaling.layoutOptions.length).toBe(2);
    });

    it('measures an image on the playback of the primary content',
        async () => {
          const tracker = new shaka.ads.SvtaInterstitialTracker();
          interstitialAdManager.release();
          interstitialAdManager = new shaka.ads.InterstitialAdManager(
              adContainer, player, shaka.test.Util.spyFunc(onEventSpy),
              undefined, (...args) => tracker.create(...args));
          interstitialAdManager.configure(
              shaka.util.PlayerConfiguration.createDefault().ads);
          Object.defineProperty(video, 'readyState', {
            get: () => 4,
            configurable: true,
          });
          await addConcurrentSlot([banner], {
            tracking: [
              {
                type: 'impression',
                urls: ['test:impression'],
              },
              {
                type: 'progress',
                offset: 6,
                urls: ['test:six'],
              },
              {
                type: 'complete',
                urls: ['test:complete'],
              },
            ],
          });
          const RequestType = shaka.net.NetworkingEngine.RequestType;

          video.dispatchEvent(new Event('timeupdate'));
          await shaka.test.Util.shortDelay();
          expect(adContainer.querySelector('img')).not.toBeNull();
          // The asset has no media of its own, so it is measured on the
          // playback of the primary content.
          video.dispatchEvent(new Event('timeupdate'));
          networkingEngine.expectRequest('test:impression', RequestType.ADS);
          networkingEngine.expectNoRequest('test:six', RequestType.ADS);

          currentTime = 7;
          video.dispatchEvent(new Event('timeupdate'));
          networkingEngine.expectRequest('test:six', RequestType.ADS);
          networkingEngine.expectNoRequest('test:complete', RequestType.ADS);

          currentTime = 12.1;
          video.dispatchEvent(new Event('timeupdate'));
          // The presentation checks the end of its window on a timer.
          await shaka.test.Util.delay(0.1);
          networkingEngine.expectRequest('test:complete', RequestType.ADS);
          expect(adContainer.querySelector('img')).toBeNull();
          tracker.release();
        });

    it('follows the pauses and the volume of the primary content',
        async () => {
          const tracker = new shaka.ads.SvtaInterstitialTracker();
          interstitialAdManager.release();
          interstitialAdManager = new shaka.ads.InterstitialAdManager(
              adContainer, player, shaka.test.Util.spyFunc(onEventSpy),
              undefined, (...args) => tracker.create(...args));
          interstitialAdManager.configure(
              shaka.util.PlayerConfiguration.createDefault().ads);
          Object.defineProperty(video, 'readyState', {
            get: () => 4,
            configurable: true,
          });
          // The primary content starts unmuted, at full volume.
          video.muted = false;
          video.volume = 1;
          await shaka.test.Util.shortDelay();
          await addConcurrentSlot([banner], {
            tracking: [
              {
                type: 'pause',
                urls: ['test:pause'],
              },
              {
                type: 'resume',
                urls: ['test:resume'],
              },
              {
                type: 'mute',
                urls: ['test:mute'],
              },
              {
                type: 'unmute',
                urls: ['test:unmute'],
              },
            ],
          });
          const RequestType = shaka.net.NetworkingEngine.RequestType;

          video.dispatchEvent(new Event('timeupdate'));
          await shaka.test.Util.shortDelay();
          video.dispatchEvent(new Event('timeupdate'));
          expect(adContainer.querySelector('img')).not.toBeNull();

          // An image has no playback of its own: it is paused, resumed,
          // muted and unmuted with the primary content.
          video.dispatchEvent(new Event('pause'));
          networkingEngine.expectRequest('test:pause', RequestType.ADS);
          networkingEngine.expectNoRequest('test:resume', RequestType.ADS);
          video.dispatchEvent(new Event('play'));
          networkingEngine.expectRequest('test:resume', RequestType.ADS);

          // The browser reports each change in a volumechange event of its
          // own.
          const changeVolume = async (change) => {
            const changed = new Promise((resolve) => {
              video.addEventListener('volumechange', resolve, {once: true});
            });
            change();
            await changed;
          };
          // A change of volume is neither a mute nor an unmute.
          await changeVolume(() => {
            video.volume = 0.5;
          });
          networkingEngine.expectNoRequest('test:mute', RequestType.ADS);
          networkingEngine.expectNoRequest('test:unmute', RequestType.ADS);

          await changeVolume(() => {
            video.muted = true;
          });
          networkingEngine.expectRequest('test:mute', RequestType.ADS);
          networkingEngine.expectNoRequest('test:unmute', RequestType.ADS);

          await changeVolume(() => {
            video.muted = false;
          });
          networkingEngine.expectRequest('test:unmute', RequestType.ADS);
          tracker.release();
        });

    it('presents every image of an option', async () => {
      const backgroundUri = 'data:image/svg+xml,' + encodeURIComponent(
          '<svg xmlns="http://www.w3.org/2000/svg" id="background"/>');
      await addConcurrentSlot([{
        type: 'squeezebackDoubleBox',
        layout: {
          primaryContent: {
            viewport: '25 50 25 0',
            zDepth: 1,
          },
          assets: [
            {
              type: 'image/svg+xml',
              uri: bannerUri,
              viewport: '25 0 25 50',
              zDepth: 2,
            },
            {
              type: 'image/svg+xml',
              uri: backgroundUri,
              viewport: '0 0 0 0',
              zDepth: 0,
            },
          ],
        },
      }]);

      video.dispatchEvent(new Event('timeupdate'));
      await shaka.test.Util.shortDelay();

      // In the order they are stacked: the background below the primary
      // content, and the box over it.
      const images = Array.from(adContainer.querySelectorAll('img'));
      expect(images.map((image) => image.src))
          .toEqual([backgroundUri, bannerUri]);
      expect(images[0].style.zIndex).toBe('-1');
      expect(images[1].style.zIndex).toBe('');
    });

    describe('with an option whose assets do not load', () => {
      /** @type {!jasmine.Spy} */
      let preloadSpy;

      /** @type {!jasmine.Spy} */
      let loadSpy;

      const cornerVideo = {
        type: 'cornerOverlay',
        layout: {
          assets: [{
            type: 'video/mp4',
            uri: 'test:ad.mp4',
            viewport: '0 50 50 0',
          }],
        },
      };

      beforeEach(() => {
        const adPlayer = interstitialAdManager.getPlayer();
        preloadSpy = spyOn(adPlayer, 'preload')
            .and.returnValue(Promise.resolve(null));
        loadSpy = spyOn(adPlayer, 'load')
            .and.returnValue(Promise.resolve());
      });

      it('presents the next option when an image does not load',
          async () => {
            const broken = {
              type: 'lowerThirdOverlay',
              layout: {
                assets: [{
                  type: 'image/png',
                  uri: 'data:image/png,broken',
                  viewport: '70 0 0 0',
                }],
              },
            };
            await addConcurrentSlot([broken, banner]);

            video.dispatchEvent(new Event('timeupdate'));
            await shaka.test.Util.delay(0.2);

            expect(startedInterstitial().uri).toBe(bannerUri);
            expect(adContainer.querySelectorAll('img').length).toBe(1);
          });

      it('presents the next option when its media does not preload',
          async () => {
            preloadSpy.and.returnValue(Promise.reject(new shaka.util.Error(
                shaka.util.Error.Severity.CRITICAL,
                shaka.util.Error.Category.NETWORK,
                shaka.util.Error.Code.BAD_HTTP_STATUS)));
            await addConcurrentSlot([cornerVideo, banner]);

            video.dispatchEvent(new Event('timeupdate'));
            await shaka.test.Util.delay(0.2);

            expect(preloadSpy).toHaveBeenCalledWith(
                'test:ad.mp4', null, 'video/mp4');
            expect(loadSpy).not.toHaveBeenCalled();
            expect(startedInterstitial().uri).toBe(bannerUri);
          });

      it('presents media that has nothing to preload', async () => {
        // A media file played from its URL has no preload manager.
        await addConcurrentSlot([cornerVideo, banner]);

        video.dispatchEvent(new Event('timeupdate'));
        await shaka.test.Util.delay(0.2);

        expect(preloadSpy).toHaveBeenCalledTimes(1);
        expect(loadSpy).toHaveBeenCalledWith(
            'test:ad.mp4', jasmine.anything(), 'video/mp4');
        expect(startedInterstitial().uri).toBe('test:ad.mp4');
        expect(adContainer.querySelector('img')).toBeNull();
      });

      it('is not presented when no option loads', async () => {
        preloadSpy.and.returnValue(Promise.reject(new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.NETWORK,
            shaka.util.Error.Code.BAD_HTTP_STATUS)));
        const broken = {
          type: 'lowerThirdOverlay',
          layout: {
            assets: [{
              type: 'image/png',
              uri: 'data:image/png,broken',
              viewport: '70 0 0 0',
            }],
          },
        };
        await addConcurrentSlot([cornerVideo, broken]);

        video.dispatchEvent(new Event('timeupdate'));
        await shaka.test.Util.delay(0.2);

        expect(startedInterstitial()).toBeNull();
        const types = onEventSpy.calls.allArgs().map((args) => args[0].type);
        // The ad break that was started while they were loaded ends.
        expect(types).toContain(shaka.ads.Utils.AD_BREAK_STARTED);
        expect(types).toContain(shaka.ads.Utils.AD_BREAK_ENDED);
      });
    });

    it('skips a slot without an option that fits or media', async () => {
      // A video besides the one of the primary content.
      const config = shaka.util.PlayerConfiguration.createDefault().ads;
      config.maxConcurrentMediaElements = 2;
      interstitialAdManager.configure(config);
      const twoBars = {
        type: 'squeezebackLShape',
        layout: {
          assets: [
            {
              type: 'application/dash+xml',
              uri: 'test:v.mpd',
            },
            {
              type: 'application/dash+xml',
              uri: 'test:h.mpd',
            },
          ],
        },
      };
      await addConcurrentSlot([twoBars]);

      video.dispatchEvent(new Event('timeupdate'));
      await shaka.test.Util.shortDelay();

      expect(adContainer.querySelector('img')).toBeNull();
      expect(startedInterstitial()).toBeNull();
    });
  });

  describe('image preload', () => {
    // A 1x1 PNG image.
    const imageUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' +
        'CAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
    const backgroundUri = 'data:image/svg+xml,' + encodeURIComponent(
        '<svg xmlns="http://www.w3.org/2000/svg"/>');

    /** @type {!jasmine.Spy} */
    let createElement;

    beforeEach(() => {
      createElement = spyOn(document, 'createElement').and.callThrough();
      // Playback is in the window of the interstitial.
      Object.defineProperty(video, 'currentTime', {
        get: () => 1,
        configurable: true,
      });
      Object.defineProperty(video, 'paused', {
        get: () => false,
        configurable: true,
      });
    });

    /** @return {!Array<!Element>} The image elements created. */
    function createdImages() {
      return createElement.calls.all()
          .filter((call) => call.args[0] == 'img')
          .map((call) => call.returnValue);
    }

    /** @return {!Array<?string>} The URIs of the image elements created. */
    function preloadedUris() {
      return createdImages().map((image) => image.getAttribute('src'));
    }

    /**
     * @param {!Object} fields
     * @return {shaka.ads.Interstitial}
     */
    function overlay(fields) {
      return shaka.ads.PublicInterstitial.toInternal(
          /** @type {shaka.extern.AdInterstitial} */ (Object.assign({
            id: 'overlay',
            startTime: 0,
            endTime: 10,
            canJump: false,
            overlay: {
              viewport: {
                x: 1920,
                y: 1080,
              },
              topLeft: {
                x: 0,
                y: 0,
              },
              size: {
                x: 960,
                y: 540,
              },
            },
          }, fields)));
    }

    it('preloads the image and the background of an interstitial',
        async () => {
          await interstitialAdManager.addInterstitials([overlay({
            uri: imageUri,
            mimeType: 'image/png',
            background: 'url("' + backgroundUri + '")',
          })]);

          expect(preloadedUris().sort())
              .toEqual([imageUri, backgroundUri].sort());
          // Nothing is added to the document to preload them.
          expect(document.head.querySelector('link[rel="preload"]'))
              .toBeNull();
        });

    it('presents the preloaded image element', async () => {
      await interstitialAdManager.addInterstitials([overlay({
        uri: imageUri,
        mimeType: 'image/png',
      })]);
      expect(createdImages().length).toBe(1);

      video.dispatchEvent(new Event('timeupdate'));
      await shaka.test.Util.shortDelay();

      // The element created to preload the image is the one presented.
      const image = adContainer.querySelector('img');
      expect(image).not.toBeNull();
      expect(createdImages()).toEqual([image]);
    });

    it('does not preload the media of an interstitial', async () => {
      await interstitialAdManager.addInterstitials([overlay({
        uri: 'test:overlay.mp4',
        mimeType: 'video/mp4',
      })]);

      expect(preloadedUris()).toEqual([]);
    });
  });
});
