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

  describe('fromAdBreak', () => {
    const cornerOverlay = {
      type: 'cornerOverlay',
      layout: {
        assets: [{
          type: 'image/png',
          uri: 'corner.png',
          viewport: '0 50 50 0',
        }],
      },
    };

    it('plays the ads of a break one after the other', () => {
      const interstitials = PublicInterstitial.fromAdBreak({
        id: 'break',
        startTime: 10,
        resumeOffset: 0,
        once: true,
        ads: [
          {
            uri: 'first.mp4',
            skipOffset: 5,
            tracking: [{type: 'impression', urls: ['impression']}],
          },
          {
            id: 'second',
            uri: 'second.mp4',
            mimeType: 'video/mp4',
          },
        ],
      });

      expect(interstitials).toEqual([
        shaka.ads.Utils.createInterstitial({
          id: 'break_0',
          groupId: 'break',
          startTime: 10,
          uri: 'first.mp4',
          isSkippable: true,
          skipOffset: 5,
          resumeOffset: 0,
          once: true,
          resolutionTimeOffset: undefined,
          tracking: [{type: 'impression', urls: ['impression']}],
        }),
        shaka.ads.Utils.createInterstitial({
          id: 'second',
          groupId: 'break',
          startTime: 10,
          uri: 'second.mp4',
          mimeType: 'video/mp4',
          resumeOffset: 0,
          once: true,
          resolutionTimeOffset: undefined,
        }),
      ]);
      expect(interstitials.every(shaka.ads.Utils.isLinear)).toBe(true);
    });

    it('plays a break at 0 as a pre-roll, at Infinity as a post-roll', () => {
      const pre = PublicInterstitial.fromAdBreak({
        startTime: 0,
        ads: [{uri: 'ad.mp4'}],
      })[0];
      const post = PublicInterstitial.fromAdBreak({
        startTime: Infinity,
        ads: [{uri: 'ad.mp4'}],
      })[0];

      expect(pre.pre).toBe(true);
      expect(pre.post).toBe(false);
      expect(post.pre).toBe(false);
      expect(post.post).toBe(true);
    });

    it('presents an ad with layouts with the content', () => {
      const interstitial = PublicInterstitial.fromAdBreak({
        startTime: 10,
        ads: [{
          uri: 'linear.mp4',
          mimeType: 'video/mp4',
          duration: 12,
          layouts: [cornerOverlay],
        }],
      })[0];

      expect(shaka.ads.Utils.isLinear(interstitial)).toBe(false);
      expect(interstitial).toEqual(jasmine.objectContaining({
        uri: null,
        endTime: 22,
        playoutLimit: 12,
        resumeOffset: 12,
      }));
      // Its layout, then its media as its linear default.
      expect(interstitial.layouts.length).toBe(2);
      expect(interstitial.layouts[0]).toEqual(jasmine.objectContaining({
        linear: false,
        area: LayoutRenderer.Area.PICTURE,
      }));
      expect(interstitial.layouts[0].assets[0]).toEqual(
          jasmine.objectContaining({
            uri: 'corner.png',
            mimeType: 'image/png',
            viewport: {top: 0, right: 50, bottom: 50, left: 0},
          }));
      expect(interstitial.layouts[1]).toEqual(jasmine.objectContaining({
        linear: true,
      }));
      expect(interstitial.layouts[1].assets[0]).toEqual(
          jasmine.objectContaining({
            uri: 'linear.mp4',
            mimeType: 'video/mp4',
          }));

      const options =
          shaka.ads.PresentationSelector.fromInterstitial(interstitial);
      expect(options.map((o) => o.interstitial.uri))
          .toEqual(['corner.png', 'linear.mp4']);
      // Without an ad container to draw the image in, the linear default is
      // played instead, even on a single media element.
      const select = (concurrentVideo, concurrentImage) =>
        shaka.ads.PresentationSelector.select(options, {
          concurrentVideo,
          concurrentImage,
        }).interstitial.uri;
      expect(select(1, true)).toBe('corner.png');
      expect(select(2, false)).toBe('linear.mp4');
    });

    it('has no linear default without media', () => {
      const interstitial = PublicInterstitial.fromAdBreak({
        startTime: 10,
        ads: [{
          duration: 12,
          layouts: [cornerOverlay],
        }],
      })[0];

      expect(interstitial.layouts.length).toBe(1);
    });
  });

  describe('toAdBreak', () => {
    it('describes an interstitial as a break of a single ad', () => {
      const tracking = [{type: 'impression', urls: ['impression']}];
      const adBreak = PublicInterstitial.toAdBreak(
          shaka.ads.Utils.createInterstitial({
            id: 'ad',
            groupId: 'break',
            startTime: 5,
            endTime: 15,
            uri: 'ad.mp4',
            mimeType: 'video/mp4',
            isSkippable: true,
            skipOffset: 3,
            pre: true,
            once: true,
            timelineRange: true,
            clickThroughUrl: 'click',
            tracking,
          }));

      expect(adBreak).toEqual(jasmine.objectContaining({
        id: 'break',
        // A pre-roll.
        startTime: 0,
        endTime: 15,
        once: true,
        canJump: true,
        timelineRange: true,
        resumeOffset: null,
        playoutLimit: null,
      }));
      expect(adBreak.ads.length).toBe(1);
      expect(adBreak.ads[0]).toEqual(jasmine.objectContaining({
        id: 'ad',
        uri: 'ad.mp4',
        mimeType: 'video/mp4',
        duration: undefined,
        skipOffset: 3,
        clickThroughUrl: 'click',
        tracking,
        layouts: undefined,
      }));
    });

    it('gives back the layouts of an ad break', () => {
      const layouts = [{
        type: 'cornerOverlay',
        layout: {
          assets: [{
            type: 'image/png',
            uri: 'corner.png',
            viewport: '0 50 50 0',
          }],
        },
      }];
      const [interstitial] = PublicInterstitial.fromAdBreak({
        id: 'break',
        startTime: Infinity,
        ads: [{
          uri: 'linear.mp4',
          mimeType: 'video/mp4',
          duration: 12,
          layouts,
        }],
      });

      const adBreak = PublicInterstitial.toAdBreak(interstitial);
      expect(adBreak.startTime).toBe(Infinity);
      expect(adBreak.ads[0]).toEqual(jasmine.objectContaining({
        // The linear default.
        uri: 'linear.mp4',
        mimeType: 'video/mp4',
        duration: 12,
        layouts,
      }));
      // Added again, it is the same interstitial.
      expect(PublicInterstitial.fromAdBreak(adBreak)[0]).toEqual(
          jasmine.objectContaining({
            uri: null,
            layouts: interstitial.layouts,
            playoutLimit: 12,
            resumeOffset: 12,
          }));
    });

    it('leaves out the layouts of other formats', () => {
      const adBreak = PublicInterstitial.toAdBreak(toInternal({
        startTime: 10,
        uri: 'overlay.png',
        overlay: position(0, 0, 960, 540),
      }));
      expect(adBreak.ads[0].uri).toBe('overlay.png');
      expect(adBreak.ads[0].layouts).toBeUndefined();
    });

    it('is added to the data of events with the interstitial', () => {
      const interstitial = shaka.ads.Utils.createInterstitial({
        id: 'ad',
        uri: 'ad.mp4',
      });
      const data = PublicInterstitial.describe(
          (new Map()).set('ad', null), interstitial);
      expect(data.get('ad')).toBeNull();
      expect(data.get('adBreak').ads[0].uri).toBe('ad.mp4');
      expect(data.get('interstitial').uri).toBe('ad.mp4');
    });
  });
});
