/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('PresentationSelector', () => {
  const PresentationSelector = shaka.ads.PresentationSelector;
  const Kind = shaka.ads.PresentationSelector.Kind;
  const Utils = shaka.ads.Utils;

  const overlay = {
    viewport: {
      x: 1920,
      y: 1080,
    },
    topLeft: {
      x: 960,
      y: 0,
    },
    size: {
      x: 960,
      y: 1080,
    },
  };

  /**
   * @param {number} concurrentVideo
   * @param {boolean} concurrentImage
   * @return {shaka.ads.PresentationSelector.Capabilities}
   */
  function capabilities(concurrentVideo, concurrentImage) {
    return {
      concurrentVideo,
      concurrentImage,
    };
  }

  const all = capabilities(2, true);
  const none = capabilities(1, false);

  /**
   * @param {string} uri
   * @param {?string=} mimeType
   * @param {?shaka.extern.AdPositionInfo=} position
   * @return {shaka.ads.PresentationSelector.Option}
   */
  function option(uri, mimeType = null, position = null) {
    const interstitial = Utils.createInterstitial({
      uri,
      mimeType,
      overlay: position,
    });
    return PresentationSelector.fromInterstitial(interstitial).options[0] ||
        PresentationSelector.fromInterstitial(interstitial).linearDefault;
  }

  /**
   * @param {!Array<shaka.ads.PresentationSelector.Option>} options
   * @param {?shaka.ads.PresentationSelector.Option} linearDefault
   * @return {{
   *   options: !Array<shaka.ads.PresentationSelector.Option>,
   *   linearDefault: ?shaka.ads.PresentationSelector.Option,
   * }}
   */
  function choiceOf(options, linearDefault) {
    return {
      options,
      linearDefault,
    };
  }

  describe('fromInterstitial', () => {
    it('offers a linear interstitial as the linear default', () => {
      const interstitial = Utils.createInterstitial({uri: 'test:ad'});
      expect(PresentationSelector.fromInterstitial(interstitial)).toEqual({
        options: [],
        linearDefault: {
          interstitial,
          kind: Kind.LINEAR,
        },
      });
    });

    it('offers nothing for a linear image', () => {
      const interstitial = Utils.createInterstitial({
        uri: 'test:ad',
        mimeType: 'image/png',
      });
      expect(PresentationSelector.fromInterstitial(interstitial)).toEqual({
        options: [],
        linearDefault: null,
      });
    });

    it('offers an overlay as a concurrent option', () => {
      expect(option('test:ad', 'image/png', overlay).kind)
          .toBe(Kind.CONCURRENT_ASSET);
      expect(option('test:ad', 'text/html', overlay).kind)
          .toBe(Kind.CONCURRENT_ASSET);
      expect(option('test:ad', null, overlay).kind)
          .toBe(Kind.CONCURRENT_MEDIA);
    });
  });

  describe('select', () => {
    const asset = option('test:image', 'image/png', overlay);
    const media = option('test:media', null, overlay);
    const linear = option('test:linear');

    it('selects the first option that can be presented', () => {
      const choice = choiceOf([media, asset], linear);
      expect(PresentationSelector.select(choice, all)).toBe(media);
      expect(PresentationSelector.select(choice, capabilities(1, true)))
          .toBe(asset);
    });

    it('falls back to the linear default', () => {
      const choice = choiceOf([media, asset], linear);
      expect(PresentationSelector.select(choice, none)).toBe(linear);
    });

    it('skips when nothing can be presented', () => {
      const choice = choiceOf([media, asset], null);
      expect(PresentationSelector.select(choice, none)).toBeNull();
      expect(PresentationSelector.select(choiceOf([], null), all))
          .toBeNull();
    });
  });

  describe('canPresent', () => {
    it('needs a second video for concurrent media', () => {
      const media = option('test:media', null, overlay);
      expect(PresentationSelector.canPresent(media, all)).toBe(true);
      expect(PresentationSelector.canPresent(media, capabilities(1, true)))
          .toBe(false);
    });

    it('needs images over video for a concurrent asset', () => {
      const asset = option('test:image', 'image/png', overlay);
      expect(PresentationSelector.canPresent(asset, all)).toBe(true);
      expect(PresentationSelector.canPresent(asset, capabilities(2, false)))
          .toBe(false);
    });

    it('always presents a linear interstitial', () => {
      const linear = option('test:linear');
      expect(PresentationSelector.canPresent(linear, none)).toBe(true);
    });
  });
});
