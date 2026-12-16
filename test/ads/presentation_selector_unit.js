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
    const interstitial = shaka.ads.PublicInterstitial.toInternal(
        /** @type {shaka.extern.AdInterstitial} */ ({
          uri,
          mimeType,
          overlay: position,
        }));
    return PresentationSelector.fromInterstitial(interstitial)[0];
  }

  describe('fromInterstitial', () => {
    it('offers a linear interstitial in place of the content', () => {
      const interstitial = Utils.createInterstitial({uri: 'test:ad'});
      expect(PresentationSelector.fromInterstitial(interstitial)).toEqual([{
        interstitial,
        kind: Kind.LINEAR,
        videos: 0,
        images: 0,
      }]);
    });

    it('offers nothing for a linear image', () => {
      const interstitial = Utils.createInterstitial({
        uri: 'test:ad',
        mimeType: 'image/png',
      });
      expect(PresentationSelector.fromInterstitial(interstitial)).toEqual([]);
    });

    it('offers an overlay as a concurrent option', () => {
      expect(option('test:ad', 'image/png', overlay).kind)
          .toBe(Kind.CONCURRENT_ASSET);
      expect(option('test:ad', 'text/html', overlay).kind)
          .toBe(Kind.CONCURRENT_ASSET);
      expect(option('test:ad', null, overlay).kind)
          .toBe(Kind.CONCURRENT_MEDIA);
    });

    it('presents an interstitial with a URI as it is', () => {
      const interstitial = shaka.ads.PublicInterstitial.toInternal(
          /** @type {shaka.extern.AdInterstitial} */ ({
            uri: 'test:ad',
            overlay,
          }));
      expect(PresentationSelector.fromInterstitial(interstitial)[0]
          .interstitial).toBe(interstitial);
    });
  });

  describe('select', () => {
    const asset = option('test:image', 'image/png', overlay);
    const media = option('test:media', null, overlay);
    const linear = option('test:linear');

    it('selects the first option that can be presented', () => {
      const options = [media, asset, linear];
      expect(PresentationSelector.select(options, all)).toBe(media);
      expect(PresentationSelector.select(options, capabilities(1, true)))
          .toBe(asset);
      expect(PresentationSelector.select(options, none)).toBe(linear);
    });

    it('skips when nothing can be presented', () => {
      expect(PresentationSelector.select([media, asset], none)).toBeNull();
      expect(PresentationSelector.select([], all)).toBeNull();
    });
  });

  describe('with an SVTA concurrent slot', () => {
    /**
     * @param {!Object} fields
     * @return {shaka.ads.Interstitial}
     */
    function concurrentSlot(fields) {
      const data = {
        version: 2,
        type: 'pod',
        features: {concurrentPresentation: true},
        payload: [{
          duration: 12,
          slots: [Object.assign({
            id: 'slot',
            start: 0,
            duration: 12,
            identifiers: [],
          }, fields)],
        }],
      };
      return shaka.ads.SvtaInterstitialParser.parseRegion({
        schemeIdUri: 'urn:svta:advertising-wg:ad-creative-signaling',
        value: '',
        startTime: 10,
        endTime: 22,
        id: 'id',
        timescale: 1,
        eventNode: shaka.util.TXml.parseXmlString(
            '<Event>' + JSON.stringify(data) + '</Event>', 'Event'),
      }).interstitials[0];
    }

    const lShape = {
      type: 'squeezebackLShape',
      layout: {
        primaryContent: {
          zDepth: 1,
          viewport: '0 0 22.5 22.5',
        },
        assets: [{
          id: 'lBackplate',
          type: 'application/dash+xml',
          uri: 'https://example.com/backplate.mpd',
          viewport: '0 0 0 0',
          zDepth: 0,
        }],
      },
    };
    const doubleBox = {
      type: 'squeezebackDoubleBox',
      layout: {
        primaryContent: {
          zDepth: 0,
          viewport: '25 50 25 0',
        },
        assets: [{
          type: 'image/png',
          uri: 'https://example.com/box.png',
          viewport: '25 0 25 50',
          zDepth: 1,
        }],
      },
    };
    const twoBars = {
      type: 'squeezebackLShape',
      layout: {
        primaryContent: {viewport: '0 40 40 0'},
        assets: [
          {
            type: 'application/dash+xml',
            uri: 'https://example.com/v.mpd',
            viewport: '0 0 0 60',
          },
          {
            type: 'application/dash+xml',
            uri: 'https://example.com/h.mpd',
            viewport: '60 0 0 0',
          },
        ],
      },
    };
    const media = [{
      type: 'application/dash+xml',
      id: 'linear',
      uri: 'https://example.com/linear.mpd',
    }];

    it('offers each layout option, then its media', () => {
      const interstitial = concurrentSlot({
        layoutOptions: [lShape, doubleBox],
        media,
      });
      const options = PresentationSelector.fromInterstitial(interstitial);

      expect(options.map((o) => [o.kind, o.videos, o.images]))
          .toEqual([
            [Kind.CONCURRENT_MEDIA, 1, 0],
            [Kind.CONCURRENT_ASSET, 0, 1],
            [Kind.LINEAR, 0, 0],
          ]);
      const linear = options[2].interstitial;
      expect(linear).toEqual(jasmine.objectContaining({
        uri: 'https://example.com/linear.mpd',
        mimeType: 'application/dash+xml',
        layouts: [interstitial.layouts[2]],
        resumeOffset: 12,
        playoutLimit: 12,
      }));
      expect(Utils.isLinear(linear)).toBe(true);
      // The signaling of the slot is kept as it was signaled.
      expect(linear.adCreativeSignaling)
          .toBe(interstitial.adCreativeSignaling);
    });

    it('presents an option with the media of its layout', () => {
      const interstitial = concurrentSlot(
          {layoutOptions: [lShape, doubleBox]});
      const option = PresentationSelector.fromInterstitial(interstitial)[0]
          .interstitial;

      expect(option).toEqual(jasmine.objectContaining({
        id: interstitial.id,
        startTime: 10,
        uri: 'https://example.com/backplate.mpd',
        mimeType: 'application/dash+xml',
        layouts: [interstitial.layouts[0]],
      }));
      expect(Utils.isLinear(option)).toBe(false);
      // The interstitial is left as it was signaled.
      expect(interstitial.uri).toBeNull();
      expect(interstitial.layouts.length).toBe(2);
    });

    it('selects by the assets of each option', () => {
      const options = PresentationSelector.fromInterstitial(concurrentSlot({
        layoutOptions: [lShape, doubleBox],
        media,
      }));
      const select = (concurrentVideo, concurrentImage) => {
        const option = PresentationSelector.select(options, {
          concurrentVideo,
          concurrentImage,
        });
        return option && option.interstitial.uri;
      };

      // The example of SVTA2053-3, 5.3.3.
      expect(select(2, true))
          .toBe('https://example.com/backplate.mpd');
      expect(select(1, true))
          .toBe('https://example.com/box.png');
      expect(select(1, false))
          .toBe('https://example.com/linear.mpd');
    });

    it('presents an option with several videos when they fit', () => {
      const options = PresentationSelector.fromInterstitial(
          concurrentSlot({layoutOptions: [twoBars]}));
      expect(options[0].videos).toBe(2);
      // A media element for each video, and one for the primary content.
      expect(PresentationSelector.select(options, {
        concurrentVideo: 3,
        concurrentImage: true,
      })).toBe(options[0]);
      expect(PresentationSelector.select(options, {
        concurrentVideo: 2,
        concurrentImage: true,
      })).toBeNull();
    });

    it('presents images with the video of an option', () => {
      const withBackground = {
        type: 'squeezebackDoubleBox',
        layout: {
          primaryContent: {
            viewport: '25 50 25 0',
            zDepth: 1,
          },
          assets: [
            {
              id: 'background',
              type: 'image/png',
              uri: 'https://example.com/background.png',
              viewport: '0 0 0 0',
              zDepth: 0,
            },
            {
              id: 'adOverlay',
              type: 'application/dash+xml',
              uri: 'https://example.com/ad.mpd',
              viewport: '25 0 25 50',
              zDepth: 2,
            },
          ],
        },
      };
      const options = PresentationSelector.fromInterstitial(
          concurrentSlot({layoutOptions: [withBackground]}));
      const option = options[0];

      expect(option.kind).toBe(Kind.CONCURRENT_MEDIA);
      expect(option.videos).toBe(1);
      expect(option.images).toBe(1);
      // The interstitial is the video, which is drawn over the primary
      // content.
      expect(option.interstitial).toEqual(jasmine.objectContaining({
        uri: 'https://example.com/ad.mpd',
        mimeType: 'application/dash+xml',
      }));
      expect(PresentationSelector.select(options, all)).toBe(option);
      expect(PresentationSelector.select(options, capabilities(2, false)))
          .toBeNull();
      expect(PresentationSelector.select(options, capabilities(1, true)))
          .toBeNull();
    });

    it('presents several images without video', () => {
      const images = {
        type: 'squeezebackDoubleBox',
        layout: {
          primaryContent: {
            viewport: '25 50 25 0',
            zDepth: 1,
          },
          assets: [
            {
              type: 'image/png',
              uri: 'https://example.com/background.png',
              zDepth: 0,
            },
            {
              type: 'image/png',
              uri: 'https://example.com/box.png',
              viewport: '25 0 25 50',
              zDepth: 2,
            },
          ],
        },
      };
      const options = PresentationSelector.fromInterstitial(
          concurrentSlot({layoutOptions: [images]}));

      expect(options[0].kind).toBe(Kind.CONCURRENT_ASSET);
      expect(PresentationSelector.select(options, capabilities(1, true)))
          .toBe(options[0]);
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
