/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


describe('HlsInterstitialParser', () => {
  const Parser = shaka.ads.HlsInterstitialParser;

  function metadata(values, type = 'com.apple.hls.interstitial') {
    return {type, startTime: 100, endTime: 130,
      values: Object.keys(values).map((key) => ({key, data: values[key]}))};
  }

  it('recognizes canonical and legacy HLS interstitial metadata', () => {
    expect(Parser.isInterstitialMetadata(
        metadata({'X-ASSET-URI': 'ad'}))).toBe(true);
    expect(Parser.isInterstitialMetadata(metadata({'X-ASSET-URI': 'ad'},
        'com.apple.quicktime.HLS'))).toBe(true);
    expect(Parser.isInterstitialMetadata(
        metadata({}, 'unrelated'))).toBe(false);
  });

  it('parses attributes without fetching or decorating request URLs', () => {
    const parsed = Parser.parseMetadata(metadata({
      'ID': 'ad', 'X-ASSET-URI': 'uri',
      'CUE': 'ONCE', 'X-RESTRICT': 'JUMP', 'X-SKIP-CONTROL-OFFSET': '5',
      'X-SKIP-CONTROL-DURATION': 'bad'}), false);
    expect(parsed.assetList).toBeNull();
    expect(parsed.interstitials[0]).toEqual(jasmine.objectContaining({
      uri: 'uri', once: true, canJump: false, isSkippable: true,
      skipOffset: 5, skipFor: null, startTime: 100, endTime: 130,
    }));
  });

  it('returns an unresolved asset list descriptor', () => {
    const parsed = Parser.parseMetadata(metadata({'ID': 'ad',
      'X-ASSET-LIST': 'list.json', 'X-CUE': 'PRE'}), false);
    expect(parsed.interstitials).toEqual([]);
    expect(parsed.assetList).toEqual(jasmine.objectContaining({
      assetListUri: 'list.json', pre: true, resolving: false, resolved: false,
    }));
  });

  it('resolves relative assets against the final response URI', () => {
    const descriptor = Parser.parseMetadata(metadata({'ID': 'ad',
      'X-ASSET-LIST': 'list'}), false).assetList;
    goog.asserts.assert(descriptor, 'Asset list must be present');
    const assets = Parser.parseAssetList({'ASSETS': [
      {URI: 'first.m3u8', DURATION: 10},
      {URI: 'second.m3u8', DURATION: 20},
    ], 'SKIP-CONTROL': {OFFSET: 4}},
    descriptor, 'https://example.com/redirect/list.json', 15);
    expect(assets.length).toBe(1);
    expect(assets[0]).toEqual(jasmine.objectContaining({
      id: 'ad_shaka_asset_1', uri: 'https://example.com/redirect/second.m3u8',
      startOffset: 5, skipOffset: 4,
    }));
  });

  it('combines HLS media and SVTA pod and slot metadata', () => {
    const descriptor = Parser.parseMetadata(metadata({'ID': 'ad',
      'X-ASSET-LIST': 'list'}), false).assetList;
    goog.asserts.assert(descriptor, 'Asset list must be present');
    const slot = {type: 'linear', start: 0, duration: 10,
      identifiers: [{scheme: 'test', value: 'creative'}],
      tracking: [{type: 'progress', offset: 3, urls: ['progress']}]};
    const pod = {start: 5, duration: 10,
      tracking: [{type: 'podStart', urls: ['pod-start']}]};
    const assets = Parser.parseAssetList({'ASSETS': [
      {URI: 'intro', DURATION: 5}, {'URI': 'ad', 'DURATION': 10,
        'X-AD-CREATIVE-SIGNALING': {version: 2, type: 'slot', payload: [slot]}},
    ],
    'X-AD-CREATIVE-SIGNALING': {version: 2, type: 'pod', payload: [pod]}},
    descriptor, 'https://example.com/list');
    expect(assets[0].adCreativeSignaling).toBeUndefined();
    expect(assets[1].adCreativeSignaling).toBe(slot);
    expect(assets[1].pod).toBe(pod);
    expect(assets[1].podSize).toBe(1);
    expect(assets[1].tracking).toEqual([]);
  });

  it('rejects malformed lists and keeps empty successful lists empty', () => {
    const descriptor = Parser.parseMetadata(metadata({'ID': 'ad',
      'X-ASSET-LIST': 'list'}), false).assetList;
    goog.asserts.assert(descriptor, 'Asset list must be present');
    expect(Parser.parseAssetList({ASSETS: []}, descriptor, 'uri')).toEqual([]);
    expect(() => {
      goog.asserts.assert(descriptor, 'Asset list must be present');
      Parser.parseAssetList(/** @type {?} */ ({}), descriptor, 'uri');
    }).toThrow();
  });

  describe('with concurrent interstitials', () => {
    const CLASS = 'com.svta.hls.concurrentInterstitial';
    const LIST = 'https://example.com/list.json';

    function descriptor(values = {}) {
      const parsed = Parser.parseMetadata(metadata(Object.assign(
          {'ID': 'break', 'X-ASSET-LIST': LIST}, values), CLASS), false);
      goog.asserts.assert(parsed.assetList, 'Asset list must be present');
      return parsed.assetList;
    }

    function signaling(slot) {
      return {version: 2, type: 'slot', payload: [slot]};
    }

    function slot(layoutOptions, start = 0, duration = 12) {
      return {start, duration, identifiers: [], layoutOptions};
    }

    function option(type, uri) {
      return {type: 'cornerOverlay', layout: {assets: [{type, uri}]}};
    }

    it('is recognized only with SVTA signaling enabled', () => {
      const networkingEngine = new shaka.test.FakeNetworkingEngine();
      const data = metadata({'ID': 'break', 'X-ASSET-LIST': LIST}, CLASS);
      expect(Parser.isInterstitialMetadata(data)).toBe(true);
      expect(new Parser().parse(data, false, networkingEngine, true, true)
          .deferred.length).toBe(1);
      expect(new Parser().parse(data, false, networkingEngine, true, false)
          .deferred.length).toBe(0);
      const uri = metadata({'ID': 'other', 'X-ASSET-URI': 'ad.m3u8'}, CLASS);
      expect(new Parser().parse(uri, false, networkingEngine, true, true)
          .interstitials).toEqual([]);
    });

    it('does not interrupt the primary content', () => {
      const parsed = descriptor({'X-RESUME-OFFSET': '0', 'CUE': 'PRE'});
      expect(parsed).toEqual(jasmine.objectContaining({
        resumeOffset: null,
        pre: false,
        timelineRange: false,
      }));
    });

    it('requests the ASSET-LIST with the capabilities of the device',
        async () => {
          const networkingEngine = new shaka.test.FakeNetworkingEngine();
          const uri = LIST + '?sgai-video-decoders=1&sgai-image-over-video=0';
          networkingEngine.setResponseText(uri, JSON.stringify({ASSETS: [
            {URI: 'ad.m3u8', DURATION: 10},
          ]}));
          const deferred = new Parser().parse(
              metadata({'ID': 'break', 'X-ASSET-LIST': LIST}, CLASS), false,
              networkingEngine, true, true).deferred[0];
          const ads = await deferred.resolve(0,
              {concurrentVideo: 1, concurrentImage: false});
          networkingEngine.expectRequest(uri,
              shaka.net.NetworkingEngine.RequestType.ADS);
          expect(ads.length).toBe(1);
          // Without the parameters of HLS interstitials.
          expect(ads[0].uri).toBeNull();
          expect(ads[0].layouts[0].assets[0].uri)
              .toBe('https://example.com/ad.m3u8');
        });

    it('presents the options of an asset, and its URI as a fallback', () => {
      // SVTA2053-3, Code 7.
      const ads = Parser.parseConcurrentAssetList({ASSETS: [{
        'URI': '/creatives/16x9/index.m3u8',
        'DURATION': 12,
        'X-AD-CREATIVE-SIGNALING': signaling(slot([
          option('application/vnd.apple.mpegurl', '/backplate/index.m3u8'),
          option('image/svg+xml', '/graphics/fixed.svg'),
        ])),
      }]}, descriptor(), LIST);
      expect(ads.length).toBe(1);
      expect(ads[0]).toEqual(jasmine.objectContaining({
        id: 'break_shaka_asset_0',
        groupId: 'break',
        uri: null,
        startTime: 100,
        endTime: 112,
        playoutLimit: 12,
        resumeOffset: 12,
        timelineRange: false,
      }));
      expect(ads[0].layouts.map((layout) => layout.assets[0].uri)).toEqual([
        'https://example.com/backplate/index.m3u8',
        'https://example.com/graphics/fixed.svg',
        'https://example.com/creatives/16x9/index.m3u8',
      ]);
      expect(ads[0].layouts.map((layout) => layout.linear))
          .toEqual([false, false, true]);
    });

    it('presents the assets one after the other', () => {
      const ads = Parser.parseConcurrentAssetList({ASSETS: [
        {URI: 'first.m3u8', DURATION: 10},
        {'DURATION': 8, 'X-AD-CREATIVE-SIGNALING': signaling(
            slot([option('image/png', 'logo.png')], 2, 6))},
        {URI: 'third.m3u8', DURATION: 5},
      ]}, descriptor(), LIST);
      expect(ads.map((ad) => [ad.startTime, ad.endTime]))
          .toEqual([[100, 110], [112, 118], [118, 123]]);
      expect(ads.map((ad) => ad.podPosition)).toEqual([1, 2, 3]);
      expect(ads.map((ad) => ad.podSize)).toEqual([3, 3, 3]);
      // An asset without URI has no linear default.
      expect(ads[1].layouts.length).toBe(1);
    });

    it('collapses the assets that are skipped by default', () => {
      const assets = [
        {DURATION: 10},
        {'DURATION': 8, 'X-AD-CREATIVE-SIGNALING': signaling(
            slot([option('video/mp4', 'video.mp4')], 0, 8))},
        {URI: 'third.m3u8', DURATION: 5},
      ];
      const capabilities = {concurrentVideo: 1, concurrentImage: true};
      // The first asset has nothing to present, and the second has no
      // option the device can present.
      let ads = Parser.parseConcurrentAssetList({ASSETS: assets},
          descriptor(), LIST, capabilities);
      expect(ads.map((ad) => ad.startTime)).toEqual([100]);
      ads = Parser.parseConcurrentAssetList({ASSETS: assets,
        skipTiming: 'preserve'}, descriptor(), LIST, capabilities);
      expect(ads.map((ad) => ad.startTime)).toEqual([118]);
      // Without capabilities, only what has nothing to present is skipped.
      ads = Parser.parseConcurrentAssetList({ASSETS: assets},
          descriptor(), LIST);
      expect(ads.map((ad) => ad.startTime)).toEqual([100, 108]);
    });

    it('limits the playout of the range', () => {
      const ads = Parser.parseConcurrentAssetList({ASSETS: [
        {URI: 'first.m3u8', DURATION: 10},
        {URI: 'second.m3u8', DURATION: 10},
        {URI: 'third.m3u8', DURATION: 10},
      ]}, descriptor({'X-PLAYOUT-LIMIT': '15'}), LIST);
      expect(ads.map((ad) => [ad.startTime, ad.endTime, ad.playoutLimit]))
          .toEqual([[100, 110, 10], [110, 115, 5]]);
      expect(ads[1].resumeOffset).toBe(5);
    });

    it('rejects a malformed ASSET-LIST', () => {
      expect(() => Parser.parseConcurrentAssetList(
          /** @type {?} */ ({}), descriptor(), LIST)).toThrow();
    });
  });
});
