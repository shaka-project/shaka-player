/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


describe('SvtaInterstitialParser', () => {
  const Parser = shaka.ads.SvtaInterstitialParser;

  function slot(start = 0, duration = 10) {
    return {
      type: 'linear', start, duration,
      identifiers: [{scheme: 'test', value: 'creative ñ'}],
    };
  }

  function envelope(payload, type = 'slot') {
    return {version: 2, type, payload};
  }

  it('keeps slots without optional tracking and computes their full interval',
      () => {
        const ads = Parser.parseInterstitials(
            envelope([slot(10, 20)]), 100, 'id').interstitials;
        expect(ads.length).toBe(1);
        expect(ads[0]).toEqual(jasmine.objectContaining({
          startTime: 110, endTime: 130, uri: null, playbackMode: 'embedded',
          tracking: [],
        }));
      });

  it('decodes UTF-8 HLS signaling', () => {
    const bytes = shaka.util.StringUtils.toUTF8(
        JSON.stringify(envelope([slot()])));
    const metadata = {
      type: 'urn:svta:advertising-wg:ad-creative-signaling',
      startTime: 100, endTime: 120,
      values: [{key: 'X-AD-CREATIVE-SIGNALING',
        data: shaka.util.Uint8ArrayUtils.toStandardBase64(bytes)}],
    };
    const ads = Parser.parseMetadata(metadata).interstitials;
    expect(ads[0].adCreativeSignaling.identifiers[0].value).toBe('creative ñ');
  });

  it('parses DASH signaling with the same timeline semantics', () => {
    const region = {
      schemeIdUri: 'urn:svta:advertising-wg:ad-creative-signaling',
      value: '', startTime: 100, endTime: 200, id: 'id', timescale: 1,
      eventNode: shaka.util.TXml.parseXmlString(
          '<Event>' + JSON.stringify(envelope([slot(10, 20)])) + '</Event>',
          'Event'),
    };
    expect(Parser.parseRegion(region).interstitials[0].endTime).toBe(130);
  });

  it('keeps explicit pod membership and slot positions', () => {
    const pod = {start: 5, duration: 20, slots: [slot(), slot(10)],
      tracking: [{type: 'podStart', urls: ['pod-start']}]};
    const ads = Parser.parseInterstitials(envelope([pod], 'pod'), 100, 'id')
        .interstitials;
    expect(ads.length).toBe(2);
    expect(ads[0].startTime).toBe(105);
    expect(ads[1].startTime).toBe(115);
    expect(ads[0].pod).toBe(ads[1].pod);
    expect(ads[1].podPosition).toBe(2);
    expect(ads[1].podSize).toBe(2);
    expect(ads[1].podOffset).toBe(10);
  });

  it('returns pods without slots for separately carried slots', () => {
    const pod = {start: 5, duration: 20,
      tracking: [{type: 'podStart', urls: ['pod-start']}]};
    const result = Parser.parseInterstitials(envelope([pod], 'pod'), 100, 'id');
    expect(result.interstitials).toEqual([]);
    expect(result.pods).toEqual([{id: 'id_pod_0', pod: jasmine.objectContaining(
        {duration: 20, slots: []}), startTime: 105, endTime: 125}]);
  });

  it('preserves progress offsets, verification data and skip controls', () => {
    const data = slot();
    data.tracking = [{type: 'progress', offset: 1.234, urls: ['progress']}];
    data.verifications = [
      {vendor: 'test', resource: 'sdk', parameters: 'value'},
    ];
    data.skipOffset = 4;
    data.clickThrough = 'click';
    const ad = Parser.parseInterstitials(envelope([data]), 0, 'id')
        .interstitials[0];
    expect(ad.adCreativeSignaling.tracking[0].offset).toBe(1.234);
    expect(ad.adCreativeSignaling.verifications[0].vendor).toBe('test');
    expect(ad.skipOffset).toBe(4);
    expect(ad.clickThroughUrl).toBe('click');
  });

  it('rejects malformed and unsupported envelopes', () => {
    for (const data of [null, [], {}, envelope([], 'slot'),
      envelope([slot()], 'unknown'),
      envelope([{type: 'nonlinear', start: 0, duration: 10}]),
      envelope([{start: 0, duration: 0}])]) {
      expect(Parser.parseEnvelope(data)).toBeNull();
    }
  });

  it('accepts signaling without version, types or identifiers', () => {
    for (const version of [undefined, 1, 3]) {
      const ads = Parser.parseInterstitials({version, payload: [
        {start: 0, duration: 5,
          tracking: [{type: 'impression', urls: ['impression']}]},
      ]}, 100, 'id').interstitials;
      expect(ads.length).toBe(1);
      expect(ads[0].startTime).toBe(100);
      expect(ads[0].endTime).toBe(105);
      expect(ads[0].adCreativeSignaling.identifiers).toEqual([]);
    }
  });

  it('defaults the slots of a pod to an empty array', () => {
    const envelope = {payload: [{duration: 10}], type: 'pod'};
    const result = Parser.parseInterstitials(envelope, 0, 'id');
    expect(result.interstitials).toEqual([]);
    expect(envelope.payload[0].slots).toEqual([]);
  });

  it('rejects missing remote feature declarations and unsupported features',
      () => {
        const data = slot();
        data.$remote = {tracking: 'remote'};
        expect(Parser.parseEnvelope(envelope([data]))).toBeNull();
        const valid = {...envelope([data]), features: {remoteFields: true}};
        expect(Parser.parseEnvelope(valid)).not.toBeNull();
        expect(Parser.parseEnvelope({...valid,
          features: {remoteFields: true, unknown: true}})).toBeNull();
      });

  it('turns pods with remote slots into deferred resources', () => {
    const pod = {duration: 10, $remote: {slots: 'remote'}};
    const result = Parser.parseInterstitials({...envelope([pod], 'pod'),
      features: {remoteFields: true}}, 100, 'id',
    new shaka.test.FakeNetworkingEngine());
    expect(result.interstitials).toEqual([]);
    expect(result.deferred.length).toBe(1);
    expect(result.deferred[0].startTime).toBe(100);
    expect(result.deferred[0].endTime).toBe(110);
  });

  it('validates independently delivered tracking envelopes', () => {
    const tracking = envelope([
      {type: 'progress', offset: 0, urls: ['start']},
    ], 'trackingEvent');
    expect(Parser.parseEnvelope(tracking, 'trackingEvent')).not.toBeNull();
    expect(Parser.parseEnvelope({payload: tracking.payload}, 'trackingEvent'))
        .not.toBeNull();
    expect(Parser.parseEnvelope(envelope([slot()]), 'trackingEvent'))
        .toBeNull();
    expect(Parser.parseEnvelope(envelope([{type: 'start', urls: [1]}],
        'trackingEvent'), 'trackingEvent')).toBeNull();
  });

  describe('with concurrent presentations', () => {
    function concurrentSlot(fields = {}) {
      return Object.assign({
        start: 0,
        duration: 12,
        identifiers: [{
          scheme: 'test',
          value: 'creative',
        }],
        layoutOptions: [{
          type: 'cornerOverlay',
          layout: {
            assets: [{
              type: 'image/png',
              uri: 'corner.png',
              viewport: '0 50 50 0',
            }],
          },
        }],
      }, fields);
    }

    function concurrentEnvelope(slots) {
      return {
        version: 2,
        type: 'pod',
        features: {concurrentPresentation: true},
        payload: [{
          duration: 12,
          slots,
        }],
      };
    }

    function region(data) {
      return {
        schemeIdUri: 'urn:svta:advertising-wg:ad-creative-signaling',
        value: '',
        startTime: 100,
        endTime: 112,
        id: 'id',
        timescale: 1,
        eventNode: shaka.util.TXml.parseXmlString(
            '<Event>' + JSON.stringify(data) + '</Event>', 'Event'),
      };
    }

    it('presents a concurrent slot over the primary content', () => {
      const ads = Parser.parseRegion(
          region(concurrentEnvelope([concurrentSlot()]))).interstitials;
      expect(ads.length).toBe(1);
      expect(ads[0]).toEqual(jasmine.objectContaining({
        startTime: 100,
        endTime: 112,
        playoutLimit: 12,
        uri: null,
        timelineRange: false,
      }));
      expect(ads[0].playbackMode).toBeUndefined();
      expect(ads[0].layouts.length).toBe(1);
      expect(shaka.ads.Utils.isLinear(ads[0])).toBe(false);
    });

    it('lays out each option within the picture of the content', () => {
      const LayoutRenderer = shaka.ads.LayoutRenderer;
      const ads = Parser.parseRegion(region(concurrentEnvelope([
        concurrentSlot({layoutOptions: [{
          type: 'squeezebackFrame',
          layout: {
            primaryContent: {
              viewport: '11.25 11.25 11.25 11.25',
              zDepth: 1,
            },
            assets: [{
              type: 'image/png',
              uri: 'frame.png',
              zDepth: 0,
            }],
          },
        }]}),
      ]))).interstitials;

      expect(ads[0].layouts).toEqual([{
        linear: false,
        area: LayoutRenderer.Area.PICTURE,
        primary: {
          viewport: {top: 11.25, right: 11.25, bottom: 11.25, left: 11.25},
          zDepth: 1,
        },
        assets: [{
          uri: 'frame.png',
          mimeType: 'image/png',
          viewport: LayoutRenderer.FULL_VIEWPORT,
          width: 0,
          height: 0,
          zDepth: 0,
          fit: LayoutRenderer.Fit.CONTAIN,
          volume: 0,
          background: null,
        }],
      }]);
    });

    it('applies the layout defaults of SVTA2053-3', () => {
      const LayoutRenderer = shaka.ads.LayoutRenderer;
      const ads = Parser.parseRegion(region(concurrentEnvelope([
        concurrentSlot({layoutOptions: [{
          type: 'cornerOverlay',
          layout: {
            assets: [{
              type: 'video/mp4',
              uri: 'corner.mp4',
              viewport: '0 50 50 0',
              fit: 'scaleDown',
              volume: 40,
              background: null,
            }, {
              type: 'image/png',
              uri: 'logo.png',
            }],
          },
        }]}),
      ]))).interstitials;
      const layout = ads[0].layouts[0];

      // The primary content keeps the whole area, below the assets, which
      // are stacked in the order they are listed.
      expect(layout.primary).toEqual({
        viewport: null,
        zDepth: 0,
      });
      expect(layout.assets[0]).toEqual(jasmine.objectContaining({
        viewport: {top: 0, right: 50, bottom: 50, left: 0},
        zDepth: 1,
        fit: LayoutRenderer.Fit.SCALE_DOWN,
        volume: 40,
        background: null,
      }));
      expect(layout.assets[1]).toEqual(jasmine.objectContaining({
        viewport: LayoutRenderer.FULL_VIEWPORT,
        zDepth: 2,
        fit: LayoutRenderer.Fit.CONTAIN,
        volume: 0,
        background: null,
      }));
    });

    it('presents its media in place of the content as a fallback', () => {
      const LayoutRenderer = shaka.ads.LayoutRenderer;
      const ads = Parser.parseRegion(region(concurrentEnvelope([
        concurrentSlot({media: [{
          type: 'video/mp4',
          uri: 'linear.mp4',
        }]}),
      ]))).interstitials;

      expect(ads[0].layouts.length).toBe(2);
      expect(ads[0].resumeOffset).toBe(12);
      expect(ads[0].layouts[1]).toEqual(Object.assign({},
          LayoutRenderer.LINEAR, {
            assets: [Object.assign({}, LayoutRenderer.LINEAR.assets[0], {
              uri: 'linear.mp4',
              mimeType: 'video/mp4',
            })],
          }));
    });

    it('presents the linear slots of a concurrent pod through their media',
        () => {
          const linear = Object.assign(slot(12, 10), {
            media: [{type: 'video/mp4', uri: 'linear.mp4'}],
          });
          const ads = Parser.parseRegion(region(concurrentEnvelope(
              [concurrentSlot(), linear, slot(22, 5)]))).interstitials;
          // The slot without media has nothing to present, and is skipped.
          expect(ads.length).toBe(2);
          expect(ads[1]).toEqual(jasmine.objectContaining({
            startTime: 112,
            endTime: 122,
            playoutLimit: 10,
            resumeOffset: 10,
            timelineRange: false,
          }));
          expect(ads[1].playbackMode).toBeUndefined();
          expect(ads[1].layouts.length).toBe(1);
          expect(ads[1].layouts[0].linear).toBe(true);
          expect(ads[1].layouts[0].assets[0].uri).toBe('linear.mp4');
        });

    it('keeps linear slots embedded without the concurrent feature', () => {
      const data = concurrentEnvelope([concurrentSlot(), slot(12, 10)]);
      delete data.features;
      const ads = Parser.parseRegion(region(data)).interstitials;
      expect(ads.map((ad) => ad.playbackMode)).toEqual(
          [undefined, 'embedded']);
    });

    it('presents a pod with the PRE cue from where playback starts', () => {
      const data = Object.assign(concurrentEnvelope(
          [concurrentSlot(), concurrentSlot({start: 12})]), {cue: ['PRE']});
      data['payload'][0].duration = 24;
      const ads = Parser.parseRegion(region(data)).interstitials;
      expect(ads.length).toBe(2);
      for (const ad of ads) {
        expect(ad).toEqual(jasmine.objectContaining({
          pre: true,
          post: false,
          startTime: 0,
          endTime: null,
          playoutLimit: 12,
        }));
      }
    });

    it('presents only the linear defaults of a pod with the POST cue', () => {
      const withMedia = concurrentSlot({
        media: [{type: 'video/mp4', uri: 'linear.mp4'}],
      });
      const data = Object.assign(concurrentEnvelope(
          [withMedia, concurrentSlot({start: 12})]), {cue: ['POST', 'ONCE']});
      data['payload'][0].duration = 24;
      const ads = Parser.parseRegion(region(data)).interstitials;
      expect(ads.length).toBe(1);
      expect(ads[0]).toEqual(jasmine.objectContaining({
        post: true,
        once: true,
        endTime: null,
        playoutLimit: 12,
        resumeOffset: null,
      }));
      expect(ads[0].layouts.length).toBe(1);
      expect(ads[0].layouts[0].linear).toBe(true);
      expect(ads[0].layoutOptions).toBeUndefined();
    });

    it('ignores a pod with an invalid cue', () => {
      for (const cue of [['PRE', 'POST'], ['MIDDLE'], [], 'ONCE']) {
        const data = Object.assign(
            concurrentEnvelope([concurrentSlot()]), {cue});
        expect(Parser.parseRegion(region(data)).interstitials).toEqual([]);
      }
    });

    it('does not present a pod whose slots leave a gap or overlap', () => {
      for (const starts of [[0, 13], [0, 11], [1, 13]]) {
        const data = concurrentEnvelope(starts.map(
            (start) => concurrentSlot({start})));
        data.payload[0].duration = 30;
        expect(Parser.parseRegion(region(data)).interstitials).toEqual([]);
      }
    });

    it('resolves relative URIs against the manifest', () => {
      const data = concurrentEnvelope([concurrentSlot({
        media: [{type: 'video/mp4', uri: 'linear.mp4'}],
        clickThrough: '/click',
        tracking: [{type: 'impression', urls: ['impression']}],
      })]);
      const ad = Parser.parseRegion(region(data), null,
          'https://example.com/dash/manifest.mpd').interstitials[0];
      expect(ad.layouts[0].assets[0].uri)
          .toBe('https://example.com/dash/corner.png');
      expect(ad.layouts[1].assets[0].uri)
          .toBe('https://example.com/dash/linear.mp4');
      expect(ad.clickThroughUrl).toBe('https://example.com/click');
      expect(ad.adCreativeSignaling.tracking[0].urls)
          .toEqual(['https://example.com/dash/impression']);
    });

    it('requests remote slots with the capabilities of the device',
        async () => {
          const networkingEngine = new shaka.test.FakeNetworkingEngine();
          const uri = 'https://example.com/slots' +
              '?sgai-video-decoders=2&sgai-image-over-video=1';
          networkingEngine.setResponseText(uri, JSON.stringify(
              envelope([concurrentSlot()])));
          const data = concurrentEnvelope([]);
          data.features.remoteFields = true;
          data.payload[0].$remote = {slots: 'slots'};
          const result = Parser.parseRegion(region(data), networkingEngine,
              'https://example.com/manifest.mpd');
          expect(result.deferred.length).toBe(1);
          const ads = await result.deferred[0].resolve(0,
              {concurrentVideo: 2, concurrentImage: true});
          expect(networkingEngine.request.calls.allArgs().map(
              (args) => args[1].uris[0])).toEqual([uri]);
          expect(ads.length).toBe(1);
          // Relative to the envelope that carries them.
          expect(ads[0].layouts[0].assets[0].uri)
              .toBe('https://example.com/corner.png');
        });

    it('is not accepted where concurrent presentations are not', () => {
      // An ASSET-LIST of an HLS interstitial, or an EXT-X-DATERANGE.
      expect(Parser.parseEnvelope(concurrentEnvelope([concurrentSlot()]),
          'pod')).toBeNull();
      expect(Parser.parseInterstitials(envelope([concurrentSlot()]), 0, 'id')
          .interstitials).toEqual([]);
    });

    it('validates the layout options', () => {
      /**
       * @param {string} type
       * @param {!Array<!Object>} assets
       * @return {!Object}
       */
      const option = (type, assets) => {
        return {
          type,
          layout: {assets},
        };
      };
      /**
       * @param {!Object} fields
       * @return {!Object}
       */
      const image = (fields) => {
        return Object.assign({
          type: 'image/png',
          uri: 'a',
        }, fields);
      };
      const invalid = [
        option('cornerOverlay', []),
        option('cornerOverlay', [{uri: 'a'}]),
        option('cornerOverlay', [image({uri: 1})]),
      ];
      for (const layoutOption of invalid) {
        expect(Parser.parseEnvelope(concurrentEnvelope(
            [concurrentSlot({layoutOptions: [layoutOption]})]), 'pod', true))
            .withContext(JSON.stringify(layoutOption)).toBeNull();
      }
      // A slot type that is not linear needs layout options.
      expect(Parser.parseEnvelope(concurrentEnvelope(
          [Object.assign(slot(), {type: 'cornerOverlay'})]), 'pod', true))
          .toBeNull();
    });

    it('presents an invalid viewport over the whole area', () => {
      const ads = Parser.parseRegion(region(concurrentEnvelope([
        concurrentSlot({layoutOptions: [{
          type: 'cornerOverlay',
          layout: {
            primaryContent: {viewport: 'top'},
            assets: [{
              type: 'image/png',
              uri: 'a',
              viewport: '0 50 50',
            }],
          },
        }]}),
      ]))).interstitials;
      const layout = ads[0].layouts[0];
      expect(layout.primary.viewport).toBeNull();
      expect(layout.assets[0].viewport).toEqual(
          shaka.ads.LayoutRenderer.FULL_VIEWPORT);
    });

    it('presents invalid values with their defaults', () => {
      const LayoutRenderer = shaka.ads.LayoutRenderer;
      const ads = Parser.parseRegion(region(concurrentEnvelope([
        concurrentSlot({layoutOptions: [{
          type: 'cornerOverlay',
          layout: {
            primaryContent: {zDepth: -1},
            assets: [{
              type: 'image/png',
              uri: 'a',
              fit: 'cover',
              zDepth: 'top',
              volume: 101,
            }],
          },
        }]}),
      ]))).interstitials;
      const layout = ads[0].layouts[0];
      expect(layout.primary.zDepth).toBe(0);
      expect(layout.assets[0]).toEqual(jasmine.objectContaining({
        zDepth: 1,
        fit: LayoutRenderer.Fit.CONTAIN,
        volume: 100,
      }));
    });

    it('identifies pods and slots by their ids', () => {
      const data = {
        version: 2,
        type: 'pod',
        features: {concurrentPresentation: true},
        payload: [{
          id: 'break',
          duration: 12,
          slots: [
            concurrentSlot({id: 'corner'}),
            Object.assign(slot(12, 10), {
              media: [{type: 'video/mp4', uri: 'linear.mp4'}],
            }),
          ],
        }],
      };
      const ads = Parser.parseRegion(region(data)).interstitials;
      expect(ads.map((ad) => [ad.id, ad.groupId])).toEqual([
        ['svta_pod_break_slot_corner', 'svta_pod_break'],
        ['svta_pod_break_slot_1', 'svta_pod_break'],
      ]);

      // A slot carried without its pod.
      const standalone = Parser.parseInterstitials(
          envelope([Object.assign(slot(), {id: 'corner'})]), 0, 'id')
          .interstitials;
      expect(standalone[0].id).toBe('svta_slot_corner');
    });
  });

  describe('resolvePod', () => {
    it('places the slots in their pod', () => {
      const pod = {
        start: 0,
        duration: 20,
        slots: [slot(), slot(10)],
      };
      const parsed = Parser.resolvePod(pod, pod.slots, 100, 'pod');
      expect(parsed).toEqual({
        id: 'pod',
        pod,
        startTime: 100,
        slots: [
          {
            id: 'pod_slot_0',
            index: 0,
            slot: pod.slots[0],
            podPosition: 1,
          },
          {
            id: 'pod_slot_1',
            index: 1,
            slot: pod.slots[1],
            podPosition: 2,
          },
        ],
      });
    });

    it('keeps the positions of what carries no slot', () => {
      const second = slot(10);
      const parsed = Parser.resolvePod(null, [null, slot(), null, second],
          0, 'list');
      expect(parsed.slots.map((item) => item.index)).toEqual([1, 3]);
      expect(parsed.slots.map((item) => item.podPosition)).toEqual([1, 2]);
      expect(parsed.slots[1]).toEqual(jasmine.objectContaining({
        id: 'list_slot_3',
        slot: second,
      }));
    });
  });

  it('reads the pod and the slot of each asset of an ASSET-LIST', () => {
    const pod = {
      start: 0,
      duration: 20,
    };
    const first = slot();
    const parsed = Parser.parseAssetList({
      'ASSETS': [
        {
          'URI': 'intro',
          'DURATION': 5,
        },
        {
          'URI': 'ad',
          'DURATION': 10,
          'X-AD-CREATIVE-SIGNALING': envelope([first]),
        },
        // An asset carries a single slot.
        {
          'URI': 'ads',
          'DURATION': 10,
          'X-AD-CREATIVE-SIGNALING': envelope([slot(), slot(10)]),
        },
      ],
      'X-AD-CREATIVE-SIGNALING': envelope([pod], 'pod'),
    }, 100, 'list');
    expect(parsed.pod).toBe(pod);
    expect(parsed.startTime).toBe(100);
    expect(parsed.slots).toEqual([{
      id: 'list_slot_1',
      index: 1,
      slot: first,
      podPosition: 1,
    }]);
  });

  it('ignores invalid base64 and JSON null without throwing', () => {
    for (const data of ['!', btoa('null')]) {
      expect(Parser.parseMetadata({type: 'svta', startTime: 0, endTime: 10,
        values: [{key: 'X-AD-CREATIVE-SIGNALING', data}]})).toEqual(
          {interstitials: [], deferred: [], pods: []});
    }
  });
});
