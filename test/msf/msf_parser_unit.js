filterDescribe('shaka.msf.MSFParser', isMSFSupported, () => {
  // '{"version":1,"tracks":[]}', gzipped.
  const GZIPPED_CATALOG = new Uint8Array([
    0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0xff, 0xab, 0x56,
    0x2a, 0x4b, 0x2d, 0x2a, 0xce, 0xcc, 0xcf, 0x53, 0xb2, 0x32, 0xd4, 0x51,
    0x2a, 0x29, 0x4a, 0x4c, 0xce, 0x2e, 0x56, 0xb2, 0x8a, 0x8e, 0xad, 0x05,
    0x00, 0x05, 0xdf, 0x04, 0x44, 0x19, 0x00, 0x00, 0x00,
  ]);

  // '[[0,[0,0],0],[2002,[1,0],0]]', a media timeline, gzipped.
  const GZIPPED_TIMELINE = new Uint8Array([
    0x1f, 0x8b, 0x08, 0x00, 0x00, 0x00, 0x00, 0x00, 0x02, 0xff, 0x8b, 0x8e,
    0x36, 0xd0, 0x01, 0x22, 0x83, 0x58, 0x10, 0x8a, 0x36, 0x32, 0x30, 0x30,
    0xd2, 0x89, 0x36, 0x84, 0x70, 0x63, 0x01, 0x7c, 0x5b, 0xc8, 0xe4, 0x1c,
    0x00, 0x00, 0x00,
  ]);

  /**
   * An MSF_COMPRESSION property block. 0x78 and every value used here fit in
   * one byte in the draft-18 var int encoding.
   *
   * @param {number} algorithm
   * @return {!Uint8Array}
   */
  function compressionProperty(algorithm) {
    return new Uint8Array([0x78, algorithm]);
  }

  /**
   * @param {function():boolean} condition
   * @return {!Promise}
   */
  async function waitFor(condition) {
    for (let i = 0; i < 100 && !condition(); i++) {
      // eslint-disable-next-line no-await-in-loop
      await shaka.test.Util.shortDelay();
    }
    expect(condition()).toBe(true);
  }

  /** @type {!shaka.test.FakeNetworkingEngine} */
  let fakeNetEngine;
  /** @type {!shaka.msf.MSFParser} */
  let parser;
  /** @type {!jasmine.Spy} */
  let onEventSpy;
  /** @type {!jasmine.Spy} */
  let newDrmInfoSpy;
  /** @type {!jasmine.Spy} */
  let onMetadataSpy;
  /** @type {shaka.extern.ManifestParser.PlayerInterface} */
  let playerInterface;
  /** @type {shaka.extern.ManifestConfiguration} */
  let config;

  afterEach(() => {
    parser.stop();
  });

  beforeEach(() => {
    fakeNetEngine = new shaka.test.FakeNetworkingEngine();

    const dConfig = shaka.util.PlayerConfiguration.createDefault();
    config = dConfig.manifest;
    onEventSpy = jasmine.createSpy('onEvent');
    newDrmInfoSpy = jasmine.createSpy('newDrmInfo');
    onMetadataSpy = jasmine.createSpy('onMetadata');
    playerInterface = {
      modifyManifestRequest: (request, manifestInfo) => {},
      modifySegmentRequest: (request, segmentInfo) => {},
      filter: () => Promise.resolve(),
      makeTextStreamsForClosedCaptions: (manifest) => {},
      networkingEngine: fakeNetEngine,
      onError: fail,
      onEvent: shaka.test.Util.spyFunc(onEventSpy),
      onTimelineRegionAdded: fail,
      onScte35Event: fail,
      isLowLatencyMode: () => false,
      updateDuration: () => {},
      newDrmInfo: shaka.test.Util.spyFunc(newDrmInfoSpy),
      onManifestUpdated: () => {},
      getBandwidthEstimate: () => 1e6,
      onMetadata: shaka.test.Util.spyFunc(onMetadataSpy),
      disableStream: (stream) => {},
      addFont: (name, url) => {},
      getStreamingRetryParameters: () => dConfig.streaming.retryParameters,
      onSegmentReceived: (deltaTimeMs, numBytes) => {},
    };

    parser = new shaka.msf.MSFParser();
    parser.configure(config);
  });

  describe('a session the server hangs up on', () => {
    /** @type {?} */
    let realTransport;

    beforeEach(() => {
      // A namespace in the configuration is what sends the parser straight to
      // the catalog subscription instead of waiting for an announcement.
      config.msf.namespaces = ['msf', 'clear'];
      parser.configure(config);
      realTransport = shaka.msf['MSFTransport'];
    });

    afterEach(() => {
      shaka.msf['MSFTransport'] = realTransport;
    });

    /**
     * A transport whose session ends with the given reason while the catalog
     * subscription is still waiting for an answer, which is what a server
     * that rejects something the client sent looks like from here.
     *
     * @param {string} reason
     */
    function transportThatEnds(reason) {
      shaka.msf['MSFTransport'] = class {
        /** @return {!Promise} */
        connect() {
          return Promise.resolve({});
        }

        /**
         * The subscription dies with the session, but its WebTransport error
         * says nothing about why; the session's reason does.
         *
         * @return {!Promise}
         */
        subscribeTrack() {
          return new Promise(() => {});
        }

        /** @return {!Promise<string>} */
        waitForSessionEnd() {
          return Promise.resolve(reason);
        }

        /** */
        configure() {}

        /** */
        release() {}
      };
    }

    it('reports why the session ended instead of a catalog timeout',
        async () => {
          const reason = 'WebTransportError: Connection lost.';
          transportThatEnds(reason);

          const expected = shaka.test.Util.jasmineError(new shaka.util.Error(
              shaka.util.Error.Severity.CRITICAL,
              shaka.util.Error.Category.MANIFEST,
              shaka.util.Error.Code.MSF_CONNECTION_CLOSED,
              reason));

          await expectAsync(parser.start('moqt://relay.example/live',
              playerInterface)).toBeRejectedWith(expected);
        });

    /**
     * Replaces the transport with one that records its subscribeTrack() calls
     * and never answers them.
     *
     * @return {!Array<!Array<*>>}
     */
    function recordSubscriptions() {
      const calls = [];
      shaka.msf['MSFTransport'] = class {
        /** @return {!Promise} */
        connect() {
          return Promise.resolve({});
        }

        /**
         * @param {...*} args
         * @return {!Promise}
         */
        subscribeTrack(...args) {
          calls.push(args);
          return new Promise(() => {});
        }

        /** @return {!Promise<string>} */
        waitForSessionEnd() {
          return Promise.resolve('done');
        }

        /** */
        configure() {}

        /** */
        release() {}
      };
      return calls;
    }

    it('subscribes to the catalog joining its current group', async () => {
      // MSF requires it: a subscription alone starts after the latest catalog
      // Object and may never see a complete catalog.
      const calls = recordSubscriptions();

      await expectAsync(parser.start('moqt://relay.example/live',
          playerInterface)).toBeRejected();

      expect(calls.length).toBe(1);
      expect(calls[0][0]).toEqual(['msf', 'clear']);
      expect(calls[0][1]).toBe('catalog');
      expect(calls[0][4]).toBe(true);
    });

    it('subscribes to the configured catalog track name', async () => {
      config.msf.catalogTrackName = 'catalog_svta';
      parser.configure(config);
      const calls = recordSubscriptions();

      await expectAsync(parser.start('moqt://relay.example/live',
          playerInterface)).toBeRejected();

      expect(calls.length).toBe(1);
      expect(calls[0][0]).toEqual(['msf', 'clear']);
      expect(calls[0][1]).toBe('catalog_svta');
    });
  });

  describe('accessibility descriptors', () => {
    /**
     * @param {!Array<!Object>} accessibility
     * @return {msfCatalog.Track}
     */
    function videoTrack(accessibility) {
      return /** @type {msfCatalog.Track} */ ({
        name: 'video0',
        packaging: 'loc',
        codec: 'avc3.4d401f',
        role: 'video',
        framerate: 25,
        width: 1280,
        height: 720,
        isLive: true,
        accessibility,
      });
    }

    /**
     * @param {msfCatalog.Track} track
     * @return {Map<string, string>}
     * @suppress {visibility}
     */
    function closedCaptionsOf(track) {
      parser.processTrack_(track, new Map(), new Map());
      const streams = parser.videoStreams_;
      return streams.length ? streams[0].closedCaptions : null;
    }

    it('reads CEA-608 captions from the scheme field', () => {
      // draft-ietf-moq-msf-01 5.2.44 names the field 'scheme'.  Reading the
      // DASH spelling 'schemeIdUri'/'schemeId' instead left this map empty
      // for every conforming catalog, so embedded captions were advertised
      // by the publisher and never exposed by the player.
      const captions = closedCaptionsOf(videoTrack([{
        scheme: 'urn:scte:dash:cc:cea-608:2015',
        value: 'CC1=eng',
      }]));

      expect(captions).not.toBeNull();
      expect(captions.get('CC1')).toBe('en');
    });

    it('reads CEA-708 captions from the scheme field', () => {
      const captions = closedCaptionsOf(videoTrack([{
        scheme: 'urn:scte:dash:cc:cea-708:2015',
        value: '1=lang:eng',
      }]));

      expect(captions).not.toBeNull();
      expect(captions.size).toBe(1);
    });

    it('ignores an unknown scheme', () => {
      const captions = closedCaptionsOf(videoTrack([{
        scheme: 'urn:example:something-else',
        value: 'CC1=eng',
      }]));

      expect(captions).not.toBeNull();
      expect(captions.size).toBe(0);
    });

    it('tolerates a track with no accessibility at all', () => {
      const track = videoTrack([]);
      delete track['accessibility'];

      const captions = closedCaptionsOf(track);
      expect(captions).not.toBeNull();
      expect(captions.size).toBe(0);
    });
  });

  describe('inband event messages', () => {
    /** @type {string} */
    let initData;

    beforeAll(async () => {
      const data = await shaka.test.Util.fetch(
          '/base/test/test/assets/sintel-video-init.mp4');
      initData = shaka.util.Uint8ArrayUtils.toBase64(
          shaka.util.BufferUtils.toUint8(data));
    });

    /**
     * @param {string} packaging
     * @param {(!Array<!Object>|undefined)} emsg
     * @return {msfCatalog.Track}
     */
    function videoTrack(packaging, emsg) {
      return /** @type {msfCatalog.Track} */ ({
        name: 'video0',
        packaging,
        initData,
        codec: 'avc1.42c01e',
        role: 'video',
        framerate: 25,
        width: 1280,
        height: 720,
        isLive: true,
        emsg,
      });
    }

    /**
     * @param {msfCatalog.Track} track
     * @return {?Array<string>}
     * @suppress {visibility}
     */
    function emsgSchemeIdUrisOf(track) {
      parser.processTrack_(track, new Map(), new Map());
      const streams = parser.videoStreams_;
      expect(streams.length).toBe(1);
      return streams[0].emsgSchemeIdUris;
    }

    it('reads the schemes of a CMAF track', () => {
      const schemes = emsgSchemeIdUrisOf(videoTrack('cmaf', [
        {schemeIdUri: 'urn:scte:scte35:2013:bin'},
        {schemeIdUri: 'https://aomedia.org/emsg/ID3', value: ''},
      ]));

      expect(schemes).toEqual([
        'urn:scte:scte35:2013:bin',
        'https://aomedia.org/emsg/ID3',
      ]);
    });

    it('lists a scheme once when several values share it', () => {
      const schemes = emsgSchemeIdUrisOf(videoTrack('cmaf', [
        {schemeIdUri: 'urn:example:events', value: '1'},
        {schemeIdUri: 'urn:example:events', value: '2'},
      ]));

      expect(schemes).toEqual(['urn:example:events']);
    });

    it('leaves the schemes empty for a track with no emsg field', () => {
      expect(emsgSchemeIdUrisOf(videoTrack('cmaf', undefined))).toBeNull();
    });

    it('ignores the emsg field of a track that is not CMAF', () => {
      // The field must not be present on any other packaging, and only CMAF
      // objects carry Event Message boxes.
      const schemes = emsgSchemeIdUrisOf(videoTrack('loc', [
        {schemeIdUri: 'urn:scte:scte35:2013:bin'},
      ]));

      expect(schemes).toBeNull();
    });
  });

  describe('catalog logging', () => {
    /**
     * processCatalog_ writes the presentation timeline, which start() would
     * normally have created.
     * @suppress {visibility}
     */
    function givenAStartedParser() {
      parser.presentationTimeline_ = new shaka.msf.MSFPresentationTimeline();
    }

    /**
     * @param {msfCatalog.Catalog} catalog
     * @return {!Promise}
     * @suppress {visibility}
     */
    function processCatalog(catalog) {
      return parser.processCatalog_(catalog);
    }

    /**
     * @return {msfCatalog.Catalog}
     */
    function catalogWithTwoTracks() {
      return /** @type {msfCatalog.Catalog} */ ({
        version: 1,
        tracks: [
          {name: 'video_cmaf', packaging: 'cmaf', codec: 'avc3.4d401f',
            isLive: true},
          {name: 'video_locmaf', packaging: 'locmaf', codec: 'avc3.4d401f',
            packagingMetadata: 'version=0.4', isLive: true},
        ],
      });
    }

    it('logs the catalog as it arrived, not as the preprocessor left it',
        async () => {
          // A console keeps a logged object by reference and renders it when
          // it is expanded, so logging the catalog before and after an
          // in-place preprocessor used to show the processed one twice. What
          // reproduces that is inspecting the logged value afterwards, which
          // is what expanding it in a console does.
          const logged = [];
          spyOn(shaka.log, 'info').and.callFake((...args) => {
            logged.push(args);
          });

          config.msf.catalogPreprocessor = (catalog) => {
            catalog.tracks = catalog.tracks.filter(
                (track) => track.packaging == 'locmaf');
          };
          parser.configure(config);

          givenAStartedParser();
          const catalog = catalogWithTwoTracks();
          await processCatalog(catalog);

          const before = logged.find((args) => args[0] == 'MSF Catalog:');
          const after = logged.find(
              (args) => args[0] == 'MSF Catalog after preprocessor:');
          expect(before).toBeDefined();
          expect(after).toBeDefined();

          expect(before[1].tracks.length).toBe(2);
          expect(before[1].tracks.map((t) => t.name))
              .toEqual(['video_cmaf', 'video_locmaf']);
          expect(after[1].tracks.length).toBe(1);
          // The two lines must not be the same object, or the first would
          // change under the reader's feet.
          expect(before[1]).not.toBe(after[1]);
          expect(after[1]).toBe(catalog);
        });

    it('logs only the arrived catalog when no preprocessor is configured',
        async () => {
          const logged = [];
          spyOn(shaka.log, 'info').and.callFake((...args) => {
            logged.push(args);
          });

          givenAStartedParser();
          const catalog = catalogWithTwoTracks();
          await processCatalog(catalog);

          const before = logged.find((args) => args[0] == 'MSF Catalog:');
          expect(before).toBeDefined();
          expect(before[1]).toEqual(catalog);
          expect(logged.some(
              (args) => args[0] == 'MSF Catalog after preprocessor:'))
              .toBe(false);
        });
  });

  describe('catalog compression', () => {
    /**
     * @return {shaka.extern.MsfObjectCallback}
     * @suppress {visibility}
     */
    function catalogCallback() {
      const codec = new shaka.msf.draft18.Codec();
      parser.msfTransport_ = /** @type {!shaka.msf.MSFTransport} */ (
        /** @type {?} */ ({
          getCodec: () => codec,
          release: () => {},
        }));
      return parser.createCatalogCallback_(
          new shaka.msf.CatalogStore('cmsf/clear'));
    }

    /**
     * @return {!Promise<msfCatalog.Catalog>}
     * @suppress {visibility}
     */
    function catalog() {
      return parser.catalogPromise_.promise;
    }

    /**
     * @param {!Uint8Array} data
     * @param {?Uint8Array} extensions
     * @param {?Uint8Array=} trackProperties
     * @return {!shaka.extern.MsfObject}
     */
    function catalogObject(data, extensions, trackProperties = null) {
      return {
        trackAlias: BigInt(1),
        location: {group: BigInt(0), object: BigInt(0), subgroup: null},
        data,
        extensions,
        trackProperties,
        status: null,
        payloadReadStartMs: 0,
        receiveTimestampMs: 0,
      };
    }

    /**
     * @return {!Uint8Array}
     */
    function plainCatalog() {
      return shaka.util.BufferUtils.toUint8(
          shaka.util.StringUtils.toUTF8('{"version":1,"tracks":[]}'));
    }

    filterDescribe('with GZIP', isDecompressionStreamSupported, () => {
      it('reads a catalog compressed by Track Property', async () => {
        catalogCallback()(catalogObject(
            GZIPPED_CATALOG, null, compressionProperty(1)));
        expect(await catalog()).toEqual(
            /** @type {msfCatalog.Catalog} */ ({version: 1, tracks: []}));
      });

      it('reads a catalog compressed by Object Property', async () => {
        catalogCallback()(catalogObject(
            GZIPPED_CATALOG, compressionProperty(1)));
        expect(await catalog()).toEqual(
            /** @type {msfCatalog.Catalog} */ ({version: 1, tracks: []}));
      });
    });

    it('fails on a compression it does not support', async () => {
      catalogCallback()(catalogObject(plainCatalog(), compressionProperty(2)));
      const expected = shaka.test.Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.MSF_UNSUPPORTED_COMPRESSION,
          2));
      await expectAsync(catalog()).toBeRejectedWith(expected);
    });

    it('reads an uncompressed catalog', async () => {
      catalogCallback()(catalogObject(plainCatalog(), compressionProperty(0)));
      expect(await catalog()).toEqual(
          /** @type {msfCatalog.Catalog} */ ({version: 1, tracks: []}));
    });
  });

  describe('catalog track', () => {
    /**
     * @return {shaka.extern.MsfObjectCallback}
     * @suppress {visibility}
     */
    function catalogCallback() {
      const codec = new shaka.msf.draft18.Codec();
      parser.msfTransport_ = /** @type {!shaka.msf.MSFTransport} */ (
        /** @type {?} */ ({
          getCodec: () => codec,
          release: () => {},
        }));
      return parser.createCatalogCallback_(
          new shaka.msf.CatalogStore('cmsf/clear'));
    }

    /**
     * @return {!Promise<msfCatalog.Catalog>}
     * @suppress {visibility}
     */
    function catalog() {
      return parser.catalogPromise_.promise;
    }

    /**
     * @param {number} group
     * @param {number} object
     * @param {!Object} document
     * @return {!shaka.extern.MsfObject}
     */
    function catalogObject(group, object, document) {
      return {
        trackAlias: BigInt(1),
        location: {
          group: BigInt(group),
          object: BigInt(object),
          subgroup: null,
        },
        data: shaka.util.BufferUtils.toUint8(
            shaka.util.StringUtils.toUTF8(JSON.stringify(document))),
        extensions: null,
        trackProperties: null,
        status: null,
        payloadReadStartMs: 0,
        receiveTimestampMs: 0,
      };
    }

    const INDEPENDENT = {
      version: 'draft-01',
      tracks: [{name: 'video', packaging: 'loc', isLive: true}],
    };

    const ADD_AUDIO = {
      generatedAt: 1,
      deltaUpdate: [{
        op: 'add',
        tracks: [{name: 'audio', packaging: 'loc', isLive: true}],
      }],
    };

    it('applies a delta that arrives before its independent catalog',
        async () => {
          // The joining FETCH and the subscription race, so object 1 of the
          // current group can be read before object 0.
          const callback = catalogCallback();
          callback(catalogObject(5, 1, ADD_AUDIO));
          callback(catalogObject(5, 0, INDEPENDENT));

          const result = await catalog();
          expect(result.tracks.map((t) => t.name)).toEqual(['video', 'audio']);
        });

    it('only logs the updates that follow the first catalog', async () => {
      const warnSpy = spyOn(shaka.log, 'alwaysWarn');
      const callback = catalogCallback();
      callback(catalogObject(5, 0, INDEPENDENT));
      const result = await catalog();

      callback(catalogObject(5, 1, ADD_AUDIO));

      expect(result.tracks.map((t) => t.name)).toEqual(['video']);
      expect(warnSpy).toHaveBeenCalledTimes(1);
    });

    it('does not report a republished catalog as an update', () => {
      const warnSpy = spyOn(shaka.log, 'alwaysWarn');
      const callback = catalogCallback();
      callback(catalogObject(5, 0, INDEPENDENT));
      callback(catalogObject(6, 0, Object.assign(
          {generatedAt: 2}, INDEPENDENT)));

      expect(warnSpy).not.toHaveBeenCalled();
    });

    it('fails on a catalog version it does not understand', async () => {
      catalogCallback()(catalogObject(0, 0, {version: 'v9', tracks: []}));
      const expected = shaka.test.Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.MSF_UNSUPPORTED_CATALOG_VERSION,
          'v9'));
      await expectAsync(catalog()).toBeRejectedWith(expected);
    });
  });

  describe('segment index lifecycle', () => {
    const PACKAGING = 'fake-for-test';

    /** @type {!Array<!shaka.extern.MsfSegment>} */
    let nextSegments;
    /** @type {!Array<{resolve: function(bigint), reject: function(*)}>} */
    let pendingSubscribes;
    /** @type {!Array<shaka.extern.MsfObjectCallback>} */
    let objectCallbacks;
    /** @type {!jasmine.Spy} */
    let unsubscribeSpy;
    /**
     * What happened to each segmenter the packaging created, in order.
     *
     * @type {!Array<{pushes: number, releases: number,
     *                pushedAfterRelease: boolean}>}
     */
    let segmenters;
    /** @type {boolean} */
    let segmentersHaveRelease;
    /** @type {?shaka.util.Error} */
    let nextPushError;

    /**
     * @return {!shaka.extern.MsfSegment}
     */
    function fakeSegment() {
      return {
        startTime: 0,
        duration: 1,
        data: new Uint8Array([0x01]),
        timestampOffset: 0,
        discontinuitySequence: 0,
        independent: true,
      };
    }

    /**
     * @param {number} group
     * @return {!shaka.extern.MsfObject}
     */
    function fakeObject(group) {
      return /** @type {!shaka.extern.MsfObject} */ (/** @type {?} */ ({
        trackAlias: BigInt(7),
        location: {group: BigInt(group), object: BigInt(0), subgroup: null},
        data: new Uint8Array([0x01, 0x02]),
        payloadReadStartMs: 0,
        receiveTimestampMs: 10,
      }));
    }

    /**
     * Creates the one stream of a catalog holding a single video track.
     *
     * @return {!shaka.extern.Stream}
     * @suppress {visibility}
     */
    function makeStream() {
      parser.playerInterface_ = playerInterface;
      parser.presentationTimeline_ = new shaka.msf.MSFPresentationTimeline();
      parser.msfTransport_ = /** @type {!shaka.msf.MSFTransport} */ (
        /** @type {?} */ ({
          getCodec: () => null,
          subscribeTrack: (namespace, trackName, callback) => {
            objectCallbacks.push(callback);
            return new Promise((resolve, reject) => {
              pendingSubscribes.push({resolve, reject});
            });
          },
          unsubscribeTrack: shaka.test.Util.spyFunc(unsubscribeSpy),
          supportsAbsoluteStart: () => false,
          release: () => {},
        }));

      parser.processTrack_(/** @type {msfCatalog.Track} */ ({
        name: 'video0',
        packaging: PACKAGING,
        codec: 'avc3.4d401f',
        role: 'video',
        framerate: 25,
        width: 1280,
        height: 720,
        isLive: true,
      }), new Map(), new Map());

      expect(parser.videoStreams_.length).toBe(1);
      return parser.videoStreams_[0];
    }

    beforeEach(() => {
      nextSegments = [];
      pendingSubscribes = [];
      objectCallbacks = [];
      unsubscribeSpy = jasmine.createSpy('unsubscribeTrack')
          .and.returnValue(Promise.resolve());
      segmenters = [];
      segmentersHaveRelease = true;
      nextPushError = null;

      shaka.msf.PackagingRegistry.registerPackaging(PACKAGING, () => {
        return /** @type {!shaka.extern.MsfPackaging} */ (/** @type {?} */ ({
          describeTrack: () => ({
            basicInfo: /** @type {?} */ ({
              mimeType: 'video/mp4',
              codecs: 'avc1.4d401f',
            }),
            initSegmentReference: null,
          }),
          createSegmenter: () => {
            const record =
                {pushes: 0, releases: 0, pushedAfterRelease: false};
            segmenters.push(record);
            const segmenter = /** @type {?} */ ({
              push: () => {
                record.pushedAfterRelease ||= record.releases > 0;
                record.pushes++;
                if (nextPushError) {
                  throw nextPushError;
                }
                return nextSegments;
              },
            });
            if (segmentersHaveRelease) {
              segmenter.release = () => {
                record.releases++;
              };
            }
            return segmenter;
          },
        }));
      });
    });

    afterEach(() => {
      shaka.msf.PackagingRegistry.unregisterPackaging(PACKAGING);
    });

    it('waits for an independent segment before starting the stream',
        async () => {
          const stream = makeStream();
          let ready = false;
          const indexCreated = stream.createSegmentIndex().then(() => {
            ready = true;
          });
          const dependent = fakeSegment();
          dependent.startTime = 1;
          dependent.independent = false;
          nextSegments = [dependent];
          objectCallbacks[0](fakeObject(0));
          await shaka.test.Util.shortDelay();

          expect(ready).toBe(false);
          expect(stream.segmentIndex.getIteratorForTime(1.5)).toBeNull();

          const independent = fakeSegment();
          independent.startTime = 2;
          independent.independent = true;
          nextSegments = [independent];
          objectCallbacks[0](fakeObject(0));
          await indexCreated;

          const following = fakeSegment();
          following.startTime = 3;
          following.independent = false;
          nextSegments = [following];
          objectCallbacks[0](fakeObject(1));
          const iterator = stream.segmentIndex.getIteratorForTime(3.5);
          expect(iterator.next().value.startTime).toBe(2);
          expect(iterator.next().value.isIndependent()).toBe(false);
        });

    it('keeps a first keyframe that arrives after the frames that follow it',
        async () => {
          // Each object can come on its own stream, so a large keyframe can
          // complete after the small frames that depend on it.  Dropping it
          // left the index with nothing to start decoding from, and playback
          // never started.
          const stream = makeStream();
          const indexCreated = stream.createSegmentIndex();

          const deliver = (startTime, independent) => {
            const segment = fakeSegment();
            segment.startTime = startTime;
            segment.independent = independent;
            nextSegments = [segment];
            objectCallbacks[0](fakeObject(0));
          };

          deliver(2, /* independent= */ false);
          deliver(3, /* independent= */ false);
          deliver(1, /* independent= */ true);
          await indexCreated;

          const iterator = stream.segmentIndex.getIteratorForTime(3.5);
          expect(iterator.next().value.startTime).toBe(1);
          expect(iterator.next().value.startTime).toBe(2);
          expect(iterator.next().value.startTime).toBe(3);
        });

    it('stops adding segments when the index closes mid-object', () => {
      // Reporting a completed group to ABR can pick a new variant and switch
      // to it synchronously, and StreamingEngine closes the outgoing stream's
      // segment index on its way through. That lands in the middle of this
      // object's segments, so the index has to be re-checked for each one.
      const stream = makeStream();
      stream.createSegmentIndex();
      const callback = objectCallbacks[0];

      playerInterface.onSegmentReceived = () => {
        stream.closeSegmentIndex();
      };

      nextSegments = [fakeSegment(), fakeSegment()];
      // The first object opens a group; the second closes it, which is what
      // reports to ABR.
      callback(fakeObject(0));
      expect(() => callback(fakeObject(1))).not.toThrow();
      expect(stream.segmentIndex).toBeNull();
    });

    it('keeps the next group when an object of a group completes late',
        () => {
          // The objects of consecutive groups arrive on different streams, so
          // the last object of a group can complete after the first object of
          // the next one.  Indexing it used to drop the next group's
          // references, its keyframe included, leaving a gap of a whole GOP.
          const stream = makeStream();
          stream.createSegmentIndex();
          const callback = objectCallbacks[0];

          const deliver = (group, startTime) => {
            const segment = fakeSegment();
            segment.startTime = startTime;
            nextSegments = [segment];
            callback(fakeObject(group));
          };

          deliver(0, 0);
          deliver(0, 1);
          // The first two objects of group 1 beat the last one of group 0.
          deliver(1, 3);
          deliver(1, 4);
          deliver(0, 2);

          const index = stream.segmentIndex;
          goog.asserts.assert(index, 'Segment index should exist!');
          const startTimes = [];
          for (let i = 0; i < index.getNumReferences(); i++) {
            startTimes.push(index.get(i).startTime);
          }
          expect(startTimes).toEqual([0, 1, 2, 3, 4]);
        });

    it('withdraws a subscription that closed before SUBSCRIBE_OK', async () => {
      // Until the SUBSCRIBE_OK lands there is no Track Alias, so there is
      // nothing to unsubscribe with. A track closed in that window used to be
      // left subscribed for the rest of the session, with the publisher
      // sending objects nobody listened to.
      const stream = makeStream();
      stream.createSegmentIndex();
      stream.closeSegmentIndex();

      expect(unsubscribeSpy).not.toHaveBeenCalled();

      pendingSubscribes[0].resolve(BigInt(7));
      await shaka.test.Util.shortDelay();

      expect(unsubscribeSpy).toHaveBeenCalledWith(BigInt(7));
    });

    it('keeps a subscription that is still open when SUBSCRIBE_OK lands',
        async () => {
          const stream = makeStream();
          stream.createSegmentIndex();

          pendingSubscribes[0].resolve(BigInt(7));
          await shaka.test.Util.shortDelay();

          expect(unsubscribeSpy).not.toHaveBeenCalled();

          stream.closeSegmentIndex();
          expect(unsubscribeSpy).toHaveBeenCalledWith(BigInt(7));
        });

    it('fails when the publisher refuses the track', async () => {
      // Nothing else is coming for this stream. Waiting for its first
      // segment used to leave the load buffering forever.
      const stream = makeStream();
      const indexCreated = stream.createSegmentIndex();

      pendingSubscribes[0].reject(new Error(
          'subscribe cmsf/clear:video0 failed: code 16, reason ""'));

      await expectAsync(indexCreated).toBeRejectedWith(
          shaka.test.Util.jasmineError(new shaka.util.Error(
              shaka.util.Error.Severity.CRITICAL,
              shaka.util.Error.Category.MANIFEST,
              shaka.util.Error.Code.MSF_SUBSCRIBE_FAILED,
              'video0',
              'subscribe cmsf/clear:video0 failed: code 16, reason ""')));
    });

    it('does not fail a track closed before it was refused', async () => {
      const onErrorSpy = jasmine.createSpy('onError');
      playerInterface.onError = shaka.test.Util.spyFunc(onErrorSpy);
      const stream = makeStream();
      const indexCreated = stream.createSegmentIndex();
      stream.closeSegmentIndex();

      pendingSubscribes[0].reject(new Error('refused'));
      await shaka.test.Util.shortDelay();

      expect(onErrorSpy).not.toHaveBeenCalled();
      let settled = false;
      const settle = () => {
        settled = true;
      };
      indexCreated.then(settle, settle);
      await shaka.test.Util.shortDelay();
      expect(settled).toBe(false);
    });

    it('reports a refused re-subscription to the player', async () => {
      // A re-subscription after a seek, or the fallback to the live edge when
      // the publisher refuses the seek, has nobody waiting on it, so the
      // player has to be told directly.
      const onErrorSpy = jasmine.createSpy('onError');
      playerInterface.onError = shaka.test.Util.spyFunc(onErrorSpy);
      const stream = makeStream();
      stream.createSegmentIndex();
      pendingSubscribes[0].resolve(BigInt(7));
      nextSegments = [fakeSegment()];
      objectCallbacks[0](fakeObject(0));
      await shaka.test.Util.shortDelay();

      /** @type {?} */
      const p = parser;
      p.resubscribe_(p.activeStreams_.get('/video0'), null);
      pendingSubscribes[1].reject(new Error('refused'));
      await shaka.test.Util.shortDelay();

      expect(onErrorSpy).toHaveBeenCalledWith(
          shaka.test.Util.jasmineError(new shaka.util.Error(
              shaka.util.Error.Severity.CRITICAL,
              shaka.util.Error.Category.MANIFEST,
              shaka.util.Error.Code.MSF_SUBSCRIBE_FAILED,
              'video0',
              'refused')));
    });

    describe('segmenter release', () => {
      it('releases the segmenter when the index closes', () => {
        const stream = makeStream();
        stream.createSegmentIndex();
        const callback = objectCallbacks[0];
        callback(fakeObject(0));

        stream.closeSegmentIndex();
        expect(segmenters.length).toBe(1);
        expect(segmenters[0].releases).toBe(1);

        // An object still in flight from the closed subscription.
        callback(fakeObject(0));
        expect(segmenters[0].pushes).toBe(1);
        expect(segmenters[0].pushedAfterRelease).toBe(false);
      });

      it('releases the old segmenter when the subscription is replaced',
          () => {
            const stream = makeStream();
            stream.createSegmentIndex();
            const oldCallback = objectCallbacks[0];

            /** @type {?} */
            const p = parser;
            p.resubscribe_(p.activeStreams_.get('/video0'), null);

            expect(segmenters.length).toBe(2);
            expect(segmenters[0].releases).toBe(1);
            expect(segmenters[1].releases).toBe(0);

            oldCallback(fakeObject(0));
            objectCallbacks[1](fakeObject(0));
            expect(segmenters[0].pushes).toBe(0);
            expect(segmenters[1].pushes).toBe(1);
          });

      it('releases the segmenter when push() fails', async () => {
        const stream = makeStream();
        const indexCreated = stream.createSegmentIndex();
        const callback = objectCallbacks[0];
        nextPushError = new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.MEDIA,
            shaka.util.Error.Code.TRANSMUXING_FAILED);

        callback(fakeObject(0));
        await expectAsync(indexCreated).toBeRejected();
        expect(segmenters[0].releases).toBe(1);

        callback(fakeObject(1));
        stream.closeSegmentIndex();
        expect(segmenters[0].pushes).toBe(1);
        expect(segmenters[0].releases).toBe(1);
      });

      it('releases the segmenters of open streams when the parser stops',
          async () => {
            const stream = makeStream();
            stream.createSegmentIndex();
            const callback = objectCallbacks[0];

            await parser.stop();
            expect(segmenters[0].releases).toBe(1);

            callback(fakeObject(0));
            // StreamingEngine may still close the index afterwards.
            stream.closeSegmentIndex();
            expect(segmenters[0].pushes).toBe(0);
            expect(segmenters[0].releases).toBe(1);
          });

      it('does not feed a segmenter released by an ABR switch', () => {
        // The bandwidth sample of a completed group can make ABR close the
        // stream synchronously, before the object reaches the segmenter.
        const stream = makeStream();
        stream.createSegmentIndex();
        const callback = objectCallbacks[0];
        playerInterface.onSegmentReceived = () => {
          stream.closeSegmentIndex();
        };

        callback(fakeObject(0));
        callback(fakeObject(1));
        expect(segmenters[0].releases).toBe(1);
        expect(segmenters[0].pushes).toBe(1);
        expect(segmenters[0].pushedAfterRelease).toBe(false);
      });

      it('works with segmenters that do not implement release()', () => {
        segmentersHaveRelease = false;
        const stream = makeStream();
        stream.createSegmentIndex();
        objectCallbacks[0](fakeObject(0));

        /** @type {?} */
        const p = parser;
        expect(() => p.resubscribe_(p.activeStreams_.get('/video0'), null))
            .not.toThrow();
        expect(() => stream.closeSegmentIndex()).not.toThrow();
        expect(segmenters.length).toBe(2);
      });
    });
  });

  describe('segments cut on Group boundaries', () => {
    const PACKAGING = 'fake-group-test';

    /** @type {!Array<!shaka.extern.MsfSegment>} */
    let nextSegments;
    /** @type {?shaka.util.Error} */
    let nextError;
    /** @type {!Array<shaka.extern.MsfObjectCallback>} */
    let objectCallbacks;

    /**
     * @param {number} startTime
     * @param {number} group
     * @return {!shaka.extern.MsfSegment}
     */
    function fakeSegment(startTime, group) {
      return {
        startTime,
        duration: 2,
        data: new Uint8Array([0x01]),
        timestampOffset: 0,
        discontinuitySequence: 0,
        independent: true,
        group: BigInt(group),
      };
    }

    /**
     * @param {number} group
     * @return {!shaka.extern.MsfObject}
     */
    function fakeObject(group) {
      return /** @type {!shaka.extern.MsfObject} */ (/** @type {?} */ ({
        trackAlias: BigInt(7),
        location: {group: BigInt(group), object: BigInt(0), subgroup: null},
        data: new Uint8Array([0x01, 0x02]),
        payloadReadStartMs: 0,
        receiveTimestampMs: 10,
      }));
    }

    /**
     * Creates the video streams of a catalog whose tracks are alternates of
     * each other.
     *
     * @param {!Array<!Object>} overrides One per track.
     * @return {!Array<!shaka.extern.Stream>}
     * @suppress {visibility}
     */
    function makeStreams(overrides) {
      parser.playerInterface_ = playerInterface;
      parser.presentationTimeline_ = new shaka.msf.MSFPresentationTimeline();
      parser.msfTransport_ = /** @type {!shaka.msf.MSFTransport} */ (
        /** @type {?} */ ({
          getCodec: () => null,
          subscribeTrack: (namespace, trackName, callback) => {
            objectCallbacks.push(callback);
            return new Promise(() => {});
          },
          unsubscribeTrack: () => Promise.resolve(),
          supportsAbsoluteStart: () => false,
          release: () => {},
        }));

      for (let i = 0; i < overrides.length; i++) {
        parser.processTrack_(/** @type {msfCatalog.Track} */ (Object.assign({
          name: `video${i}`,
          packaging: PACKAGING,
          codec: 'avc1.4d401f',
          isLive: true,
        }, overrides[i])), new Map(), new Map());
      }
      return parser.videoStreams_;
    }

    /**
     * Delivers an object whose segmenter answers with the given segments.
     *
     * @param {number} callbackIndex
     * @param {!Array<!shaka.extern.MsfSegment>} segments
     */
    function deliver(callbackIndex, segments) {
      nextSegments = segments;
      objectCallbacks[callbackIndex](fakeObject(0));
    }

    /**
     * @param {!shaka.extern.Stream} stream
     * @return {!Array<!shaka.media.SegmentReference>}
     */
    function referencesOf(stream) {
      goog.asserts.assert(stream.segmentIndex, 'stream must have an index');
      return Array.from(stream.segmentIndex);
    }

    beforeEach(() => {
      nextSegments = [];
      nextError = null;
      objectCallbacks = [];

      shaka.msf.PackagingRegistry.registerPackaging(PACKAGING, () => {
        return /** @type {!shaka.extern.MsfPackaging} */ (/** @type {?} */ ({
          describeTrack: () => ({
            basicInfo: /** @type {?} */ ({
              mimeType: 'video/mp2t',
              codecs: 'avc1.4d401f',
            }),
            initSegmentReference: null,
          }),
          createSegmenter: () => ({
            push: () => {
              if (nextError) {
                throw nextError;
              }
              return nextSegments;
            },
          }),
        }));
      });
    });

    afterEach(() => {
      shaka.msf.PackagingRegistry.unregisterPackaging(PACKAGING);
    });

    it('lines up a rendition on another clock with its alternate', () => {
      const [high, low] = makeStreams([{altGroup: 1}, {altGroup: 1}]);
      high.createSegmentIndex();
      deliver(0, [fakeSegment(100, 5), fakeSegment(102, 6)]);

      // The switch lands on the next Group, on a clock 4900 s ahead.
      low.createSegmentIndex();
      deliver(1, [fakeSegment(5004, 7), fakeSegment(5006, 8)]);

      const references = referencesOf(low);
      expect(references.map((r) => r.startTime)).toEqual([104, 106]);
      expect(references.map((r) => r.timestampOffset)).toEqual([-4900, -4900]);
    });

    it('lines up the same Group seen by both renditions', () => {
      const [high, low] = makeStreams([{altGroup: 1}, {altGroup: 1}]);
      high.createSegmentIndex();
      deliver(0, [fakeSegment(100, 5)]);
      low.createSegmentIndex();
      deliver(1, [fakeSegment(5000, 5)]);

      expect(referencesOf(low)[0].startTime).toBe(100);
    });

    it('leaves renditions that share a clock alone', () => {
      const [high, low] = makeStreams([{altGroup: 1}, {altGroup: 1}]);
      high.createSegmentIndex();
      deliver(0, [fakeSegment(100, 5)]);
      low.createSegmentIndex();
      // The previous group's end is only an estimate.
      deliver(1, [fakeSegment(102.04, 6)]);

      expect(referencesOf(low)[0].startTime).toBe(102.04);
      expect(referencesOf(low)[0].timestampOffset).toBe(0);
    });

    it('lines up renditions with different keyframe spacings', () => {
      const [short, long] = makeStreams([
        {altGroup: 1, keyframeSpacing: 15},
        {altGroup: 1, keyframeSpacing: 60},
      ]);
      short.createSegmentIndex();
      // Groups 400 to 403 of the short-GOP track cover Objects 6000 to 6059.
      deliver(0, [
        fakeSegment(100, 400),
        fakeSegment(102, 401),
        fakeSegment(104, 402),
        fakeSegment(106, 403),
      ]);

      // Group 100 of the long-GOP track starts at Object 6000 too, on a
      // clock 4900 s ahead.
      long.createSegmentIndex();
      deliver(1, [fakeSegment(5000, 100)]);

      const references = referencesOf(long);
      expect(references[0].startTime).toBe(100);
      expect(references[0].timestampOffset).toBe(-4900);
    });

    it('lines up a Group that starts inside an alternate Group', () => {
      const [long, short] = makeStreams([
        {altGroup: 1, keyframeSpacing: 60},
        {altGroup: 1, keyframeSpacing: 15},
      ]);
      long.createSegmentIndex();
      // Objects 6000 to 6059, over 8 seconds.
      deliver(0, [Object.assign(fakeSegment(100, 100), {duration: 8})]);

      // Group 402 starts at Object 6030, half way into it.
      short.createSegmentIndex();
      deliver(1, [fakeSegment(5004, 402)]);

      expect(referencesOf(short)[0].startTime).toBe(104);
    });

    it('does not take Group numbers of different spacings as alike', () => {
      const [short, long] = makeStreams([
        {altGroup: 1, keyframeSpacing: 15},
        {altGroup: 1, keyframeSpacing: 60},
      ]);
      short.createSegmentIndex();
      // Group 5 of the short-GOP track starts at Object 75.
      deliver(0, [fakeSegment(100, 5)]);

      // Group 5 of the long-GOP track starts at Object 300, which nothing
      // has placed yet.
      long.createSegmentIndex();
      deliver(1, [fakeSegment(5000, 5)]);

      expect(referencesOf(long)[0].startTime).toBe(5000);
    });

    it('does not line up tracks outside an alternate group', () => {
      const [first, second] = makeStreams([{}, {}]);
      first.createSegmentIndex();
      deliver(0, [fakeSegment(100, 5)]);
      second.createSegmentIndex();
      deliver(1, [fakeSegment(5002, 6)]);

      expect(referencesOf(second)[0].startTime).toBe(5002);
    });

    it('fails the stream when its segmenter fails', async () => {
      const [stream] = makeStreams([{}]);
      const indexCreated = stream.createSegmentIndex();
      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.CONTENT_UNSUPPORTED_BY_BROWSER);

      nextError = error;
      deliver(0, []);

      await expectAsync(indexCreated).toBeRejectedWith(
          shaka.test.Util.jasmineError(error));
    });

    it('reports a failure after the first segment to the player', () => {
      const onErrorSpy = jasmine.createSpy('onError');
      playerInterface.onError = shaka.test.Util.spyFunc(onErrorSpy);
      const [stream] = makeStreams([{}]);
      stream.createSegmentIndex();
      deliver(0, [fakeSegment(100, 5)]);

      nextError = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.CONTENT_UNSUPPORTED_BY_BROWSER);
      deliver(0, []);
      deliver(0, []);

      // Only once: everything after the failure is dropped.
      expect(onErrorSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe('media timeline', () => {
    const PACKAGING = 'fake-timeline-test';

    /** @type {!Array<!shaka.extern.MsfSegment>} */
    let nextSegments;
    /**
     * @type {!Array<{
     *   trackName: string,
     *   startLocation: ?Object,
     *   joinCurrentGroup: boolean,
     *   callback: shaka.extern.MsfObjectCallback,
     * }>}
     */
    let subscribes;
    /** @type {!jasmine.Spy} */
    let unsubscribeSpy;
    /** @type {boolean} */
    let refuseAbsoluteStart;
    /** @type {?shaka.extern.MsfCodec} */
    let codec;
    /** @type {?Uint8Array} */
    let describedInitData;

    beforeEach(() => {
      describedInitData = null;
      nextSegments = [];
      subscribes = [];
      refuseAbsoluteStart = false;
      codec = null;
      unsubscribeSpy = jasmine.createSpy('unsubscribeTrack')
          .and.returnValue(Promise.resolve());

      shaka.msf.PackagingRegistry.registerPackaging(PACKAGING, () => {
        return /** @type {!shaka.extern.MsfPackaging} */ (/** @type {?} */ ({
          describeTrack: (track, initData) => {
            describedInitData = initData;
            return {
              basicInfo: /** @type {?} */ ({
                mimeType: 'video/mp4',
                codecs: 'avc1.4d401f',
              }),
              initSegmentReference: null,
            };
          },
          createSegmenter: () => ({push: () => nextSegments}),
        }));
      });
    });

    afterEach(() => {
      shaka.msf.PackagingRegistry.unregisterPackaging(PACKAGING);
    });

    /**
     * @suppress {visibility}
     */
    function givenAStartedParser() {
      parser.playerInterface_ = playerInterface;
      parser.presentationTimeline_ = new shaka.msf.MSFPresentationTimeline();
      parser.msfTransport_ = /** @type {!shaka.msf.MSFTransport} */ (
        /** @type {?} */ ({
          getCodec: () => codec,
          subscribeTrack: (namespace, trackName, callback, startLocation,
              joinCurrentGroup) => {
            subscribes.push({
              trackName,
              startLocation: startLocation || null,
              joinCurrentGroup: !!joinCurrentGroup,
              callback,
            });
            if (startLocation && refuseAbsoluteStart) {
              // What a publisher answers when the Group asked for is older
              // than anything it still holds.
              return Promise.reject(new Error('INVALID_RANGE'));
            }
            return Promise.resolve(BigInt(subscribes.length));
          },
          unsubscribeTrack: shaka.test.Util.spyFunc(unsubscribeSpy),
          release: () => {},
        }));
    }

    /**
     * @param {!Array<msfCatalog.Track>} tracks
     * @return {!Promise}
     * @suppress {visibility}
     */
    function processCatalog(tracks) {
      return parser.processCatalog_(/** @type {msfCatalog.Catalog} */ ({
        version: 1,
        tracks,
      }));
    }

    /**
     * @param {!Object=} extra
     * @return {msfCatalog.Track}
     */
    function videoTrack(extra) {
      return /** @type {msfCatalog.Track} */ (Object.assign({
        name: 'video0',
        packaging: PACKAGING,
        codec: 'avc3.4d401f',
        role: 'video',
        framerate: 25,
        width: 1280,
        height: 720,
        isLive: true,
      }, extra || {}));
    }

    /**
     * @return {msfCatalog.Track}
     */
    function timelineTrack() {
      return /** @type {msfCatalog.Track} */ ({
        name: 'history',
        packaging: 'mediatimeline',
        mimeType: 'application/json',
        depends: ['video0'],
      });
    }

    /**
     * @param {string} trackName
     * @return {?{startLocation: ?Object,
     *            joinCurrentGroup: boolean,
     *            callback: shaka.extern.MsfObjectCallback}}
     */
    function lastSubscribeTo(trackName) {
      const matching = subscribes.filter((s) => s.trackName == trackName);
      return matching.length ? matching[matching.length - 1] : null;
    }

    /**
     * @param {*} document
     * @param {number=} object
     * @param {?Uint8Array=} extensions
     * @return {!shaka.extern.MsfObject}
     */
    function timelineObject(document, object = 0, extensions = null) {
      const data = ArrayBuffer.isView(document) ?
          /** @type {!Uint8Array} */ (document) :
          shaka.util.BufferUtils.toUint8(
              shaka.util.StringUtils.toUTF8(JSON.stringify(document)));
      return /** @type {!shaka.extern.MsfObject} */ (/** @type {?} */ ({
        trackAlias: BigInt(1),
        location: {group: BigInt(0), object: BigInt(object), subgroup: null},
        data,
        extensions,
        payloadReadStartMs: 0,
        receiveTimestampMs: 1,
      }));
    }

    /**
     * @param {number} group
     * @return {!shaka.extern.MsfObject}
     */
    function mediaObject(group) {
      return /** @type {!shaka.extern.MsfObject} */ (/** @type {?} */ ({
        trackAlias: BigInt(2),
        location: {group: BigInt(group), object: BigInt(0), subgroup: null},
        data: new Uint8Array([0x01, 0x02]),
        payloadReadStartMs: 0,
        receiveTimestampMs: 10,
      }));
    }

    /**
     * @param {number} startTime
     * @return {!shaka.extern.MsfSegment}
     */
    function fakeSegment(startTime) {
      return {
        startTime,
        duration: 2,
        data: new Uint8Array([0x01]),
        timestampOffset: 0,
        discontinuitySequence: 0,
        independent: true,
      };
    }

    /**
     * @return {!shaka.extern.Stream}
     * @suppress {visibility}
     */
    function videoStream() {
      expect(parser.videoStreams_.length).toBe(1);
      return parser.videoStreams_[0];
    }

    /**
     * @param {string} trackName
     * @return {shaka.msf.MediaTimeline}
     * @suppress {visibility}
     */
    function timelineOf(trackName) {
      return parser.mediaTimelines_.get(trackName) || null;
    }

    /**
     * @return {!shaka.media.PresentationTimeline}
     * @suppress {visibility}
     */
    function presentationTimeline() {
      const timeline = parser.presentationTimeline_;
      goog.asserts.assert(timeline, 'The parser should have a timeline!');
      return timeline;
    }

    /**
     * Plays out a stretch of the presentation: subscribes the stream and
     * feeds it one segment per group, so the index and the live edge are
     * where a player joined at the live edge would have them.
     *
     * @param {!shaka.extern.Stream} stream
     * @param {!Array<number>} startTimes
     * @param {number=} secondsPerGroup How the Groups the segments arrive in
     *   are numbered: one every this many seconds of media from 0.
     */
    function deliverSegments(stream, startTimes, secondsPerGroup = 2) {
      const subscription = lastSubscribeTo('video0');
      expect(subscription).not.toBeNull();
      for (const startTime of startTimes) {
        nextSegments = [fakeSegment(startTime)];
        subscription.callback(
            mediaObject(Math.floor(startTime / secondsPerGroup)));
      }
      nextSegments = [];
    }

    it('joins the current group of a track it starts at the live edge',
        async () => {
          // Media can only start decoding at the start of a Group, and a
          // timeline track restates itself in full there.
          givenAStartedParser();
          await processCatalog([videoTrack(), timelineTrack()]);
          videoStream().createSegmentIndex();
          await shaka.test.Util.shortDelay();

          expect(lastSubscribeTo('video0').joinCurrentGroup).toBe(true);
          expect(lastSubscribeTo('history').joinCurrentGroup).toBe(true);
        });

    it('feeds the tracks a timeline track declares it describes',
        async () => {
          givenAStartedParser();
          await processCatalog([videoTrack(), timelineTrack()]);

          const subscription = lastSubscribeTo('history');
          expect(subscription).not.toBeNull();
          subscription.callback(timelineObject([
            [0, [0, 0], 0],
            [2002, [1, 0], 0],
            [4004, [2, 0], 0],
          ]));

          const timeline = timelineOf('video0');
          expect(timeline).not.toBeNull();
          expect(timeline.getStartTime()).toBe(0);
          expect(timeline.locationForTime(3)).toEqual(
              {group: BigInt(1), object: BigInt(0), subgroup: null});
        });

    describe('initDataList', () => {
      /**
       * @param {string} type
       * @param {string} data
       * @return {!Promise}
       * @suppress {visibility}
       */
      function processWithInitData(type, data) {
        return parser.processCatalog_(/** @type {msfCatalog.Catalog} */ ({
          version: 'draft-02',
          tracks: [videoTrack({initRef: 'init0'})],
          initDataList: [{id: 'init0', type, data}],
        }));
      }

      it('decodes inline init data', async () => {
        givenAStartedParser();
        await processWithInitData('inline', btoa('\x01\x02\x03'));
        expect(describedInitData).toEqual(new Uint8Array([1, 2, 3]));
      });

      it('does not decode the type of a property as init data', async () => {
        // draft-02: the init data is in the Video Config Track Property, and
        // "0x0D" names it.
        givenAStartedParser();
        await processWithInitData('track-property', '0x0D');
        expect(describedInitData).toEqual(new Uint8Array([]));
        await processWithInitData('object-property', '0x0D');
        expect(describedInitData).toEqual(new Uint8Array([]));
      });
    });

    it('feeds every track of a renderGroup its depends names', async () => {
      // draft-02 lets a depends entry be a Number, naming a renderGroup.
      givenAStartedParser();
      const timeline = timelineTrack();
      timeline.depends = [1];
      await processCatalog([
        videoTrack({renderGroup: 1}),
        videoTrack({name: 'video1', renderGroup: 1}),
        videoTrack({name: 'video2', renderGroup: 2}),
        timeline,
      ]);

      lastSubscribeTo('history').callback(timelineObject([
        [0, [0, 0], 0],
        [2002, [1, 0], 0],
      ]));

      expect(timelineOf('video0')).not.toBeNull();
      expect(timelineOf('video1')).not.toBeNull();
      expect(timelineOf('video1').getEndTime()).toBe(2.002);
      expect(timelineOf('video2')).toBeNull();
      expect(timelineOf('1')).toBeNull();
    });

    it('treats the first object of a group as the whole timeline',
        async () => {
          givenAStartedParser();
          await processCatalog([videoTrack(), timelineTrack()]);
          const subscription = lastSubscribeTo('history');

          subscription.callback(timelineObject(
              [[0, [0, 0], 0], [2002, [1, 0], 0]], /* object= */ 0));
          subscription.callback(timelineObject(
              [[4004, [2, 0], 0]], /* object= */ 1));

          let timeline = timelineOf('video0');
          expect(timeline.getStartTime()).toBe(0);
          expect(timeline.getEndTime()).toBe(4.004);

          // A new group: everything still accessible arrives again, and what
          // is missing from it has aged out.
          subscription.callback(timelineObject(
              [[2002, [1, 0], 0], [4004, [2, 0], 0]], /* object= */ 0));

          timeline = timelineOf('video0');
          expect(timeline.getStartTime()).toBe(2.002);
        });

    describe('compression', () => {
      beforeEach(() => {
        codec = new shaka.msf.draft18.Codec();
      });

      filterDescribe('with GZIP', isDecompressionStreamSupported, () => {
        it('keeps the order of a compressed Object and the ones after it',
            async () => {
              // The complete timeline is compressed and the update after it
              // is not, so the update is ready first. Applied first, the
              // complete timeline would then replace it.
              givenAStartedParser();
              await processCatalog([videoTrack(), timelineTrack()]);
              const subscription = lastSubscribeTo('history');
              const addObject =
                  spyOn(timelineOf('video0'), 'addObject').and.callThrough();

              subscription.callback(timelineObject(
                  GZIPPED_TIMELINE, /* object= */ 0, compressionProperty(1)));
              subscription.callback(timelineObject(
                  [[4004, [2, 0], 0]], /* object= */ 1));
              await waitFor(() => addObject.calls.count() == 2);

              const timeline = timelineOf('video0');
              expect(timeline.getStartTime()).toBe(0);
              expect(timeline.getEndTime()).toBe(4.004);
            });
      });

      it('unsubscribes from a track compressed in a way it cannot undo',
          async () => {
            givenAStartedParser();
            await processCatalog([videoTrack(), timelineTrack()]);
            const subscription = lastSubscribeTo('history');

            subscription.callback(timelineObject(
                [[0, [0, 0], 0]], /* object= */ 0, compressionProperty(2)));

            expect(unsubscribeSpy).toHaveBeenCalled();
            expect(timelineOf('video0').getStartTime()).toBeNull();
          });
    });

    it('reads a template off the media track itself', async () => {
      givenAStartedParser();
      await processCatalog(
          [videoTrack({template: [0, 2002, [0, 0], [1, 0], 0, 0]})]);

      const timeline = timelineOf('video0');
      expect(timeline).not.toBeNull();
      expect(timeline.locationForTime(4.1)).toEqual(
          {group: BigInt(2), object: BigInt(0), subgroup: null});
    });

    it('does not let a timeline track decide the presentation is VOD',
        async () => {
          // A publisher is not required to mark a metadata track live, and
          // the track carries no media, so it has no business saying whether
          // new media is coming.
          givenAStartedParser();
          await processCatalog(
              [videoTrack(), Object.assign(timelineTrack(), {isLive: false})]);

          expect(presentationTimeline().isDynamic()).toBe(true);
        });

    it('ignores a timeline track that declares no dependencies',
        async () => {
          givenAStartedParser();
          const track = timelineTrack();
          delete track['depends'];
          await processCatalog([videoTrack(), track]);

          expect(lastSubscribeTo('history')).toBeNull();
          expect(timelineOf('video0')).toBeNull();
        });

    it('widens the seek range to what the timeline covers', async () => {
      givenAStartedParser();
      await processCatalog([videoTrack(), timelineTrack()]);

      const stream = videoStream();
      stream.createSegmentIndex();
      deliverSegments(stream, [100, 102]);

      // Without a timeline the window is the floor around the live edge.
      expect(presentationTimeline().getSegmentAvailabilityStart())
          .toBeGreaterThan(90);

      lastSubscribeTo('history').callback(timelineObject([
        [40000, [20, 0], 0],
        [100000, [50, 0], 0],
        [102000, [51, 0], 0],
      ]));

      expect(presentationTimeline().getSegmentAvailabilityStart()).toBe(40);
      expect(presentationTimeline().getSegmentAvailabilityEnd()).toBe(104);
      // And the seek range with it, though nothing before 100 has arrived:
      // the timeline says where to subscribe to get it.
      expect(presentationTimeline().getSeekRangeStart()).toBe(40);
    });

    it('limits the seek range to the accessible window', async () => {
      givenAStartedParser();
      await processCatalog(
          [videoTrack({accessibleWindowTime: 30000}), timelineTrack()]);
      const stream = videoStream();
      stream.createSegmentIndex();
      deliverSegments(stream, [100, 102]);

      lastSubscribeTo('history').callback(timelineObject([
        [40000, [20, 0], 0],
        [100000, [50, 0], 0],
        [102000, [51, 0], 0],
      ]));

      // The timeline describes from 40, but only the last 30 s are
      // accessible.
      expect(presentationTimeline().getSegmentAvailabilityEnd()).toBe(104);
      expect(presentationTimeline().getSegmentAvailabilityStart()).toBe(74);
      expect(presentationTimeline().getSeekRangeStart()).toBe(74);
    });

    it('keeps the timeline start when it is inside the accessible window',
        async () => {
          givenAStartedParser();
          await processCatalog(
              [videoTrack({accessibleWindowTime: 600000}), timelineTrack()]);
          const stream = videoStream();
          stream.createSegmentIndex();
          deliverSegments(stream, [100, 102]);

          lastSubscribeTo('history').callback(timelineObject([
            [40000, [20, 0], 0],
            [100000, [50, 0], 0],
            [102000, [51, 0], 0],
          ]));

          expect(presentationTimeline().getSegmentAvailabilityStart())
              .toBe(40);
        });

    it('does not offer a DVR window from accessibleWindowTime alone',
        async () => {
          // Without a media timeline nothing says where to subscribe from.
          givenAStartedParser();
          await processCatalog([videoTrack({accessibleWindowTime: 600000})]);
          const stream = videoStream();
          stream.createSegmentIndex();
          deliverSegments(stream, [100, 102]);

          expect(presentationTimeline().getSegmentAvailabilityStart())
              .toBeGreaterThan(90);
        });

    describe('SCTE-35 event timeline', () => {
      const Fixtures = shaka.test.Scte35;

      /** @type {!jasmine.Spy} */
      let onScte35EventSpy;

      beforeEach(() => {
        onScte35EventSpy = jasmine.createSpy('onScte35Event');
        playerInterface.onScte35Event =
            shaka.test.Util.spyFunc(onScte35EventSpy);
      });

      /**
       * @param {!Object=} extra
       * @return {msfCatalog.Track}
       */
      function scte35Track(extra) {
        return /** @type {msfCatalog.Track} */ (Object.assign({
          name: 'scte35',
          packaging: 'eventtimeline',
          eventType: 'urn:scte:scte35:2022:bin',
          isLive: true,
        }, extra || {}));
      }

      /**
       * @param {string} index
       * @param {*} value
       * @param {string=} payload
       * @return {!Object}
       */
      function record(index, value, payload = Fixtures.base64()) {
        return {[index]: value, data: {'scte35_payload': payload}};
      }

      /**
       * @param {!Array<!Object>|!Uint8Array} records
       * @param {number=} object
       * @param {Uint8Array=} extensions
       */
      function deliverScte35(records, object = 0, extensions = null) {
        const subscription = lastSubscribeTo('scte35');
        expect(subscription).not.toBeNull();
        subscription.callback(timelineObject(records, object, extensions));
      }

      /** @return {!Array<number>} */
      function reportedStartTimes() {
        return onScte35EventSpy.calls.allArgs().map(
            (args) => args[0].startTime);
      }

      it('reports a record indexed by media time', async () => {
        givenAStartedParser();
        await processCatalog([videoTrack(), scte35Track()]);

        deliverScte35([record('m', 480500)]);

        expect(onScte35EventSpy).toHaveBeenCalledTimes(1);
        const event = onScte35EventSpy.calls.argsFor(0)[0];
        expect(event).toEqual(jasmine.objectContaining({
          schemeIdUri: 'urn:scte:scte35:2022:bin',
          startTime: 480.5,
          endTime: 480.5,
          source: 'msf',
          kind: '',
          node: null,
        }));
        expect(event.data).toEqual(Fixtures.section());
      });

      it('reads XML payloads', async () => {
        givenAStartedParser();
        await processCatalog([videoTrack(),
          scte35Track({eventType: 'urn:scte:scte35:2022:xml'})]);

        deliverScte35([record('m', 92000,
            '<SpliceInfoSection><TimeSignal><SpliceTime ptsTime="8280000"/>' +
            '</TimeSignal></SpliceInfoSection>')]);

        expect(onScte35EventSpy).toHaveBeenCalledTimes(1);
        const event = onScte35EventSpy.calls.argsFor(0)[0];
        expect(event.data).toBeNull();
        expect(event.node.tagName).toBe('SpliceInfoSection');
      });

      it('reports each record once, however often it is repeated',
          async () => {
            givenAStartedParser();
            await processCatalog([videoTrack(), scte35Track()]);

            deliverScte35([record('m', 1000)], /* object= */ 0);
            // An incremental update, then the complete document of the next
            // Group, which repeats everything still accessible.
            deliverScte35([record('m', 3000)], /* object= */ 1);
            deliverScte35([record('m', 1000), record('m', 3000)],
                /* object= */ 0);

            expect(reportedStartTimes()).toEqual([1, 3]);
          });

      it('places a Location with the media timeline its depends names',
          async () => {
            givenAStartedParser();
            // As in the MSF catalog example, the event timeline depends on
            // the timeline track, not on the media track.
            await processCatalog([videoTrack(), timelineTrack(),
              scte35Track({depends: ['history']})]);
            lastSubscribeTo('history').callback(
                timelineObject([[0, [0, 0], 0], [2002, [1, 0], 0]]));

            // An Object inside Group 1 is placed at the start of the Group.
            deliverScte35([record('l', [1, 3])]);

            expect(reportedStartTimes()).toEqual([2.002]);
          });

      it('holds a record until the media timeline can place it',
          async () => {
            givenAStartedParser();
            await processCatalog([videoTrack(), timelineTrack(),
              scte35Track({depends: ['history']})]);

            deliverScte35([record('l', [1, 0])]);
            expect(onScte35EventSpy).not.toHaveBeenCalled();

            lastSubscribeTo('history').callback(
                timelineObject([[0, [0, 0], 0], [2002, [1, 0], 0]]));
            expect(reportedStartTimes()).toEqual([2.002]);

            // The next complete document repeats it; it is not reported again.
            lastSubscribeTo('history').callback(timelineObject(
                [[0, [0, 0], 0], [2002, [1, 0], 0], [4004, [2, 0], 0]]));
            deliverScte35([record('l', [1, 0])]);
            expect(onScte35EventSpy).toHaveBeenCalledTimes(1);
          });

      it('places a wallclock time with the media timeline', async () => {
        givenAStartedParser();
        await processCatalog([videoTrack(), timelineTrack(),
          scte35Track({depends: ['history']})]);
        lastSubscribeTo('history').callback(timelineObject([
          [0, [0, 0], 1759924158381],
          [2002, [1, 0], 1759924160383],
        ]));

        deliverScte35([record('t', 1759924160883)]);

        expect(reportedStartTimes().length).toBe(1);
        expect(reportedStartTimes()[0]).toBeCloseTo(2.502, 6);
      });

      it('places a Location with the template of the track it depends on',
          async () => {
            givenAStartedParser();
            await processCatalog([
              videoTrack({template: [0, 2002, [0, 0], [1, 0], 0, 0]}),
              scte35Track({depends: ['video0']}),
            ]);

            deliverScte35([record('l', [3, 0])]);

            expect(reportedStartTimes()).toEqual([6.006]);
          });

      it('falls back to any media timeline without depends', async () => {
        givenAStartedParser();
        await processCatalog([
          videoTrack({template: [0, 2002, [0, 0], [1, 0], 0, 0]}),
          scte35Track(),
        ]);

        deliverScte35([record('l', [2, 0])]);

        expect(reportedStartTimes()).toEqual([4.004]);
      });

      it('discards a record without a decodable payload', async () => {
        givenAStartedParser();
        await processCatalog([videoTrack(), scte35Track()]);

        deliverScte35([
          {m: 1000, data: {}},
          {m: 2000, data: 'not an object'},
          record('m', 3000, 'not base64!'),
          record('m', 5000),
        ]);

        expect(reportedStartTimes()).toEqual([5]);
      });

      it('ignores event timelines of other types', async () => {
        givenAStartedParser();
        await processCatalog([videoTrack(),
          scte35Track({eventType: 'com.example.iab.vast'})]);

        expect(lastSubscribeTo('scte35')).toBeNull();
      });

      it('does not let an event timeline track decide the presentation is VOD',
          async () => {
            givenAStartedParser();
            await processCatalog([videoTrack(),
              scte35Track({isLive: false, trackDuration: 10})]);

            expect(presentationTimeline().isDynamic()).toBe(true);
            expect(presentationTimeline().getDuration()).toBe(Infinity);
          });

      it('unsubscribes from a track compressed in a way it cannot undo',
          async () => {
            codec = new shaka.msf.draft18.Codec();
            givenAStartedParser();
            await processCatalog([videoTrack(), scte35Track()]);

            deliverScte35([record('m', 1000)], /* object= */ 0,
                compressionProperty(2));

            expect(unsubscribeSpy).toHaveBeenCalled();
            expect(onScte35EventSpy).not.toHaveBeenCalled();
          });
    });

    describe('ad creative signaling event timeline', () => {
      const EVENT_TYPE = 'urn:svta:advertising-wg:ad-creative-signaling';

      /** @type {!jasmine.Spy} */
      let onRegionSpy;

      beforeEach(() => {
        onRegionSpy = jasmine.createSpy('onTimelineRegionAdded');
        playerInterface.onTimelineRegionAdded =
            shaka.test.Util.spyFunc(onRegionSpy);
      });

      /**
       * @param {!Object=} extra
       * @return {msfCatalog.Track}
       */
      function adCreativeTrack(extra) {
        return /** @type {msfCatalog.Track} */ (Object.assign({
          name: 'ad-creative',
          packaging: 'eventtimeline',
          eventType: EVENT_TYPE,
          isLive: true,
        }, extra || {}));
      }

      /**
       * A two-slot pod, as in the draft's worked example.
       *
       * @param {number=} duration
       * @return {!Object}
       */
      function podEnvelope(duration = 45.045) {
        return {
          version: 2,
          type: 'pod',
          payload: [{
            start: 0,
            duration,
            slots: [
              {type: 'linear', start: 0, duration: 30.03,
                identifiers: [{scheme: 'urn:smpte:ul', value: 'ad1'}],
                tracking: [{type: 'impression',
                  urls: ['https://example.com/imp?a=1&b=2']}]},
              {type: 'linear', start: 30.03, duration: duration - 30.03,
                identifiers: [{scheme: 'urn:smpte:ul', value: 'ad2'}]},
            ],
          }],
        };
      }

      /**
       * @param {!Array<!Object>} records
       * @param {number=} object
       */
      function deliver(records, object = 0) {
        const subscription = lastSubscribeTo('ad-creative');
        expect(subscription).not.toBeNull();
        subscription.callback(timelineObject(records, object));
      }

      /** @return {!Array<shaka.extern.TimelineRegionInfo>} */
      function regions() {
        return onRegionSpy.calls.allArgs().map((args) => args[0]);
      }

      it('reports a pod as a region spanning it', async () => {
        givenAStartedParser();
        await processCatalog([videoTrack(), adCreativeTrack()]);

        deliver([{m: 480500, data: podEnvelope(), sig: 'ignored'}]);

        expect(regions()).toEqual([jasmine.objectContaining({
          schemeIdUri: EVENT_TYPE,
          startTime: 480.5,
          endTime: 480.5 + 45.045,
          id: 'msf_m_480500',
        })]);
      });

      it('carries the envelope as the DASH ad creative signaling parser ' +
          'reads it', async () => {
        givenAStartedParser();
        await processCatalog([videoTrack(), adCreativeTrack()]);

        deliver([{m: 480500, data: podEnvelope()}]);

        const result =
            shaka.ads.SvtaInterstitialParser.parseRegion(regions()[0]);
        expect(result.interstitials.length).toBe(2);
        const [first, second] = result.interstitials;
        expect(first).toEqual(jasmine.objectContaining({
          startTime: 480.5,
          endTime: 480.5 + 30.03,
          playbackMode: 'embedded',
          podPosition: 1,
          podSize: 2,
        }));
        // An ampersand in the JSON survives the trip through the Event text.
        expect(first.adCreativeSignaling.tracking[0].urls).toEqual(
            ['https://example.com/imp?a=1&b=2']);
        expect(second.startTime).toBeCloseTo(480.5 + 30.03, 6);
        expect(second.endTime).toBeCloseTo(480.5 + 45.045, 6);
      });

      it('carries a concurrent presentation', async () => {
        givenAStartedParser();
        await processCatalog([videoTrack(), adCreativeTrack()]);

        const data = {
          version: 2,
          type: 'pod',
          features: {concurrentPresentation: true},
          payload: [{
            id: 'break-1',
            duration: 12,
            slots: [{
              id: 'overlay',
              start: 0,
              duration: 12,
              identifiers: [{
                scheme: 'urn:smpte:ul',
                value: 'ad1',
              }],
              layoutOptions: [{
                type: 'lowerThirdOverlay',
                layout: {
                  assets: [{
                    type: 'image/png',
                    uri: 'https://example.com/banner.png',
                    viewport: '70 0 0 0',
                    fit: 'scaleDown',
                  }],
                },
              }],
            }],
          }],
        };
        deliver([{
          m: 60000,
          data,
        }]);

        const result =
            shaka.ads.SvtaInterstitialParser.parseRegion(regions()[0]);
        expect(result.interstitials).toEqual([jasmine.objectContaining({
          id: 'svta_pod_break-1_slot_overlay',
          groupId: 'svta_pod_break-1',
          startTime: 60,
          endTime: 72,
          playoutLimit: 12,
          uri: null,
        })]);
        expect(shaka.ads.Utils.isLinear(result.interstitials[0])).toBe(false);
      });

      it('names a pod by its index, whatever it carries', async () => {
        givenAStartedParser();
        await processCatalog([videoTrack(), adCreativeTrack()]);

        deliver([{m: 1000, data: podEnvelope()}], /* object= */ 0);
        // The publisher repeats it in the next Group, and then sends a
        // different record at the same index.
        deliver([{m: 1000, data: podEnvelope()}], /* object= */ 0);
        deliver([{m: 1000, data: podEnvelope(60)}], /* object= */ 1);

        expect(regions().map((region) => region.id)).toEqual(
            ['msf_m_1000', 'msf_m_1000']);
      });

      it('places a Location with the media timeline its depends names',
          async () => {
            givenAStartedParser();
            await processCatalog([videoTrack(), timelineTrack(),
              adCreativeTrack({depends: ['history']})]);
            lastSubscribeTo('history').callback(
                timelineObject([[0, [0, 0], 0], [2002, [1, 0], 0]]));

            deliver([{l: [1, 0], data: podEnvelope(15)}]);

            expect(regions()).toEqual([jasmine.objectContaining({
              startTime: 2.002,
              endTime: 2.002 + 15,
              id: 'msf_l_1,0',
            })]);
          });

      it('ends a region without timed payload where it starts', async () => {
        givenAStartedParser();
        await processCatalog([videoTrack(), adCreativeTrack()]);

        deliver([{m: 2000, data: {version: 2, type: 'trackingEvent',
          payload: [{type: 'impression', urls: ['https://example.com/']}]}}]);

        expect(regions()).toEqual([jasmine.objectContaining({
          startTime: 2, endTime: 2})]);
      });

      it('discards a record without an envelope', async () => {
        givenAStartedParser();
        await processCatalog([videoTrack(), adCreativeTrack()]);

        deliver([
          {m: 1000, data: 'not an object'},
          {m: 2000, data: [podEnvelope()]},
          {m: 3000, data: podEnvelope()},
        ]);

        expect(regions().map((region) => region.startTime)).toEqual([3]);
      });

      describe('through the ad manager', () => {
        /** @type {!shaka.Player} */
        let player;
        /** @type {!shaka.test.FakeVideo} */
        let video;
        /** @type {!shaka.test.FakeNetworkingEngine} */
        let adNetworking;
        /** @type {!shaka.extern.IAdManager} */
        let adManager;
        /** @type {!Array<!shaka.extern.IAd>} */
        let startedAds;

        beforeEach(() => {
          video = new shaka.test.FakeVideo();
          Object.assign(video, {style: document.createElement('video').style});
          video.readyState = 4;
          video.duration = Infinity;
          player = new shaka.Player(null, null, (instance) => {
            adNetworking = new shaka.test.FakeNetworkingEngine();
            adNetworking.setDefaultValue(new ArrayBuffer(0));
            instance.createNetworkingEngine = () => adNetworking;
          });
          spyOn(player, 'getMediaElement').and.returnValue(video);
          spyOn(player, 'isRemotePlayback').and.returnValue(false);
          spyOn(deviceDetected, 'getDeviceType')
              .and.returnValue(shaka.device.IDevice.DeviceType.TV);

          const manager = player.getAdManager();
          goog.asserts.assert(manager, 'The ads build has an ad manager');
          adManager = manager;
          const adsConfig = shaka.util.PlayerConfiguration.createDefault().ads;
          adsConfig.customPlayheadTracker = false;
          adsConfig.maxConcurrentMediaElements = 1;
          adsConfig.allowStartInMiddleOfInterstitial = false;
          adManager.configure(adsConfig);
          startedAds = [];
          adManager.addEventListener(shaka.ads.Utils.AD_STARTED, (event) => {
            startedAds.push(event['ad']);
          });

          // What the player does with each region the parser reports.
          onRegionSpy.and.callFake((region) => {
            adManager.onDASHMetadata(region);
          });
        });

        afterEach(async () => {
          try {
            adManager.release();
          } finally {
            jasmine.clock().uninstall();
          }
          await player.destroy();
        });

        /** @param {number} position */
        function advance(position) {
          video.currentTime = position;
          jasmine.clock().tick(25);
        }

        /** @return {!Array<string>} */
        function requested() {
          return adNetworking.request.calls.allArgs()
              .map((args) => args[1].uris[0]);
        }

        /** Lets the ad manager schedule what it was handed. */
        async function settle() {
          for (let i = 0; i < 20; i++) {
            // eslint-disable-next-line no-await-in-loop
            await Promise.resolve();
          }
        }

        /** @return {!Object} */
        function trackedPod() {
          return {
            version: 2,
            type: 'pod',
            payload: [{
              start: 0,
              duration: 20,
              tracking: [
                {type: 'podStart', urls: ['pod-start']},
                {type: 'podEnd', urls: ['pod-end']},
              ],
              slots: [
                {type: 'linear', start: 0, duration: 10,
                  identifiers: [{scheme: 'test', value: 'first'}],
                  tracking: [
                    {type: 'impression', urls: ['first-impression?a=1&b=2']},
                    {type: 'complete', urls: ['first-complete']},
                  ]},
                {type: 'linear', start: 10, duration: 10,
                  identifiers: [{scheme: 'test', value: 'second'}],
                  tracking: [
                    {type: 'impression', urls: ['second-impression']},
                    {type: 'complete', urls: ['second-complete']},
                  ]},
              ],
            }],
          };
        }

        it('plays a pod as embedded ads and sends its beacons', async () => {
          givenAStartedParser();
          await processCatalog([videoTrack(), adCreativeTrack()]);
          jasmine.clock().install();

          deliver([{m: 100000, data: trackedPod()}]);
          await settle();
          for (let position = 100; position <= 120; position += 5) {
            advance(position);
          }

          expect(requested()).toEqual([
            'pod-start', 'first-impression?a=1&b=2', 'first-complete',
            'second-impression', 'second-complete', 'pod-end',
          ]);
          expect(startedAds.map((ad) => ad.getPositionInSequence()))
              .toEqual([1, 2]);
          expect(startedAds[0].getSequenceLength()).toBe(2);
          expect(startedAds[0].isClientRendering()).toBe(false);
        });

        it('measures a pod repeated in later Groups once', async () => {
          givenAStartedParser();
          await processCatalog([videoTrack(), adCreativeTrack()]);
          jasmine.clock().install();

          deliver([{m: 100000, data: trackedPod()}]);
          await settle();
          advance(100);
          // The independent Object of the next Group repeats the record.
          deliver([{m: 100000, data: trackedPod()}]);
          await settle();
          for (let position = 105; position <= 120; position += 5) {
            advance(position);
          }

          expect(requested().filter((uri) => uri == 'pod-start').length)
              .toBe(1);
          expect(startedAds.length).toBe(2);
        });

        it('schedules nothing when SVTA is disabled', async () => {
          const adsConfig = shaka.util.PlayerConfiguration.createDefault().ads;
          adsConfig.customPlayheadTracker = false;
          adsConfig.disableSVTA = true;
          adManager.configure(adsConfig);
          givenAStartedParser();
          await processCatalog([videoTrack(), adCreativeTrack()]);
          jasmine.clock().install();

          deliver([{m: 100000, data: trackedPod()}]);
          await settle();
          for (let position = 100; position <= 120; position += 5) {
            advance(position);
          }

          expect(onRegionSpy).toHaveBeenCalledTimes(1);
          expect(requested()).toEqual([]);
          expect(startedAds).toEqual([]);
        });
      });
    });

    describe('seeking', () => {
      /** @type {!shaka.test.FakeVideo} */
      let video;

      /**
       * @param {number} time
       */
      function seekTo(time) {
        video.currentTime = time;
        video.on['seeking']();
      }

      /**
       * @return {!Promise<!shaka.extern.Stream>}
       */
      async function givenALiveStreamWithTimeline() {
        givenAStartedParser();
        await processCatalog([videoTrack(), timelineTrack()]);

        const stream = videoStream();
        stream.createSegmentIndex();
        await shaka.test.Util.shortDelay();
        deliverSegments(stream, [100, 102]);

        lastSubscribeTo('history').callback(timelineObject([
          [40000, [20, 0], 0],
          [60000, [30, 0], 0],
          [100000, [50, 0], 0],
          [102000, [51, 0], 0],
        ]));

        video = new shaka.test.FakeVideo();
        parser.setMediaElement(
            /** @type {!HTMLMediaElement} */ (/** @type {?} */ (video)));
        return stream;
      }

      it('re-subscribes from the location the timeline gives', async () => {
        const stream = await givenALiveStreamWithTimeline();
        const before = subscribes.length;

        seekTo(61);
        await shaka.test.Util.shortDelay();

        expect(subscribes.length).toBe(before + 1);
        expect(lastSubscribeTo('video0').startLocation).toEqual(
            {group: BigInt(30), object: BigInt(0), subgroup: null});
        // A subscription only forwards what is published after it, so what
        // was published from the seek point on has to be filled in.
        expect(lastSubscribeTo('video0').joinCurrentGroup).toBe(true);
        // The old subscription is withdrawn: it delivers from where the
        // player no longer is.
        expect(unsubscribeSpy).toHaveBeenCalled();
        // The index starts over from the seek point.
        expect(stream.segmentIndex.getNumReferences()).toBe(0);
      });

      it('leaves a seek inside the index alone', async () => {
        await givenALiveStreamWithTimeline();
        const before = subscribes.length;

        seekTo(101);
        await shaka.test.Util.shortDelay();

        expect(subscribes.length).toBe(before);
        expect(unsubscribeSpy).not.toHaveBeenCalled();
      });

      it('does not ask again for a location it is already waiting on',
          async () => {
            await givenALiveStreamWithTimeline();

            seekTo(61);
            await shaka.test.Util.shortDelay();
            const after = subscribes.length;

            // Same group, and nothing has arrived yet: asking again would
            // drop the Objects that are on their way.
            seekTo(62);
            await shaka.test.Util.shortDelay();

            expect(subscribes.length).toBe(after);
          });

      it('jumps ahead within the past by starting over', async () => {
        await givenALiveStreamWithTimeline();

        seekTo(41);
        await shaka.test.Util.shortDelay();
        expect(lastSubscribeTo('video0').startLocation).toEqual(
            {group: BigInt(20), object: BigInt(0), subgroup: null});

        // The subscription from Group 20 would get to Group 30 in the end,
        // but only after delivering everything in between.
        seekTo(61);
        await shaka.test.Util.shortDelay();

        expect(lastSubscribeTo('video0').startLocation).toEqual(
            {group: BigInt(30), object: BigInt(0), subgroup: null});
      });

      it('jumps a gap just short of the index instead of starting over',
          async () => {
            // Where a live start lands when another stream's Group began a
            // little earlier than this one's.
            await givenALiveStreamWithTimeline();
            const before = subscribes.length;

            seekTo(99.5);
            await shaka.test.Util.shortDelay();

            expect(subscribes.length).toBe(before);
            expect(unsubscribeSpy).not.toHaveBeenCalled();
          });

      it('does not follow a timeline to Groups the live edge has not reached',
          async () => {
            // A media timeline that disagrees with the media puts a past time
            // in a Group that has not been published.
            // A subscription from there waits for it for minutes, while the
            // one already following the live edge brings it anyway.
            givenAStartedParser();
            await processCatalog([videoTrack(), timelineTrack()]);
            const stream = videoStream();
            stream.createSegmentIndex();
            await shaka.test.Util.shortDelay();
            // Groups numbered one every four seconds, where the timeline
            // below says every two: the live edge is in Group 25.
            deliverSegments(stream, [100, 102], /* secondsPerGroup= */ 4);
            lastSubscribeTo('history').callback(timelineObject([
              [40000, [20, 0], 0],
              [60000, [30, 0], 0],
              [100000, [50, 0], 0],
              [102000, [51, 0], 0],
            ]));
            video = new shaka.test.FakeVideo();
            parser.setMediaElement(
                /** @type {!HTMLMediaElement} */ (/** @type {?} */ (video)));
            const before = subscribes.length;

            // The timeline puts 61 s in Group 30, which is ahead of Group 25,
            // the first one the live subscription delivered.
            seekTo(61);
            await shaka.test.Util.shortDelay();

            expect(subscribes.length).toBe(before);
            expect(unsubscribeSpy).not.toHaveBeenCalled();
          });

      it('starts a stream switched to behind the live edge at the playhead',
          async () => {
            // An ABR switch after a seek into the DVR window. From the live
            // edge the new stream would hold nothing the player can use.
            const stream = await givenALiveStreamWithTimeline();
            seekTo(61);
            await shaka.test.Util.shortDelay();

            stream.closeSegmentIndex();
            video.currentTime = 65;
            stream.createSegmentIndex();
            await shaka.test.Util.shortDelay();

            expect(lastSubscribeTo('video0').startLocation).toEqual(
                {group: BigInt(30), object: BigInt(0), subgroup: null});
          });

      it('starts a stream switched to at the live edge before any seek',
          async () => {
            // The playhead reads 0 until playback starts, which is no
            // position to subscribe from.
            const stream = await givenALiveStreamWithTimeline();

            stream.closeSegmentIndex();
            stream.createSegmentIndex();
            await shaka.test.Util.shortDelay();

            expect(lastSubscribeTo('video0').startLocation).toBeNull();
          });

      it('moves to where the fill starts when it starts later', async () => {
        // A relay fills only from what its cache still holds, however far
        // back the timeline reaches, and StreamingEngine would never buffer
        // that far ahead of the playhead.
        await givenALiveStreamWithTimeline();
        seekTo(41);
        await shaka.test.Util.shortDelay();
        const fill = lastSubscribeTo('video0');
        expect(fill.startLocation).toEqual(
            {group: BigInt(20), object: BigInt(0), subgroup: null});

        nextSegments = [fakeSegment(80)];
        fill.callback(mediaObject(40));
        nextSegments = [];

        expect(video.currentTime).toBe(80);
      });

      it('moves to the first Group start when nothing could be filled',
          async () => {
            // With nothing to fill, the subscription delivers from the
            // middle of the live Group, where decoding cannot begin.
            await givenALiveStreamWithTimeline();
            seekTo(41);
            await shaka.test.Util.shortDelay();
            const fill = lastSubscribeTo('video0');

            const dependent = fakeSegment(103);
            dependent.independent = false;
            nextSegments = [dependent];
            fill.callback(mediaObject(51));
            expect(video.currentTime).toBe(41);

            nextSegments = [fakeSegment(104)];
            fill.callback(mediaObject(52));
            nextSegments = [];

            expect(video.currentTime).toBe(104);
          });

      it('leaves the playhead alone when the fill starts where asked',
          async () => {
            await givenALiveStreamWithTimeline();
            seekTo(41);
            await shaka.test.Util.shortDelay();

            nextSegments = [fakeSegment(40)];
            lastSubscribeTo('video0').callback(mediaObject(20));
            nextSegments = [];

            expect(video.currentTime).toBe(41);
          });

      it('goes back to the live edge on a seek to live', async () => {
        const stream = await givenALiveStreamWithTimeline();

        seekTo(61);
        await shaka.test.Util.shortDelay();
        expect(lastSubscribeTo('video0').startLocation).not.toBeNull();

        seekTo(104);
        await shaka.test.Util.shortDelay();

        // No Location: the subscription follows the live edge again, which is
        // what it would take minutes of delivery to reach otherwise.
        expect(lastSubscribeTo('video0').startLocation).toBeNull();
        expect(lastSubscribeTo('video0').joinCurrentGroup).toBe(true);
        expect(stream.segmentIndex.getNumReferences()).toBe(0);
      });

      it('returns to the live edge when the publisher refuses the location',
          async () => {
            // A media timeline says what the publisher offered when it was
            // written. Asking anyway and playing from the live edge when the
            // answer is no beats waiting for content that is not coming.
            await givenALiveStreamWithTimeline();
            refuseAbsoluteStart = true;

            seekTo(61);
            await shaka.test.Util.shortDelay();

            expect(lastSubscribeTo('video0').startLocation).toBeNull();
          });

      it('drops objects still in flight from the old subscription',
          async () => {
            const stream = await givenALiveStreamWithTimeline();
            const oldSubscription = lastSubscribeTo('video0');

            seekTo(61);
            await shaka.test.Util.shortDelay();

            // The publisher has not stopped yet, and what it is still sending
            // is from where the player no longer is.
            nextSegments = [fakeSegment(104)];
            oldSubscription.callback(mediaObject(104));
            nextSegments = [];

            expect(stream.segmentIndex.getNumReferences()).toBe(0);
          });
    });
  });

  it('fails when WebTransport is not available', async () => {
    let originalWebTransport = null;
    try {
      originalWebTransport = window.WebTransport;
      if (originalWebTransport) {
        Object.defineProperty(window, 'WebTransport', {
          configurable: true,
          value: null,
        });
      }

      const expectedError = shaka.test.Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.WEBTRANSPORT_NOT_AVAILABLE));
      await expectAsync(parser.start('test:/msf', playerInterface))
          .toBeRejectedWith(expectedError);
    } finally {
      if (originalWebTransport) {
        Object.defineProperty(window, 'WebTransport', {
          configurable: true,
          value: originalWebTransport,
        });
      }
    }
  });

  describe('namespaceTuple', () => {
    const namespaceTuple = shaka.msf.MSFParser.namespaceTuple;

    it('splits a catalog namespace into its fields', () => {
      // moqlivemock announces ("mlm", "cmsf", "clear") and writes it in the
      // catalog as "mlm/cmsf/clear". Sent as one field it does not exist.
      expect(namespaceTuple('mlm/cmsf/clear', []))
          .toEqual(['mlm', 'cmsf', 'clear']);
      expect(namespaceTuple('mlm/cmsf/clear', ['other']))
          .toEqual(['mlm', 'cmsf', 'clear']);
    });

    it('drops empty fields', () => {
      expect(namespaceTuple('/cmsf//clear/', [])).toEqual(['cmsf', 'clear']);
    });

    it('keeps the session tuple when the catalog names it', () => {
      // A publisher that announces one field containing a slash writes the
      // same string in its catalog.
      expect(namespaceTuple('cmsf/clear', ['cmsf/clear']))
          .toEqual(['cmsf/clear']);
      expect(namespaceTuple('mlm/cmsf/clear', ['mlm', 'cmsf', 'clear']))
          .toEqual(['mlm', 'cmsf', 'clear']);
    });
  });
});
