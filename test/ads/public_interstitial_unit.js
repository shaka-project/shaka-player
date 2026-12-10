/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('PublicInterstitial', () => {
  const LayoutRenderer = shaka.ads.LayoutRenderer;
  const PublicInterstitial = shaka.ads.PublicInterstitial;

  /**
   * @param {number} x
   * @param {number} y
   * @param {number} width
   * @param {number} height
   * @param {number=} viewportWidth
   * @param {number=} viewportHeight
   * @return {shaka.extern.AdPositionInfo}
   */
  function position(x, y, width, height, viewportWidth = 1920,
      viewportHeight = 1080) {
    return {
      viewport: {x: viewportWidth, y: viewportHeight},
      topLeft: {x, y},
      size: {x: width, y: height},
    };
  }

  /**
   * @param {!Object} fields
   * @return {!shaka.ads.Interstitial}
   */
  function toInternal(fields) {
    return PublicInterstitial.toInternal(
        /** @type {shaka.extern.AdInterstitial} */ (fields));
  }

  describe('toInternal', () => {
    it('translates the interstitials added by the application', () => {
      const custom = /** @type {shaka.extern.AdInterstitial} */ ({
        id: 'custom',
        startTime: 10,
        uri: 'ad.mp4',
      });
      const interstitial = PublicInterstitial.toInternal(custom);
      expect(interstitial).not.toBe(custom);
      expect(interstitial).toEqual(shaka.ads.Utils.createInterstitial({
        id: 'custom',
        startTime: 10,
        uri: 'ad.mp4',
      }));
      // The application keeps its own object.
      interstitial.podSize = 2;
      expect(custom.podSize).toBeUndefined();
    });

    it('translates the tracking', () => {
      const interstitial = toInternal({
        uri: 'ad.mp4',
        tracking: {
          impression: ['impression'],
          start: null,
          complete: [],
        },
      });
      expect(interstitial.tracking).toEqual([
        {type: 'impression', urls: ['impression']},
      ]);
    });

    it('presents a linear interstitial over the whole container', () => {
      const interstitial = toInternal({uri: 'ad.mp4'});
      expect(interstitial.layouts).toEqual([]);
      expect(shaka.ads.Utils.isLinear(interstitial)).toBe(true);
      expect(LayoutRenderer.getLayout(interstitial))
          .toBe(LayoutRenderer.LINEAR);
    });

    it('converts overlay and squeeze positions to insets', () => {
      const interstitial = toInternal({
        uri: 'ad.png',
        mimeType: 'image/png',
        overlay: position(960, 270, 960, 540),
        currentVideo: position(0, 0, 960, 540),
        displayOnBackground: true,
        background: 'red',
      });

      expect(shaka.ads.Utils.isLinear(interstitial)).toBe(false);
      expect(interstitial.layouts).toEqual([{
        linear: false,
        area: LayoutRenderer.Area.CONTAINER,
        primary: {
          viewport: {top: 0, right: 50, bottom: 50, left: 0},
          zDepth: 1,
        },
        assets: [{
          uri: 'ad.png',
          mimeType: 'image/png',
          viewport: {top: 25, right: 0, bottom: 25, left: 50},
          width: 0,
          height: 0,
          zDepth: 0,
          fit: LayoutRenderer.Fit.CONTAIN,
          volume: null,
          background: null,
        }, {
          // The background, just below the asset.
          uri: null,
          mimeType: 'text/css',
          viewport: {top: 0, right: 0, bottom: 0, left: 0},
          width: 0,
          height: 0,
          zDepth: -0.5,
          fit: LayoutRenderer.Fit.CONTAIN,
          volume: null,
          background: 'red',
        }],
      }]);
    });

    it('keeps the intrinsic size of an overlay without viewport', () => {
      const interstitial = toInternal({
        uri: 'ad.png',
        overlay: position(0, 0, 300, 50, 0, 0),
      });

      expect(interstitial.layouts[0].assets).toEqual([{
        uri: 'ad.png',
        mimeType: null,
        viewport: null,
        width: 300,
        height: 50,
        zDepth: 1,
        fit: LayoutRenderer.Fit.CONTAIN,
        volume: null,
        background: null,
      }]);
    });

    it('lays out a linear interstitial that squeezes the content', () => {
      const interstitial = toInternal({
        uri: 'ad.mp4',
        currentVideo: position(0, 0, 960, 540),
        background: 'red',
      });

      expect(shaka.ads.Utils.isLinear(interstitial)).toBe(true);
      const layout = interstitial.layouts[0];
      expect(layout).toEqual(jasmine.objectContaining({
        linear: true,
        primary: {
          viewport: {top: 0, right: 50, bottom: 50, left: 0},
          zDepth: 0,
        },
      }));
      // The background is drawn over the primary video, below the media of
      // the interstitial, which is its media asset.
      expect(layout.assets[1]).toEqual(jasmine.objectContaining({
        mimeType: 'text/css',
        zDepth: 0.5,
        background: 'red',
      }));
      expect(LayoutRenderer.getMediaAsset(layout)).toBe(layout.assets[0]);
    });
  });

  describe('fromInternal', () => {
    it('gives the tracking to the application', () => {
      const interstitial = shaka.ads.Utils.createInterstitial({
        tracking: [
          {type: 'impression', urls: ['first']},
          {type: 'impression', urls: ['second']},
          {type: 'progress', offset: 5, urls: ['progress']},
        ],
      });
      const custom = PublicInterstitial.fromInternal(interstitial);
      expect(custom).not.toBe(interstitial);
      expect(custom.tracking).toEqual({impression: ['first', 'second']});
      expect(PublicInterstitial.fromInternal(
          shaka.ads.Utils.createInterstitial({})).tracking).toBeNull();
    });

    it('gives no positions for a linear interstitial', () => {
      const custom = PublicInterstitial.fromInternal(
          shaka.ads.Utils.createInterstitial({uri: 'ad.mp4'}));
      expect(custom).toEqual(jasmine.objectContaining({
        overlay: null,
        displayOnBackground: false,
        currentVideo: null,
        background: null,
      }));
    });

    it('gives back the positions the application gave', () => {
      const custom = PublicInterstitial.fromInternal(toInternal({
        uri: 'ad.png',
        overlay: position(960, 270, 960, 540),
        currentVideo: position(0, 0, 960, 540),
        displayOnBackground: true,
        background: 'red',
      }));
      expect(custom).toEqual(jasmine.objectContaining({
        overlay: position(960, 270, 960, 540),
        displayOnBackground: true,
        currentVideo: position(0, 0, 960, 540),
        background: 'red',
      }));
    });
  });
});
