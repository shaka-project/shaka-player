/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('Player', () => {
  const ContentType = shaka.util.ManifestParserUtils.ContentType;
  const Util = shaka.test.Util;

  const originalLogError = shaka.log.error;
  const originalLogWarn = shaka.log.warning;
  const originalLogAlwaysWarn = shaka.log.alwaysWarn;
  const originalIsTypeSupported = window.MediaSource.isTypeSupported;
  let originalIsTypeSupportedManaged;
  if (window.ManagedMediaSource) {
    originalIsTypeSupportedManaged = window.ManagedMediaSource.isTypeSupported;
  }
  const originalDecodingInfo = navigator.mediaCapabilities.decodingInfo;

  const fakeManifestUri = 'fake-manifest-uri';
  const fakeMimeType = 'application/test';

  /** @type {!jasmine.Spy} */
  let logErrorSpy;
  /** @type {!jasmine.Spy} */
  let logWarnSpy;
  /** @type {!jasmine.Spy} */
  let onError;
  /** @type {shaka.extern.Manifest} */
  let manifest;
  /** @type {!shaka.Player} */
  let player;
  /** @type {!shaka.test.FakeAbrManager} */
  let abrManager;

  /** @type {!shaka.test.FakeNetworkingEngine} */
  let networkingEngine;
  /** @type {!shaka.test.FakeStreamingEngine} */
  let streamingEngine;
  /** @type {!shaka.test.FakeDrmEngine} */
  let drmEngine;
  /** @type {!shaka.test.FakePlayhead} */
  let playhead;
  /** @type {!shaka.test.FakeTextDisplayer} */
  let textDisplayer;
  /** @type {shaka.extern.BufferedInfo} */
  let bufferedInfo;

  let mediaSourceEngine;

  /** @type {!shaka.test.FakeVideo} */
  let video;

  beforeEach(async () => {
    // By default, errors are a failure.
    logErrorSpy = jasmine.createSpy('shaka.log.error');
    logErrorSpy.calls.reset();
    shaka.log.error = shaka.test.Util.spyFunc(logErrorSpy);
    shaka.log.alwaysError = shaka.test.Util.spyFunc(logErrorSpy);

    logWarnSpy = jasmine.createSpy('shaka.log.warning');
    logErrorSpy.and.callFake(fail);
    shaka.log.warning = shaka.test.Util.spyFunc(logWarnSpy);
    shaka.log.alwaysWarn = shaka.test.Util.spyFunc(logWarnSpy);

    // Since this is not an integration test, we don't want MediaSourceEngine to
    // fail assertions based on browser support for types.  Pretend that all
    // video and audio types are supported.
    window.MediaSource.isTypeSupported = (mimeType) => {
      const type = mimeType.split('/')[0];
      return type == 'video' || type == 'audio';
    };
    if (window.ManagedMediaSource) {
      window.ManagedMediaSource.isTypeSupported = (mimeType) => {
        const type = mimeType.split('/')[0];
        return type == 'video' || type == 'audio';
      };
    }

    // Since this is not an integration test, we don't want MediaCapabilities to
    // fail assertions based on browser support for types.  Pretend that all
    // video and audio types are supported.
    navigator.mediaCapabilities.decodingInfo = async (config) => {
      await Promise.resolve();
      const videoType = config['video'] ?
          config['video'].contentType.split('/')[0] : null;
      const audioType = config['audio'] ?
          config['audio'].contentType.split('/')[0] : null;
      if (videoType == 'video' || audioType == 'audio') {
        return {supported: true};
      } else {
        return {supported: false};
      }
    };

    // Many tests assume the existence of a manifest, so create a basic one.
    // Test suites can override this with more specific manifests.
    manifest = shaka.test.ManifestGenerator.generate((manifest) => {
      manifest.addVariant(0, (variant) => {
        variant.addAudio(1);
        variant.addVideo(2);
      });
      manifest.addVariant(1, (variant) => {
        variant.addAudio(1);
        variant.addVideo(4);
      });
    });

    shaka.media.ManifestParser.registerParserByMime(
        fakeMimeType, () => new shaka.test.FakeManifestParser(manifest));

    abrManager = new shaka.test.FakeAbrManager();
    textDisplayer = createTextDisplayer();

    bufferedInfo = {
      total: [],
      audio: [],
      video: [{start: 12, end: 26}],
      text: [],
    };

    function dependencyInjector(player) {
      // Create a networking engine that always returns an empty buffer.
      networkingEngine = new shaka.test.FakeNetworkingEngine();
      networkingEngine.setDefaultValue(new ArrayBuffer(0));

      drmEngine = new shaka.test.FakeDrmEngine();
      playhead = new shaka.test.FakePlayhead();
      streamingEngine = new shaka.test.FakeStreamingEngine();
      mediaSourceEngine = {
        init: jasmine.createSpy('init').and.returnValue(Promise.resolve()),
        configure: jasmine.createSpy('configure'),
        open: jasmine.createSpy('open').and.returnValue(Promise.resolve()),
        destroy:
            jasmine.createSpy('destroy').and.returnValue(Promise.resolve()),
        setTextDisplayer: jasmine.createSpy('setTextDisplayer'),
        setUseEmbeddedText: jasmine.createSpy('setUseEmbeddedText'),
        getUseEmbeddedText: jasmine.createSpy('getUseEmbeddedText'),
        setSegmentRelativeVttTiming:
            jasmine.createSpy('setSegmentRelativeVttTiming'),
        updateLcevcDec:
            jasmine.createSpy('updateLcevcDec'),
        getTextDisplayer: () => textDisplayer,
        getBufferedInfo: () => bufferedInfo,
        ended: jasmine.createSpy('ended').and.returnValue(false),
        addSecondarySource: jasmine.createSpy('addSecondarySource'),
        bufferedAheadOf:
            jasmine.createSpy('bufferedAheadOf').and.returnValue(0),
      };

      player.createDrmEngine = () => {
        return drmEngine;
      };
      player.createNetworkingEngine = () => networkingEngine;
      player.createPlayhead = (startTime) => {
        const callableSetStartTime =
            shaka.test.Util.spyFunc(playhead.setStartTime);
        callableSetStartTime(startTime);
        playhead.setStartTime.calls.reset();
        return playhead;
      };
      player.createMediaSourceEngine = () => mediaSourceEngine;
      player.createStreamingEngine = () => streamingEngine;
    }

    video = new shaka.test.FakeVideo(20);
    player = new shaka.Player(null, null, dependencyInjector);
    await player.attach(video);
    player.configure({
      // Ensures we don't get a warning about missing preference.
      preferredAudio: [
        {
          language: 'en',
          role: '',
          label: '',
          channelCount: 0,
          codec: '',
        },
      ],
      abrFactory: () => abrManager,
      textDisplayFactory: (player) => textDisplayer,
      // Otherwise, the resolution of the screen of the device running the tests
      // would filter out variants in their manifests.
      ignoreHardwareResolution: true,
    });

    onError = jasmine.createSpy('error event');
    onError.and.callFake((event) => {
      fail(event.detail);
    });
    player.addEventListener('error', shaka.test.Util.spyFunc(onError));
  });

  afterEach(async () => {
    try {
      await player.destroy();
    } finally {
      player.releaseAllMutexes();
      shaka.log.error = originalLogError;
      shaka.log.alwaysError = originalLogError;
      shaka.log.warning = originalLogWarn;
      shaka.log.alwaysWarn = originalLogAlwaysWarn;
      window.MediaSource.isTypeSupported = originalIsTypeSupported;
      if (window.ManagedMediaSource) {
        window.ManagedMediaSource.isTypeSupported =
            originalIsTypeSupportedManaged;
      }
      shaka.media.ManifestParser.unregisterParserByMime(fakeMimeType);
      navigator.mediaCapabilities.decodingInfo = originalDecodingInfo;
      onError.calls.reset();
    }
  });

  describe('destroy', () => {
    it('stops and releases the AbrManager after saving a preload', async () => {
      await player.load(fakeManifestUri, 0, fakeMimeType);
      abrManager.stop.calls.reset();

      const preloadManager = await player.unloadAndSavePreload();
      // Otherwise it would stay enabled and keep switching this Player's
      // streams, e.g. on a network change, even after destroy().
      expect(abrManager.stop).toHaveBeenCalled();

      await preloadManager.destroy();
      await player.destroy();
      expect(abrManager.release).toHaveBeenCalled();
    });

    it('cleans up all dependencies', async () => {
      goog.asserts.assert(manifest, 'Manifest should be non-null');
      await player.load(fakeManifestUri, 0, fakeMimeType);
      const segmentIndexes = [];
      for (const variant of manifest.variants) {
        if (variant.audio) {
          segmentIndexes.push(variant.audio.segmentIndex);
        }
        if (variant.video) {
          segmentIndexes.push(variant.video.segmentIndex);
        }
      }
      for (const textStream of manifest.textStreams) {
        segmentIndexes.push(textStream.segmentIndex);
      }
      for (const segmentIndex of segmentIndexes) {
        spyOn(segmentIndex, 'release');
      }

      await player.load(fakeManifestUri, 0, fakeMimeType);
      await player.destroy();

      expect(abrManager.stop).toHaveBeenCalled();
      expect(abrManager.release).toHaveBeenCalled();
      expect(networkingEngine.destroy).toHaveBeenCalled();
      expect(drmEngine.destroy).toHaveBeenCalled();
      expect(playhead.release).toHaveBeenCalled();
      expect(mediaSourceEngine.destroy).toHaveBeenCalled();
      expect(streamingEngine.destroy).toHaveBeenCalled();
      expect(textDisplayer.destroySpy).toHaveBeenCalled();

      for (const segmentIndex of segmentIndexes) {
        if (segmentIndex) {
          expect(segmentIndex.release).toHaveBeenCalled();
        }
      }
    });

    // Regression test: shaka.util.Mutex.acquire() has no timeout and no abort,
    // so an operation that wedges below the JS layer holds the mutex forever.
    // destroy() used to queue behind it through detach(), leaving the returned
    // promise pending with no resolution and no rejection.
    it('completes when another operation is wedged holding the mutex',
        async () => {
          const wedgedParser = new shaka.test.FakeManifestParser(manifest);
          const started = Promise.withResolvers();
          wedgedParser.start.and.callFake(() => {
            started.resolve();
            return new Promise(() => {});
          });
          shaka.media.ManifestParser.registerParserByMime(
              fakeMimeType, () => wedgedParser);

          const loadPromise = player.load(fakeManifestUri, 0, fakeMimeType);
          await started.promise;

          const interrupted = expectAsync(loadPromise).toBeRejectedWith(
              jasmine.objectContaining({
                code: shaka.util.Error.Code.LOAD_INTERRUPTED,
              }));
          const done = Promise.all([player.destroy(), interrupted]);
          const outcome = await Promise.race([
            done.then(() => 'destroyed'),
            shaka.test.Util.delay(5).then(() => 'timed out'),
          ]);
          expect(outcome).toBe('destroyed');
          expect(wedgedParser.stop).toHaveBeenCalledTimes(1);
        });

    it('interrupts a load when DRM initialization stalls', async () => {
      const started = Promise.withResolvers();
      drmEngine.initForPlayback.and.callFake(() => {
        started.resolve();
        return new Promise(() => {});
      });

      const loadPromise = player.load(fakeManifestUri, 0, fakeMimeType);
      await started.promise;
      // Let load() reach waitForFinish() after receiving the manifest.
      await Util.shortDelay();

      const interrupted = expectAsync(loadPromise).toBeRejectedWith(
          jasmine.objectContaining({
            code: shaka.util.Error.Code.LOAD_INTERRUPTED,
          }));
      await Promise.all([player.destroy(), interrupted]);
      expect(drmEngine.destroy).toHaveBeenCalledTimes(1);
    });

    it('destroys drmEngine before mediaSourceEngine with webkit polyfill',
        async () => {
          spyOn(shaka.drm.DrmUtils, 'isMediaKeysPolyfilled')
              .and.returnValue(true);
          goog.asserts.assert(manifest, 'Manifest should be non-null');

          Util.funcSpy(drmEngine.destroy).and.callFake(async () => {
            expect(mediaSourceEngine.destroy).not.toHaveBeenCalled();
            await Util.shortDelay();
            expect(mediaSourceEngine.destroy).not.toHaveBeenCalled();
          });

          await player.load(fakeManifestUri, 0, fakeMimeType);
          await player.destroy();

          expect(drmEngine.destroy).toHaveBeenCalled();
          expect(mediaSourceEngine.destroy).toHaveBeenCalled();
        });

    it('destroys mediaSourceEngine before drmEngine', async () => {
      goog.asserts.assert(manifest, 'Manifest should be non-null');

      mediaSourceEngine.destroy.and.callFake(async () => {
        expect(drmEngine.destroy).not.toHaveBeenCalled();
        await Util.shortDelay();
        expect(drmEngine.destroy).not.toHaveBeenCalled();
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      await player.destroy();

      expect(mediaSourceEngine.destroy).toHaveBeenCalled();
      expect(drmEngine.destroy).toHaveBeenCalled();
    });
  });

  describe('skip ranges', () => {
    // Player owns the manifest stream-type guard; add/remove/buffered behavior
    // lives in SkipRangeController and is covered by its own tests.
    const unsupportedWarning =
        'addSkipRange() supports segments mode, VOD only; ignoring';

    it('accepts a range on segments-mode VOD content', async () => {
      manifest.sequenceMode = false;
      await player.load(fakeManifestUri, 0, fakeMimeType);
      logWarnSpy.calls.reset();

      expect(player.addSkipRange(10, 30)).toBe(true);
      expect(logWarnSpy).not.toHaveBeenCalledWith(unsupportedWarning);
    });

    it('ignores a range in sequence mode', async () => {
      manifest.sequenceMode = true;
      await player.load(fakeManifestUri, 0, fakeMimeType);
      logWarnSpy.calls.reset();

      expect(player.addSkipRange(10, 30)).toBe(false);
      expect(logWarnSpy).toHaveBeenCalledWith(unsupportedWarning);
    });

    it('ignores a range on live content', async () => {
      manifest.sequenceMode = false;
      spyOn(manifest.presentationTimeline, 'isDynamic').and.returnValue(true);
      await player.load(fakeManifestUri, 0, fakeMimeType);
      logWarnSpy.calls.reset();

      expect(player.addSkipRange(10, 30)).toBe(false);
      expect(logWarnSpy).toHaveBeenCalledWith(unsupportedWarning);
    });

    describe('with src= playback', () => {
      beforeEach(() => {
        video.canPlayType.and.returnValue('maybe');
        spyOn(shaka.util.Dom, 'anyMediaElement').and.returnValue(video);
        // Make sure player.load() resolves for src=
        spyOn(shaka.util.MediaReadyState, 'waitForReadyState').and.callFake(
            (mediaElement, readyState, eventManager, callback) => {
              callback();
            });
      });

      afterEach(() => {
        video.canPlayType.calls.reset();
      });

      it('rejects a range', async () => {
        await player.load(fakeManifestUri, 0, 'video/mp4');
        expect(player.getLoadMode()).toBe(shaka.Player.LoadMode.SRC_EQUALS);

        expect(player.addSkipRange(10, 30)).toBe(false);
        expect(player.getSkipRanges()).toEqual([]);
      });

      it('drops ranges queued before load', async () => {
        expect(player.addSkipRange(10, 30)).toBe(true);

        await player.load(fakeManifestUri, 0, 'video/mp4');
        expect(player.getLoadMode()).toBe(shaka.Player.LoadMode.SRC_EQUALS);

        expect(player.getSkipRanges()).toEqual([]);
      });
    });

    it('returns copies of the ranges', async () => {
      manifest.sequenceMode = false;
      await player.load(fakeManifestUri, 0, fakeMimeType);
      player.addSkipRange(10, 30);

      const ranges = player.getSkipRanges();
      ranges[0].end = 50;

      expect(player.getSkipRanges()).toEqual([{start: 10, end: 30}]);
    });
  });

  describe('load/unload', () => {
    /** @type {!jasmine.Spy} */
    let checkError;

    beforeEach(() => {
      goog.asserts.assert(manifest, 'manifest must be non-null');
      checkError = jasmine.createSpy('checkError');
      checkError.and.callFake((error) => {
        expect(error.code).toBe(shaka.util.Error.Code.LOAD_INTERRUPTED);
      });
    });

    describe('streaming event', () => {
      /** @type {jasmine.Spy} */
      let streamingListener;

      beforeEach(() => {
        streamingListener = jasmine.createSpy('listener');
        player.addEventListener('streaming', Util.spyFunc(streamingListener));

        // We must have two different sets of codecs for some of our tests.
        manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.addAudio(1, (stream) => {
              stream.mime('audio/mp4', 'mp4a.40.2');
            });
            variant.addVideo(2, (stream) => {
              stream.mime('video/mp4', 'avc1.4d401f');
            });
          });
          manifest.addVariant(1, (variant) => {
            variant.addAudio(3, (stream) => {
              stream.mime('audio/webm', 'opus');
            });
            variant.addVideo(4, (stream) => {
              stream.mime('video/webm', 'vp8');
            });
          });
        });
      });

      async function runTest() {
        expect(streamingListener).not.toHaveBeenCalled();
        await player.load(fakeManifestUri, 0, fakeMimeType);
        expect(streamingListener).toHaveBeenCalled();
      }

      it('fires after tracks exist', async () => {
        streamingListener.and.callFake(() => {
          const tracks = player.getVariantTracks();
          expect(tracks).toBeDefined();
          expect(tracks.length).toBeGreaterThan(0);
        });
        await runTest();
      });

      it('fires before any tracks are active', async () => {
        streamingListener.and.callFake(() => {
          const activeTracks =
            player.getVariantTracks().filter((t) => t.active);
          expect(activeTracks.length).toBe(0);
        });
        await runTest();
      });

      // We used to fire the event /before/ filtering, which meant that for
      // multi-codec content, the application might select something which will
      // later be removed during filtering.
      // https://github.com/shaka-project/shaka-player/issues/1119
      it('fires after tracks have been filtered', async () => {
        streamingListener.and.callFake(() => {
          const tracks = player.getVariantTracks();
          // Either WebM, or MP4, but not both.
          expect(tracks.length).toBe(1);
        });
        await runTest();
      });
    });

    describe('adaptation event', () => {
      /** @type {jasmine.Spy} */
      let onAdaptation;

      beforeEach(() => {
        onAdaptation = jasmine.createSpy('onAdaptation');
        player.addEventListener('adaptation', Util.spyFunc(onAdaptation));
        player.configure({abr: {enabled: true}});
      });

      it('fires with correct payload and tracks active state', async () => {
        expect(onAdaptation).not.toHaveBeenCalled();
        await player.load(fakeManifestUri, 0, fakeMimeType);
        expect(abrManager.chooseVariant).toHaveBeenCalled();
        expect(onAdaptation).toHaveBeenCalled();

        // First event
        /** @type {{oldTrack:null, newTrack:{active:boolean}}} */
        const event = onAdaptation.calls.first().args[0];
        expect(event.oldTrack).toBe(null);
        expect(event.newTrack).toBeDefined();
        expect(event.newTrack.active).toBe(true);

        // In subsequent events both |oldTrack| and |newTrack| shall be defined
        onAdaptation.and.callFake((e) => {
          expect(e.oldTrack).toBeDefined();
          expect(e.oldTrack.active).toBe(false);
          expect(e.newTrack).toBeDefined();
          expect(e.newTrack.active).toBe(true);
        });

        // Produce next 'adaptation' event
        const inactiveTrack = player.getVariantTracks().find((t) => !t.active);
        expect(inactiveTrack).toBeDefined();

        const newTrack = abrManager.variants.filter((t) => {
          return t.id == inactiveTrack.id;
        })[0];
        expect(newTrack).toBeDefined();

        abrManager.switchCallback(newTrack, true);
        expect(streamingEngine.switchVariant).toHaveBeenCalledTimes(2);
      });
    });

    describe('disableStream', () => {
      /** @type {number} */
      let disableTimeInSeconds;
      /** @type {?jasmine.Spy} */
      let getBufferedInfoSpy;

      beforeAll(() => {
        jasmine.clock().install();
        jasmine.clock().mockDate();
      });

      afterAll(() => {
        jasmine.clock().uninstall();
      });

      beforeEach(() => {
        disableTimeInSeconds = 30;
        getBufferedInfoSpy = spyOn(player, 'getBufferedInfo')
            .and.returnValue(bufferedInfo);
      });

      async function runTest(variantIndex, streamType, expectedStatus) {
        await player.load(fakeManifestUri, 0, fakeMimeType);

        const stream =
            /** @type {shaka.extern.Stream} */
            (manifest.variants[variantIndex][streamType]);
        const status = player.disableStream(stream, 10);

        expect(status).toBe(expectedStatus);
      }

      /**
       * @suppress {accessControls}
       * @param {!shaka.util.Error} error
       */
      async function raiseError(error) {
        await player.onError_(error);
      }

      function multiVariantManifest() {
        manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.addAudio(1, (stream) => {
              stream.mime('audio/mp4', 'mp4a.40.2');
              stream.language = 'en';
            });
            variant.addVideo(2, (stream) => {
              stream.size(10, 10);
            });
          });
          manifest.addVariant(1, (variant) => {
            variant.addExistingStream(1);
            variant.addVideo(3, (stream) => {
              stream.size(20, 20);
            });
          });
          manifest.addVariant(2, (variant) => {
            variant.addExistingStream(1);
            variant.addVideo(4, (stream) => {
              stream.size(30, 30);
            });
          });
        });
      }

      it('disable and restore stream after configured time', async () => {
        multiVariantManifest();

        await player.load(fakeManifestUri, 0, fakeMimeType);

        const variant = manifest.variants[0];
        const videoStream = /** @type {shaka.extern.Stream} */ (variant.video);

        player.disableStream(videoStream, disableTimeInSeconds);

        expect(variant.disabledUntilTime).toBeGreaterThan(Date.now()/1000);

        await shaka.test.Util.fakeEventLoop(disableTimeInSeconds);

        expect(variant.disabledUntilTime).toBe(0);
      });

      it('keeps stream disabled after a critical error until retry',
          async () => {
            multiVariantManifest();

            await player.load(fakeManifestUri, 0, fakeMimeType);

            const variant = manifest.variants[0];
            const videoStream =
            /** @type {shaka.extern.Stream} */ (variant.video);

            player.disableStream(videoStream, disableTimeInSeconds);

            onError.and.stub();
            await raiseError(new shaka.util.Error(
                shaka.util.Error.Severity.CRITICAL,
                shaka.util.Error.Category.NETWORK,
                shaka.util.Error.Code.HTTP_ERROR));

            expect(variant.disabledUntilTime).toBeGreaterThan(Date.now()/1000);

            expect(player.retryStreaming()).toBe(true);

            expect(variant.disabledUntilTime).toBe(0);
          });

      it('does not restore stream if disabled time did not elapsed',
          async () => {
            multiVariantManifest();

            await player.load(fakeManifestUri, 0, fakeMimeType);

            const variant = manifest.variants[0];
            const videoStream =
            /** @type {shaka.extern.Stream} */ (variant.video);

            player.disableStream(videoStream, disableTimeInSeconds);

            expect(variant.disabledUntilTime).toBeGreaterThan(Date.now()/1000);

            await shaka.test.Util.fakeEventLoop(disableTimeInSeconds - 5);

            expect(variant.disabledUntilTime).toBeGreaterThan(Date.now()/1000);
          });

      it('updates abrManager and switch after disabling a stream', async () => {
        multiVariantManifest();

        await player.load(fakeManifestUri, 0, fakeMimeType);

        const variantCount = manifest.variants.length;
        const variant = manifest.variants[0];
        const videoStream =
        /** @type {shaka.extern.Stream} */ (variant.video);

        player.disableStream(videoStream, disableTimeInSeconds);

        // Disabled as expected?
        expect(variant.disabledUntilTime).toBeGreaterThan(Date.now()/1000);
        expect(abrManager.setVariants).toHaveBeenCalled();
        expect(abrManager.chooseVariant).toHaveBeenCalled();
        expect(streamingEngine.switchVariant).toHaveBeenCalled();
        expect(getBufferedInfoSpy).toHaveBeenCalled();

        const updatedVariants =
            abrManager.setVariants.calls.mostRecent().args[0];
        const alternateVariant =
            streamingEngine.switchVariant.calls.mostRecent().args[0];
        const safeMargin =
            streamingEngine.switchVariant.calls.mostRecent().args[2];
        const forceSwitch =
            streamingEngine.switchVariant.calls.mostRecent().args[3];
        const fromAdaptation =
            streamingEngine.switchVariant.calls.mostRecent().args[4];

        expect(updatedVariants.length).toBe(variantCount - 1);
        expect(alternateVariant.video).not.toEqual(variant.video);
        expect(safeMargin).toBe(14);
        expect(forceSwitch).toBeTruthy();
        expect(fromAdaptation).toBeFalsy();
      });

      it('updates abrManager and switch after restoring a stream', async () => {
        multiVariantManifest();

        await player.load(fakeManifestUri, 0, fakeMimeType);

        const variantCount = manifest.variants.length;
        const variant = manifest.variants[0];
        const videoStream = /** @type {shaka.extern.Stream} */ (variant.video);

        player.disableStream(videoStream, disableTimeInSeconds);

        await shaka.test.Util.fakeEventLoop(disableTimeInSeconds);

        // Restored as expected?
        expect(variant.disabledUntilTime).toBe(0);
        expect(abrManager.setVariants).toHaveBeenCalled();
        expect(abrManager.chooseVariant).toHaveBeenCalled();
        expect(streamingEngine.switchVariant).toHaveBeenCalled();

        const updatedVariants =
            abrManager.setVariants.calls.mostRecent().args[0];
        const forceSwitch =
            streamingEngine.switchVariant.calls.mostRecent().args[3];
        const fromAdaptation =
            streamingEngine.switchVariant.calls.mostRecent().args[4];

        expect(updatedVariants.length).toBe(variantCount);
        expect(forceSwitch).toBeFalsy();
        expect(fromAdaptation).toBeFalsy();
      });

      /** @suppress {accessControls} */
      function clearAbrManager() {
        player.abrManager_ = null;
      }

      it('does nothing when the AbrManager does not exist yet', async () => {
        multiVariantManifest();

        await player.load(fakeManifestUri, 0, fakeMimeType);

        const variant = manifest.variants[0];
        const videoStream = /** @type {shaka.extern.Stream} */ (variant.video);

        // The parser can ask to disable a stream during load(), before the
        // AbrManager has been created.
        clearAbrManager();

        expect(player.disableStream(videoStream, disableTimeInSeconds))
            .toBe(false);
      });

      /** @suppress {accessControls} */
      function clearStreamingEngine() {
        player.streamingEngine_ = null;
      }

      it('does nothing when the StreamingEngine is gone', async () => {
        multiVariantManifest();

        await player.load(fakeManifestUri, 0, fakeMimeType);

        const variant = manifest.variants[0];
        const videoStream = /** @type {shaka.extern.Stream} */ (variant.video);

        // A segment request can fail while the player unloads, after the
        // StreamingEngine is gone but before the manifest is cleared.
        clearStreamingEngine();

        expect(player.disableStream(videoStream, disableTimeInSeconds))
            .toBe(false);
        expect(variant.disabledUntilTime).toBe(0);
      });

      describe('does not disable stream if there not alternate stream', () => {
        it('single audio multiple videos', async () => {
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(0, (variant) => {
              variant.addAudio(1, (stream) => {
                stream.mime('audio/mp4', 'mp4a.40.2');
                stream.language = 'en';
              });
              variant.addVideo(2);
            });
            manifest.addVariant(1, (variant) => {
              variant.addExistingStream(1);
              variant.addVideo(3);
            });
          });

          await runTest(0, 'audio', false);
        });

        it('multiple audio different languages', async () => {
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(0, (variant) => {
              variant.addAudio(1, (stream) => {
                stream.mime('audio/mp4', 'mp4a.40.2');
                stream.language = 'en';
              });
              variant.addVideo(2);
            });
            manifest.addVariant(1, (variant) => {
              variant.addAudio(3, (stream) => {
                stream.mime('audio/mp4', 'mp4a.40.2');
                stream.language = 'de';
              });
              variant.addExistingStream(2);
            });
          });

          await runTest(1, 'audio', false);
        });

        it('single variant', async () => {
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(0, (variant) => {
              variant.addAudio(1);
              variant.addVideo(2);
            });
          });

          await runTest(0, 'audio', false);
          await runTest(0, 'video', false);
        });

        it('single video multiple audio', async () => {
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(0, (variant) => {
              variant.addAudio(1, (stream) => {
                stream.mime('audio/mp4', 'mp4a.40.2');
                stream.language = 'en';
                stream.bandwidth = 10;
              });
              variant.addVideo(2);
            });
            manifest.addVariant(1, (variant) => {
              variant.addAudio(3, (stream) => {
                stream.mime('audio/mp4', 'mp4a.40.2');
                stream.language = 'en';
                stream.bandwidth = 20;
              });
              variant.addExistingStream(2);
            });
          });

          await runTest(0, 'video', false);
        });

        describe('or', () => {
          /** @type {!Object} */
          let navigatorOnLineDescriptor;

          // eslint-disable-next-line no-restricted-syntax
          const navigatorPrototype = Navigator.prototype;

          beforeAll(() => {
            navigatorOnLineDescriptor =
              /** @type {!Object} */(Object.getOwnPropertyDescriptor(
                  navigatorPrototype, 'onLine'));
          });

          beforeEach(() => {
            // Redefine the property, replacing only the getter.
            Object.defineProperty(navigatorPrototype, 'onLine',
                Object.assign({}, navigatorOnLineDescriptor, {
                  get: () => false,
                }));
          });

          afterEach(() => {
            // Restore the original property definition.
            Object.defineProperty(
                navigatorPrototype, 'onLine', navigatorOnLineDescriptor);
          });

          it('browser is truly offline', async () => {
            manifest = shaka.test.ManifestGenerator.generate((manifest) => {
              manifest.addVariant(11, (variant) => {
                variant.addAudio(2);
                variant.addVideo(3);
              });
              manifest.addVariant(12, (variant) => {
                variant.addAudio(4);
                variant.addVideo(5);
              });
            });

            await runTest(0, 'video', false);
          });
        });
      });
    });

    describe('when config.streaming.preferNativeDash is set to true', () => {
      beforeAll(() => {
        shaka.media.ManifestParser.registerParserByMime(
            'application/dash+xml',
            () => new shaka.test.FakeManifestParser(manifest));
      });

      afterAll(() => {
        // IMPORTANT: restore the ORIGINAL parser.  DO NOT just unregister the
        // fake!
        shaka.media.ManifestParser.registerParserByMime(
            'application/dash+xml',
            () => new shaka.dash.DashParser());
      });

      afterEach(() => {
        video.canPlayType.calls.reset();
      });

      it('only applies to DASH streams', async () => {
        video.canPlayType.and.returnValue('maybe');
        spyOn(shaka.util.Dom, 'anyMediaElement').and.returnValue(video);
        spyOn(deviceDetected, 'supportsMediaSource').and.returnValue(true);
        // Make sure player.load() resolves for src=
        spyOn(shaka.util.MediaReadyState, 'waitForReadyState').and.callFake(
            (mediaElement, readyState, eventManager, callback) => {
              callback();
            });

        player.configure({
          streaming: {
            preferNativeDash: true,
          },
        });

        await player.load(fakeManifestUri, undefined, 'application/dash+xml');

        expect(player.getLoadMode()).toBe(shaka.Player.LoadMode.SRC_EQUALS);
      });

      it('does not apply to non-DASH streams', async () => {
        video.canPlayType.and.returnValue('maybe');
        spyOn(deviceDetected, 'supportsMediaSource').and.returnValue(true);

        player.configure({
          streaming: {
            preferNativeDash: true,
          },
        });

        await player.load(fakeManifestUri, 0, fakeMimeType);

        expect(player.getLoadMode()).toBe(shaka.Player.LoadMode.MEDIA_SOURCE);
      });
    });

    describe('when config.streaming.preferNativeHls is set to true', () => {
      beforeAll(() => {
        shaka.media.ManifestParser.registerParserByMime(
            'application/x-mpegurl',
            () => new shaka.test.FakeManifestParser(manifest));
      });

      afterAll(() => {
        // IMPORTANT: restore the ORIGINAL parser.  DO NOT just unregister the
        // fake!
        shaka.media.ManifestParser.registerParserByMime(
            'application/x-mpegurl',
            () => new shaka.hls.HlsParser());
      });

      afterEach(() => {
        video.canPlayType.calls.reset();
      });

      it('only applies to HLS streams', async () => {
        video.canPlayType.and.returnValue('maybe');
        spyOn(shaka.util.Dom, 'anyMediaElement').and.returnValue(video);
        spyOn(deviceDetected, 'supportsMediaSource').and.returnValue(true);
        spyOn(deviceDetected, 'getBrowserEngine').and.returnValue('UNKNOWN');
        // Make sure player.load() resolves for src=
        spyOn(shaka.util.MediaReadyState, 'waitForReadyState').and.callFake(
            (mediaElement, readyState, eventManager, callback) => {
              callback();
            });

        player.configure({
          streaming: {
            preferNativeHls: true,
          },
        });

        await player.load(fakeManifestUri, undefined, 'application/x-mpegurl');

        expect(player.getLoadMode()).toBe(shaka.Player.LoadMode.SRC_EQUALS);
      });

      it('does not apply to non-HLS streams', async () => {
        video.canPlayType.and.returnValue('maybe');
        spyOn(deviceDetected, 'supportsMediaSource').and.returnValue(true);
        spyOn(deviceDetected, 'getBrowserEngine').and.returnValue('UNKNOWN');

        player.configure({
          streaming: {
            preferNativeHls: true,
          },
        });

        await player.load(fakeManifestUri, 0, fakeMimeType);

        expect(player.getLoadMode()).toBe(shaka.Player.LoadMode.MEDIA_SOURCE);
      });
    });

    describe('native HLS fallback on MSE errors', () => {
      const mimeType = 'application/x-mpegurl';
      const Code = shaka.util.Error.Code;
      /** @type {!shaka.test.FakeManifestParser} */
      let parser;
      /** @type {!shaka.util.Error} */
      let error;

      beforeEach(() => {
        parser = new shaka.test.FakeManifestParser(manifest);
        shaka.media.ManifestParser.registerParserByMime(mimeType, () => parser);
        video.canPlayType.and.returnValue('maybe');
        spyOn(deviceDetected, 'supportsMediaSource').and.returnValue(true);
        spyOn(shaka.util.MediaReadyState, 'waitForReadyState').and.callFake(
            (mediaElement, readyState, eventManager, callback) => callback());
        player.configure({
          streaming: {
            useNativeHlsForFairPlay: false,
            preferNativeHls: false,
            fallbackToNativeHlsOnMseError: true,
          },
        });
        error = new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.MANIFEST,
            Code.HLS_MSE_ENCRYPTED_MP2T_NOT_SUPPORTED);
        parser.start.and.callFake(() => Promise.reject(error));
      });

      afterEach(() => {
        shaka.media.ManifestParser.registerParserByMime(
            mimeType, () => new shaka.hls.HlsParser());
      });

      for (const code of [
        Code.HLS_MSE_ENCRYPTED_MP2T_NOT_SUPPORTED,
        Code.HLS_MSE_ENCRYPTED_LEGACY_APPLE_MEDIA_KEYS_NOT_SUPPORTED,
      ]) {
        it('retries error ' + code + ' with native playback', async () => {
          error.code = code;
          await player.load(fakeManifestUri, 7, mimeType);

          expect(player.getLoadMode()).toBe(shaka.Player.LoadMode.SRC_EQUALS);
          expect(video.src).toBe(fakeManifestUri);
          expect(video.currentTime).toBe(7);
          expect(parser.stop).toHaveBeenCalled();
          expect(mediaSourceEngine.destroy).toHaveBeenCalled();
          expect(parser.start).toHaveBeenCalledTimes(1);
          expect(onError).not.toHaveBeenCalled();
          expect(player.getConfiguration().streaming.preferNativeHls)
              .toBe(false);
          expect(player.getConfiguration().streaming.useNativeHlsForFairPlay)
              .toBe(false);
        });
      }

      it('handles errors creating the initial segment index', async () => {
        parser.start.and.callFake(() => Promise.resolve(manifest));
        manifest.type = shaka.media.ManifestParser.HLS;
        for (const variant of manifest.variants) {
          variant.video.segmentIndex = null;
          variant.video.createSegmentIndex = () => Promise.reject(error);
        }
        await player.load(fakeManifestUri, 0, mimeType);
        expect(player.getLoadMode()).toBe(shaka.Player.LoadMode.SRC_EQUALS);
        expect(parser.stop).toHaveBeenCalled();
      });

      it('does not force native playback on the next load', async () => {
        await player.load(fakeManifestUri, 0, mimeType);
        parser.start.and.callFake(() => Promise.resolve(manifest));
        await player.load(fakeManifestUri, 0, mimeType);
        expect(player.getLoadMode()).toBe(shaka.Player.LoadMode.MEDIA_SOURCE);
      });

      it('defaults to enabled on Apple browsers', () => {
        spyOn(shaka.device.DeviceFactory, 'getDevice').and.returnValue(
            new shaka.device.AppleBrowser());
        const config = shaka.util.PlayerConfiguration.createDefault();
        expect(config.streaming.fallbackToNativeHlsOnMseError).toBe(true);
      });

      it('defaults to disabled on other devices, including WebKit', () => {
        const device = new shaka.device.DefaultBrowser();
        spyOn(shaka.device.DeviceFactory, 'getDevice').and.returnValue(device);
        const engine = spyOn(device, 'getBrowserEngine');
        for (const browserEngine of [
          shaka.device.IDevice.BrowserEngine.WEBKIT,
          shaka.device.IDevice.BrowserEngine.CHROMIUM,
          shaka.device.IDevice.BrowserEngine.GECKO,
        ]) {
          engine.and.returnValue(browserEngine);
          const config = shaka.util.PlayerConfiguration.createDefault();
          expect(config.streaming.fallbackToNativeHlsOnMseError).toBe(false);
        }
      });

      it('can be disabled', async () => {
        player.configure('streaming.fallbackToNativeHlsOnMseError', false);
        await expectAsync(player.load(fakeManifestUri, 0, mimeType))
            .toBeRejectedWith(error);
        expect(drmEngine.setSrcEquals).not.toHaveBeenCalled();
      });

      it('requires native HLS support', async () => {
        video.canPlayType.and.returnValue('');
        await expectAsync(player.load(fakeManifestUri, 0, mimeType))
            .toBeRejectedWith(error);
        expect(drmEngine.setSrcEquals).not.toHaveBeenCalled();
      });

      it('does not retry other errors', async () => {
        error.code = Code.HLS_REQUIRED_ATTRIBUTE_MISSING;
        await expectAsync(player.load(fakeManifestUri, 0, mimeType))
            .toBeRejectedWith(error);
        expect(drmEngine.setSrcEquals).not.toHaveBeenCalled();
      });

      it('does not retry non-HLS loads', async () => {
        shaka.media.ManifestParser.registerParserByMime(fakeMimeType,
            () => parser);
        await expectAsync(player.load(fakeManifestUri, 0, fakeMimeType))
            .toBeRejectedWith(error);
        expect(drmEngine.setSrcEquals).not.toHaveBeenCalled();
      });

      it('retries a failed preload when it is loaded', async () => {
        const preload = await player.preload(fakeManifestUri, 9, mimeType);
        await expectAsync(preload.waitForFinish()).toBeRejectedWith(error);
        await player.load(preload);
        expect(player.getLoadMode()).toBe(shaka.Player.LoadMode.SRC_EQUALS);
        expect(video.currentTime).toBe(9);
        expect(preload.isDestroyed()).toBe(true);
      });

      it('propagates a native failure without retrying again', async () => {
        drmEngine.initForPlayback.and.callFake(() => Promise.reject(error));
        await expectAsync(player.load(fakeManifestUri, 0, mimeType))
            .toBeRejectedWith(error);
        expect(parser.start).toHaveBeenCalledTimes(1);
        expect(drmEngine.initForPlayback).toHaveBeenCalledTimes(1);
      });

      it('does not retry if unloading interrupts cleanup', async () => {
        parser.stop.and.callFake(async () => {
          // Start another operation while the failed preload is destroyed.
          await player.unload(false);
        });
        await expectAsync(player.load(fakeManifestUri, 0, mimeType))
            .toBeRejectedWith(Util.jasmineError(new shaka.util.Error(
                shaka.util.Error.Severity.CRITICAL,
                shaka.util.Error.Category.PLAYER,
                Code.LOAD_INTERRUPTED)));
        expect(drmEngine.setSrcEquals).not.toHaveBeenCalled();
      });
    });

    it('fires keystatuschanged events', async () => {
      const keyStatusChanged = jasmine.createSpy('keyStatusChanged');
      player.addEventListener(
          'keystatuschanged', Util.spyFunc(keyStatusChanged));
      player.createDrmEngine = (playerInterface) => {
        // Call the onKeyStatus on the playerInterface, before load is finished.
        playerInterface.onKeyStatus({
          'aaa': 'usable',
          'bbb': 'output-restricted',
        });
        return drmEngine;
      };
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(keyStatusChanged).toHaveBeenCalled();
    });

    describe('config drm.keepDrmEngineOnDetach', () => {
      const otherManifestUri = 'fake-manifest-uri-2';

      /** @type {!Array<!shaka.test.FakeDrmEngine>} */
      let createdDrmEngines;

      /** @return {shaka.extern.DrmInfo} */
      function makeDrmInfo() {
        return {
          keySystem: 'com.example.fake',
          encryptionScheme: 'cenc',
          licenseServerUri: 'http://example.com',
          persistentStateRequired: false,
          distinctiveIdentifierRequired: false,
          initData: null,
          keyIds: null,
          sessionType: 'temporary',
          serverCertificate: null,
          serverCertificateUri: '',
          audioRobustness: '',
          videoRobustness: '',
        };
      }

      beforeEach(() => {
        createdDrmEngines = [];
        player.createDrmEngine = () => {
          const engine = new shaka.test.FakeDrmEngine();
          createdDrmEngines.push(engine);
          return engine;
        };
      });

      it('does not reuse the DrmEngine by default', async () => {
        await player.load(fakeManifestUri, 0, fakeMimeType);
        createdDrmEngines[0].setDrmInfo(makeDrmInfo());

        await player.detach();
        await player.attach(video);
        await player.load(fakeManifestUri, 0, fakeMimeType);

        expect(createdDrmEngines.length).toBe(2);
        expect(createdDrmEngines[0].destroy).toHaveBeenCalled();
      });

      it('reuses the kept DrmEngine when reloading the same asset',
          async () => {
            player.configure('drm.keepDrmEngineOnDetach', true);

            await player.load(fakeManifestUri, 0, fakeMimeType);
            createdDrmEngines[0].setDrmInfo(makeDrmInfo());

            await player.detach();
            await player.attach(video);
            await player.load(fakeManifestUri, 0, fakeMimeType);

            // No second DrmEngine was created; the first one was reused.
            expect(createdDrmEngines.length).toBe(1);
            expect(createdDrmEngines[0].destroy).not.toHaveBeenCalled();
            expect(createdDrmEngines[0].attach).toHaveBeenCalled();
          });

      it('does not reuse the DrmEngine for a different asset', async () => {
        player.configure('drm.keepDrmEngineOnDetach', true);

        await player.load(fakeManifestUri, 0, fakeMimeType);
        createdDrmEngines[0].setDrmInfo(makeDrmInfo());

        await player.detach();
        await player.attach(video);
        await player.load(otherManifestUri, 0, fakeMimeType);

        expect(createdDrmEngines.length).toBe(2);
        // Not reused, but not evicted yet either -- it's still sitting in
        // the single kept-engine slot, in case the app returns to it.
        expect(createdDrmEngines[0].destroy).not.toHaveBeenCalled();
      });

      it('evicts an unused kept engine once superseded by a new one',
          async () => {
            player.configure('drm.keepDrmEngineOnDetach', true);

            await player.load(fakeManifestUri, 0, fakeMimeType);
            createdDrmEngines[0].setDrmInfo(makeDrmInfo());
            await player.detach();

            await player.attach(video);
            await player.load(otherManifestUri, 0, fakeMimeType);
            createdDrmEngines[1].setDrmInfo(makeDrmInfo());
            // The second asset also negotiates DRM and wants the single
            // kept slot, evicting the first (never reused) kept engine.
            await player.detach();

            expect(createdDrmEngines[0].destroy).toHaveBeenCalled();
            expect(createdDrmEngines[1].destroy).not.toHaveBeenCalled();
          });

      it('does not keep a DrmEngine that never negotiated DRM', async () => {
        player.configure('drm.keepDrmEngineOnDetach', true);

        // Never call setDrmInfo() -- this simulates clear content.
        await player.load(fakeManifestUri, 0, fakeMimeType);

        await player.detach();
        await player.attach(video);
        await player.load(fakeManifestUri, 0, fakeMimeType);

        expect(createdDrmEngines.length).toBe(2);
        expect(createdDrmEngines[0].destroy).toHaveBeenCalled();
      });

      it('survives an intervening load of unrelated clear content',
          async () => {
            player.configure('drm.keepDrmEngineOnDetach', true);

            // Load the main, DRM-protected asset.
            await player.load(fakeManifestUri, 0, fakeMimeType);
            createdDrmEngines[0].setDrmInfo(makeDrmInfo());

            // Detach, and load an unrelated clear asset (e.g. an
            // interstitial ad), simulating another renderer briefly taking
            // over the video element. Its DrmEngine never negotiates DRM.
            await player.detach();
            await player.attach(video);
            await player.load(otherManifestUri, 0, fakeMimeType);
            expect(createdDrmEngines.length).toBe(2);

            // Detach from the clear content and return to the original
            // asset.
            await player.detach();
            await player.attach(video);
            await player.load(fakeManifestUri, 0, fakeMimeType);

            // No third DrmEngine was created; the original was reused.
            // The clear content's own engine was torn down normally, and
            // the original was never disturbed.
            expect(createdDrmEngines.length).toBe(2);
            expect(createdDrmEngines[0].destroy).not.toHaveBeenCalled();
            expect(createdDrmEngines[1].destroy).toHaveBeenCalled();
          });

      it('destroys a kept DrmEngine on player destroy', async () => {
        player.configure('drm.keepDrmEngineOnDetach', true);

        await player.load(fakeManifestUri, 0, fakeMimeType);
        createdDrmEngines[0].setDrmInfo(makeDrmInfo());

        await player.detach();
        await player.destroy();

        expect(createdDrmEngines[0].destroy).toHaveBeenCalled();
      });
    });
  });  // describe('load/unload')


  describe('SCTE-35', () => {
    /** @type {!shaka.test.FakeManifestParser} */
    let parser;

    beforeEach(() => {
      parser = new shaka.test.FakeManifestParser(manifest);
      shaka.media.ManifestParser.registerParserByMime(
          fakeMimeType, () => parser);
    });

    it('exposes discovered messages until unload', async () => {
      const added = jasmine.createSpy('added');
      player.addEventListener('scte35added', Util.spyFunc(added));
      expect(player.getAllScte35Events()).toEqual([]);
      await player.load(fakeManifestUri, 0, fakeMimeType);
      const event = shaka.test.Scte35.event();
      parser.playerInterface.onScte35Event(event);
      expect(added).toHaveBeenCalledTimes(1);
      expect(added.calls.argsFor(0)[0]['detail']).toBe(event);
      expect(player.getAllScte35Events()).toEqual([event]);
      // The same message from a repeated manifest update is not re-reported.
      parser.playerInterface.onScte35Event(shaka.test.Scte35.event());
      expect(added).toHaveBeenCalledTimes(1);
      await player.unload(false);
      expect(player.getAllScte35Events()).toEqual([]);
    });

    it('transfers discovered messages from preload and releases abandoned ones',
        async () => {
          const preload = await player.preload(
              fakeManifestUri, 0, fakeMimeType);
          await preload.waitForFinish();
          const added = jasmine.createSpy('added');
          preload.addEventListener('scte35added', Util.spyFunc(added));
          parser.playerInterface.onScte35Event(shaka.test.Scte35.event());
          expect(added).toHaveBeenCalledTimes(1);
          await player.load(preload);
          expect(player.getAllScte35Events().length).toBe(1);
          await player.unload(false);
          const abandoned = await player.preload(
              fakeManifestUri, 0, fakeMimeType);
          await abandoned.waitForFinish();
          parser.playerInterface.onScte35Event(shaka.test.Scte35.event());
          const timeline = abandoned.getScte35Timeline();
          await abandoned.destroy();
          expect(Array.from(timeline.regions())).toEqual([]);
        });

    it('routes emsg into both dedicated and generic timelines',
        async () => {
          await player.unload(false);
          /** @type {!shaka.media.MediaSourceEngine.PlayerInterface} */
          let sourceInterface;
          player.createMediaSourceEngine = (video, text, playerInterface) => {
            sourceInterface = playerInterface;
            return /** @type {?} */ (mediaSourceEngine);
          };
          const added = jasmine.createSpy('added');
          player.addEventListener('scte35added', Util.spyFunc(added));
          await player.load(fakeManifestUri, 0, fakeMimeType);
          sourceInterface.onEmsg(shaka.test.Scte35.emsg());
          sourceInterface.onEmsg(shaka.test.Scte35.emsg());
          expect(added).toHaveBeenCalledTimes(1);
          expect(player.getAllScte35Events().length).toBe(1);
          expect(player.getAllEmsgRegions().length).toBe(1);
        });
  });

  describe(`get ID3 related methods`, () => {
    it('return null when not loaded', () => {
      expect(player.getAllMetadataRegions()).toEqual([]);
      expect(player.getAllEmsgRegions()).toEqual([]);
      expect(player.getAllTimelineRegions()).toEqual([]);
    });

    it('return timelines when loaded with MSE', async () => {
      await player.load(fakeManifestUri, 0, fakeMimeType);
      const isIterable = (obj) => {
        return (Symbol.iterator in Object(obj));
      };
      const metadataRegions = player.getAllMetadataRegions();
      const emsgRegions = player.getAllEmsgRegions();
      const timelineRegions = player.getAllTimelineRegions();
      expect(isIterable(metadataRegions)).toBeTruthy();
      expect(isIterable(emsgRegions)).toBeTruthy();
      expect(isIterable(timelineRegions)).toBeTruthy();
    });
  });

  describe('getConfiguration', () => {
    it('returns a copy of the configuration', () => {
      const config1 = player.getConfiguration();
      config1.streaming.bufferBehind = -99;
      const config2 = player.getConfiguration();
      expect(config1.streaming.bufferBehind).not.toBe(
          config2.streaming.bufferBehind);
    });
  });

  it('getNonDefaultConfiguration', () => {
    player.configure({
      manifest: {
        disableThumbnails: true,
      },
      drm: {
        retryParameters: {backoffFactor: 5},
      },
    });
    const nonDefaultConfiguration = player.getNonDefaultConfiguration();
    const config = player.getConfiguration();
    expect(nonDefaultConfiguration).not.toBe(config);
    expect(nonDefaultConfiguration['mediaSource']).toBeUndefined();
    expect(nonDefaultConfiguration['manifest']['availabilityWindowOverride'])
        .toBeUndefined();
  });

  it('configurationForLowLatency and getConfigurationForLowLatency', () => {
    let configurationForLowLatency = player.getConfigurationForLowLatency();
    expect(configurationForLowLatency).not.toBeNull();
    player.configurationForLowLatency({
      ignoreHardwareResolution: true,
    });
    configurationForLowLatency = player.getConfigurationForLowLatency();
    expect(configurationForLowLatency).not.toBeNull();
    expect(configurationForLowLatency['ignoreHardwareResolution']).toBeTruthy();
  });

  describe('configure', () => {
    /** @type {jasmine.Spy} */
    let onConfigurationChanged;

    beforeEach(() => {
      onConfigurationChanged = jasmine.createSpy('onConfigurationChanged');
      player.addEventListener('configurationchanged',
          Util.spyFunc(onConfigurationChanged));
    });

    it('overwrites defaults', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      const defaultConfig = player.getConfiguration();
      // Make sure the default differs from our test value:
      expect(defaultConfig.drm.retryParameters.backoffFactor).not.toBe(5);
      expect(defaultConfig.manifest.retryParameters.backoffFactor).not.toBe(5);

      player.configure({
        drm: {
          retryParameters: {backoffFactor: 5},
        },
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      const newConfig = player.getConfiguration();
      // Make sure we changed the backoff for DRM, but not for manifests:
      expect(newConfig.drm.retryParameters.backoffFactor).toBe(5);
      expect(newConfig.manifest.retryParameters.backoffFactor).not.toBe(5);
    });

    it('translates the deprecated supportsMultipleMediaElements', () => {
      player.configure('ads.supportsMultipleMediaElements', false);
      let ads = player.getConfiguration().ads;
      expect(ads.maxConcurrentMediaElements).toBe(1);
      expect('supportsMultipleMediaElements' in ads).toBe(false);

      player.configure({ads: {supportsMultipleMediaElements: true}});
      expect(player.getConfiguration().ads.maxConcurrentMediaElements)
          .toBe(4);

      // The new configuration wins over the deprecated one.
      player.configure({
        ads: {
          supportsMultipleMediaElements: true,
          maxConcurrentMediaElements: 2,
        },
      });
      ads = player.getConfiguration().ads;
      expect(ads.maxConcurrentMediaElements).toBe(2);
    });

    it('reverts to defaults when undefined is given', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      player.configure({
        streaming: {
          retryParameters: {backoffFactor: 5},
          bufferBehind: 7,
        },
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      let newConfig = player.getConfiguration();
      expect(newConfig.streaming.retryParameters.backoffFactor).toBe(5);
      expect(newConfig.streaming.bufferBehind).toBe(7);

      player.configure({
        streaming: {
          retryParameters: undefined,
        },
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);

      newConfig = player.getConfiguration();
      expect(newConfig.streaming.retryParameters.backoffFactor).not.toBe(5);
      expect(newConfig.streaming.bufferBehind).toBe(7);

      player.configure({streaming: undefined});
      newConfig = player.getConfiguration();
      expect(newConfig.streaming.bufferBehind).not.toBe(7);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(3);
    });

    it('restricts the types of config values', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      logErrorSpy.and.stub();
      const defaultConfig = player.getConfiguration();

      // Try a bogus bufferBehind (string instead of number)
      player.configure({
        streaming: {bufferBehind: '77'},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      let newConfig = player.getConfiguration();
      expect(newConfig).toEqual(defaultConfig);
      expect(logErrorSpy).toHaveBeenCalledWith(
          stringContaining('.streaming.bufferBehind'));

      // Try a bogus streaming config (number instead of Object)
      logErrorSpy.calls.reset();
      player.configure({
        drm: 5,
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);

      newConfig = player.getConfiguration();
      expect(newConfig).toEqual(defaultConfig);
      expect(logErrorSpy).toHaveBeenCalledWith(
          stringContaining('.drm'));
    });

    it('accepts synchronous function values for async function fields', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      const defaultConfig = player.getConfiguration();

      // Make sure the default is async, or the test is invalid.
      const AsyncFunction = (async () => {}).constructor;
      expect(defaultConfig.offline.trackSelectionCallback.constructor)
          .toBe(AsyncFunction);

      // Try a synchronous callback.
      player.configure('offline.trackSelectionCallback', () => {});
      // If this fails, an error log will trigger test failure.

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);
    });

    it('expands dictionaries that allow arbitrary keys', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      player.configure({
        drm: {servers: {'com.widevine.alpha': 'http://foo/widevine'}},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      let newConfig = player.getConfiguration();
      expect(newConfig.drm.servers).toEqual({
        'com.widevine.alpha': 'http://foo/widevine',
      });

      player.configure({
        drm: {servers: {'com.microsoft.playready': 'http://foo/playready'}},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);

      newConfig = player.getConfiguration();
      expect(newConfig.drm.servers).toEqual({
        'com.widevine.alpha': 'http://foo/widevine',
        'com.microsoft.playready': 'http://foo/playready',
      });
    });

    it('expands dictionaries but still restricts their values', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      // Try a bogus server value (number instead of string)
      logErrorSpy.and.stub();
      player.configure({
        drm: {servers: {'com.widevine.alpha': 7}},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      let newConfig = player.getConfiguration();
      expect(newConfig.drm.servers).toEqual({});
      expect(logErrorSpy).toHaveBeenCalledWith(
          stringContaining('.drm.servers.com.widevine.alpha'));

      // Try a valid advanced config.
      logErrorSpy.calls.reset();
      player.configure({
        drm: {advanced: {'ks1': {distinctiveIdentifierRequired: true}}},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);

      newConfig = player.getConfiguration();
      expect(newConfig.drm.advanced).toEqual({
        'ks1': jasmine.objectContaining({distinctiveIdentifierRequired: true}),
      });
      expect(logErrorSpy).not.toHaveBeenCalled();
      const lastGoodConfig = newConfig;

      // Try an invalid advanced config key.
      player.configure({
        drm: {advanced: {'ks1': {bogus: true}}},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(3);

      newConfig = player.getConfiguration();
      expect(newConfig).toEqual(lastGoodConfig);
      expect(logErrorSpy).toHaveBeenCalledWith(
          stringContaining('.drm.advanced.ks1.bogus'));
    });

    it('removes dictionary entries when undefined is given', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      player.configure({
        drm: {
          servers: {
            'com.widevine.alpha': 'http://foo/widevine',
            'com.microsoft.playready': 'http://foo/playready',
          },
        },
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      let newConfig = player.getConfiguration();
      expect(newConfig.drm.servers).toEqual({
        'com.widevine.alpha': 'http://foo/widevine',
        'com.microsoft.playready': 'http://foo/playready',
      });

      player.configure({
        drm: {servers: {'com.widevine.alpha': undefined}},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);

      newConfig = player.getConfiguration();
      expect(newConfig.drm.servers).toEqual({
        'com.microsoft.playready': 'http://foo/playready',
      });

      player.configure({
        drm: {servers: undefined},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(3);

      newConfig = player.getConfiguration();
      expect(newConfig.drm.servers).toEqual({});
    });

    it('checks the number of arguments to functions', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      const goodFailureCallback = (error) => {};
      const badFailureCallback1 = () => {};  // too few args
      const badFailureCallback2 = (x, y) => {};  // too many args

      // Takes good callback.
      player.configure({
        streaming: {failureCallback: goodFailureCallback},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      let newConfig = player.getConfiguration();
      expect(newConfig.streaming.failureCallback).toBe(goodFailureCallback);
      expect(logWarnSpy).not.toHaveBeenCalled();

      // Warns about bad callback #1, still takes it.
      logWarnSpy.calls.reset();
      player.configure({
        streaming: {failureCallback: badFailureCallback1},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);

      newConfig = player.getConfiguration();
      expect(newConfig.streaming.failureCallback).toBe(badFailureCallback1);
      expect(logWarnSpy).toHaveBeenCalledWith(
          stringContaining('.streaming.failureCallback'));

      // Warns about bad callback #2, still takes it.
      logWarnSpy.calls.reset();
      player.configure({
        streaming: {failureCallback: badFailureCallback2},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(3);

      newConfig = player.getConfiguration();
      expect(newConfig.streaming.failureCallback).toBe(badFailureCallback2);
      expect(logWarnSpy).toHaveBeenCalledWith(
          stringContaining('.streaming.failureCallback'));

      // Resets to default if undefined.
      logWarnSpy.calls.reset();
      player.configure({
        streaming: {failureCallback: undefined},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(4);

      newConfig = player.getConfiguration();
      expect(newConfig.streaming.failureCallback).not.toBe(badFailureCallback2);
    });

    // Regression test for https://github.com/shaka-project/shaka-player/issues/784
    it('does not throw when overwriting serverCertificate', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      player.configure({
        drm: {
          advanced: {
            'com.widevine.alpha': {
              serverCertificate: new Uint8Array(1),
            },
          },
        },
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      player.configure({
        drm: {
          advanced: {
            'com.widevine.alpha': {
              serverCertificate: new Uint8Array(2),
            },
          },
        },
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);
    });

    it('checks the type of serverCertificate', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      logErrorSpy.and.stub();

      player.configure({
        drm: {
          advanced: {
            'com.widevine.alpha': {
              serverCertificate: null,
            },
          },
        },
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      expect(logErrorSpy).toHaveBeenCalledWith(
          stringContaining('.serverCertificate'));

      logErrorSpy.calls.reset();
      player.configure({
        drm: {
          advanced: {
            'com.widevine.alpha': {
              serverCertificate: 'foobar',
            },
          },
        },
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);

      expect(logErrorSpy).toHaveBeenCalledWith(
          stringContaining('.serverCertificate'));
    });

    it('does not throw when null appears instead of an object', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      logErrorSpy.and.stub();

      player.configure({
        drm: {advanced: null},
      });

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      expect(logErrorSpy).toHaveBeenCalledWith(
          stringContaining('.drm.advanced'));
    });

    it('configures play and seek range for VOD', async () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      const timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(true);
      timeline.setDuration(300);
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1);
        });
      });
      goog.asserts.assert(manifest, 'manifest must be non-null');

      player.configure({playRangeStart: 5, playRangeEnd: 10});
      await player.load(fakeManifestUri, 0, fakeMimeType);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      const seekRange = player.seekRange();
      expect(seekRange.start).toBe(5);
      expect(seekRange.end).toBe(10);
    });

    // Test for https://github.com/shaka-project/shaka-player/issues/4026
    it('configures play and seek range with notifySegments', async () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      const timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(true);
      // This duration is used by useSegmentTemplate below to decide how many
      // references to generate.
      timeline.setDuration(300);
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.useSegmentTemplate(
                '$Number$.mp4', /* segmentDuration= */ 10);
          });
        });
      });
      goog.asserts.assert(manifest, 'manifest must be non-null');

      // Explicitly notify the timeline of the segment references.
      const videoStream = manifest.variants[0].video;
      await videoStream.createSegmentIndex();
      goog.asserts.assert(videoStream.segmentIndex,
          'SegmentIndex must be non-null');
      const references = Array.from(videoStream.segmentIndex);
      goog.asserts.assert(references.length != 0,
          'Must have references for this test!');
      timeline.notifySegments(references);

      player.configure({playRangeStart: 5, playRangeEnd: 10});
      await player.load(fakeManifestUri, 0, fakeMimeType);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      const seekRange = player.seekRange();
      expect(seekRange.start).toBe(5);
      expect(seekRange.end).toBe(10);
    });

    it('configures play and seek range after playback starts', async () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      const timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(true);
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1);
        });
      });
      goog.asserts.assert(manifest, 'manifest must be non-null');
      await player.load(fakeManifestUri, 0, fakeMimeType);
      const seekRange = player.seekRange();
      expect(seekRange.start).toBe(0);
      expect(seekRange.end).toBe(Infinity);

      // Change the configuration after the playback starts.
      player.configure({playRangeStart: 5, playRangeEnd: 10});

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      const seekRange2 = player.seekRange();
      expect(seekRange2.start).toBe(5);
      expect(seekRange2.end).toBe(10);
    });

    it('does not switch for plain configuration changes', async () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      await player.load(fakeManifestUri, 0, fakeMimeType);
      streamingEngine.switchVariant.calls.reset();

      player.configure({abr: {enabled: false}});
      player.configure({streaming: {bufferingGoal: 9001}});

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);

      // Delay to ensure that the switch would have been called.
      await shaka.test.Util.shortDelay();

      expect(streamingEngine.switchVariant).not.toHaveBeenCalled();
    });

    it('accepts parameters in a (fieldName, value) format', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      const oldConfig = player.getConfiguration();
      const oldDelayLicense = oldConfig.drm.delayLicenseRequestUntilPlayed;
      const oldSwitchInterval = oldConfig.abr.switchInterval;
      const oldPreferredAudio = oldConfig.preferredAudio;

      expect(oldDelayLicense).toBe(false);
      expect(oldSwitchInterval).toBe(8);
      expect(oldPreferredAudio.map((p) => p.language)).toEqual(['en']);

      player.configure('drm.delayLicenseRequestUntilPlayed', true);
      player.configure('abr.switchInterval', 10);
      player.configure('preferredAudio', [
        {
          language: 'fr',
          role: '',
          label: '',
          channelCount: 0,
          codec: '',
        },
      ]);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(3);

      const newConfig = player.getConfiguration();
      const newDelayLicense = newConfig.drm.delayLicenseRequestUntilPlayed;
      const newSwitchInterval = newConfig.abr.switchInterval;
      const newPreferredAudio = newConfig.preferredAudio;

      expect(newDelayLicense).toBe(true);
      expect(newSwitchInterval).toBe(10);
      expect(newPreferredAudio.map((p) => p.language)).toEqual(['fr']);
    });

    it('accepts escaped "." in names', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      const convert = (name, value) => {
        return shaka.util.ConfigUtils.convertToConfigObject(name, value);
      };

      expect(convert('foo', 1)).toEqual({foo: 1});
      expect(convert('foo.bar', 1)).toEqual({foo: {bar: 1}});
      expect(convert('foo..bar', 1)).toEqual({foo: {'': {bar: 1}}});
      expect(convert('foo.bar.baz', 1)).toEqual({foo: {bar: {baz: 1}}});
      expect(convert('foo.bar\\.baz', 1)).toEqual({foo: {'bar.baz': 1}});
      expect(convert('foo.baz.', 1)).toEqual({foo: {baz: {'': 1}}});
      expect(convert('foo.baz\\.', 1)).toEqual({foo: {'baz.': 1}});
      expect(convert('foo\\.bar', 1)).toEqual({'foo.bar': 1});
      expect(convert('.foo', 1)).toEqual({'': {foo: 1}});
      expect(convert('\\.foo', 1)).toEqual({'.foo': 1});
    });

    it('returns whether the config was valid', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      logErrorSpy.and.stub();
      expect(player.configure({streaming: {bufferBehind: '77'}})).toBe(false);
      expect(player.configure({streaming: {bufferBehind: 77}})).toBe(true);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);
    });

    it('still sets other fields when there are errors', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      logErrorSpy.and.stub();

      const changes = {
        manifest: {foobar: false},
        streaming: {bufferBehind: 77},
      };
      expect(player.configure(changes)).toBe(false);

      const newConfig = player.getConfiguration();
      expect(newConfig.streaming.bufferBehind).toBe(77);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);
    });

    // https://github.com/shaka-project/shaka-player/issues/1524
    it('does not pollute other advanced DRM configs', () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      player.configure('drm.advanced.foo', {});
      player.configure('drm.advanced.bar', {});
      const fooConfig1 = player.getConfiguration().drm.advanced['foo'];
      const barConfig1 = player.getConfiguration().drm.advanced['bar'];
      expect(fooConfig1.distinctiveIdentifierRequired).toBe(false);
      expect(barConfig1.distinctiveIdentifierRequired).toBe(false);

      player.configure('drm.advanced.foo.distinctiveIdentifierRequired', true);
      const fooConfig2 = player.getConfiguration().drm.advanced['foo'];
      const barConfig2 = player.getConfiguration().drm.advanced['bar'];
      expect(fooConfig2.distinctiveIdentifierRequired).toBe(true);
      expect(barConfig2.distinctiveIdentifierRequired).toBe(false);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(3);
    });

    it('allow update preferredVideo hdrLevel on the fly', async () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      const timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(true);
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.hdr = 'SDR';
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.hdr = 'PQ';
          });
        });
      });
      goog.asserts.assert(manifest, 'manifest must be non-null');
      player.configure('preferredVideo', [
        {
          role: '',
          label: '',
          codec: '',
          hdrLevel: 'SDR',
          layout: '',
        },
      ]);
      await player.load(fakeManifestUri, 0, fakeMimeType);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      streamingEngine.switchVariant.calls.reset();

      // Change the configuration after the playback starts.
      player.configure('preferredVideo', [
        {
          role: '',
          label: '',
          codec: '',
          hdrLevel: 'PQ',
          layout: '',
        },
      ]);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);

      // Delay to ensure that the switch would have been called.
      await shaka.test.Util.shortDelay();

      expect(streamingEngine.switchVariant).toHaveBeenCalled();
    });

    it('allow update preferredVideo layout on the fly', async () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      const timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(true);
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.videoLayout = 'CH-STEREO';
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.videoLayout = 'CH-MONO';
          });
        });
      });
      goog.asserts.assert(manifest, 'manifest must be non-null');
      player.configure('preferredVideo', [
        {
          role: '',
          label: '',
          codec: '',
          hdrLevel: '',
          layout: 'CH-STEREO',
        },
      ]);
      await player.load(fakeManifestUri, 0, fakeMimeType);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      streamingEngine.switchVariant.calls.reset();

      // Change the configuration after the playback starts.
      player.configure('preferredVideo', [
        {
          role: '',
          label: '',
          codec: '',
          hdrLevel: '',
          layout: 'CH-MONO',
        },
      ]);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);

      // Delay to ensure that the switch would have been called.
      await shaka.test.Util.shortDelay();

      expect(streamingEngine.switchVariant).toHaveBeenCalled();
    });

    it('allow update preferredAudio spatialAudio on the fly', async () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      const timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(true);
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addAudio(1, (stream) => {
            stream.spatialAudio = false;
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addAudio(3, (stream) => {
            stream.spatialAudio = true;
          });
        });
      });
      goog.asserts.assert(manifest, 'manifest must be non-null');
      player.configure('preferredAudio', [
        {
          language: '',
          role: '',
          label: '',
          channelCount: 0,
          codec: '',
          spatialAudio: false,
        },
      ]);
      await player.load(fakeManifestUri, 0, fakeMimeType);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      streamingEngine.switchVariant.calls.reset();

      // Change the configuration after the playback starts.
      player.configure('preferredAudio', [
        {
          language: '',
          role: '',
          label: '',
          channelCount: 0,
          codec: '',
          spatialAudio: true,
        },
      ]);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);

      // Delay to ensure that the switch would have been called.
      await shaka.test.Util.shortDelay();

      expect(streamingEngine.switchVariant).toHaveBeenCalled();
    });

    it('allow update preferredVideo role on the fly', async () => {
      expect(onConfigurationChanged).not.toHaveBeenCalled();

      const timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(true);
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.roles = ['main'];
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.roles = ['sign'];
          });
        });
      });
      goog.asserts.assert(manifest, 'manifest must be non-null');
      player.configure('preferredVideo', [
        {
          role: 'main',
          label: '',
          codec: '',
          hdrLevel: '',
          layout: '',
        },
      ]);
      await player.load(fakeManifestUri, 0, fakeMimeType);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(1);

      streamingEngine.switchVariant.calls.reset();

      // Change the configuration after the playback starts.
      player.configure('preferredVideo', [
        {
          role: 'sign',
          label: '',
          codec: '',
          hdrLevel: '',
          layout: '',
        },
      ]);

      expect(onConfigurationChanged).toHaveBeenCalledTimes(2);

      // Delay to ensure that the switch would have been called.
      await shaka.test.Util.shortDelay();

      expect(streamingEngine.switchVariant).toHaveBeenCalled();
    });
  });

  for (const [method, start] of Object.entries({
    load: () => player.load(fakeManifestUri, 0, fakeMimeType),
    preload: () => player.preload(fakeManifestUri, 0, fakeMimeType),
  })) {
    it('interrupts ' + method + ' during hardware resolution detection',
        async () => {
          player.configure('ignoreHardwareResolution', false);
          const device = shaka.device.DeviceFactory.getDevice();
          const started = Promise.withResolvers();
          const resolution = Promise.withResolvers();
          spyOn(device, 'detectMaxHardwareResolution').and.callFake(() => {
            started.resolve();
            return resolution.promise;
          });

          const interrupted = expectAsync(start()).toBeRejectedWith(
              jasmine.objectContaining({
                code: shaka.util.Error.Code.LOAD_INTERRUPTED,
              }));
          await started.promise;
          await player.destroy();
          resolution.resolve({width: 1920, height: 1080});
          await interrupted;
        });
  }

  describe('automatic next URL preloading', () => {
    const nextUrl = 'next-manifest';

    beforeEach(async () => {
      goog.asserts.assert(manifest, 'Manifest should be non-null');
      manifest.nextUrl = nextUrl;
      player.configure('streaming.preloadNextUrlWindow', 30);
      await player.load(fakeManifestUri, 0, fakeMimeType);
      spyOn(player, 'seekRange').and.returnValue({start: 0, end: 20});
      video.currentTime = 19;
    });

    function makeHttpError() {
      return new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.BAD_HTTP_STATUS, nextUrl, 404);
    }

    it('handles destruction during MIME type detection', async () => {
      const response = networkingEngine.delayNextRequest();
      networkingEngine.setHeaders(nextUrl, {'content-type': fakeMimeType});
      const task = video.on['timeupdate']();
      expect(networkingEngine.request).toHaveBeenCalledWith(
          shaka.net.NetworkingEngine.RequestType.MANIFEST,
          jasmine.objectContaining({method: 'HEAD', uris: [nextUrl]}));

      await player.destroy();
      response.resolve();
      await expectAsync(task).toBeResolved();
      expect(logWarnSpy).not.toHaveBeenCalledWith(
          'Failed to preload the next URL', jasmine.anything());
    });

    it('falls back to the next URL after a failed MIME lookup', async () => {
      const error = makeHttpError();
      networkingEngine.setResponse(nextUrl, () => Promise.reject(error));
      const load = spyOn(player, 'load').and.returnValue(Promise.resolve());

      await video.on['timeupdate']();
      expect(logWarnSpy).toHaveBeenCalledWith(
          'Failed to preload the next URL', error);
      video.on['ended']();
      expect(load).toHaveBeenCalledWith(nextUrl);
    });

    it('reuses a live preload manager for the next URL', async () => {
      networkingEngine.setHeaders(nextUrl, {'content-type': fakeMimeType});
      const preload = spyOn(player, 'preload').and.callThrough();
      await video.on['timeupdate']();
      const manager = await preload.calls.mostRecent().returnValue;
      await manager.waitForFinish();

      const load = spyOn(player, 'load').and.callThrough();
      await video.on['ended']();

      expect(load).toHaveBeenCalledWith(manager);
      expect(player.getAssetUri()).toBe(nextUrl);
    });

    it('loads the URL if the preload destroyed itself', async () => {
      networkingEngine.setHeaders(nextUrl, {'content-type': fakeMimeType});
      const parser = new shaka.test.FakeManifestParser(manifest);
      const failed = Promise.withResolvers();
      parser.start.and.callFake((uri, playerInterface) => {
        playerInterface.onError(makeHttpError());
        failed.resolve();
        return new Promise(() => {});
      });
      shaka.media.ManifestParser.registerParserByMime(
          fakeMimeType, () => parser);

      await video.on['timeupdate']();
      await failed.promise;
      shaka.media.ManifestParser.registerParserByMime(
          fakeMimeType, () => new shaka.test.FakeManifestParser(manifest));
      await video.on['ended']();

      expect(player.getAssetUri()).toBe(nextUrl);
      expect(onError).not.toHaveBeenCalled();
    });

    it('loads the URL if the preload parser rejects start', async () => {
      networkingEngine.setHeaders(nextUrl, {'content-type': fakeMimeType});
      const error = makeHttpError();
      const parser = new shaka.test.FakeManifestParser(manifest);
      parser.start.and.callFake(() => Promise.reject(error));
      shaka.media.ManifestParser.registerParserByMime(
          fakeMimeType, () => parser);

      const preload = spyOn(player, 'preload').and.callThrough();
      await video.on['timeupdate']();
      const manager = await preload.calls.mostRecent().returnValue;
      await expectAsync(manager.waitForFinish()).toBeRejectedWith(error);

      shaka.media.ManifestParser.registerParserByMime(
          fakeMimeType, () => new shaka.test.FakeManifestParser(manifest));
      await video.on['ended']();

      expect(player.getAssetUri()).toBe(nextUrl);
      expect(onError).not.toHaveBeenCalled();
    });

    it('reports a failed load of the next URL once', async () => {
      onError.and.stub();
      const error = makeHttpError();
      networkingEngine.setResponse(nextUrl, () => Promise.reject(error));

      await video.on['ended']();

      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(
          jasmine.objectContaining({detail: error}));
    });

    it('does not repeat an error reported by the parser', async () => {
      onError.and.stub();
      networkingEngine.setHeaders(nextUrl, {'content-type': fakeMimeType});
      const error = makeHttpError();
      const parser = new shaka.test.FakeManifestParser(manifest);
      parser.start.and.callFake((uri, playerInterface) => {
        playerInterface.onError(error);
        return new Promise(() => {});
      });
      shaka.media.ManifestParser.registerParserByMime(
          fakeMimeType, () => parser);

      await video.on['ended']();

      expect(onError).toHaveBeenCalledTimes(1);
      expect(onError).toHaveBeenCalledWith(
          jasmine.objectContaining({detail: error}));
    });

    it('ignores an interrupted load of the next URL', async () => {
      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.PLAYER,
          shaka.util.Error.Code.LOAD_INTERRUPTED);
      const load = spyOn(player, 'load').and.callFake(
          () => Promise.reject(error));

      await video.on['ended']();

      expect(load).toHaveBeenCalledWith(nextUrl);
      expect(onError).not.toHaveBeenCalled();
    });
  });

  describe('preload', () => {
    it('interrupts preload during MIME type detection', async () => {
      const response = networkingEngine.delayNextRequest();
      networkingEngine.setHeaders(fakeManifestUri, {
        'content-type': fakeMimeType,
      });
      const preload = player.preload(fakeManifestUri);
      expect(networkingEngine.request).toHaveBeenCalledWith(
          shaka.net.NetworkingEngine.RequestType.MANIFEST,
          jasmine.objectContaining({method: 'HEAD'}));

      const interrupted = expectAsync(preload).toBeRejectedWith(
          jasmine.objectContaining({
            code: shaka.util.Error.Code.LOAD_INTERRUPTED,
          }));
      await player.destroy();
      response.resolve();
      await interrupted;
    });

    it('rejects preload after player destruction', async () => {
      await player.destroy();
      await expectAsync(player.preload(fakeManifestUri, 0, fakeMimeType))
          .toBeRejectedWith(jasmine.objectContaining({
            code: shaka.util.Error.Code.LOAD_INTERRUPTED,
          }));
    });

    for (const [method, destroy] of Object.entries({
      destroyAllPreloads: () => player.destroyAllPreloads(),
      destroy: () => player.destroy(),
    })) {
      it(method + ' waits for ongoing preload cleanup', async () => {
        const parser = new shaka.test.FakeManifestParser(manifest);
        const stopped = Promise.withResolvers();
        parser.stop.and.returnValue(stopped.promise);
        shaka.media.ManifestParser.registerParserByMime(
            fakeMimeType, () => parser);

        const preload = await player.preload(fakeManifestUri, 0, fakeMimeType);
        await preload.waitForFinish();
        const cleanup = preload.destroy();
        expect(parser.stop).toHaveBeenCalledTimes(1);

        const done = new shaka.test.StatusPromise(destroy().then(() => {
          expect(drmEngine.destroy).toHaveBeenCalledTimes(1);
        }));
        await Util.delay(0.1);
        expect(done.status).toBe('pending');

        stopped.resolve();
        await Util.shortDelay();
        expect(done.status).toBe('resolved');
        await Promise.all([cleanup, done]);
        expect(parser.stop).toHaveBeenCalledTimes(1);
      });
    }

    it('stops the parser only once across repeated destroy calls', async () => {
      const parser = new shaka.test.FakeManifestParser(manifest);
      const stopped = Promise.withResolvers();
      parser.stop.and.returnValue(stopped.promise);
      shaka.media.ManifestParser.registerParserByMime(
          fakeMimeType, () => parser);

      const preload = await player.preload(fakeManifestUri, 0, fakeMimeType);
      await preload.waitForFinish();

      const first = preload.destroy();
      const second = new shaka.test.StatusPromise(preload.destroy());
      await Util.shortDelay();
      expect(second.status).toBe('pending');
      stopped.resolve();
      await Promise.all([first, second]);

      await preload.destroy();
      expect(parser.stop).toHaveBeenCalledTimes(1);
    });

    it('does not parse the manifest if destroyed right after starting',
        async () => {
          const parser = new shaka.test.FakeManifestParser(manifest);
          shaka.media.ManifestParser.registerParserByMime(
              fakeMimeType, () => parser);

          // Get a preload that has not started yet.
          // eslint-disable-next-line no-restricted-syntax
          const startSpy = spyOn(shaka.media.PreloadManager.prototype, 'start');
          const preload = await player.preload(fakeManifestUri, 0,
              fakeMimeType);

          // Destroy it before it creates its parser.
          startSpy.and.callThrough();
          preload.start();
          preload.destroy();
          await Util.shortDelay();

          expect(parser.start).not.toHaveBeenCalled();
          await expectAsync(preload.waitForFinish()).toBeRejectedWith(
              jasmine.objectContaining({
                code: shaka.util.Error.Code.PRELOAD_DESTROYED,
              }));
        });

    it('stops the parser once if the app destroys a preload during load',
        async () => {
          const parser = new shaka.test.FakeManifestParser(manifest);
          parser.start.and.returnValue(new Promise(() => {}));
          shaka.media.ManifestParser.registerParserByMime(
              fakeMimeType, () => parser);

          const preload = await player.preload(fakeManifestUri, 0,
              fakeMimeType);
          const load = player.load(preload);
          // Let load() start waiting for the stalled manifest.
          await Util.shortDelay();
          const rejected = expectAsync(load).toBeRejectedWith(
              jasmine.objectContaining({
                code: shaka.util.Error.Code.PRELOAD_DESTROYED,
              }));
          await preload.destroy();
          await rejected;
          expect(parser.stop).toHaveBeenCalledTimes(1);
        });

    it('destroys the DRM engine even if parser.stop() fails', async () => {
      const parser = new shaka.test.FakeManifestParser(manifest);
      parser.stop.and.callFake(() => Promise.reject(new Error('stop failed')));
      shaka.media.ManifestParser.registerParserByMime(
          fakeMimeType, () => parser);

      const preload = await player.preload(fakeManifestUri, 0, fakeMimeType);
      await preload.waitForFinish();
      await preload.destroy();

      expect(drmEngine.destroy).toHaveBeenCalledTimes(1);
    });

    it('rejects pending waits when the preload is destroyed', async () => {
      const parser = new shaka.test.FakeManifestParser(manifest);
      parser.start.and.returnValue(new Promise(() => {}));
      shaka.media.ManifestParser.registerParserByMime(
          fakeMimeType, () => parser);

      const preload = await player.preload(fakeManifestUri, 0, fakeMimeType);
      const manifestWait = preload.waitForManifest();
      const finishWait = preload.waitForFinish();
      await preload.destroy();

      const expected = Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.PLAYER,
          shaka.util.Error.Code.PRELOAD_DESTROYED));
      await expectAsync(manifestWait).toBeRejectedWith(expected);
      await expectAsync(finishWait).toBeRejectedWith(expected);
    });

    it('performs tasks during preload and not load', async () => {
      const preloadManager = await player.preload(
          fakeManifestUri, 0, fakeMimeType);
      await preloadManager.waitForFinish();
      shaka.media.ManifestParser.registerParserByMime(fakeMimeType, fail);
      await player.load(preloadManager);
    });

    it('does not leave a failed preload unhandled', async () => {
      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.BAD_HTTP_STATUS);
      const parser = new shaka.test.FakeManifestParser(manifest);
      parser.start.and.callFake(() => Promise.reject(error));
      shaka.media.ManifestParser.registerParserByMime(
          fakeMimeType, () => parser);

      const preloadManager = await player.preload(
          fakeManifestUri, 0, fakeMimeType);
      // Let the preload fail before anything waits on it.
      await shaka.test.Util.shortDelay();

      await expectAsync(preloadManager.waitForFinish())
          .toBeRejectedWith(shaka.test.Util.jasmineError(error));
      await preloadManager.destroy();
    });

    it('reports no bandwidth estimate before the first load', async () => {
      // Regression test for #10824: before load() creates the AbrManager,
      // asking for the estimate threw and broke Content Steering reloads.
      const parser = new shaka.test.FakeManifestParser(manifest);
      shaka.media.ManifestParser.registerParserByMime(
          fakeMimeType, () => parser);

      const preloadManager = await player.preload(
          fakeManifestUri, 0, fakeMimeType);
      await preloadManager.waitForFinish();

      expect(parser.playerInterface.getBandwidthEstimate()).toBeNaN();
      await preloadManager.destroy();
    });

    describe('initial variant choice', () => {
      // See #10825.
      it('starts from the playing asset\'s bandwidth estimate', async () => {
        await player.load(fakeManifestUri, 0, fakeMimeType);
        abrManager.getBandwidthEstimate.and.returnValue(30e6);
        // The test AbrManager is shared with the player, so only look at the
        // calls made for the preload.
        abrManager.configure.calls.reset();

        const preloadManager = await player.preload(
            fakeManifestUri, 0, fakeMimeType);
        await preloadManager.waitForFinish();

        expect(abrManager.configure).toHaveBeenCalledWith(
            jasmine.objectContaining({
              defaultBandwidthEstimate: 30e6,
              useNetworkInformation: false,
            }));
        await preloadManager.destroy();
      });

      it('keeps the configured ABR settings before any load', async () => {
        const preloadManager = await player.preload(
            fakeManifestUri, 0, fakeMimeType);
        await preloadManager.waitForFinish();

        expect(abrManager.configure).toHaveBeenCalledWith(
            player.getConfiguration().abr);
        await preloadManager.destroy();
      });
    });

    describe('prefetches the segment that contains the start time', () => {
      const segmentType = shaka.net.NetworkingEngine.RequestType.SEGMENT;

      beforeEach(() => {
        const timeline = new shaka.media.PresentationTimeline(300, 0);
        timeline.setStatic(true);
        // This duration is used by useSegmentTemplate below to decide how many
        // references to generate.
        timeline.setDuration(300);
        manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.presentationTimeline = timeline;
          manifest.addVariant(0, (variant) => {
            variant.addVideo(1, (stream) => {
              stream.useSegmentTemplate(
                  'video-%d.mp4', /* segmentDuration= */ 10);
            });
          });
        });
      });

      it('when starting from the beginning', async () => {
        const preloadManager = await player.preload(
            fakeManifestUri, 0, fakeMimeType);
        await preloadManager.waitForFinish();

        networkingEngine.expectRequest('video-0.mp4', segmentType);
        networkingEngine.expectNoRequest('video-1.mp4', segmentType);
        await preloadManager.destroy();
      });

      it('when starting mid-stream', async () => {
        // The segment at index 2 covers [20, 30).
        const preloadManager = await player.preload(
            fakeManifestUri, 25, fakeMimeType);
        await preloadManager.waitForFinish();

        networkingEngine.expectRequest('video-2.mp4', segmentType);
        networkingEngine.expectNoRequest('video-1.mp4', segmentType);
        await preloadManager.destroy();
      });
    });
  });

  describe('resetConfiguration', () => {
    it('resets configurations to default', () => {
      const default_ = player.getConfiguration().streaming.bufferingGoal;
      expect(default_).not.toBe(100);
      player.configure('streaming.bufferingGoal', 100);
      expect(player.getConfiguration().streaming.bufferingGoal).toBe(100);
      player.resetConfiguration();
      expect(player.getConfiguration().streaming.bufferingGoal).toBe(default_);
    });

    it('resets the arbitrary keys', () => {
      player.configure('drm.servers.org\\.w3\\.clearKey', 'http://foo.com');
      expect(player.getConfiguration().drm.servers).toEqual({
        'org.w3.clearKey': 'http://foo.com',
      });
      player.resetConfiguration();
      expect(player.getConfiguration().drm.servers).toEqual({});
    });

    it('keeps shared configuration the same', () => {
      const config = player.getSharedConfiguration();
      player.resetConfiguration();
      expect(player.getSharedConfiguration()).toBe(config);
    });
  });

  describe('configuration changes during MediaSource init', () => {
    /** @type {!Promise.PromiseWithResolvers} */
    let open;
    /** @type {shaka.extern.TextDisplayer} */
    let engineDisplayer;

    beforeEach(async () => {
      await player.detach();
      open = Promise.withResolvers();
      mediaSourceEngine.open.and.returnValue(open.promise);
      mediaSourceEngine.configure.calls.reset();
      mediaSourceEngine.getTextDisplayer = () => engineDisplayer;
      mediaSourceEngine.setTextDisplayer.and.callFake((displayer) => {
        engineDisplayer = displayer;
      });
      player.createMediaSourceEngine = (video, displayer) => {
        engineDisplayer = displayer;
        return /** @type {?} */ (mediaSourceEngine);
      };
    });

    // https://github.com/shaka-project/shaka-player/issues/11160
    it('uses a text displayer replaced while opening', async () => {
      const newDisplayer = createTextDisplayer();
      const attach = player.attach(video);
      // MediaSourceEngine.open() is still pending.
      await shaka.test.Util.shortDelay();
      expect(mediaSourceEngine.open).toHaveBeenCalled();
      expect(engineDisplayer).toBe(textDisplayer);

      player.configure('textDisplayFactory', () => newDisplayer);
      expect(player.getTextDisplayer()).toBe(newDisplayer);

      open.resolve();
      await attach;
      expect(engineDisplayer).toBe(newDisplayer);
    });

    it('applies a mediaSource config changed while opening', async () => {
      const attach = player.attach(video);
      await shaka.test.Util.shortDelay();
      expect(mediaSourceEngine.open).toHaveBeenCalled();

      player.configure('mediaSource.forceTransmux', true);
      open.resolve();
      await attach;
      expect(mediaSourceEngine.configure).toHaveBeenCalledWith(
          jasmine.objectContaining({forceTransmux: true}));
    });
  });

  describe('AdaptationSetCriteria.Factory', () => {
    it('uses the provided Factory method', async () => {
      const preferenceBasedCriteria = new shaka.media.PreferenceBasedCriteria();
      /** @type {!jasmine.Spy} */
      const spy1 =
          jasmine.createSpy('AdaptationSetCriteria.Factory')
              .and.returnValue(preferenceBasedCriteria);
      /** @type {!jasmine.Spy} */
      const spy2 =
          jasmine.createSpy('AdaptationSetCriteria.Factory')
              .and.returnValue(preferenceBasedCriteria);
      player.configure({adaptationSetCriteriaFactory: spy1});

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(spy1).toHaveBeenCalled();
      expect(spy2).not.toHaveBeenCalled();
      spy1.calls.reset();

      player.configure({adaptationSetCriteriaFactory: spy2});
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(spy1).not.toHaveBeenCalled();
      expect(spy2).toHaveBeenCalled();
    });
  });

  describe('AbrManager', () => {
    beforeEach(() => {
      goog.asserts.assert(manifest, 'manifest must be non-null');
    });

    it('sets through load', async () => {
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(abrManager.init).toHaveBeenCalled();
    });

    it('calls chooseVariant', async () => {
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(abrManager.chooseVariant).toHaveBeenCalled();
    });

    it('calls chooseVariant via PreloadManager', async () => {
      // Regression test for #10045: when load() is given a PreloadManager
      // with a prefetched variant, loadInner_ used to skip chooseVariant_,
      // leaving the AbrManager uninitialized and breaking adaptation on
      // subsequent loads on a reused Player.
      const preloadManager = await player.preload(
          fakeManifestUri, 0, fakeMimeType);
      await preloadManager.waitForFinish();
      // Reset so we only count calls from load(), not from preload().
      abrManager.chooseVariant.calls.reset();
      await player.load(preloadManager);
      expect(abrManager.chooseVariant).toHaveBeenCalled();
    });

    it('enables automatically', async () => {
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(abrManager.enable).toHaveBeenCalled();
    });

    it('does not enable if adaptation is disabled', async () => {
      player.configure({abr: {enabled: false}});
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(abrManager.enable).not.toHaveBeenCalled();
    });

    it('enables/disables though configure', async () => {
      await player.load(fakeManifestUri, 0, fakeMimeType);
      abrManager.enable.calls.reset();
      abrManager.disable.calls.reset();

      player.configure({abr: {enabled: false}});
      expect(abrManager.disable).toHaveBeenCalled();

      player.configure({abr: {enabled: true}});
      expect(abrManager.enable).toHaveBeenCalled();
    });

    it('reuses AbrManager instance', async () => {
      /** @type {!jasmine.Spy} */
      const spy =
          jasmine.createSpy('AbrManagerFactory').and.returnValue(abrManager);
      player.configure({abrFactory: spy});

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(spy).toHaveBeenCalled();
      spy.calls.reset();

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(spy).not.toHaveBeenCalled();
    });

    it('creates new AbrManager if factory changes', async () => {
      /** @type {!jasmine.Spy} */
      const spy1 =
          jasmine.createSpy('AbrManagerFactory').and.returnValue(abrManager);
      /** @type {!jasmine.Spy} */
      const spy2 =
          jasmine.createSpy('AbrManagerFactory').and.returnValue(abrManager);
      player.configure({abrFactory: spy1});

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(spy1).toHaveBeenCalled();
      expect(spy2).not.toHaveBeenCalled();
      spy1.calls.reset();

      player.configure({abrFactory: spy2});
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(spy1).not.toHaveBeenCalled();
      expect(spy2).toHaveBeenCalled();
    });
  });

  describe('filterTracks', () => {
    it('retains every variant for manual selection', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(10, (variant) => {
          variant.bandwidth = 1e5;
          variant.addAudio(1);
        });
        manifest.addVariant(11, (variant) => {
          variant.bandwidth = 1e6;
          variant.addAudio(2);
          variant.addVideo(3);
        });
        manifest.addVariant(12, (variant) => {
          variant.addVideo(4);
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      const tracks = player.getVariantTracks();
      expect(tracks.map((t) => t.id).sort()).toEqual([10, 11, 12]);
      // Audio-video variants are preferred.
      expect(tracks.find((t) => t.active).id).toBe(11);
      // Adaptation doesn't fall back to the audio-only variant either.
      expect(abrManager.variants.map((v) => v.id)).toEqual([11]);
    });

    it('reports null audio/videoLanguage when the stream is absent',
        async () => {
          // No combined variant exists, so the audio-only and video-only
          // variants are both retained.  This exercises the null branches of
          // audioLanguage (video-only) and videoLanguage (audio-only).
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(20, (variant) => {  // audio-only
              variant.language = 'fr';
              variant.addAudio(1);
            });
            manifest.addVariant(21, (variant) => {  // video-only
              variant.addVideo(2);
            });
          });

          await player.load(fakeManifestUri, 0, fakeMimeType);
          const tracks = player.getVariantTracks();

          const audioOnly = tracks.find((t) => t.id == 20);
          goog.asserts.assert(audioOnly, 'audio-only track must exist');
          // addAudio() uses the variant language for the audio stream.
          expect(audioOnly.audioLanguage).toBe('fr');
          expect(audioOnly.videoLanguage).toBe(null);

          const videoOnly = tracks.find((t) => t.id == 21);
          goog.asserts.assert(videoOnly, 'video-only track must exist');
          // addVideo() defaults the video stream language to 'und'.
          expect(videoOnly.videoLanguage).toBe('und');
          expect(videoOnly.audioLanguage).toBe(null);
        });

    it('reports the sign-language videoRoles and videoLanguage',
        async () => {
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(30, (variant) => {
              variant.language = 'en';
              variant.addAudio(1);
              variant.addVideo(2, (stream) => {
                stream.language = 'sgn-US';
                stream.roles = ['sign'];
              });
            });
          });

          await player.load(fakeManifestUri, 0, fakeMimeType);
          const track = player.getVariantTracks().find((t) => t.id == 30);
          goog.asserts.assert(track, 'sign-language track must exist');

          expect(track.videoRoles).toEqual(['sign']);
          expect(track.videoLanguage).toBe('sgn-US');
          expect(track.audioLanguage).toBe('en');

          // The VideoTrack view exposes the same value as its language.
          const videoTrack = player.getVideoTracks()[0];
          goog.asserts.assert(videoTrack, 'video track must exist');
          expect(videoTrack.language).toBe('sgn-US');
        });
  });

  describe('selected audio-only variant', () => {
    beforeEach(async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.bandwidth = 1e6;
          variant.addAudio(10);
          variant.addVideo(11, (stream) => {
            stream.size(640, 360);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.bandwidth = 2e6;
          variant.addAudio(10);
          variant.addVideo(21, (stream) => {
            stream.size(1280, 720);
          });
        });
        manifest.addVariant(3, (variant) => {
          variant.bandwidth = 1e5;
          variant.addAudio(30);
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
    });

    it('is never chosen by adaptation', () => {
      expect(abrManager.variants.map((v) => v.id)).toEqual([1, 2]);
      expect(getCurrentId()).toBe(1);
    });

    it('reports that only the audio is played', () => {
      expect(player.isPlayingAudioOnly()).toBe(false);
      selectAudioOnly();
      expect(player.isPlayingAudioOnly()).toBe(true);
      expect(player.isPlayingVideoOnly()).toBe(false);
      expect(player.isAudioOnly()).toBe(false);
    });

    it('offers the video qualities to go back to', () => {
      selectAudioOnly();
      const videoTracks = player.getVideoTracks();
      expect(videoTracks.map((t) => t.height).sort()).toEqual([360, 720]);
      expect(videoTracks.some((t) => t.active)).toBe(false);
      expect(player.getAudioTracks().length).toBe(1);
      expect(player.getAudioTracks()[0].active).toBe(true);

      const track720 = videoTracks.find((t) => t.height == 720);
      goog.asserts.assert(track720, 'Must have a 720p track');
      player.selectVideoTrack(track720);
      expect(getCurrentId()).toBe(2);
    });

    function selectAudioOnly() {
      player.configure('abr.enabled', false);
      const track = player.getVariantTracks().find((t) => t.id == 3);
      goog.asserts.assert(track, 'Must have the audio-only track');
      player.selectVariantTrack(track);
      expect(getCurrentId()).toBe(3);
    }

    /** @return {number} */
    function getCurrentId() {
      const getCurrentVariant =
          shaka.test.Util.spyFunc(streamingEngine.getCurrentVariant);
      return getCurrentVariant().id;
    }
  });

  describe('variants without audio or video', () => {
    beforeEach(async () => {
      player.configure('abr.enabled', false);
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        for (const [id, language, label] of [
          [1, 'en', 'main'], [2, 'es', 'main'],
          [3, 'en', 'alt'], [4, 'es', 'alt'],
        ]) {
          manifest.addVariant(id, (variant) => {
            variant.language = language;
            variant.bandwidth = 1e6;
            variant.addAudio(language == 'en' ? 10 : 20, (stream) => {
              stream.language = language;
            });
            variant.addVideo(label == 'main' ? 30 : 40, (stream) => {
              stream.label = label;
              stream.size(640, 360);
            });
          });
        }
        manifest.addVariant(5, (variant) => {
          variant.bandwidth = 9e5;
          variant.addVideo(40, (stream) => {
            stream.label = 'alt';
            stream.size(640, 360);
          });
        });
        manifest.addVariant(6, (variant) => {
          variant.language = 'es';
          variant.bandwidth = 1e5;
          variant.addAudio(20, (stream) => {
            stream.language = 'es';
          });
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
    });

    it('keep the audio played before a video-only variant', () => {
      selectVariant(4);
      selectVariant(5);
      expect(getCurrentId()).toBe(5);
      // Adaptation goes back to the Spanish audio, not to any audio.
      expect(abrManager.variants.map((v) => v.id)).toEqual([4]);
    });

    it('keep the video played before an audio-only variant', () => {
      selectVariant(4);
      selectVariant(6);
      expect(getCurrentId()).toBe(6);
      // Adaptation goes back to the alternative video.
      expect(abrManager.variants.map((v) => v.id)).toEqual([4]);
    });

    it('go back to the audio played before from a video-only variant',
        () => {
          selectVariant(4);
          selectVariant(5);
          const videoTracks = player.getVideoTracks();
          const alt = videoTracks.find((t) => t.label == 'alt');
          goog.asserts.assert(alt, 'Must have the alternative video');
          player.selectVideoTrack(alt);
          expect(getCurrentId()).toBe(4);
        });

    it('go back to audio-video with the same video for an audio track',
        () => {
          selectVariant(4);
          selectVariant(5);
          const english = player.getAudioTracks().find(
              (t) => t.language == 'en');
          goog.asserts.assert(english, 'Must have English audio');
          player.selectAudioTrack(english);
          // English with the alternative video of the video-only variant.
          expect(getCurrentId()).toBe(3);
        });

    /** @param {number} id */
    function selectVariant(id) {
      const track = player.getVariantTracks().find((t) => t.id == id);
      goog.asserts.assert(track, 'Must have variant ' + id);
      player.selectVariantTrack(track);
    }

    /** @return {number} */
    function getCurrentId() {
      return shaka.test.Util.spyFunc(streamingEngine.getCurrentVariant)().id;
    }
  });

  describe('isPlayingAudioOnly and isPlayingVideoOnly', () => {
    it('are false before loading', () => {
      expect(player.isPlayingAudioOnly()).toBe(false);
      expect(player.isPlayingVideoOnly()).toBe(false);
    });

    it('are true for content without video or audio', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.addAudio(10);
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.isAudioOnly()).toBe(true);
      expect(player.isPlayingAudioOnly()).toBe(true);
      expect(player.isPlayingVideoOnly()).toBe(false);

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.addVideo(11);
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.isVideoOnly()).toBe(true);
      expect(player.isPlayingVideoOnly()).toBe(true);
      expect(player.isPlayingAudioOnly()).toBe(false);
    });

    it('follow the variant being played', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.addAudio(10);
          variant.addVideo(11);
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.isPlayingAudioOnly()).toBe(false);
      expect(player.isPlayingVideoOnly()).toBe(false);

      // E.g. an audio-only or a video-only variant mixed with audio-video
      // ones.
      const variant = manifest.variants[0];
      streamingEngine.getCurrentVariant.and.returnValue(
          Object.assign({}, variant, {video: null}));
      expect(player.isPlayingAudioOnly()).toBe(true);
      expect(player.isPlayingVideoOnly()).toBe(false);
      expect(player.isAudioOnly()).toBe(false);

      streamingEngine.getCurrentVariant.and.returnValue(
          Object.assign({}, variant, {audio: null}));
      expect(player.isPlayingVideoOnly()).toBe(true);
      expect(player.isPlayingAudioOnly()).toBe(false);
      expect(player.isVideoOnly()).toBe(false);
    });

    it('report a video-only variant mixed with audio-video ones',
        async () => {
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(1, (variant) => {
              variant.bandwidth = 1e6;
              variant.addAudio(10);
              variant.addVideo(11);
            });
            manifest.addVariant(2, (variant) => {
              variant.bandwidth = 9e5;
              variant.addVideo(21);
            });
          });
          await player.load(fakeManifestUri, 0, fakeMimeType);
          player.configure('abr.enabled', false);
          expect(player.isPlayingVideoOnly()).toBe(false);

          const tracks = player.getVariantTracks();
          const track2 = tracks.find((t) => t.id == 2);
          goog.asserts.assert(track2, 'Must have variant 2');
          player.selectVariantTrack(track2);
          expect(player.isPlayingVideoOnly()).toBe(true);
          expect(player.isPlayingAudioOnly()).toBe(false);

          const track1 = tracks.find((t) => t.id == 1);
          goog.asserts.assert(track1, 'Must have variant 1');
          player.selectVariantTrack(track1);
          expect(player.isPlayingVideoOnly()).toBe(false);
        });

    it('consider audio muxed into the video', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.addVideo(11, (stream) => {
            stream.codecs = 'avc1.4d401f,mp4a.40.2';
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addAudio(20);
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.isPlayingVideoOnly()).toBe(false);
      expect(player.isPlayingAudioOnly()).toBe(false);
    });
  });

  // ISO/IEC 23009-1 Annex I.4.
  describe('getUrlParamState', () => {
    it('is not known before loading', () => {
      expect(player.getUrlParamState('audio', '')).toBe(null);
      expect(player.getUrlParamState('video', '')).toBe(null);
      expect(player.getUrlParamState('lang', 'audio')).toBe(null);
      expect(player.getUrlParamState('encryption', '')).toBe(null);
    });

    it('describes the variant being played', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.addAudio(10, (stream) => {
            stream.codecs = 'mp4a.40.2';
            stream.bandwidth = 128000;
            stream.originalLanguage = 'tlh';
          });
          variant.addVideo(11, (stream) => {
            stream.codecs = 'avc1.4d002a';
            stream.bandwidth = 420000;
          });
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);

      expect(player.getUrlParamState('audio', '')).toBe('mp4a.40.2,128000');
      expect(player.getUrlParamState('video', '')).toBe('avc1.4d002a,420000');
      expect(player.getUrlParamState('lang', 'audio')).toBe('tlh');
      // No text is shown.
      expect(player.getUrlParamState('lang', 'text')).toBe(null);
      expect(player.getUrlParamState('encryption', '')).toBe('nenc');
      // Not a state the player describes.
      expect(player.getUrlParamState('execution-delta', '42')).toBe(null);
    });

    it('follows the base layer with the dependent one', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.addVideo(11, (stream) => {
            stream.codecs = 'avc1.4d002a';
            stream.bandwidth = 420000;
          });
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      const variant = manifest.variants[0];
      const dependency = Object.assign({}, variant.video, {
        codecs: 'lvc1',
        bandwidth: 100000,
      });
      streamingEngine.getCurrentVariant.and.returnValue(
          Object.assign({}, variant, {
            video: Object.assign({}, variant.video, {
              dependencyStream: dependency,
            }),
          }));

      expect(player.getUrlParamState('video', ''))
          .toBe('avc1.4d002a,420000,lvc1,100000');
    });

    it('does not know the scheme of encrypted content without DRM',
        async () => {
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(1, (variant) => {
              variant.addVideo(11, (stream) => {
                stream.encrypted = true;
              });
            });
          });
          await player.load(fakeManifestUri, 0, fakeMimeType);

          expect(player.getUrlParamState('encryption', '')).toBe(null);
        });
  });

  describe('tracks', () => {
    /** @type {!Array<shaka.extern.Track>} */
    let variantTracks;
    /** @type {!Array<shaka.extern.AudioTrack>} */
    let audioTracks;
    /** @type {!Array<shaka.extern.VideoTrack>} */
    let videoTracks;
    /** @type {!Array<shaka.extern.Track>} */
    let textTracks;
    /** @type {!Array<shaka.extern.Track>} */
    let imageTracks;

    beforeEach(async () => {
      // A manifest we can use to test track expectations.
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(100, (variant) => {  // main surround, low res
          variant.bandwidth = 1300;
          variant.language = 'en';
          variant.addVideo(1, (stream) => {
            stream.originalId = 'video-1kbps';
            stream.bandwidth = 1000;
            stream.width = 100;
            stream.height = 200;
            stream.frameRate = 1000000 / 42000;
            stream.pixelAspectRatio = '59:54';
            stream.roles = ['main'];
          });
          variant.addAudio(3, (stream) => {
            stream.originalId = 'audio-en-6c';
            stream.bandwidth = 300;
            stream.channelsCount = 6;
            stream.audioSamplingRate = 48000;
            stream.roles = ['main'];
          });
        });
        manifest.addVariant(101, (variant) => {  // main surround, high res
          variant.bandwidth = 2300;
          variant.language = 'en';
          variant.addVideo(2, (stream) => {
            stream.originalId = 'video-2kbps';
            stream.bandwidth = 2000;
            stream.frameRate = 24;
            stream.pixelAspectRatio = '59:54';
            stream.size(200, 400);
          });
          variant.addExistingStream(3);  // audio
        });
        manifest.addVariant(102, (variant) => {  // main stereo, low res
          variant.bandwidth = 1100;
          variant.language = 'en';
          variant.addExistingStream(1);  // video
          variant.addAudio(4, (stream) => {
            stream.originalId = 'audio-en-2c';
            stream.bandwidth = 100;
            stream.channelsCount = 2;
            stream.audioSamplingRate = 48000;
            stream.roles = ['main'];
          });
        });
        manifest.addVariant(103, (variant) => {  // main stereo, high res
          variant.bandwidth = 2100;
          variant.language = 'en';
          variant.addExistingStream(2);  // video
          variant.addExistingStream(4);  // audio
        });
        manifest.addVariant(104, (variant) => {  // commentary stereo, low res
          variant.bandwidth = 1100;
          variant.language = 'en';
          variant.addExistingStream(1);  // video
          variant.addAudio(5, (stream) => {
            stream.originalId = 'audio-commentary';
            stream.bandwidth = 100;
            stream.channelsCount = 2;
            stream.audioSamplingRate = 48000;
            stream.roles = ['commentary'];
          });
        });
        manifest.addVariant(105, (variant) => {  // commentary stereo, low res
          variant.bandwidth = 2100;
          variant.language = 'en';
          variant.addExistingStream(2);  // video
          variant.addExistingStream(5);  // audio
        });
        manifest.addVariant(106, (variant) => {  // spanish stereo, low res
          variant.language = 'es';
          variant.bandwidth = 1100;
          variant.label = 'es-label';
          variant.addExistingStream(1);  // video
          variant.addAudio(6, (stream) => {
            stream.originalId = 'audio-es';
            stream.bandwidth = 100;
            stream.channelsCount = 2;
            stream.audioSamplingRate = 48000;
          });
        });
        manifest.addVariant(107, (variant) => {  // spanish stereo, high res
          variant.language = 'es';
          variant.bandwidth = 2100;
          variant.label = 'es-label';
          variant.addExistingStream(2);  // video
          variant.addExistingStream(6);  // audio
        });
        manifest.addVariant(108, (variant) => {  // spanish ec-3, low res
          variant.language = 'es';
          variant.bandwidth = 1100;
          variant.addExistingStream(1);  // video
          variant.addAudio(7, (stream) => {
            stream.mime('audio/mp4', 'ec-3');
            stream.originalId = 'audio-es-ec3';
            stream.bandwidth = 100;
            stream.channelsCount = 2;
            stream.audioSamplingRate = 48000;
            // stream.codecs = 'ec-3';
          });
        });
        manifest.addVariant(109, (variant) => {  // spanish ec-3, high res
          variant.language = 'es';
          variant.bandwidth = 2100;
          variant.addExistingStream(2);  // video
          variant.addExistingStream(7);  // audio
        });

        // All text tracks should remain, even with different MIME types.
        manifest.addTextStream(50, (stream) => {
          stream.originalId = 'text-es';
          stream.language = 'es';
          stream.originalLanguage = 'es';
          stream.label = 'Spanish';
          stream.bandwidth = 10;
          stream.mimeType = 'text/vtt';
          stream.kind = 'caption';
        });
        manifest.addTextStream(51, (stream) => {
          stream.originalId = 'text-en';
          stream.language = 'en';
          stream.originalLanguage = 'en';
          stream.label = 'English';
          stream.bandwidth = 10;
          stream.mimeType = 'application/ttml+xml';
          stream.kind = 'caption';
          stream.roles = ['main'];
        });
        manifest.addTextStream(52, (stream) => {
          stream.originalId = 'text-commentary';
          stream.language = 'en';
          stream.originalLanguage = 'en';
          stream.label = 'English';
          stream.bandwidth = 10;
          stream.mimeType = 'application/ttml+xml';
          stream.kind = 'caption';
          stream.roles = ['commentary'];
        });

        // Image tracks
        manifest.addImageStream(53, (stream) => {
          stream.originalId = 'thumbnail';
          stream.width = 200;
          stream.height = 400;
          stream.bandwidth = 10;
          stream.mimeType = 'image/jpeg';
          stream.tilesLayout = '1x1';
        });
      });

      variantTracks = [
        {
          id: 100,
          active: true,
          type: 'variant',
          bandwidth: 1300,
          language: 'en',
          originalLanguage: 'en',
          label: null,
          videoLabel: null,
          kind: null,
          width: 100,
          height: 200,
          frameRate: 1000000 / 42000,
          pixelAspectRatio: '59:54',
          hdr: null,
          colorGamut: null,
          videoLayout: null,
          mimeType: 'video/mp4',
          audioMimeType: 'audio/mp4',
          videoMimeType: 'video/mp4',
          codecs: 'avc1.4d401f, mp4a.40.2',
          audioCodec: 'mp4a.40.2',
          videoCodec: 'avc1.4d401f',
          primary: false,
          roles: ['main'],
          audioRoles: ['main'],
          videoRoles: ['main'],
          audioLanguage: 'en',
          videoLanguage: 'und',
          forced: false,
          videoId: 1,
          audioId: 3,
          audioGroupId: null,
          channelsCount: 6,
          audioSamplingRate: 48000,
          spatialAudio: false,
          tilesLayout: null,
          audioBandwidth: 300,
          videoBandwidth: 1000,
          originalAudioId: 'audio-en-6c',
          originalVideoId: 'video-1kbps',
          originalTextId: null,
          originalImageId: null,
          accessibilityPurpose: undefined,
        },
        {
          id: 101,
          active: false,
          type: 'variant',
          bandwidth: 2300,
          language: 'en',
          originalLanguage: 'en',
          label: null,
          videoLabel: null,
          kind: null,
          width: 200,
          height: 400,
          frameRate: 24,
          pixelAspectRatio: '59:54',
          hdr: null,
          colorGamut: null,
          videoLayout: null,
          mimeType: 'video/mp4',
          audioMimeType: 'audio/mp4',
          videoMimeType: 'video/mp4',
          codecs: 'avc1.4d401f, mp4a.40.2',
          audioCodec: 'mp4a.40.2',
          videoCodec: 'avc1.4d401f',
          primary: false,
          roles: ['main'],
          audioRoles: ['main'],
          videoRoles: [],
          audioLanguage: 'en',
          videoLanguage: 'und',
          forced: false,
          videoId: 2,
          audioId: 3,
          audioGroupId: null,
          channelsCount: 6,
          audioSamplingRate: 48000,
          spatialAudio: false,
          tilesLayout: null,
          audioBandwidth: 300,
          videoBandwidth: 2000,
          originalAudioId: 'audio-en-6c',
          originalVideoId: 'video-2kbps',
          originalTextId: null,
          originalImageId: null,
          accessibilityPurpose: undefined,
        },
        {
          id: 102,
          active: false,
          type: 'variant',
          bandwidth: 1100,
          language: 'en',
          originalLanguage: 'en',
          label: null,
          videoLabel: null,
          kind: null,
          width: 100,
          height: 200,
          frameRate: 1000000 / 42000,
          pixelAspectRatio: '59:54',
          hdr: null,
          colorGamut: null,
          videoLayout: null,
          mimeType: 'video/mp4',
          audioMimeType: 'audio/mp4',
          videoMimeType: 'video/mp4',
          codecs: 'avc1.4d401f, mp4a.40.2',
          audioCodec: 'mp4a.40.2',
          videoCodec: 'avc1.4d401f',
          primary: false,
          roles: ['main'],
          audioRoles: ['main'],
          videoRoles: ['main'],
          audioLanguage: 'en',
          videoLanguage: 'und',
          forced: false,
          videoId: 1,
          audioId: 4,
          audioGroupId: null,
          channelsCount: 2,
          audioSamplingRate: 48000,
          spatialAudio: false,
          tilesLayout: null,
          audioBandwidth: 100,
          videoBandwidth: 1000,
          originalAudioId: 'audio-en-2c',
          originalVideoId: 'video-1kbps',
          originalTextId: null,
          originalImageId: null,
          accessibilityPurpose: undefined,
        },
        {
          id: 103,
          active: false,
          type: 'variant',
          bandwidth: 2100,
          language: 'en',
          originalLanguage: 'en',
          label: null,
          videoLabel: null,
          kind: null,
          width: 200,
          height: 400,
          frameRate: 24,
          pixelAspectRatio: '59:54',
          hdr: null,
          colorGamut: null,
          videoLayout: null,
          mimeType: 'video/mp4',
          audioMimeType: 'audio/mp4',
          videoMimeType: 'video/mp4',
          codecs: 'avc1.4d401f, mp4a.40.2',
          audioCodec: 'mp4a.40.2',
          videoCodec: 'avc1.4d401f',
          primary: false,
          roles: ['main'],
          audioRoles: ['main'],
          videoRoles: [],
          audioLanguage: 'en',
          videoLanguage: 'und',
          forced: false,
          videoId: 2,
          audioId: 4,
          audioGroupId: null,
          channelsCount: 2,
          audioSamplingRate: 48000,
          spatialAudio: false,
          tilesLayout: null,
          audioBandwidth: 100,
          videoBandwidth: 2000,
          originalAudioId: 'audio-en-2c',
          originalVideoId: 'video-2kbps',
          originalTextId: null,
          originalImageId: null,
          accessibilityPurpose: undefined,
        },
        {
          id: 104,
          active: false,
          type: 'variant',
          bandwidth: 1100,
          language: 'en',
          originalLanguage: 'en',
          label: null,
          videoLabel: null,
          kind: null,
          width: 100,
          height: 200,
          frameRate: 1000000 / 42000,
          pixelAspectRatio: '59:54',
          hdr: null,
          colorGamut: null,
          videoLayout: null,
          mimeType: 'video/mp4',
          audioMimeType: 'audio/mp4',
          videoMimeType: 'video/mp4',
          codecs: 'avc1.4d401f, mp4a.40.2',
          audioCodec: 'mp4a.40.2',
          videoCodec: 'avc1.4d401f',
          primary: false,
          roles: ['commentary', 'main'],
          audioRoles: ['commentary'],
          videoRoles: ['main'],
          audioLanguage: 'en',
          videoLanguage: 'und',
          forced: false,
          videoId: 1,
          audioId: 5,
          audioGroupId: null,
          channelsCount: 2,
          audioSamplingRate: 48000,
          spatialAudio: false,
          tilesLayout: null,
          audioBandwidth: 100,
          videoBandwidth: 1000,
          originalAudioId: 'audio-commentary',
          originalVideoId: 'video-1kbps',
          originalTextId: null,
          originalImageId: null,
          accessibilityPurpose: undefined,
        },
        {
          id: 105,
          active: false,
          type: 'variant',
          bandwidth: 2100,
          language: 'en',
          originalLanguage: 'en',
          label: null,
          videoLabel: null,
          kind: null,
          width: 200,
          height: 400,
          frameRate: 24,
          pixelAspectRatio: '59:54',
          hdr: null,
          colorGamut: null,
          videoLayout: null,
          mimeType: 'video/mp4',
          audioMimeType: 'audio/mp4',
          videoMimeType: 'video/mp4',
          codecs: 'avc1.4d401f, mp4a.40.2',
          audioCodec: 'mp4a.40.2',
          videoCodec: 'avc1.4d401f',
          primary: false,
          roles: ['commentary'],
          audioRoles: ['commentary'],
          videoRoles: [],
          audioLanguage: 'en',
          videoLanguage: 'und',
          forced: false,
          videoId: 2,
          audioId: 5,
          audioGroupId: null,
          channelsCount: 2,
          audioSamplingRate: 48000,
          spatialAudio: false,
          tilesLayout: null,
          audioBandwidth: 100,
          videoBandwidth: 2000,
          originalAudioId: 'audio-commentary',
          originalVideoId: 'video-2kbps',
          originalTextId: null,
          originalImageId: null,
          accessibilityPurpose: undefined,
        },
        {
          id: 106,
          active: false,
          type: 'variant',
          bandwidth: 1100,
          language: 'es',
          label: 'es-label',
          videoLabel: null,
          originalLanguage: 'es',
          kind: null,
          width: 100,
          height: 200,
          frameRate: 1000000 / 42000,
          pixelAspectRatio: '59:54',
          hdr: null,
          colorGamut: null,
          videoLayout: null,
          mimeType: 'video/mp4',
          audioMimeType: 'audio/mp4',
          videoMimeType: 'video/mp4',
          codecs: 'avc1.4d401f, mp4a.40.2',
          audioCodec: 'mp4a.40.2',
          videoCodec: 'avc1.4d401f',
          primary: false,
          roles: ['main'],
          audioRoles: [],
          videoRoles: ['main'],
          audioLanguage: 'es',
          videoLanguage: 'und',
          forced: false,
          videoId: 1,
          audioId: 6,
          audioGroupId: null,
          channelsCount: 2,
          audioSamplingRate: 48000,
          spatialAudio: false,
          tilesLayout: null,
          audioBandwidth: 100,
          videoBandwidth: 1000,
          originalAudioId: 'audio-es',
          originalVideoId: 'video-1kbps',
          originalTextId: null,
          originalImageId: null,
          accessibilityPurpose: undefined,
        },
        {
          id: 107,
          active: false,
          type: 'variant',
          bandwidth: 2100,
          language: 'es',
          label: 'es-label',
          videoLabel: null,
          originalLanguage: 'es',
          kind: null,
          width: 200,
          height: 400,
          frameRate: 24,
          pixelAspectRatio: '59:54',
          hdr: null,
          colorGamut: null,
          videoLayout: null,
          mimeType: 'video/mp4',
          audioMimeType: 'audio/mp4',
          videoMimeType: 'video/mp4',
          codecs: 'avc1.4d401f, mp4a.40.2',
          audioCodec: 'mp4a.40.2',
          videoCodec: 'avc1.4d401f',
          primary: false,
          roles: [],
          audioRoles: [],
          videoRoles: [],
          audioLanguage: 'es',
          videoLanguage: 'und',
          forced: false,
          videoId: 2,
          audioId: 6,
          audioGroupId: null,
          channelsCount: 2,
          audioSamplingRate: 48000,
          spatialAudio: false,
          tilesLayout: null,
          audioBandwidth: 100,
          videoBandwidth: 2000,
          originalAudioId: 'audio-es',
          originalVideoId: 'video-2kbps',
          originalTextId: null,
          originalImageId: null,
          accessibilityPurpose: undefined,
        },
        {
          id: 108,
          active: false,
          type: 'variant',
          bandwidth: 1100,
          language: 'es',
          originalLanguage: 'es',
          label: null,
          videoLabel: null,
          kind: null,
          width: 100,
          height: 200,
          frameRate: 1000000 / 42000,
          pixelAspectRatio: '59:54',
          hdr: null,
          colorGamut: null,
          videoLayout: null,
          mimeType: 'video/mp4',
          audioMimeType: 'audio/mp4',
          videoMimeType: 'video/mp4',
          codecs: 'avc1.4d401f, ec-3',
          audioCodec: 'ec-3',
          videoCodec: 'avc1.4d401f',
          primary: false,
          roles: ['main'],
          audioRoles: [],
          videoRoles: ['main'],
          audioLanguage: 'es',
          videoLanguage: 'und',
          forced: false,
          videoId: 1,
          audioId: 7,
          audioGroupId: null,
          channelsCount: 2,
          audioSamplingRate: 48000,
          spatialAudio: false,
          tilesLayout: null,
          audioBandwidth: 100,
          videoBandwidth: 1000,
          originalAudioId: 'audio-es-ec3',
          originalVideoId: 'video-1kbps',
          originalTextId: null,
          originalImageId: null,
          accessibilityPurpose: undefined,
        },
        {
          id: 109,
          active: false,
          type: 'variant',
          bandwidth: 2100,
          language: 'es',
          originalLanguage: 'es',
          label: null,
          videoLabel: null,
          kind: null,
          width: 200,
          height: 400,
          frameRate: 24,
          pixelAspectRatio: '59:54',
          hdr: null,
          colorGamut: null,
          videoLayout: null,
          mimeType: 'video/mp4',
          audioMimeType: 'audio/mp4',
          videoMimeType: 'video/mp4',
          codecs: 'avc1.4d401f, ec-3',
          audioCodec: 'ec-3',
          videoCodec: 'avc1.4d401f',
          primary: false,
          roles: [],
          audioRoles: [],
          videoRoles: [],
          audioLanguage: 'es',
          videoLanguage: 'und',
          forced: false,
          videoId: 2,
          audioId: 7,
          audioGroupId: null,
          channelsCount: 2,
          audioSamplingRate: 48000,
          spatialAudio: false,
          tilesLayout: null,
          audioBandwidth: 100,
          videoBandwidth: 2000,
          originalAudioId: 'audio-es-ec3',
          originalVideoId: 'video-2kbps',
          originalTextId: null,
          originalImageId: null,
          accessibilityPurpose: undefined,
        },
      ];

      audioTracks = [
        {
          active: true,
          language: 'en',
          label: null,
          mimeType: 'audio/mp4',
          codecs: 'mp4a.40.2',
          primary: false,
          roles: ['main'],
          accessibilityPurpose: undefined,
          channelsCount: 6,
          audioSamplingRate: 48000,
          spatialAudio: false,
          originalLanguage: 'en',
        },
        {
          active: false,
          language: 'en',
          label: null,
          mimeType: 'audio/mp4',
          codecs: 'mp4a.40.2',
          primary: false,
          roles: ['main'],
          accessibilityPurpose: undefined,
          channelsCount: 2,
          audioSamplingRate: 48000,
          spatialAudio: false,
          originalLanguage: 'en',
        },
        {
          active: false,
          language: 'en',
          label: null,
          mimeType: 'audio/mp4',
          codecs: 'mp4a.40.2',
          primary: false,
          roles: ['commentary'],
          accessibilityPurpose: undefined,
          channelsCount: 2,
          audioSamplingRate: 48000,
          spatialAudio: false,
          originalLanguage: 'en',
        },
        {
          active: false,
          language: 'es',
          label: 'es-label',
          mimeType: 'audio/mp4',
          codecs: 'mp4a.40.2',
          primary: false,
          roles: [],
          accessibilityPurpose: undefined,
          channelsCount: 2,
          audioSamplingRate: 48000,
          spatialAudio: false,
          originalLanguage: 'es',
        },
        {
          active: false,
          language: 'es',
          label: null,
          mimeType: 'audio/mp4',
          codecs: 'ec-3',
          primary: false,
          roles: [],
          accessibilityPurpose: undefined,
          channelsCount: 2,
          audioSamplingRate: 48000,
          spatialAudio: false,
          originalLanguage: 'es',
        },
      ];

      videoTracks = [
        {
          active: true,
          language: 'und',
          bandwidth: 1000,
          width: 100,
          height: 200,
          frameRate: 1000000 / 42000,
          pixelAspectRatio: '59:54',
          hdr: null,
          colorGamut: null,
          videoLayout: null,
          mimeType: 'video/mp4',
          codecs: 'avc1.4d401f',
          roles: ['main'],
          label: null,
        },
        {
          active: false,
          language: 'und',
          bandwidth: 2000,
          width: 200,
          height: 400,
          frameRate: 24,
          pixelAspectRatio: '59:54',
          hdr: null,
          colorGamut: null,
          videoLayout: null,
          mimeType: 'video/mp4',
          codecs: 'avc1.4d401f',
          roles: [],
          label: null,
        },
      ];

      textTracks = [
        {
          id: 50,
          active: true,
          type: ContentType.TEXT,
          language: 'es',
          originalLanguage: 'es',
          label: 'Spanish',
          kind: 'caption',
          mimeType: 'text/vtt',
          codecs: null,
          primary: false,
          roles: [],
          forced: false,
          bandwidth: 10,
          originalTextId: 'text-es',
          accessibilityPurpose: undefined,
        },
        {
          id: 51,
          active: false,
          type: ContentType.TEXT,
          language: 'en',
          originalLanguage: 'en',
          label: 'English',
          kind: 'caption',
          mimeType: 'application/ttml+xml',
          codecs: null,
          primary: false,
          roles: ['main'],
          forced: false,
          bandwidth: 10,
          originalTextId: 'text-en',
          accessibilityPurpose: undefined,
        },
        {
          id: 52,
          active: false,
          type: ContentType.TEXT,
          language: 'en',
          originalLanguage: 'en',
          label: 'English',
          kind: 'caption',
          mimeType: 'application/ttml+xml',
          codecs: null,
          primary: false,
          roles: ['commentary'],
          forced: false,
          bandwidth: 10,
          originalTextId: 'text-commentary',
          accessibilityPurpose: undefined,
        },
      ];

      imageTracks = [
        {
          id: 53,
          type: ContentType.IMAGE,
          mimeType: 'image/jpeg',
          codecs: null,
          tilesLayout: '1x1',
          bandwidth: 10,
          width: 200,
          height: 400,
          originalImageId: 'thumbnail',
        },
      ];

      goog.asserts.assert(manifest, 'manifest must be non-null');

      // Language/channel prefs must be set before load.  Used in
      // select*Language() tests.
      player.configure({
        preferredAudio: [
          {
            language: 'en',
            role: '',
            label: '',
            channelCount: 6,
            codec: '',
          },
        ],
        preferredText: [
          {
            language: 'es',
            role: '',
            format: '',
            forced: false,
          },
        ],
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      streamingEngine.switchVariant.calls.reset();
      streamingEngine.switchTextStream.calls.reset();
    });

    it('returns the correct tracks', () => {
      expect(player.getVariantTracks()).toEqual(variantTracks);
      expect(player.getAudioTracks()).toEqual(audioTracks);
      expect(player.getVideoTracks()).toEqual(videoTracks);
      expect(player.getTextTracks()).toEqual(textTracks);
      expect(player.getImageTracks()).toEqual(imageTracks);
    });

    it('keeps the speech track when switching text displayers', () => {
      const supported = spyOn(
          shaka.text.SpeechToText.isMediaStreamTrackSupported, 'value')
          .and.returnValue(true);
      player.setVideoContainer(shaka.util.Dom.createHTMLElement('div'));
      player.configure('accessibility.speechToText.enabled', true);
      expect(supported).toHaveBeenCalled();

      const useUi = () => player.configure('textDisplayFactory',
          (p) => new shaka.text.UITextDisplayer(p));
      const getSpeechTrack = () => player.getTextTracks().find(
          (t) => t.originalLanguage == 'speech-to-text');
      expect(getSpeechTrack().active).toBe(false);
      video.paused = true;
      player.selectTextTrack(getSpeechTrack());
      expect(getSpeechTrack().active).toBe(true);
      expect(player.getTextDisplayer().isTextVisible()).toBe(true);
      expect(streamingEngine.switchTextStream).not.toHaveBeenCalled();
      expect(streamingEngine.unloadTextStream).toHaveBeenCalled();
      expect(player.getTextTracks().filter((t) => t.active))
          .toEqual([getSpeechTrack()]);

      player.selectTextTrack(textTracks[0]);
      expect(getSpeechTrack().active).toBe(false);
      expect(streamingEngine.switchTextStream).toHaveBeenCalled();
      expect(player.getTextDisplayer().isTextVisible()).toBe(true);

      player.selectTextTrack(getSpeechTrack());
      useUi();
      expect(getSpeechTrack().active).toBe(true);
      expect(player.getTextDisplayer().isTextVisible()).toBe(true);
      player.configure('textDisplayFactory',
          (p) => new shaka.text.NativeTextDisplayer(p));
      expect(getSpeechTrack().active).toBe(true);
      expect(video.textTracks.filter((t) => t.mode == 'showing').length)
          .toBe(1);
      player.selectTextTrack(textTracks[0]);
      expect(getSpeechTrack().active).toBe(false);
      player.selectTextTrack(getSpeechTrack());
      useUi();
      expect(getSpeechTrack().active).toBe(true);
      player.configure('accessibility.speechToText.enabled', false);
      expect(getSpeechTrack()).toBeUndefined();
      expect(player.getTextDisplayer().isTextVisible()).toBe(false);
      supported.and.returnValue(false);
      player.configure('accessibility.speechToText.enabled', true);
      expect(getSpeechTrack()).toBeUndefined();
    });

    it('returns empty arrays before tracks can be determined', async () => {
      const parser = new shaka.test.FakeManifestParser(manifest);

      parser.start.and.callFake((manifestUri, playerInterface) => {
        // The player does not yet have a manifest.
        expect(player.getVariantTracks()).toEqual([]);
        expect(player.getAudioTracks()).toEqual([]);
        expect(player.getVideoTracks()).toEqual([]);
        expect(player.getTextTracks()).toEqual([]);
        expect(player.getImageTracks()).toEqual([]);

        parser.playerInterface = playerInterface;
        return Promise.resolve(manifest);
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);

      expect(player.getVariantTracks()).toEqual(variantTracks);
      expect(player.getAudioTracks()).toEqual(audioTracks);
      expect(player.getVideoTracks()).toEqual(videoTracks);
      expect(player.getTextTracks()).toEqual(textTracks);
      expect(player.getImageTracks()).toEqual(imageTracks);
    });

    it('doesn\'t disable AbrManager if switching variants', () => {
      let config = player.getConfiguration();
      expect(config.abr.enabled).toBe(true);

      const newTrack = player.getVariantTracks().filter((t) => !t.active)[0];
      player.selectVariantTrack(newTrack);

      config = player.getConfiguration();
      expect(config.abr.enabled).toBe(true);
    });

    it('doesn\'t disable AbrManager if switching text', () => {
      let config = player.getConfiguration();
      expect(config.abr.enabled).toBe(true);

      const newTrack = player.getTextTracks().filter((t) => !t.active)[0];
      player.selectTextTrack(newTrack);

      config = player.getConfiguration();
      expect(config.abr.enabled).toBe(true);
    });

    it('switches streams', () => {
      const newTrack = player.getVariantTracks().filter((t) => !t.active)[0];
      player.selectVariantTrack(newTrack);

      expect(streamingEngine.switchVariant).toHaveBeenCalled();
      const variant = streamingEngine.switchVariant.calls.argsFor(0)[0];
      expect(variant.id).toBe(newTrack.id);
    });

    it('offers video tracks paired with their own audio group', async () => {
      // Like HLS content with a different AUDIO group per video quality: the
      // same "English" audio, but HE-AAC for the low resolution and AAC-LC
      // for the high one, and the low one's playlist not loaded yet (so its
      // channel count is unknown).
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(201, (variant) => {
          variant.bandwidth = 464000;
          variant.language = 'en';
          variant.addVideo(1, (stream) => {
            stream.codecs = 'avc1.4d401e';
            stream.size(640, 360);
          });
          variant.addAudio(11, (stream) => {
            stream.codecs = 'mp4a.40.5';
            stream.label = 'English';
            stream.channelsCount = null;
          });
        });
        manifest.addVariant(202, (variant) => {
          variant.bandwidth = 1328000;
          variant.language = 'en';
          variant.addVideo(2, (stream) => {
            stream.codecs = 'avc1.640028';
            stream.size(1280, 720);
          });
          variant.addAudio(12, (stream) => {
            stream.codecs = 'mp4a.40.2';
            stream.label = 'English';
            stream.channelsCount = 2;
          });
        });
        // Other audio tracks, which should not add video tracks.
        manifest.addVariant(203, (variant) => {
          variant.bandwidth = 1328000;
          variant.language = 'en';
          variant.addExistingStream(2);
          variant.addAudio(13, (stream) => {
            stream.codecs = 'mp4a.40.2';
            stream.label = 'English (AD)';
            stream.channelsCount = 2;
          });
        });
        manifest.addVariant(204, (variant) => {
          variant.bandwidth = 2000000;
          variant.language = 'en';
          variant.addVideo(3, (stream) => {
            stream.size(1920, 1080);
          });
          variant.addAudio(14, (stream) => {
            stream.codecs = 'ec-3';
            stream.label = 'English';
            stream.channelsCount = 6;
          });
        });
      });

      player.configure({
        preferredAudio: [{language: 'en', label: 'English', channelCount: 2}],
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      const active = player.getVariantTracks().find((t) => t.active);
      expect(active.id).toBe(202);

      const heights = player.getVideoTracks().map((t) => t.height).sort();
      expect(heights).toEqual([360, 720]);

      // Selecting the audio again keeps both qualities for adaptation.
      const englishAudio = player.getAudioTracks().find((t) => t.active);
      goog.asserts.assert(englishAudio, 'Must have an active audio track');
      player.selectAudioTrack(englishAudio);
      expect(abrManager.variants.map((v) => v.id).sort()).toEqual([201, 202]);

      const track360 = player.getVideoTracks().find((t) => t.height == 360);
      goog.asserts.assert(track360, 'Must have a 360p track');
      player.configure('abr.enabled', false);
      player.selectVideoTrack(track360);
      const selectedVariant =
          streamingEngine.switchVariant.calls.mostRecent().args[0];
      expect(selectedVariant.id).toBe(201);

      // Going back to automatic selection doesn't keep adaptation to the
      // codecs of the manually chosen quality.
      player.configure('abr.enabled', true);
      expect(abrManager.variants.map((v) => v.id).sort()).toEqual([201, 202]);
    });

    describe('with surround audio only paired with high qualities', () => {
      /** @type {jasmine.Spy} */
      let audioTracksChanged;

      beforeEach(async () => {
        // Stereo HE-AAC for 360p, stereo AAC-LC and E-AC-3 5.1 for 720p, and
        // E-AC-3 5.1 for 1080p.
        manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(301, (variant) => {
            variant.bandwidth = 500;
            variant.language = 'en';
            variant.addVideo(1, (stream) => {
              stream.size(640, 360);
            });
            variant.addAudio(11, (stream) => {
              stream.codecs = 'mp4a.40.5';
              stream.channelsCount = 2;
            });
          });
          manifest.addVariant(302, (variant) => {
            variant.bandwidth = 1500;
            variant.language = 'en';
            variant.addVideo(2, (stream) => {
              stream.size(1280, 720);
            });
            variant.addAudio(12, (stream) => {
              stream.codecs = 'mp4a.40.2';
              stream.channelsCount = 2;
            });
          });
          manifest.addVariant(303, (variant) => {
            variant.bandwidth = 1700;
            variant.language = 'en';
            variant.addExistingStream(2);
            variant.addAudio(13, (stream) => {
              stream.codecs = 'ec-3';
              stream.channelsCount = 6;
            });
          });
          manifest.addVariant(304, (variant) => {
            variant.bandwidth = 3000;
            variant.language = 'en';
            variant.addVideo(3, (stream) => {
              stream.size(1920, 1080);
            });
            variant.addExistingStream(13);
          });
        });

        player.configure({
          preferredAudio: [{language: 'en', channelCount: 2}],
        });
        await player.load(fakeManifestUri, 0, fakeMimeType);
        player.configure('abr.enabled', false);
        selectVariant(301);

        audioTracksChanged = jasmine.createSpy('audioTracksChanged');
        player.addEventListener('audiotrackschanged',
            Util.spyFunc(audioTracksChanged));
      });

      it('offers every audio track whatever the quality', () => {
        const audioTracks = player.getAudioTracks();
        expect(audioTracks.map((t) => t.channelsCount).sort()).toEqual([2, 6]);
        expect(audioTracks.find((t) => t.active).channelsCount).toBe(2);
      });

      it('changes the quality to select the audio', () => {
        // Falling back from E-AC-3 to AAC needs a codec switch.
        spyOn(deviceDetected, 'supportsSmoothCodecSwitching')
            .and.returnValue(true);
        player.configure('mediaSource.codecSwitchingStrategy',
            shaka.config.CodecSwitchingStrategy.SMOOTH);
        const surround = player.getAudioTracks().find(
            (t) => t.channelsCount == 6);
        goog.asserts.assert(surround, 'Must have a 5.1 track');
        player.configure('abr.enabled', true);
        player.selectAudioTrack(surround);
        const selectedVariant =
            streamingEngine.switchVariant.calls.mostRecent().args[0];
        expect(selectedVariant.audio.channelsCount).toBe(6);
        // ABR may fall back to the cheaper stereo variants.
        expect(abrManager.variants.map((v) => v.id).sort())
            .toEqual([301, 302, 303, 304]);
      });

      it('doesn\'t fall back to another codec without smooth switching',
          () => {
            spyOn(deviceDetected, 'supportsSmoothCodecSwitching')
                .and.returnValue(false);
            const surround = player.getAudioTracks().find(
                (t) => t.channelsCount == 6);
            goog.asserts.assert(surround, 'Must have a 5.1 track');
            player.selectAudioTrack(surround);
            // E-AC-3 can't transition to the AAC of the stereo variants.
            expect(abrManager.variants.map((v) => v.id).sort())
                .toEqual([303, 304]);
          });

      it('doesn\'t fall back if not allowed', () => {
        player.configure('abr.allowAudioFallback', false);
        const surround = player.getAudioTracks().find(
            (t) => t.channelsCount == 6);
        goog.asserts.assert(surround, 'Must have a 5.1 track');
        player.selectAudioTrack(surround);
        expect(abrManager.variants.map((v) => v.id).sort())
            .toEqual([303, 304]);
      });

      it('doesn\'t fire audiotrackschanged for the same audio', async () => {
        // HE-AAC to AAC-LC: the same stereo audio track.
        selectVariant(302);
        await shaka.test.Util.shortDelay();
        expect(audioTracksChanged).not.toHaveBeenCalled();

        selectVariant(303);
        await shaka.test.Util.shortDelay();
        expect(audioTracksChanged).toHaveBeenCalled();
      });

      /** @param {number} id */
      function selectVariant(id) {
        const track = player.getVariantTracks().find((t) => t.id == id);
        goog.asserts.assert(track, 'Must have the variant track');
        player.selectVariantTrack(track);
      }
    });

    it('switching audio doesn\'t change selected text track', () => {
      player.configure({
        preferredText: [
          {
            language: 'es',
            role: '',
            format: '',
            forced: false,
          },
        ],
      });

      // We will manually switch from Spanish to English.
      const englishTextTrack =
          player.getTextTracks().filter((t) => t.language == 'en')[0];

      player.selectTextTrack(englishTextTrack);
      expect(streamingEngine.switchTextStream).toHaveBeenCalled();
      // We have selected an English text track explicitly.
      expect(getActiveTextTrack().id).toBe(englishTextTrack.id);

      const newVariantTrack =
          player.getVariantTracks().filter((t) => !t.active)[0];
      player.selectVariantTrack(newVariantTrack);

      // The active text track has not changed, even though the text language
      // preference is Spanish.
      expect(getActiveTextTrack().id).toBe(englishTextTrack.id);
    });

    it('selectAudioTrack() takes precedence over ' +
       'preferredAudio', () => {
      // This preference is set in beforeEach, before load().
      expect(player.getConfiguration().preferredAudio.map((p) => p.language))
          .toEqual(['en']);
      expect(getActiveVariantTrack().language).toBe('en');

      const newAudioTrack = audioTracks.find((t) => t.language == 'es');
      goog.asserts.assert(newAudioTrack, 'audio track must be non-null');
      player.selectAudioTrack(newAudioTrack);

      expect(streamingEngine.switchVariant).toHaveBeenCalled();
      const args = streamingEngine.switchVariant.calls.argsFor(0);
      expect(args[0].language).toBe('es');
      expect(args[1]).toBe(true);
      expect(getActiveVariantTrack().language).toBe('es');
    });

    it('selectAudioTrack() respects selected role', () => {
      expect(getActiveVariantTrack().roles).not.toContain('commentary');

      const newAudioTrack = audioTracks.find((t) =>
        t.language == 'en' && t.roles.includes('commentary'));
      goog.asserts.assert(newAudioTrack, 'audio track must be non-null');
      player.selectAudioTrack(newAudioTrack);

      expect(streamingEngine.switchVariant).toHaveBeenCalled();
      const args = streamingEngine.switchVariant.calls.argsFor(0);
      expect(args[0].audio.roles).toContain('commentary');
      expect(args[1]).toBe(true);
      expect(getActiveVariantTrack().roles).toContain('commentary');
    });

    it('selectAudioTrack() respects selected audio codec', () => {
      let newAudioTrack = audioTracks.find((t) =>
        t.language == 'es' && t.codecs == 'mp4a.40.2');
      goog.asserts.assert(newAudioTrack, 'audio track must be non-null');
      player.selectAudioTrack(newAudioTrack);
      expect(getActiveVariantTrack().audioCodec).toBe('mp4a.40.2');

      newAudioTrack = audioTracks.find((t) =>
        t.language == 'es' && t.codecs == 'ec-3');
      goog.asserts.assert(newAudioTrack, 'audio track must be non-null');
      player.selectAudioTrack(newAudioTrack);
      expect(getActiveVariantTrack().audioCodec).toBe('ec-3');
    });

    it('selectAudioTrack() applies role only to audio', () => {
      expect(getActiveVariantTrack().roles).not.toContain('commentary');
      const videoRoles = getActiveVariantTrack().videoRoles;
      let newAudioTrack = audioTracks.find((t) =>
        t.language == 'en' && t.roles.includes('commentary'));
      goog.asserts.assert(newAudioTrack, 'audio track must be non-null');
      player.selectAudioTrack(newAudioTrack);
      let args = streamingEngine.switchVariant.calls.argsFor(0);
      expect(args[0].audio.roles).toContain('commentary');
      expect(args[0].video.roles).toBe(videoRoles);

      // Switch audio role from 'commentary' to 'main'.
      streamingEngine.switchVariant.calls.reset();
      newAudioTrack = audioTracks.find((t) =>
        t.language == 'en' && t.roles.includes('main'));
      goog.asserts.assert(newAudioTrack, 'audio track must be non-null');
      player.selectAudioTrack(newAudioTrack);
      expect(streamingEngine.switchVariant).toHaveBeenCalled();
      args = streamingEngine.switchVariant.calls.argsFor(0);
      expect(args[0].audio.roles).toContain('main');
      expect(args[0].video.roles).toBe(videoRoles);
    });

    it('selectAudioTrack() does not change selected text track', () => {
      // This came up in a custom application that allows to select
      // from all tracks regardless of selected language.
      // We imitate this behavior by calling selectTextTrack()
      // with one language and then selecting a track in a different
      // language.
      let newTextTrack = textTracks.find((t) => t.language == 'en');
      player.selectTextTrack(newTextTrack);
      newTextTrack = textTracks.find((t) => t.language == 'es');
      player.selectTextTrack(newTextTrack);
      const newAudioTrack = audioTracks.find((t) => t.language == 'es');
      goog.asserts.assert(newAudioTrack, 'audio track must be non-null');
      player.selectAudioTrack(newAudioTrack);
      expect(getActiveTextTrack().id).toBe(newTextTrack.id);
    });

    // https://github.com/shaka-project/shaka-player/issues/3262
    it('selectAudioTrack() doesn\'t change resolution', () => {
      player.configure('abr.enabled', false);
      abrManager.chooseIndex = 1;
      const lowResEn =
          variantTracks.filter((t) => t.language == 'en' && t.height == 200)[0];
      player.selectVariantTrack(lowResEn);

      // Switching to 'es' should keep the low-res stream and not choose the
      // high-res version.
      const newAudioTrack = audioTracks.find((t) => t.language == 'es');
      goog.asserts.assert(newAudioTrack, 'audio track must be non-null');
      player.selectAudioTrack(newAudioTrack);
      const lowResEs =
          variantTracks.filter((t) => t.language == 'es' && t.height == 200)[0];
      expect(getActiveVariantTrack().id).toBe(lowResEs.id);
    });

    it('selectTextTrack() does not change selected variant track', () => {
      // This came up in a custom application that allows to select
      // from all tracks regardless of selected language.
      // We imitate this behavior by calling selectAudioTrack()
      // with one language and then selecting a track in a different
      // language.
      const newAudioTrack = audioTracks.find((t) => t.language == 'es');
      goog.asserts.assert(newAudioTrack, 'audio track must be non-null');
      player.selectAudioTrack(newAudioTrack);
      const englishVariantTrack =
          variantTracks.filter((t) => t.language == 'en')[0];
      player.selectVariantTrack(englishVariantTrack);
      const newTextTrack = textTracks.find((t) => t.language == 'es');
      player.selectTextTrack(newTextTrack);
      expect(getActiveVariantTrack().id).toBe(englishVariantTrack.id);
    });

    it('selectTextTrack() takes precedence over ' +
       'preferredText', () => {
      // This preference is set in beforeEach, before load().
      expect(player.getConfiguration().preferredText.map((p) => p.language))
          .toEqual(['es']);
      expect(getActiveTextTrack().language).toBe('es');

      const newTextTrack = textTracks.find((t) => t.language == 'en');
      player.selectTextTrack(newTextTrack);

      expect(streamingEngine.switchTextStream).toHaveBeenCalled();
      const args = streamingEngine.switchTextStream.calls.argsFor(0);
      expect(args[0].language).toBe('en');
      expect(getActiveTextTrack().language).toBe('en');
    });

    it('selectTextTrack() respects selected role', () => {
      expect(getActiveTextTrack().roles).not.toContain('commentary');

      const newTextTrack = textTracks.find((t) =>
        t.language == 'en' && t.roles.includes('commentary'));
      player.selectTextTrack(newTextTrack);

      expect(streamingEngine.switchTextStream).toHaveBeenCalled();
      const args = streamingEngine.switchTextStream.calls.argsFor(0);
      expect(args[0].roles).toContain('commentary');
      expect(getActiveTextTrack().roles).toContain('commentary');
    });

    it('changing current audio language changes active stream', () => {
      expect(getActiveVariantTrack().language).not.toBe('es');
      expect(streamingEngine.switchVariant).not.toHaveBeenCalled();
      const newAudioTrack = audioTracks.find((t) => t.language == 'es');
      goog.asserts.assert(newAudioTrack, 'audio track must be non-null');
      player.selectAudioTrack(newAudioTrack);

      expect(streamingEngine.switchVariant).toHaveBeenCalled();
      const args = streamingEngine.switchVariant.calls.argsFor(0);
      expect(args[0].language).toBe('es');
      expect(args[1]).toBe(true);
      expect(getActiveVariantTrack().language).toBe('es');
    });

    it('changing current text language changes active stream', () => {
      expect(getActiveTextTrack().language).not.toBe('en');
      expect(streamingEngine.switchTextStream).not.toHaveBeenCalled();
      const newTextTrack = textTracks.find((t) => t.language == 'en');
      player.selectTextTrack(newTextTrack);

      expect(streamingEngine.switchTextStream).toHaveBeenCalled();
      const args = streamingEngine.switchTextStream.calls.argsFor(0);
      expect(args[0].language).toBe('en');
      expect(getActiveTextTrack().language).toBe('en');
    });

    it('remembers the channel count when ABR is reenabled', () => {
      // We prefer 6 channels, and we are currently playing 6 channels.
      expect(player.getConfiguration().preferredAudio[0].channelCount).toBe(6);
      expect(getActiveVariantTrack().channelsCount).toBe(6);

      // Manually turn off ABR and select a 2-channel track.
      player.configure({abr: {enabled: false}});
      const newTrack =
          player.getVariantTracks().filter((t) => t.channelsCount == 2)[0];
      player.selectVariantTrack(newTrack);

      // See that we are playing a 2-channel track now.
      expect(getActiveVariantTrack().channelsCount).toBe(2);

      // See that AbrManager has a list of 2-channel tracks now.
      expect(abrManager.variants.length).toBeGreaterThan(0);
      for (const v of abrManager.variants) {
        expect(v.audio.channelsCount).toBe(2);
      }

      // Re-enable ABR.
      player.configure({abr: {enabled: true}});

      // See that AbrManager still has a list of 2-channel tracks.
      expect(abrManager.variants.length).toBeGreaterThan(0);
      for (const v of abrManager.variants) {
        expect(v.audio.channelsCount).toBe(2);
      }
      // See that we are still playing a 2-channel track.
      expect(getActiveVariantTrack().channelsCount).toBe(2);
    });

    it('remembers the channel count across key status changes', () => {
      // Simulate an encrypted stream.  Mark half of the audio streams with key
      // ID 'aaa', and the other half with 'bbb'.  Remove all roles, so that our
      // choices are limited only by channel count and key status.
      for (const variant of manifest.variants) {
        const keyId = (variant.audio.id % 2) ? 'aaa' : 'bbb';
        variant.audio.keyIds = new Set([keyId]);
        variant.video.roles = [];
        variant.audio.roles = [];
      }

      // We prefer 6 channels, and we are currently playing 6 channels.
      expect(player.getConfiguration().preferredAudio[0].channelCount).toBe(6);
      expect(getActiveVariantTrack().channelsCount).toBe(6);

      // Manually select a 2-channel track.
      const newTrack =
          player.getVariantTracks().filter((t) => t.channelsCount == 2)[0];
      player.selectVariantTrack(newTrack);

      // See that we are playing a 2-channel track now.
      expect(getActiveVariantTrack().channelsCount).toBe(2);

      // See that AbrManager has a list of 2-channel tracks now.
      expect(abrManager.variants.length).toBeGreaterThan(0);
      for (const v of abrManager.variants) {
        expect(v.audio.channelsCount).toBe(2);
      }

      // Simulate a key status event that would trigger the removal of some
      // tracks.
      onKeyStatus({
        'aaa': 'usable',
        'bbb': 'output-restricted',
      });

      // See that AbrManager still has a list of 2-channel tracks.
      expect(abrManager.variants.length).toBeGreaterThan(0);
      for (const v of abrManager.variants) {
        expect(v.audio.channelsCount).toBe(2);
      }
      // See that we are still playing a 2-channel track.
      expect(getActiveVariantTrack().channelsCount).toBe(2);
    });

    describe('only fires change event when something changes', () => {
      /** @type {jasmine.Spy} */
      let textChanged;

      /** @type {jasmine.Spy} */
      let variantChanged;

      /** @type {jasmine.Spy} */
      let audioTracksChanged;

      beforeEach(() => {
        textChanged = jasmine.createSpy('textChanged');
        player.addEventListener('textchanged', Util.spyFunc(textChanged));

        variantChanged = jasmine.createSpy('variantChanged');
        variantChanged.and.callFake((e) => {
          expect(e.oldTrack).toBeDefined();
          expect(e.oldTrack.active).toBe(false);
          expect(e.newTrack).toBeDefined();
          expect(e.newTrack.active).toBe(true);
        });
        player.addEventListener('variantchanged', Util.spyFunc(variantChanged));

        audioTracksChanged = jasmine.createSpy('audioTracksChanged');
        player.addEventListener('audiotrackschanged',
            Util.spyFunc(audioTracksChanged));
      });

      it('in selectTextTrack', async () => {
        // Any text track we're not already streaming.
        const newTrack = player.getTextTracks().filter((t) => !t.active)[0];

        // Call selectTextTrack with a new track.  Expect an event to fire.
        player.selectTextTrack(newTrack);
        await shaka.test.Util.shortDelay();
        expect(textChanged).toHaveBeenCalled();
        textChanged.calls.reset();

        // Call again with the same track, and expect no event to fire, since
        // nothing changed this time.
        player.selectTextTrack(newTrack);
        await shaka.test.Util.shortDelay();
        expect(textChanged).not.toHaveBeenCalled();
      });

      it('in selectVariantTrack', async () => {
        // Any variant track we're not already streaming.
        const newTrack = player.getVariantTracks().filter((t) => !t.active)[0];

        // Call selectVariantTrack with a new track.  Expect an event to fire.
        player.selectVariantTrack(newTrack);
        await shaka.test.Util.shortDelay();
        expect(variantChanged).toHaveBeenCalled();
        variantChanged.calls.reset();

        // Call again with the same track, and expect no event to fire, since
        // nothing changed this time.
        player.selectVariantTrack(newTrack);
        await shaka.test.Util.shortDelay();
        expect(variantChanged).not.toHaveBeenCalled();
      });

      it('in selectVideoTrack', async () => {
        // Any variant track we're not already streaming.
        const newTrack = player.getVideoTracks().filter((t) => !t.active)[0];

        // Call selectVariantTrack with a new track.  Expect an event to fire.
        player.selectVideoTrack(newTrack);
        await shaka.test.Util.shortDelay();
        expect(variantChanged).toHaveBeenCalled();
        variantChanged.calls.reset();

        // Call again with the same track, and expect no event to fire, since
        // nothing changed this time.
        player.selectVideoTrack(newTrack);
        await shaka.test.Util.shortDelay();
        expect(variantChanged).not.toHaveBeenCalled();
      });

      it('in selectAudioTrack', async () => {
        // New audio track.
        const newAudioTrack = player.getAudioTracks().find((t) => !t.active);
        goog.asserts.assert(newAudioTrack, 'audio track must be non-null');

        // Call selectAudioTrack with a audio track.  Expect an event to fire.
        player.selectAudioTrack(newAudioTrack);
        await shaka.test.Util.shortDelay();
        expect(audioTracksChanged).toHaveBeenCalled();
        audioTracksChanged.calls.reset();

        // Call again with the same audio track, and expect no event to fire,
        // since nothing changed this time.
        player.selectAudioTrack(newAudioTrack);
        await shaka.test.Util.shortDelay();
        expect(audioTracksChanged).not.toHaveBeenCalled();
      });
    });

    it('chooses the configured text language and role at start', async () => {
      player.configure({
        preferredText: [
          {
            language: 'en',
            role: 'commentary',
            format: '',
            forced: false,
          },
        ],
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);

      // Text was turned on during startup.
      expect(getActiveTextTrack()).toEqual(jasmine.objectContaining({
        id: 52,
        language: 'en',
        roles: ['commentary'],
      }));
    });

    it('chooses the first available configured text language at start',
        async () => {
          player.configure({
            preferredText: [
              {
                language: 'fi',
                role: '',
                format: '',
                forced: false,
              },
              {
                language: 'en',
                role: 'commentary',
                format: '',
                forced: false,
              },
            ],
          });

          await player.load(fakeManifestUri, 0, fakeMimeType);

          // The first preference is not available, so the second one is used.
          expect(getActiveTextTrack()).toEqual(jasmine.objectContaining({
            id: 52,
            language: 'en',
            roles: ['commentary'],
          }));
        });

    it('chooses a variant with preferred audio label', async () => {
      expect(getActiveVariantTrack().label).toBe(null);

      player.configure({
        preferredAudio: [
          {
            language: '',
            role: '',
            label: 'es-label',
            channelCount: 0,
            codec: '',
          },
        ],
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(getActiveVariantTrack().label).toBe('es-label');
    });
  });  // describe('tracks')

  it('switches between speech and native tracks in src= mode', async () => {
    spyOn(shaka.text.SpeechToText.isMediaStreamTrackSupported, 'value')
        .and.returnValue(true);
    player.setVideoContainer(shaka.util.Dom.createHTMLElement('div'));
    player.configure({
      textDisplayFactory: (p) => new shaka.text.UITextDisplayer(p),
      accessibility: {speechToText: {enabled: true}},
    });
    video.paused = true;
    video.canPlayType.and.returnValue('maybe');
    spyOn(shaka.util.Dom, 'anyMediaElement').and.returnValue(video);
    spyOn(shaka.util.MediaReadyState, 'waitForReadyState').and.callFake(
        (mediaElement, readyState, eventManager, callback) => callback());
    await player.load(fakeManifestUri, 0, 'video/mp4');

    const trackNode = shaka.util.Dom.createHTMLElement('track');
    const nativeTrack = /** @type {HTMLTrackElement} */(trackNode).track;
    nativeTrack.mode = 'disabled';
    video.textTracks.push(nativeTrack);
    const tracks = player.getTextTracks();
    const ordinary = tracks.find((t) => t.originalLanguage != 'speech-to-text');
    const speech = tracks.find((t) => t.originalLanguage == 'speech-to-text');
    player.selectTextTrack(ordinary);
    expect(nativeTrack.mode).toBe('hidden');
    player.selectTextTrack(speech);
    expect(nativeTrack.mode).toBe('disabled');
    expect(player.getTextTracks().filter((t) => t.active)).toEqual([speech]);
    player.selectTextTrack(ordinary);
    expect(nativeTrack.mode).toBe('hidden');
    expect(player.getTextDisplayer().isTextVisible()).toBe(true);

    player.selectTextTrack(speech);
    player.configure('textDisplayFactory',
        (p) => new shaka.text.NativeTextDisplayer(p));
    expect(player.getTextTracks().map((t) => t.id))
        .toEqual([ordinary.id, speech.id]);
    expect(player.getTextTracks().filter((t) => t.active)).toEqual([speech]);
    expect(video.textTracks.length).toBe(2);
    expect(video.textTracks[1].mode).toBe('showing');
    player.selectTextTrack(ordinary);
    expect(nativeTrack.mode).toBe('showing');
    expect(video.textTracks[1].mode).toBe('disabled');
    player.configure('accessibility.speechToText.enabled', false);
    // The displayer removes the track when the player announces the change.
    await shaka.test.Util.shortDelay();
    expect(video.textTracks).toContain(nativeTrack);
    expect(video.textTracks.length).toBe(1);
  });

  describe('HTML5 audio tracks in src= mode', () => {
    let trackEn1;
    let trackEn2;
    let trackEs;

    beforeEach(() => {
      trackEn1 = {
        id: '',
        label: 'Stereo',
        language: 'en',
        kind: 'main',
        enabled: true,
      };
      trackEn2 = {
        id: '',
        label: 'Surround 5.1',
        language: 'en',
        kind: 'main',
        enabled: false,
      };
      trackEs = {
        id: '',
        label: 'Spanish',
        language: 'es',
        kind: 'main',
        enabled: false,
      };
      video.audioTracks = /** @type {?} */ ([trackEn1, trackEn2, trackEs]);
    });

    it('getAudioTracks assigns unique id and matches native tracks', () => {
      const tracks = player.getAudioTracks();
      expect(tracks.length).toBe(3);
      expect(tracks[0].id).toBeDefined();
      expect(tracks[1].id).toBeDefined();
      expect(tracks[0].id).not.toBe(tracks[1].id);
      expect(tracks[0].active).toBe(true);
      expect(tracks[1].active).toBe(false);
    });

    it('selectAudioTrack disables other tracks when id is empty string', () => {
      const tracks = player.getAudioTracks();
      expect(trackEn1.enabled).toBe(true);
      expect(trackEs.enabled).toBe(false);

      player.selectAudioTrack(tracks[2]);

      expect(trackEs.enabled).toBe(true);
      expect(trackEn1.enabled).toBe(false);
      expect(trackEn2.enabled).toBe(false);
    });

    it('selectAudioTrack distinguishes tracks with same language by id', () => {
      const tracks = player.getAudioTracks();
      player.selectAudioTrack(tracks[1]);

      expect(trackEn2.enabled).toBe(true);
      expect(trackEn1.enabled).toBe(false);
      expect(trackEs.enabled).toBe(false);
    });
  });

  describe('languages', () => {
    it('chooses the first as default', async () => {
      await runTest(['en', 'es'], 'pt', 0);
    });

    it('chooses the primary track', async () => {
      await runTest(['en', 'es', '*fr'], 'pt', 2);
    });

    it('chooses exact match for main language', async () => {
      await runTest(['en', 'pt', 'pt-BR'], 'pt', 1);
    });

    it('chooses exact match for sub tags', async () => {
      await runTest(['en', 'pt', 'pt-BR'], 'PT-BR', 2);
    });

    it('chooses base language if exact does not exist', async () => {
      await runTest(['en', 'es', 'pt'], 'pt-BR', 2);
    });

    it('chooses other sub tags if base language does not exist', async () => {
      await runTest(['en', 'es', 'pt-BR'], 'pt-PT', 2);
    });

    it('chooses an arbitrary language when none given', async () => {
      // The Player shouldn't allow changing between languages, so it should
      // choose an arbitrary language when none is given.
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.language = 'pt';
          variant.addAudio(0);
        });
        manifest.addVariant(1, (variant) => {
          variant.language = 'en';
          variant.addAudio(1);
        });
      });

      player.configure({
        preferredAudio: [],
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);

      expect(abrManager.setVariants).toHaveBeenCalled();

      // If we have chosen any arbitrary language, setVariants is provided
      // with exactly one variant.
      const variants = abrManager.setVariants.calls.argsFor(0)[0];
      expect(variants.length).toBe(1);
    });

    /**
     * @param {!Array<string>} languages
     * @param {string} preference
     * @param {number} expectedIndex
     * @return {!Promise}
     */
    async function runTest(languages, preference, expectedIndex) {
      // A manifest we can use to test language selection.
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        for (let i = 0; i < languages.length; i++) {
          const lang = languages[i];
          if (lang.charAt(0) == '*') {
            manifest.addVariant(i, (variant) => {
              variant.primary = true;
              variant.language = lang.substr(1);
              variant.addAudio(i);
            });
          } else {
            manifest.addVariant(i, (variant) => {
              variant.language = lang;
              variant.addAudio(i);
            });
          }
        }
      });

      // Set the user preferences, which must happen before load().
      player.configure({
        preferredAudio: [
          {
            language: preference,
            role: '',
            label: '',
            channelCount: 0,
            codec: '',
          },
        ],
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(getActiveVariantTrack().id).toBe(expectedIndex);
    }
  });  // describe('languages')

  // https://github.com/shaka-project/shaka-player/issues/11055
  describe('audio accessibility purpose', () => {
    const VISUALLY_IMPAIRED =
        shaka.media.ManifestParser.AccessibilityPurpose.VISUALLY_IMPAIRED;

    beforeEach(async () => {
      // The audio description comes first, so it is not chosen by order.
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.language = 'en';
          variant.addAudio(0, (stream) => {
            stream.accessibilityPurpose = VISUALLY_IMPAIRED;
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.language = 'en';
          variant.addAudio(1);
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
    });

    it('does not choose audio description by default', () => {
      expect(getActiveVariantTrack().accessibilityPurpose).toBeFalsy();
      const variants = abrManager.setVariants.calls.mostRecent().args[0];
      expect(variants.length).toBe(1);
    });

    it('selectAudioTrack() respects accessibility purpose', () => {
      const audioTracks = player.getAudioTracks();
      expect(audioTracks.length).toBe(2);

      const description =
          audioTracks.find((t) => t.accessibilityPurpose == VISUALLY_IMPAIRED);
      goog.asserts.assert(description, 'audio track must be non-null');
      player.selectAudioTrack(description);
      expect(getActiveVariantTrack().accessibilityPurpose)
          .toBe(VISUALLY_IMPAIRED);

      const main = audioTracks.find((t) => !t.accessibilityPurpose);
      goog.asserts.assert(main, 'audio track must be non-null');
      player.selectAudioTrack(main);
      expect(getActiveVariantTrack().accessibilityPurpose).toBeFalsy();
    });
  });

  describe('getLiveLatency()', () => {
    let timeline;

    beforeEach(async () => {
      // Create a presentation timeline for a live stream.
      timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(false); // Indicate that this is a live stream.

      // Set an initial program date time to simulate a live stream with a
      // known start time.
      timeline.setInitialProgramDateTime(1000);

      // Generate a manifest that uses this timeline.
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1);
        });
      });

      // Load the player with the live manifest.
      await player.load(fakeManifestUri, null, fakeMimeType);
    });

    it('returns null if video element does not exist', async () => {
      video.currentTime = 10; // Simulate that we're 10 seconds into playback.
      await player.detach();
      const latency = player.getLiveLatency();
      expect(latency).toBeNull();
    });

    it('returns null if no position defined yet', () => {
      video.currentTime = 0;
      const latency = player.getLiveLatency();
      expect(latency).toBeNull();
    });

    it('returns correct latency when video is playing', () => {
      video.currentTime = 10; // Simulate that we're 10 seconds into playback.
      Date.now = () => 2000 * 1000;
      const latency = player.getLiveLatency();
      expect(latency).toBe(990000);
    });

    it('returns integer latency also when Date.now returns float', () => {
      video.currentTime = 10; // Simulate that we're 10 seconds into playback.
      Date.now = () => 2000 * 1000.3;
      const latency = player.getLiveLatency();
      expect(latency).toBe(990600);
    });
  });

  describe('getStats', () => {
    const oldDateNow = Date.now;

    beforeEach(async () => {
      Date.now = () => 0;

      // The media element may be paused in a test, make sure that it is reset
      // to avoid cross-test contamination.
      video.paused = false;

      // A manifest we can use to test stats.
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.bandwidth = 200;
          variant.addAudio(1, (stream) => {
            stream.bandwidth = 100;
          });
          variant.addVideo(2, (stream) => {
            stream.bandwidth = 100;
            stream.size(100, 200);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.bandwidth = 300;
          variant.addExistingStream(1);  // audio
          variant.addVideo(3, (stream) => {
            stream.bandwidth = 200;
            stream.size(200, 400);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.bandwidth = 300;
          variant.addAudio(1, (stream) => {
            stream.bandwidth = 200;
          });
          variant.addExistingStream(2);  // video
        });
        manifest.addVariant(3, (variant) => {
          variant.bandwidth = 400;
          variant.addExistingStream(1);  // audio
          variant.addExistingStream(2);  // video
        });
        manifest.addTextStream(4, (stream) => {
          stream.bandwidth = 10;
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
    });

    afterEach(() => {
      Date.now = oldDateNow;
    });

    it('tracks estimated bandwidth', () => {
      abrManager.getBandwidthEstimate.and.returnValue(25);
      const stats = player.getStats();
      expect(stats.estimatedBandwidth).toBe(25);
    });

    it('tracks info about current stream', () => {
      let stats = player.getStats();
      // Should have chosen the first of each type of stream.
      expect(stats.width).toBe(100);
      expect(stats.height).toBe(200);
      expect(stats.streamBandwidth).toBe(200);
      const textTracks = player.getTextTracks();
      player.selectTextTrack(textTracks[0]);
      stats = player.getStats();
      expect(stats.streamBandwidth).toBe(210);
    });

    it('tracks frame info', () => {
      // getVideoPlaybackQuality does not exist yet.
      let stats = player.getStats();
      expect(stats.decodedFrames).toBeNaN();
      expect(stats.droppedFrames).toBeNaN();
      expect(stats.corruptedFrames).toBeNaN();

      video.getVideoPlaybackQuality = () => {
        return {
          corruptedVideoFrames: 10,
          creationTime: 0,
          totalFrameDelay: 0,
          totalVideoFrames: 75,
          droppedVideoFrames: 125,
        };
      };

      // Now that it exists, theses stats should exist.
      stats = player.getStats();
      expect(stats.decodedFrames).toBe(75);
      expect(stats.droppedFrames).toBe(125);
      expect(stats.corruptedFrames).toBe(10);
    });

    describe('buffer/play times', () => {
      it('tracks play time', () => {
        let stats = player.getStats();
        expect(stats.playTime).toBeCloseTo(0);
        expect(stats.bufferingTime).toBeCloseTo(0);

        // Stop buffering and start "playing".
        forceBufferingTo(false);
        Date.now = () => 5000;

        stats = player.getStats();
        expect(stats.playTime).toBeCloseTo(5);
        expect(stats.bufferingTime).toBeCloseTo(0);
      });

      it('tracks buffering time', () => {
        let stats = player.getStats();
        expect(stats.playTime).toBeCloseTo(0);
        expect(stats.bufferingTime).toBeCloseTo(0);

        forceBufferingTo(true);
        Date.now = () => 5000;

        stats = player.getStats();
        expect(stats.playTime).toBeCloseTo(0);
        expect(stats.bufferingTime).toBeCloseTo(5);
      });

      it('tracks correct time when switching states', () => {
        forceBufferingTo(false);
        Date.now = () => 3000;
        forceBufferingTo(true);
        Date.now = () => 8000;
        forceBufferingTo(true);
        Date.now = () => 17000;
        forceBufferingTo(false);
        Date.now = () => 18000;

        const stats = player.getStats();
        expect(stats.playTime).toBeCloseTo(4);
        expect(stats.bufferingTime).toBeCloseTo(14);
      });
    });

    describe('.switchHistory', () => {
      it('includes original choices', () => {
        // checkHistory prepends the initial stream selections.
        checkHistory([]);
      });

      it('includes selectVariantTrack choices', () => {
        const track = player.getVariantTracks().find((t) => !t.active);
        goog.asserts.assert(track, 'track should not be null!');

        const variants = manifest.variants;
        const variant = variants.find((variant) => variant.id == track.id);

        player.selectVariantTrack(track);

        checkHistory([{
          // We are using a mock date, so this is not a race.
          timestamp: Date.now() / 1000,
          id: variant.id,
          type: 'variant',
          fromAdaptation: false,
          bandwidth: variant.bandwidth,
        }]);
      });

      it('includes adaptation choices', () => {
        const variant = manifest.variants[2];

        switch_(variant);
        checkHistory(jasmine.arrayContaining([
          {
            timestamp: Date.now() / 1000,
            id: variant.id,
            type: 'variant',
            fromAdaptation: true,
            bandwidth: variant.bandwidth,
          },
        ]));
      });

      /**
       * Checks that the switch history is correct.
       * @param {!Array<shaka.extern.TrackChoice>} additional
       */
      function checkHistory(additional) {
        const variantPrefix = {
          timestamp: jasmine.any(Number),
          id: 0,
          type: 'variant',
          fromAdaptation: true,
          bandwidth: 200,
        };

        const switchHistory = player.getStats().switchHistory;

        expect(switchHistory[0]).toEqual(variantPrefix);
        expect(switchHistory.slice(1)).toEqual(additional);
      }

      /**
       * @param {shaka.extern.Variant} variant
       * @suppress {accessControls}
       */
      function switch_(variant) {
        player.switch_(variant);
      }
    });

    describe('.stateHistory', () => {
      function history() {
        return player.getStats().stateHistory;
      }

      // We expect that the player will start us in the buffering state after
      // loading. We should see that the only entry is a buffering entry.
      it('begins with buffering state', () => {
        expect(history()).toEqual([
          {
            timestamp: jasmine.any(Number),
            duration: 0,
            state: 'buffering',
          },
        ]);
      });

      // We expect that the player will start us in the buffering state, but
      // when the media element is paused, we should see that we change to the
      // paused state.
      it('transitions to paused if the video is paused', () => {
        // Start playback, we must be playing in order to be paused. The
        // buffering state takes precedent over other states, so if we are
        // buffering and then paused, it will only report buffering.
        forceBufferingTo(false);

        // Trigger a pause event.
        video.paused = true;
        video.on['pause']();

        expect(history()).toEqual([
          {
            timestamp: jasmine.any(Number),
            duration: jasmine.any(Number),
            state: 'buffering',
          },
          {
            timestamp: jasmine.any(Number),
            duration: jasmine.any(Number),
            state: 'playing',
          },
          {
            timestamp: jasmine.any(Number),
            duration: jasmine.any(Number),
            state: 'paused',
          },
        ]);
      });

      // We expect that the player will start us in the buffering state, but
      // once we leave that state, we should be playing.
      it('transitions to playing if the video is playing', () => {
        // Leave buffering (and enter playing).
        forceBufferingTo(false);

        expect(history()).toEqual([
          {
            timestamp: jasmine.any(Number),
            duration: jasmine.any(Number),
            state: 'buffering',
          },
          {
            timestamp: jasmine.any(Number),
            duration: jasmine.any(Number),
            state: 'playing',
          },
        ]);
      });

      // We expect that the player will start us in the buffering state. We
      // expect that once we reach the end, we will enter the ended state. Since
      // we must be first playing before reaching the end, this test will
      // reflect that.
      it('transitions to ended when the video ends', () => {
        // Stop buffering (and start playing);
        forceBufferingTo(false);

        // Signal the playhead reaching the end of the content.
        video.ended = true;
        video.on['ended']();

        expect(history()).toEqual([
          {
            timestamp: jasmine.any(Number),
            duration: jasmine.any(Number),
            state: 'buffering',
          },
          {
            timestamp: jasmine.any(Number),
            duration: jasmine.any(Number),
            state: 'playing',
          },
          {
            timestamp: jasmine.any(Number),
            duration: jasmine.any(Number),
            state: 'ended',
          },
        ]);
      });
    });

    /**
     * @param {boolean} buffering
     * @suppress {accessControls}
     */
    function forceBufferingTo(buffering) {
      const State = shaka.media.BufferingObserver.State;

      // Replace the |getState| method on the buffer controllers so that any
      // others calls relying on the state will get the state that we want them
      // to have.
      player.bufferObserver_.getState = () => {
        return buffering ? State.STARVING : State.SATISFIED;
      };

      // Force the update.
      player.updateBufferState_();
    }
  });

  it('reports progress relative to the configured play range', async () => {
    player.configure({playRangeStart: 10, playRangeEnd: 20});
    video.currentTime = 10;
    /** @type {!Array<{name: string, time: number}>} */
    const progress = [];
    const milestones = [
      'started', 'firstquartile', 'midpoint', 'thirdquartile', 'complete',
    ];
    for (const name of milestones) {
      player.addEventListener(name, () => {
        progress.push({name, time: video.currentTime});
      });
    }

    await player.load(fakeManifestUri, 10, fakeMimeType);
    for (const time of [10, 12, 12.5, 14, 15, 17, 17.5, 19]) {
      video.currentTime = time;
      video.on['timeupdate']();
    }
    expect(video.pause).not.toHaveBeenCalled();

    // A timeupdate can skip past the end without hitting it exactly.
    video.currentTime = 20.1;
    video.on['timeupdate']();
    expect(video.pause).toHaveBeenCalledTimes(1);
    expect(progress).toEqual([
      {name: 'started', time: 10},
      {name: 'firstquartile', time: 12.5},
      {name: 'midpoint', time: 15},
      {name: 'thirdquartile', time: 17.5},
      {name: 'complete', time: 20.1},
    ]);
  });

  describe('complete event', () => {
    beforeEach(async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1);
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
    });

    // An app may unload the content on 'complete', before the next poll and
    // before 'ended', so the regions at the very end must be polled first.
    it('polls the playhead observers before it is dispatched', () => {
      /** @type {!Array<string>} */
      const order = [];
      spyOn(getPlayheadObservers(), 'poll').and.callFake(() => {
        order.push('poll');
      });
      player.addEventListener('complete', () => order.push('complete'));
      spyOn(player, 'seekRange').and.returnValue({start: 0, end: 20});

      video.currentTime = 20;
      // Each progress update reports one milestone: started, the three
      // quartiles, then complete.
      for (let i = 0; i < 5; i++) {
        onVideoProgress();
      }

      expect(order).toEqual(['poll', 'complete']);
    });

    it('fires again when the same item repeats without a reload', () => {
      spyOn(player, 'seekRange').and.returnValue({start: 0, end: 20});
      /** @type {!Array<number>} */
      const completions = [];
      player.addEventListener('complete', () => {
        completions.push(video.currentTime);
      });

      // QueueManager repeats by seeking back to the start.
      for (const time of [0, 5, 10, 15, 20, 0, 19, 20.1]) {
        video.currentTime = time;
        video.on['timeupdate']();
      }

      expect(completions).toEqual([20, 20.1]);
    });

    /**
     * @return {!shaka.media.PlayheadObserverManager}
     * @suppress {accessControls}
     */
    function getPlayheadObservers() {
      goog.asserts.assert(player.playheadObservers_, 'Must have observers');
      return player.playheadObservers_;
    }

    /** @suppress {accessControls} */
    function onVideoProgress() {
      player.onVideoProgress_();
    }
  });

  describe('unplayable content', () => {
    it('throws CONTENT_UNSUPPORTED_BY_BROWSER', async () => {
      window.MediaSource.isTypeSupported = (mimeType) => false;
      if (window.ManagedMediaSource) {
        window.ManagedMediaSource.isTypeSupported = (mimeType) => false;
      }

      navigator.mediaCapabilities.decodingInfo = async (config) => {
        await Promise.resolve();
        return {supported: false};
      };

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(0);
        });
      });

      const expected = Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.CONTENT_UNSUPPORTED_BY_BROWSER));
      const load = player.load(fakeManifestUri, 0, fakeMimeType);
      await expectAsync(load).toBeRejectedWith(expected);
    });
  });

  describe('restrictions', () => {
    it('switches if active is restricted by application', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.bandwidth = 500;
          variant.addVideo(1, (stream) => {
            stream.size(10, 10);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.bandwidth = 100;
          variant.addVideo(2, (stream) => {
            stream.size(30, 30);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      let activeVariant = getActiveVariantTrack();
      expect(activeVariant.id).toBe(0);

      // Ask AbrManager to choose the 0th variant from those it is given.
      abrManager.chooseIndex = 0;
      abrManager.chooseVariant.calls.reset();

      // This restriction should make it so that the first variant (bandwidth
      // 500, id 0) cannot be selected.
      player.configure({
        restrictions: {maxBandwidth: 200},
      });

      // The restriction change should trigger a call to AbrManager.
      expect(abrManager.chooseVariant).toHaveBeenCalled();

      // The first variant is disallowed.
      expect(manifest.variants[0].id).toBe(0);
      expect(manifest.variants[0].allowedByApplication)
          .toBe(false);

      // AbrManager chose the second variant (id 1).
      activeVariant = getActiveVariantTrack();
      expect(activeVariant.id).toBe(1);
    });

    it('updates AbrManager for restriction changes', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.bandwidth = 500;
          variant.addVideo(10, (stream) => {
            stream.size(10, 10);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.bandwidth = 100;
          variant.addVideo(20, (stream) => {
            stream.size(30, 30);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      abrManager.setVariants.calls.reset();

      player.configure({restrictions: {maxBandwidth: 200}});

      // AbrManager should have been updated with the restricted tracks.
      // The first variant is disallowed.
      expect(abrManager.setVariants).toHaveBeenCalled();
      const variants = abrManager.setVariants.calls.argsFor(0)[0];
      expect(variants.length).toBe(1);
      expect(variants[0].id).toBe(2);

      // Now increase the restriction, AbrManager should still be updated.
      // https://github.com/shaka-project/shaka-player/issues/1533
      abrManager.setVariants.calls.reset();
      player.configure({restrictions: {maxBandwidth: Infinity}});
      expect(abrManager.setVariants).toHaveBeenCalledTimes(1);
      const newVariants = abrManager.setVariants.calls.argsFor(0)[0];
      expect(newVariants.length).toBe(2);
    });

    it('switches if active key status is "output-restricted"', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.keyIds = new Set(['abc']);
            stream.size(10, 10);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.size(20, 20);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      let activeVariant = getActiveVariantTrack();
      expect(activeVariant.id).toBe(0);

      abrManager.chooseIndex = 0;
      abrManager.chooseVariant.calls.reset();

      // This restricts the first variant, which triggers chooseVariant.
      onKeyStatus({'abc': 'output-restricted'});
      expect(abrManager.chooseVariant).toHaveBeenCalled();

      // The first variant is disallowed.
      expect(manifest.variants[0].id).toBe(0);
      expect(manifest.variants[0].allowedByKeySystem).toBe(false);

      // The second variant was chosen.
      activeVariant = getActiveVariantTrack();
      expect(activeVariant.id).toBe(1);
    });

    it('switches if active key status is "internal-error"', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.keyIds = new Set(['abc']);
            stream.size(10, 10);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.size(20, 20);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      let activeVariant = getActiveVariantTrack();
      expect(activeVariant.id).toBe(0);

      // AbrManager should choose the second track since the first is
      // restricted.
      abrManager.chooseIndex = 0;
      abrManager.chooseVariant.calls.reset();
      onKeyStatus({'abc': 'internal-error'});
      expect(abrManager.chooseVariant).toHaveBeenCalled();
      expect(manifest.variants[0].id).toBe(0);
      expect(manifest.variants[0].allowedByKeySystem).toBe(false);

      activeVariant = getActiveVariantTrack();
      expect(activeVariant.id).toBe(1);
    });

    // Regression test for https://github.com/shaka-project/shaka-player/issues/4190
    it('throws only one RESTRICTIONS_CANNOT_BE_MET error', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.keyIds = new Set(['abc']);
          });
        });
      });

      // Check that error is RESTRICTIONS_CANNOT_BE_MET
      onError.and.callFake((e) => {
        const error = e.detail;
        shaka.test.Util.expectToEqualError(
            error,
            new shaka.util.Error(
                shaka.util.Error.Severity.CRITICAL,
                shaka.util.Error.Category.MANIFEST,
                shaka.util.Error.Code.RESTRICTIONS_CANNOT_BE_MET, {
                  hasAppRestrictions: false,
                  missingKeys: ['abc'],
                  restrictedKeyStatuses: [],
                }));
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      const activeVariant = getActiveVariantTrack();
      expect(activeVariant.id).toBe(0);

      abrManager.chooseIndex = 0;
      abrManager.chooseVariant.calls.reset();

      onKeyStatus({'abc': 'output-restricted'});

      // Ensure that RESTRICTIONS_CANNOT_BE_MET is thrown once
      expect(onError).toHaveBeenCalledTimes(1);

      // It does not call chooseVariant
      expect(abrManager.chooseVariant).not.toHaveBeenCalled();

      // The first variant is disallowed.
      expect(manifest.variants[0].id).toBe(0);
      expect(manifest.variants[0].allowedByKeySystem).toBe(false);
    });

    it('doesn\'t switch if the active stream isn\'t restricted', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.keyIds = new Set(['abc']);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2);
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      abrManager.chooseVariant.calls.reset();

      let activeVariant = getActiveVariantTrack();
      expect(activeVariant.id).toBe(0);

      onKeyStatus({'abc': 'usable'});
      expect(abrManager.chooseVariant).not.toHaveBeenCalled();

      activeVariant = getActiveVariantTrack();
      expect(activeVariant.id).toBe(0);
    });

    it('removes if key status is "output-restricted"', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.keyIds = new Set(['abc']);
            stream.size(10, 10);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.size(20, 20);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(2);

      onKeyStatus({'abc': 'output-restricted'});

      const tracks = player.getVariantTracks();
      expect(tracks.length).toBe(1);
      expect(tracks[0].id).toBe(1);
    });

    it('removes if key status is "internal-error"', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.keyIds = new Set(['abc']);
            stream.size(10, 10);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.size(20, 20);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(2);

      onKeyStatus({'abc': 'internal-error'});

      const tracks = player.getVariantTracks();
      expect(tracks.length).toBe(1);
      expect(tracks[0].id).toBe(1);
    });

    it('removes if we don\'t have the required key', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.keyIds = new Set(['abc']);
            stream.size(10, 10);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.size(20, 20);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(2);

      // We have some key statuses, but not for the key IDs we know.
      onKeyStatus({'foo': 'usable'});

      const tracks = player.getVariantTracks();
      expect(tracks.length).toBe(1);
      expect(tracks[0].id).toBe(2);
    });

    it('updates key statuses for multi-key content', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.keyIds = new Set(['abc']);
            stream.size(10, 10);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.keyIds = new Set(['def']);
            stream.size(20, 20);
          });
        });
        manifest.addVariant(4, (variant) => {
          variant.addVideo(5, (stream) => {
            stream.keyIds = new Set(['abc', 'def']);
            stream.size(30, 30);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      onKeyStatus({'abc': 'usable'});

      expect(manifest.variants[0].allowedByKeySystem).toBe(true);
      expect(manifest.variants[1].allowedByKeySystem).toBe(false);
      expect(manifest.variants[2].allowedByKeySystem).toBe(false);
    });

    it('does not restrict if no key statuses are available', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.keyIds = new Set(['abc']);
            stream.size(10, 10);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.size(20, 20);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(2);

      // This simulates, for example, the lack of key status on Chromecast
      // when using PlayReady.  See #1070.
      onKeyStatus({});

      const tracks = player.getVariantTracks();
      expect(tracks.length).toBe(2);
    });

    it('doesn\'t remove when using empty map key status event', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.keyIds = new Set(['abc']);
            stream.size(10, 10);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.size(20, 20);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(2);

      // Empty key status event map ID.
      onKeyStatus({'': 'usable'});

      expect(player.getVariantTracks().length).toBe(2);
    });

    it('doesn\'t remove when using synthetic key status', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.keyIds = new Set(['abc']);
            stream.size(10, 10);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.size(20, 20);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(2);

      // A synthetic key status contains a single key status with key '00'.
      onKeyStatus({'00': 'usable'});

      expect(player.getVariantTracks().length).toBe(2);
    });

    it('removes all encrypted tracks for errors with synthetic key status',
        async () => {
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(0, (variant) => {
              variant.addVideo(1, (stream) => {
                stream.keyIds = new Set(['abc']);
                stream.size(10, 10);
              });
            });
            manifest.addVariant(2, (variant) => {
              variant.addVideo(3, (stream) => {
                stream.keyIds = new Set(['xyz']);
                stream.size(20, 20);
              });
            });
            manifest.addVariant(4, (variant) => {
              variant.addVideo(5, (stream) => {
                stream.size(30, 30);
              });
            });
          });

          await player.load(fakeManifestUri, 0, fakeMimeType);
          expect(player.getVariantTracks().length).toBe(3);

          // A synthetic key status contains a single key status with key '00'.
          onKeyStatus({'00': 'internal-error'});

          const tracks = player.getVariantTracks();
          expect(tracks.length).toBe(1);
          expect(tracks[0].id).toBe(4);
        });

    it('removes if key system does not support codec', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.encrypted = true;
            stream.mimeType = 'video';
            stream.codecs = 'unsupported';
            stream.addDrmInfo('foo.bar');
            stream.fullMimeTypes = new Set([shaka.util.MimeUtils.getFullType(
                stream.mimeType, stream.codecs)]);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.encrypted = true;
            stream.addDrmInfo('foo.bar');
          });
        });
      });

      navigator.mediaCapabilities.decodingInfo = async (config) => {
        await Promise.resolve();
        const videoType = config['video'] ? config['video'].contentType : '';
        if (videoType.includes('video') &&
              videoType.includes('unsupported')) {
          return {supported: false};
        } else {
          return {supported: true};
        }
      };

      await player.load(fakeManifestUri, 0, fakeMimeType);
      const tracks = player.getVariantTracks();
      expect(tracks.length).toBe(1);
      expect(tracks[0].id).toBe(1);
    });

    it('removes based on bandwidth', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.bandwidth = 10;
          variant.addVideo(1, (stream) => {
            stream.size(10, 10);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.bandwidth = 1500;
          variant.addVideo(2, (stream) => {
            stream.size(20, 20);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.bandwidth = 500;
          variant.addVideo(3, (stream) => {
            stream.size(30, 30);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(3);

      player.configure({restrictions: {minBandwidth: 100, maxBandwidth: 1000}});

      const tracks = player.getVariantTracks();
      expect(tracks.length).toBe(1);
      expect(tracks[0].id).toBe(2);
    });

    it('removes based on pixels', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.size(500, 500);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.size(5, 5);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.size(190, 190);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(3);

      player.configure({restrictions: {minPixels: 100, maxPixels: 400 * 400}});

      const tracks = player.getVariantTracks();
      expect(tracks.length).toBe(1);
      expect(tracks[0].id).toBe(2);
    });

    it('removes based on width', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.size(5, 5);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.size(1000, 200);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.size(190, 190);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(3);

      player.configure({restrictions: {minWidth: 100, maxWidth: 500}});

      const tracks = player.getVariantTracks();
      expect(tracks.length).toBe(1);
      expect(tracks[0].id).toBe(2);
    });

    it('removes based on height', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.size(5, 5);
          });
        });

        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.size(500, 500);
          });
        });

        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.size(190, 190);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(3);

      player.configure({restrictions: {minHeight: 100, maxHeight: 400}});

      const tracks = player.getVariantTracks();
      expect(tracks.length).toBe(1);
      expect(tracks[0].id).toBe(2);
    });

    it('removes based on frameRate', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.frameRate = 15;
          });
        });

        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.frameRate = 30;
          });
        });

        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.frameRate = 60;
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(3);

      player.configure({restrictions: {minFrameRate: 20, maxFrameRate: 40}});

      const tracks = player.getVariantTracks();
      expect(tracks.length).toBe(1);
      expect(tracks[0].id).toBe(1);
    });

    it('removes based on channelsCount', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addAudio(1, (stream) => {
            stream.channelsCount = 1;
          });
        });

        manifest.addVariant(1, (variant) => {
          variant.addAudio(2, (stream) => {
            stream.channelsCount = 2;
          });
        });

        manifest.addVariant(2, (variant) => {
          variant.addAudio(3, (stream) => {
            stream.channelsCount = 6;
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(3);

      player.configure({restrictions:
          {minChannelsCount: 2, maxChannelsCount: 4}});

      const tracks = player.getVariantTracks();
      expect(tracks.length).toBe(1);
      expect(tracks[0].id).toBe(1);
    });

    it('removes the whole variant if one stream is restricted', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.size(5, 5);
          });
          variant.addAudio(2);
        });

        manifest.addVariant(1, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.size(190, 190);
          });
          variant.addAudio(2);
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(2);

      player.configure({restrictions: {minHeight: 100, maxHeight: 1000}});

      const tracks = player.getVariantTracks();
      expect(tracks.length).toBe(1);
      expect(tracks[0].id).toBe(1);
    });

    it('issues error if no streams are playable', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.size(5, 5);
          });
        });

        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.size(200, 300);
          });
        });

        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.size(190, 190);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(3);

      onError.and.callFake((e) => {
        const error = e.detail;
        shaka.test.Util.expectToEqualError(
            error,
            new shaka.util.Error(
                shaka.util.Error.Severity.CRITICAL,
                shaka.util.Error.Category.MANIFEST,
                shaka.util.Error.Code.RESTRICTIONS_CANNOT_BE_MET, {
                  hasAppRestrictions: true,
                  missingKeys: [],
                  restrictedKeyStatuses: [],
                }));
      });

      player.configure({restrictions: {minHeight: 1000, maxHeight: 2000}});
      expect(onError).toHaveBeenCalled();
    });

    it('chooses efficient codecs and removes the rest', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        // More efficient codecs
        manifest.addVariant(0, (variant) => {
          variant.bandwidth = 100;
          variant.addVideo(0, (stream) => {
            stream.codecs = 'good';
            stream.size(10, 10);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.bandwidth = 200;
          variant.addVideo(1, (stream) => {
            stream.codecs = 'good';
            stream.size(20, 20);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.bandwidth = 300;
          variant.addVideo(2, (stream) => {
            stream.codecs = 'good';
            stream.size(30, 30);
          });
        });

        // Less efficient codecs
        manifest.addVariant(3, (variant) => {
          variant.bandwidth = 10000;
          variant.addVideo(3, (stream) => {
            stream.codecs = 'bad';
            stream.size(10, 10);
          });
        });
        manifest.addVariant(4, (variant) => {
          variant.bandwidth = 20000;
          variant.addVideo(4, (stream) => {
            stream.codecs = 'bad';
            stream.size(20, 20);
          });
        });
        manifest.addVariant(5, (variant) => {
          variant.bandwidth = 30000;
          variant.addVideo(5, (stream) => {
            stream.codecs = 'bad';
            stream.size(30, 30);
          });
        });
      });

      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(abrManager.setVariants).toHaveBeenCalled();
      const lastCallIndex = abrManager.setVariants.calls.count() - 1;
      const variants = abrManager.setVariants.calls.argsFor(lastCallIndex)[0];
      // We've already chosen codecs, so only 3 tracks should remain.
      expect(variants.length).toBe(3);
      // They should be the low-bandwidth ones.
      expect(variants[0].video.codecs).toBe('good');
      expect(variants[1].video.codecs).toBe('good');
      expect(variants[2].video.codecs).toBe('good');
    });

    it('updates AbrManager about restricted variants', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.keyIds = new Set(['abc']);
            stream.size(10, 10);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.size(20, 20);
          });
        });
      });

      /** @type {!shaka.test.FakeAbrManager} */
      const abrManager = new shaka.test.FakeAbrManager();
      player.configure('abrFactory', () => abrManager);
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(player.getVariantTracks().length).toBe(2);

      // We have some key statuses, but not for the key IDs we know.
      abrManager.setVariants.calls.reset();
      onKeyStatus({'foo': 'usable'});

      expect(abrManager.setVariants).toHaveBeenCalled();
      const variants = abrManager.setVariants.calls.argsFor(0)[0];
      expect(variants.length).toBe(1);
      expect(variants[0].id).toBe(2);
    });

    it('chooses codecs after considering 6-channel preference', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        // Surround sound AC-3, preferred by config
        manifest.addVariant(0, (variant) => {
          variant.bandwidth = 300;
          variant.addAudio(0, (stream) => {
            stream.channelsCount = 6;
            stream.audioSamplingRate = 48000;
            // ac-3 is rewritten as ec-3 on Tizen, so for the stability of this
            // test case, use ec-3.
            stream.codecs = 'ec-3';
          });
        });

        // Stereo AAC, would win out based on bandwidth alone
        manifest.addVariant(1, (variant) => {
          variant.bandwidth = 100;
          variant.addAudio(1, (stream) => {
            stream.channelsCount = 2;
            stream.audioSamplingRate = 48000;
            stream.codecs = 'mp4a.40.2';
          });
        });
      });

      // Configure for 6 channels.
      player.configure({
        preferredAudio: [
          {
            language: '',
            role: '',
            label: '',
            channelCount: 6,
            codec: '',
          },
        ],
        // Otherwise the cheaper stereo variant is a fallback for adaptation.
        abr: {allowAudioFallback: false},
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(abrManager.setVariants).toHaveBeenCalled();
      // We've chosen codecs, so only 1 track should remain.
      expect(abrManager.variants.length).toBe(1);
      // It should be the 6-channel variant, based on our preference.
      expect(abrManager.variants[0].audio.channelsCount).toBe(6);
      expect(abrManager.variants[0].audio.codecs).toBe('ec-3');
    });
  });

  describe('getPlayheadTimeAsDate()', () => {
    /** @type {?shaka.media.PresentationTimeline} */
    let timeline;
    beforeEach(async () => {
      timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(false);

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        goog.asserts.assert(timeline, 'timeline must be non-null');
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1);
        });
      });

      goog.asserts.assert(manifest, 'manifest must be non-null');
      await player.load(fakeManifestUri, 0, fakeMimeType);
    });

    it('gets current wall clock time in UTC', () => {
      playhead.getTime.and.returnValue(20);

      const liveTimeUtc = player.getPlayheadTimeAsDate();
      // (300 (presentation start time) + 20 (playhead time)) * 1000 (ms/sec)
      expect(liveTimeUtc).toEqual(new Date(320 * 1000));
    });

    it('uses program date time', () => {
      timeline.setInitialProgramDateTime(100);
      playhead.getTime.and.returnValue(20);

      const liveTimeUtc = player.getPlayheadTimeAsDate();
      // (100 (program date time) + 20 (playhead time)) * 1000 (ms/sec)
      expect(liveTimeUtc).toEqual(new Date(120 * 1000));
    });

    it('uses program date time for VoD', () => {
      timeline.setStatic(true);
      timeline.setInitialProgramDateTime(100);
      playhead.getTime.and.returnValue(20);

      const liveTimeUtc = player.getPlayheadTimeAsDate();
      // (100 (program date time) + 20 (playhead time)) * 1000 (ms/sec)
      expect(liveTimeUtc).toEqual(new Date(120 * 1000));
    });

    it('accounts for program date time across discontinuities', () => {
      timeline.setInitialProgramDateTime(100);
      // A discontinuity at presentation time 30 jumps the PDT forward by an
      // extra 1000s relative to the continuous timeline.
      timeline.setProgramDateTimeRegions([
        {start: 0, pdt: 100},
        {start: 30, pdt: 130 + 1000},
      ]);
      playhead.getTime.and.returnValue(40);

      const liveTimeUtc = player.getPlayheadTimeAsDate();
      // (1130 (region pdt) + 10 (offset within region)) * 1000 (ms/sec)
      expect(liveTimeUtc).toEqual(new Date(1140 * 1000));
    });
  });

  describe('getPresentationStartTimeAsDate()', () => {
    /** @type {?shaka.media.PresentationTimeline} */
    let timeline;
    beforeEach(async () => {
      timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(false);

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        goog.asserts.assert(timeline, 'timeline must be non-null');
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1);
        });
      });

      goog.asserts.assert(manifest, 'manifest must be non-null');
      await player.load(fakeManifestUri, 0, fakeMimeType);
    });

    it('gets current wall clock time in UTC', () => {
      const liveTimeUtc = player.getPresentationStartTimeAsDate();
      // 300 (presentation start time) * 1000 (ms/sec)
      expect(liveTimeUtc).toEqual(new Date(300 * 1000));
    });

    it('uses program date time', () => {
      timeline.setInitialProgramDateTime(100);

      const liveTimeUtc = player.getPresentationStartTimeAsDate();
      // 100 (program date time) * 1000 (ms/sec)
      expect(liveTimeUtc).toEqual(new Date(100 * 1000));
    });

    it('uses program date time for VoD', () => {
      timeline.setStatic(true);
      timeline.setInitialProgramDateTime(100);

      const liveTimeUtc = player.getPlayheadTimeAsDate();
      // 100 (program date time) * 1000 (ms/sec)
      expect(liveTimeUtc).toEqual(new Date(100 * 1000));
    });
  });

  describe('getSegmentAvailabilityDuration()', () => {
    beforeEach(async () => {
      const timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(false);
      timeline.setSegmentAvailabilityDuration(1000);

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1);
        });
      });

      goog.asserts.assert(manifest, 'manifest must be non-null');
      await player.load(fakeManifestUri, 0, fakeMimeType);
    });

    it('gets current segment availability duration', () => {
      playhead.getTime.and.returnValue(20);

      const segmentAvailabilityDuration =
          player.getSegmentAvailabilityDuration();
      expect(segmentAvailabilityDuration).toBe(1000);
    });
  });

  it('rejects empty manifests', async () => {
    manifest = shaka.test.ManifestGenerator.generate();

    const expected = Util.jasmineError(new shaka.util.Error(
        shaka.util.Error.Severity.CRITICAL, shaka.util.Error.Category.MANIFEST,
        shaka.util.Error.Code.NO_VARIANTS));
    await expectAsync(player.load(fakeManifestUri, 0, fakeMimeType))
        .toBeRejectedWith(expected);
  });

  it('does not assert when adapting', async () => {
    // Most of our Player unit tests never adapt.  This allowed some assertions
    // to creep in that went uncaught until they happened during manual testing.
    // Repro only happens with audio+video variants in which we only adapt one
    // type.  This test covers https://github.com/shaka-project/shaka-player/issues/954

    manifest = shaka.test.ManifestGenerator.generate((manifest) => {
      manifest.addVariant(0, (variant) => {
        variant.bandwidth = 100;
        variant.addVideo(0, (stream) => {
          stream.size(10, 10);
        });
        variant.addAudio(9);
      });

      manifest.addVariant(1, (variant) => {
        variant.bandwidth = 200;
        variant.addVideo(1, (stream) => {
          stream.size(20, 20);
        });
        variant.addExistingStream(9);  // audio
      });

      manifest.addVariant(2, (variant) => {
        variant.bandwidth = 300;
        variant.addVideo(2, (stream) => {
          stream.size(30, 30);
        });
        variant.addExistingStream(9);  // audio
      });
    });

    await player.load(fakeManifestUri, 0, fakeMimeType);

    // We've already loaded variants[0].  Switch to [1] and [2].
    abrManager.switchCallback(manifest.variants[1]);
    abrManager.switchCallback(manifest.variants[2]);
  });

  describe('isAudioOnly', () => {
    it('detects audio-only content', async () => {
      // False before we've loaded anything.
      expect(player.isAudioOnly()).toBe(false);

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(0);
          variant.addAudio(1);
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      // We have audio & video tracks, so this is not audio-only.
      expect(player.isAudioOnly()).toBe(false);

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(0);
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      // We have video-only tracks, so this is not audio-only.
      expect(player.isAudioOnly()).toBe(false);

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addAudio(1);
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      // We have audio-only tracks, so this is audio-only.
      expect(player.isAudioOnly()).toBe(true);

      await player.unload();
      // When we have nothing loaded, we go back to not audio-only status.
      expect(player.isAudioOnly()).toBe(false);
    });

    it('is not audio-only when some variants carry video', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addAudio(1);
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3);
          variant.addAudio(4);
        });
      });
      // Mixed variant types are filtered on load today, so add the filtered
      // variant back afterwards to simulate future support for them.
      const filteredVariant = manifest.variants[0];
      await player.load(fakeManifestUri, 0, fakeMimeType);
      player.getManifest().variants.unshift(filteredVariant);
      expect(player.isAudioOnly()).toBe(false);
    });
  });

  describe('isVideoOnly', () => {
    it('detects video-only content', async () => {
      // False before we've loaded anything.
      expect(player.isAudioOnly()).toBe(false);

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(0);
          variant.addAudio(1);
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      // We have audio & video tracks, so this is not video-only.
      expect(player.isVideoOnly()).toBe(false);

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addAudio(1);
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      // We have audio-only tracks, so this is not video-only.
      expect(player.isVideoOnly()).toBe(false);

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(0);
        });
      });
      await player.load(fakeManifestUri, 0, fakeMimeType);
      // We have video-only tracks, so this is video-only.
      expect(player.isVideoOnly()).toBe(true);

      await player.unload();
      // When we have nothing loaded, we go back to not video-only status.
      expect(player.isVideoOnly()).toBe(false);
    });

    it('is not video-only when some variants carry audio', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1);
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3);
          variant.addAudio(4);
        });
      });
      // Mixed variant types are filtered on load today, so add the filtered
      // variant back afterwards to simulate future support for them.
      const filteredVariant = manifest.variants[0];
      await player.load(fakeManifestUri, 0, fakeMimeType);
      player.getManifest().variants.unshift(filteredVariant);
      expect(player.isVideoOnly()).toBe(false);
    });

    it('is not video-only when some variants mux audio', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1);
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.codecs = 'avc1.4d401f,mp4a.40.2';
          });
        });
      });
      // Mixed variant types are filtered on load today, so add the filtered
      // variant back afterwards to simulate future support for them.
      const filteredVariant = manifest.variants[0];
      await player.load(fakeManifestUri, 0, fakeMimeType);
      player.getManifest().variants.unshift(filteredVariant);
      expect(player.isVideoOnly()).toBe(false);
    });

    it('is not video-only in src= without audio or video tracks', () => {
      // Safari reports neither track type for some audio-only files.
      const media = /** @type {?} */(video);
      media.src = 'test.mp3';
      media.audioTracks = [];
      media.videoTracks = [];
      expect(player.isAudioOnly()).toBe(true);
      expect(player.isVideoOnly()).toBe(false);

      media.videoTracks = [{}];
      expect(player.isAudioOnly()).toBe(false);
      expect(player.isVideoOnly()).toBe(true);
    });
  });

  describe('load', () => {
    it('tolerates bandwidth of NaN, undefined, or 0', async () => {
      // Regression test for https://github.com/shaka-project/shaka-player/issues/938
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.bandwidth = /** @type {?} */(undefined);
          variant.addVideo(0, (stream) => {
            stream.size(10, 10);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.bandwidth = NaN;
          variant.addVideo(1, (stream) => {
            stream.size(20, 20);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.bandwidth = 0;
          variant.addVideo(2, (stream) => {
            stream.size(30, 30);
          });
        });
      });

      // Before the fix, load() would fail assertions and throw errors.
      await player.load(fakeManifestUri, 0, fakeMimeType);
    });

    it('respects startTime of 0', async () => {
      // What we shouldn't do is treat start time of 0 as the same as startTime
      // of null/undefined.  0 means timestamp 0, whereas null/undefined means
      // "default".  For VOD, the default is 0, but for live streams, the
      // default is the live edge.

      // Create a live timeline and manifest.
      const timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(false);

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1);
        });
      });

      // To ensure that Playhead is correctly created, we must use the original
      // playhead injector.  To inspect the real Playhead instance, though, we
      // must shim this method and keep a copy of the real Playhead.  Otherwise,
      // we would be merely inspecting the mock Playhead.
      /** @type {shaka.media.Playhead} */
      let realPlayhead = null;

      /**
       * @this {shaka.Player}
       * @return {!shaka.media.Playhead}
       */
      // eslint-disable-next-line no-restricted-syntax
      player.createPlayhead = function() {
        realPlayhead =
            // eslint-disable-next-line no-restricted-syntax
            shaka.Player.prototype.createPlayhead.apply(this, arguments);
        return realPlayhead;
      };

      await player.load(fakeManifestUri, /* startTime= */ 0, fakeMimeType);

      // Ensure this is seen as a live stream, or else the test is invalid.
      expect(player.isLive()).toBe(true);

      // If startTime of 0 was treated as null, then getTime() would point to
      // the live edge instead of 0.
      expect(realPlayhead.getTime()).toBe(0);
    });
  });

  describe('CMCD manifest parameters', () => {
    /** @type {shaka.extern.ClientDataReporting} */
    let reporting;

    beforeEach(() => {
      reporting = {
        schemeIdUri: 'urn:mpeg:dash:cta-5004:2023',
        serviceLocations: null,
        adaptationSets: null,
        serviceLocationBaseUris: [],
        cmcdParameters: {
          version: 1,
          mode: 'query',
          includeInRequests: ['segment'],
          keys: ['sid', 'cid'],
          contentId: 'cid-1',
          sessionId: null,
        },
      };
    });

    /**
     * @return {!shaka.util.CmcdManager}
     * @suppress {accessControls}
     */
    function getCmcdManager() {
      return /** @type {!shaka.util.CmcdManager} */ (player.cmcdManager_);
    }

    /**
     * @param {?shaka.extern.ClientDataReporting} clientDataReporting
     * @return {shaka.extern.ServiceDescription}
     */
    function describeWith(clientDataReporting) {
      return {
        targetLatency: null,
        maxLatency: null,
        minLatency: null,
        maxPlaybackRate: null,
        minPlaybackRate: null,
        clientDataReporting: clientDataReporting,
      };
    }

    it('forwards manifest parameters to the CMCD manager on load',
        async () => {
          manifest.serviceDescription = describeWith(reporting);
          const spy = spyOn(getCmcdManager(), 'setManifestParameters')
              .and.callThrough();
          await player.load(fakeManifestUri, 0, fakeMimeType);
          expect(spy).toHaveBeenCalledWith(reporting);
        });

    it('forwards null when the manifest has no description', async () => {
      const spy = spyOn(getCmcdManager(), 'setManifestParameters')
          .and.callThrough();
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(spy).toHaveBeenCalledWith(null);
    });

    it('forwards manifest parameters again when the manifest updates',
        async () => {
          /** @type {shaka.test.FakeManifestParser} */
          let fakeParser;
          shaka.media.ManifestParser.registerParserByMime(fakeMimeType, () => {
            fakeParser = new shaka.test.FakeManifestParser(manifest);
            return fakeParser;
          });
          const spy = spyOn(getCmcdManager(), 'setManifestParameters')
              .and.callThrough();
          await player.load(fakeManifestUri, 0, fakeMimeType);
          spy.calls.reset();

          manifest.serviceDescription = describeWith(reporting);
          fakeParser.playerInterface.onManifestUpdated();
          expect(spy).toHaveBeenCalledWith(reporting);
        });

    it('ignores manifest updates from a preload that is not attached',
        async () => {
          /** @type {shaka.test.FakeManifestParser} */
          let fakeParser;
          shaka.media.ManifestParser.registerParserByMime(fakeMimeType, () => {
            fakeParser = new shaka.test.FakeManifestParser(manifest);
            return fakeParser;
          });
          const preloadManager = await player.preload(
              fakeManifestUri, 0, fakeMimeType);
          goog.asserts.assert(preloadManager, 'preload must succeed');
          await preloadManager.waitForFinish();

          const spy = spyOn(getCmcdManager(), 'setManifestParameters');
          manifest.serviceDescription = describeWith(reporting);
          fakeParser.playerInterface.onManifestUpdated();
          expect(spy).not.toHaveBeenCalled();

          await preloadManager.destroy();
        });

    it('clears manifest parameters on unload', async () => {
      manifest.serviceDescription = describeWith(reporting);
      await player.load(fakeManifestUri, 0, fakeMimeType);
      await player.unload();
      expect(/** @type {?} */ (getCmcdManager()).manifestParams_).toBeNull();
    });

    it('forwards manifest parameters before the initial segment index is ' +
        'created', async () => {
      // With a single variant, the PreloadManager creates the initial
      // variant's segment index while parsing, before the manifest promise
      // resolves. That is the fetch (a SegmentBase index range, in the real
      // world) that must already carry the manifest's CMCD parameters.
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addAudio(1);
          variant.addVideo(2);
        });
      });
      manifest.serviceDescription = describeWith(reporting);
      /** @type {!Array<string>} */
      const order = [];
      spyOn(getCmcdManager(), 'setManifestParameters').and.callFake(() => {
        order.push('cmcd');
      });
      for (const variant of manifest.variants) {
        for (const stream of [variant.video, variant.audio]) {
          if (stream) {
            // Generated streams come with a segment index already in place,
            // which would skip createSegmentIndex() entirely.
            const segmentIndex = stream.segmentIndex;
            stream.segmentIndex = null;
            stream.createSegmentIndex = () => {
              order.push('index');
              stream.segmentIndex = segmentIndex;
              return Promise.resolve();
            };
          }
        }
      }
      await player.load(fakeManifestUri, 0, fakeMimeType);
      expect(order[0]).toBe('cmcd');
      expect(order).toContain('index');
    });

    it('does not forward manifest parameters from a destroyed preload',
        async () => {
          // A preload manager can be attached and then destroyed while its
          // parser is still running; its manifest never plays, so it must
          // not reconfigure the live CMCD reporter.
          manifest.serviceDescription = describeWith(reporting);
          /** @type {function()} */
          let releaseParser;
          const parserBlocker = new Promise((resolve) => {
            releaseParser = resolve;
          });
          shaka.media.ManifestParser.registerParserByMime(fakeMimeType, () => {
            const parser = new shaka.test.FakeManifestParser(manifest);
            parser.start.and.callFake(async (uri, playerInterface) => {
              parser.playerInterface = playerInterface;
              await parserBlocker;
              return manifest;
            });
            return parser;
          });
          const spy = spyOn(getCmcdManager(), 'setManifestParameters');
          const preloadManager = await player.preload(
              fakeManifestUri, 0, fakeMimeType);
          goog.asserts.assert(preloadManager, 'preload must succeed');
          preloadManager.setEventHandoffTarget(player);
          await preloadManager.destroy();
          releaseParser();
          await shaka.test.Util.shortDelay();
          expect(spy).not.toHaveBeenCalled();
        });

    it('does not forward manifest parameters for a background preload',
        async () => {
          manifest.serviceDescription = describeWith(reporting);
          const spy = spyOn(getCmcdManager(), 'setManifestParameters')
              .and.callThrough();
          const preloadManager = await player.preload(
              fakeManifestUri, 0, fakeMimeType);
          goog.asserts.assert(preloadManager, 'preload must succeed');
          await preloadManager.waitForFinish();
          expect(spy).not.toHaveBeenCalled();

          await player.load(preloadManager);
          expect(spy).toHaveBeenCalledWith(reporting);
        });
  });

  describe('language methods', () => {
    beforeEach(() => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.language = 'fr';
          variant.addVideo(0);
          variant.addAudio(1, (stream) => {
            stream.language = 'fr';
          });
        });

        manifest.addVariant(2, (variant) => {
          variant.language = 'en';
          variant.addExistingStream(0);  // video
          variant.addAudio(2, (stream) => {
            stream.language = 'en';
            stream.roles = ['main'];
          });
        });

        manifest.addVariant(3, (variant) => {
          variant.language = 'en';
          variant.addExistingStream(0);  // video
          variant.addAudio(3, (stream) => {
            stream.language = 'en';
            stream.roles = ['commentary'];
          });
        });

        manifest.addVariant(4, (variant) => {
          variant.language = 'de';
          variant.addExistingStream(0);  // video
          variant.addAudio(4, (stream) => {
            stream.language = 'de';
            stream.roles = ['foo', 'bar'];
          });
        });

        manifest.addTextStream(5, (stream) => {
          stream.language = 'es';
          stream.roles = ['baz', 'qwerty'];
        });

        manifest.addTextStream(6, (stream) => {
          stream.language = 'en';
          stream.kind = 'caption';
          stream.roles = ['main', 'caption'];
        });

        manifest.addTextStream(7, (stream) => {
          stream.language = 'en';
          stream.kind = 'subtitle';
          stream.roles = ['main', 'subtitle'];
        });
      });
    });

    describe('getThumbnails', () => {
      it('returns correct thumbnail position for supplied time', async () => {
        const uris = () => ['thumbnail'];
        const ref = new shaka.media.SegmentReference(
            0, 60, uris, 0, null, null, 0, 0, Infinity, [],
        );
        const index = new shaka.media.SegmentIndex([ref]);

        manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.addVideo(1);
          });
          manifest.addImageStream(5, (stream) => {
            stream.originalId = 'thumbnail';
            stream.width = 200;
            stream.height = 150;
            stream.mimeType = 'image/jpeg';
            stream.tilesLayout = '2x3';
            stream.segmentIndex = index;
          });
        });

        await player.load(fakeManifestUri, 0, fakeMimeType);

        expect(player.getImageTracks()[0].width).toBe(100);
        expect(player.getImageTracks()[0].height).toBe(50);
        const thumbnail0 = await player.getThumbnails(5, 0);
        const thumbnail1 = await player.getThumbnails(5, 11);
        const thumbnail2 = await player.getThumbnails(5, 21);
        const thumbnail5 = await player.getThumbnails(5, 51);
        expect(thumbnail0).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 0,
          positionY: 0,
          width: 100,
          height: 50,
        }));
        expect(thumbnail1).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 100,
          positionY: 0,
          width: 100,
          height: 50,
        }));
        expect(thumbnail2).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 0,
          positionY: 50,
          width: 100,
          height: 50,
        }));
        expect(thumbnail5).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 100,
          positionY: 100,
          width: 100,
          height: 50,
        }));
      });

      it('returns no thumbnail if exceeds timeline', async () => {
        const uris = () => ['thumbnail'];
        const ref = new shaka.media.SegmentReference(
            0, 30, uris, 0, null, null, 0, 0, Infinity, [],
        );
        ref.trueEndTime = 60;
        const index = new shaka.media.SegmentIndex([ref]);

        manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.addVideo(1);
          });
          manifest.addImageStream(5, (stream) => {
            stream.originalId = 'thumbnail';
            stream.width = 200;
            stream.height = 150;
            stream.mimeType = 'image/jpeg';
            stream.tilesLayout = '2x3';
            stream.segmentIndex = index;
          });
        });

        await player.load(fakeManifestUri, 0, fakeMimeType);

        expect(player.getImageTracks()[0].width).toBe(100);
        expect(player.getImageTracks()[0].height).toBe(50);
        const thumbnail0 = await player.getThumbnails(5, 0);
        const thumbnail1 = await player.getThumbnails(5, 11);
        const thumbnail2 = await player.getThumbnails(5, 21);
        const thumbnail5 = await player.getThumbnails(5, 51);
        expect(thumbnail0).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 0,
          positionY: 0,
          width: 100,
          height: 50,
        }));
        expect(thumbnail1).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 100,
          positionY: 0,
          width: 100,
          height: 50,
        }));
        expect(thumbnail2).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 0,
          positionY: 50,
          width: 100,
          height: 50,
        }));
        expect(thumbnail5).toBe(null);
      });

      it('returns correct duration for a partially-used segment', async () => {
        const uris = () => ['thumbnail'];

        const ref1 = new shaka.media.SegmentReference(
            0, 60, uris, 0, null, null, 0, 0, Infinity);
        const ref2 = new shaka.media.SegmentReference(
            60, 90, uris, 0, null, null, 0, 0, Infinity);
        ref2.trueEndTime = 120;

        const index = new shaka.media.SegmentIndex([ref1, ref2]);

        manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.addVideo(1);
          });
          manifest.addImageStream(5, (stream) => {
            stream.originalId = 'thumbnail';
            stream.width = 200;
            stream.height = 150;
            stream.mimeType = 'image/jpeg';
            stream.tilesLayout = '2x3';
            stream.segmentIndex = index;
          });
        });

        await player.load(fakeManifestUri, 0, fakeMimeType);

        const thumbnail0 = await player.getThumbnails(5, 0);
        expect(thumbnail0.startTime).toBe(0);
        expect(thumbnail0.duration).toBe(10);

        const thumbnail1 = await player.getThumbnails(5, 10);
        expect(thumbnail1.startTime).toBe(10);
        expect(thumbnail1.duration).toBe(10);

        const thumbnail6 = await player.getThumbnails(5, 60);
        expect(thumbnail6.startTime).toBe(60);
        expect(thumbnail6.duration).toBe(10);

        const thumbnail8 = await player.getThumbnails(5, 80);
        expect(thumbnail8.startTime).toBe(80);
        expect(thumbnail8.duration).toBe(10);
      });
    });

    describe('getAllThumbnails', () => {
      it('returns all thumbnails', async () => {
        const uris = () => ['thumbnail'];
        const ref = new shaka.media.SegmentReference(
            0, 60, uris, 0, null, null, 0, 0, Infinity, [],
        );
        const index = new shaka.media.SegmentIndex([ref]);

        manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.addVideo(1);
          });
          manifest.addImageStream(5, (stream) => {
            stream.originalId = 'thumbnail';
            stream.width = 200;
            stream.height = 150;
            stream.mimeType = 'image/jpeg';
            stream.tilesLayout = '2x3';
            stream.segmentIndex = index;
          });
        });

        await player.load(fakeManifestUri, 0, fakeMimeType);

        expect(player.getImageTracks()[0].width).toBe(100);
        expect(player.getImageTracks()[0].height).toBe(50);
        const thumbnails = await player.getAllThumbnails(5);
        expect(thumbnails.length).toBe(6);
        expect(thumbnails[0]).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 0,
          positionY: 0,
          width: 100,
          height: 50,
        }));
        expect(thumbnails[1]).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 100,
          positionY: 0,
          width: 100,
          height: 50,
        }));
        expect(thumbnails[2]).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 0,
          positionY: 50,
          width: 100,
          height: 50,
        }));
        expect(thumbnails[5]).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 100,
          positionY: 100,
          width: 100,
          height: 50,
        }));
      });

      it('returns all thumbnails when duration is clamped', async () => {
        const uris = () => ['thumbnail'];
        const ref = new shaka.media.SegmentReference(
            0, 30, uris, 0, null, null, 0, 0, Infinity, [],
        );
        ref.trueEndTime = 60;
        const index = new shaka.media.SegmentIndex([ref]);

        manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.addVideo(1);
          });
          manifest.addImageStream(5, (stream) => {
            stream.originalId = 'thumbnail';
            stream.width = 200;
            stream.height = 150;
            stream.mimeType = 'image/jpeg';
            stream.tilesLayout = '2x3';
            stream.segmentIndex = index;
          });
        });

        await player.load(fakeManifestUri, 0, fakeMimeType);

        expect(player.getImageTracks()[0].width).toBe(100);
        expect(player.getImageTracks()[0].height).toBe(50);
        const thumbnails = await player.getAllThumbnails(5);
        expect(thumbnails.length).toBe(3);
        expect(thumbnails[0]).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 0,
          positionY: 0,
          width: 100,
          height: 50,
        }));
        expect(thumbnails[1]).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 100,
          positionY: 0,
          width: 100,
          height: 50,
        }));
        expect(thumbnails[2]).toEqual(jasmine.objectContaining({
          imageHeight: 150,
          imageWidth: 200,
          positionX: 0,
          positionY: 50,
          width: 100,
          height: 50,
        }));
      });

      it('handles concurrent calls without closing the segmentIndex early',
          async () => {
            const uris = () => ['thumbnail'];
            const ref = new shaka.media.SegmentReference(
                0, 60, uris, 0, null, null, 0, 0, Infinity, [],
            );
            const index = new shaka.media.SegmentIndex([ref]);

            manifest = shaka.test.ManifestGenerator.generate((manifest) => {
              manifest.addVariant(0, (variant) => {
                variant.addVideo(1);
              });
              manifest.addImageStream(5, (stream) => {
                stream.originalId = 'thumbnail';
                stream.width = 200;
                stream.height = 150;
                stream.mimeType = 'image/jpeg';
                stream.tilesLayout = '2x3';
                stream.segmentIndex = index;
              });
            });

            const imageStream = manifest.imageStreams[0];
            const closeSpy = jasmine.createSpy('closeSegmentIndex')
                .and.callFake(() => {
                  imageStream.segmentIndex = null;
                });
            imageStream.closeSegmentIndex =
                shaka.test.Util.spyFunc(closeSpy);

            await player.load(fakeManifestUri, 0, fakeMimeType);

            jasmine.clock().install();
            try {
              // Two concurrent callers must both see the full set; the
              // deferred close timer must not fire synchronously between
              // them.
              const [thumbs1, thumbs2] = await Promise.all([
                player.getAllThumbnails(5),
                player.getAllThumbnails(5),
              ]);
              expect(thumbs1.length).toBe(6);
              expect(thumbs2.length).toBe(6);
              expect(closeSpy).not.toHaveBeenCalled();

              // Once the 5-second deferred-close timer elapses,
              // closeSegmentIndex fires exactly once.
              await shaka.test.Util.fakeEventLoop(6);
              expect(closeSpy).toHaveBeenCalledTimes(1);
            } finally {
              jasmine.clock().uninstall();
            }
          });
    });
  });

  describe('MSF live start', () => {
    beforeEach(() => {
      const timeline = new shaka.msf.MSFPresentationTimeline();
      timeline.setStatic(false);
      manifest.type = shaka.media.ManifestParser.MSF;
      manifest.presentationTimeline = timeline;
      for (const variant of manifest.variants) {
        for (const stream of [variant.video, variant.audio]) {
          if (!stream) {
            continue;
          }
          const isVideo = stream.type == ContentType.VIDEO;
          const refs = [];
          // A retained older GOP ensures startup does not choose the start
          // of the DVR window. Audio frames have different boundaries.
          for (let i = 0; i < 15; i++) {
            const start = 100 + i / 10 + (isVideo ? 0 : -0.02);
            const ref = new shaka.media.SegmentReference(
                start, start + 0.1, () => [], 0, null, null, 0, 0, Infinity);
            if (isVideo && i % 10) {
              ref.markAsNonIndependent();
            }
            refs.push(ref);
          }
          stream.segmentIndex = new shaka.media.SegmentIndex(refs);
          timeline.notifySegments(refs);
        }
      }
      timeline.lockStartTime();
    });

    it('starts at the current GOP with audio covering its keyframe',
        async () => {
          await player.load(fakeManifestUri, null, fakeMimeType);
          expect(shaka.test.Util.spyFunc(playhead.getTime)()).toBe(101);
        });

    it('also aligns audio when segment boundary startup is requested',
        async () => {
          player.configure('streaming.startAtSegmentBoundary', true);
          await player.load(fakeManifestUri, null, fakeMimeType);
          expect(shaka.test.Util.spyFunc(playhead.getTime)()).toBe(101);
        });

    it('aligns startup when the application already selected a variant',
        async () => {
          player.addEventListener('streaming', () => {
            const track = player.getVariantTracks()[0];
            player.selectVariantTrack(track);
          });
          await player.load(fakeManifestUri, null, fakeMimeType);
          expect(shaka.test.Util.spyFunc(playhead.getTime)()).toBe(101);
        });

    it('starts with audio when it joined after the video keyframe',
        async () => {
          // The audio subscription joined one Group later than the video.
          for (const variant of manifest.variants) {
            const audioIndex = /** @type {!shaka.media.SegmentIndex} */ (
              variant.audio.segmentIndex);
            const refs = Array.from(audioIndex)
                .filter((ref) => ref && ref.startTime > 101.05);
            variant.audio.segmentIndex = new shaka.media.SegmentIndex(refs);
          }
          await player.load(fakeManifestUri, null, fakeMimeType);
          expect(shaka.test.Util.spyFunc(playhead.getTime)())
              .toBeCloseTo(101.08, 6);
        });

    it('preserves an explicit start time', async () => {
      await player.load(fakeManifestUri, 100.3, fakeMimeType);
      expect(shaka.test.Util.spyFunc(playhead.getTime)()).toBe(100.3);
    });

    it('starts audio-only content at the last available audio frame',
        async () => {
          for (const variant of manifest.variants) {
            variant.video = null;
          }
          await player.load(fakeManifestUri, null, fakeMimeType);
          expect(shaka.test.Util.spyFunc(playhead.getTime)())
              .toBeCloseTo(101.38, 6);
        });
  });

  describe('config streaming.startAtSegmentBoundary', () => {
    // Test for https://github.com/shaka-project/shaka-player/issues/4188
    // In that issue, using streaming.startAtSegmentBoundary in v4.0.0 caused
    // an exception due to the use of a removed method.
    it('adjusts start time', async () => {
      player.configure('streaming.startAtSegmentBoundary', true);

      // In order to adjust the start time to a segment boundary, we need
      // segment descriptions in the segment index.  So create a non-default
      // fake manifest.
      const timeline = new shaka.media.PresentationTimeline(300, 0);
      timeline.setStatic(true);
      // This duration is used by useSegmentTemplate below to decide how many
      // references to generate.
      timeline.setDuration(300);
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.presentationTimeline = timeline;
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.useSegmentTemplate(
                '$Number$.mp4', /* segmentDuration= */ 10);
          });
        });
      });

      await player.load(fakeManifestUri, 12, fakeMimeType);

      expect(shaka.test.Util.spyFunc(playhead.getTime)()).toBe(10);
    });

    it('does not fail with no segments', async () => {
      player.configure('streaming.startAtSegmentBoundary', true);
      for (const variant of manifest.variants) {
        for (const stream of [variant.video, variant.audio]) {
          if (stream) {
            stream.segmentIndex.references = [];
          }
        }
      }

      // Without useSegmentTemplate in the fake manifest, the call to
      // getIteratorForTime() in Player produces a null iterator.  Using the
      // default fake manifest should cover that case.  But just to make sure,
      // verify that we have no segments before calling load().
      const variant = manifest.variants[0];
      expect(variant.video.segmentIndex.getIteratorForTime(0)).toBeNull();
      expect(variant.audio.segmentIndex.getIteratorForTime(0)).toBeNull();

      await player.load(fakeManifestUri, 0, fakeMimeType);
    });
  });

  describe('config textDisplayFactory default', () => {
    /** @type {function(!shaka.Player):shaka.extern.TextDisplayer} */
    let textDisplayFactory;
    /** @type {?} */
    let fakeVideo;

    /**
     * @return {function(!shaka.Player):shaka.extern.TextDisplayer}
     * @suppress {accessControls}
     */
    function getDefaultTextDisplayFactory() {
      return player.defaultConfig_().textDisplayFactory;
    }

    beforeEach(() => {
      textDisplayFactory = getDefaultTextDisplayFactory();
      fakeVideo = video;
      player.setVideoContainer(
          /** @type {!HTMLElement} */ (document.createElement('div')));

      const fakeDisplayer = {};
      spyOn(shaka.text, 'UITextDisplayer').and.returnValue(fakeDisplayer);
      spyOn(shaka.text, 'NativeTextDisplayer').and.returnValue(fakeDisplayer);
    });

    afterEach(() => {
      player.setVideoContainer(null);
    });

    it('uses the UI displayer inline', () => {
      fakeVideo.webkitPresentationMode = 'inline';
      fakeVideo.webkitDisplayingFullscreen = false;
      textDisplayFactory(player);
      expect(shaka.text.UITextDisplayer).toHaveBeenCalled();
      expect(shaka.text.NativeTextDisplayer).not.toHaveBeenCalled();
    });

    it('uses the native displayer in fullscreen', () => {
      fakeVideo.webkitPresentationMode = 'fullscreen';
      fakeVideo.webkitDisplayingFullscreen = true;
      textDisplayFactory(player);
      expect(shaka.text.NativeTextDisplayer).toHaveBeenCalled();
      expect(shaka.text.UITextDisplayer).not.toHaveBeenCalled();
    });

    it('uses the native displayer in picture-in-picture', () => {
      fakeVideo.webkitPresentationMode = 'picture-in-picture';
      fakeVideo.webkitDisplayingFullscreen = false;
      textDisplayFactory(player);
      expect(shaka.text.NativeTextDisplayer).toHaveBeenCalled();
      expect(shaka.text.UITextDisplayer).not.toHaveBeenCalled();
    });

    // When WebKit fires webkitpresentationmodechanged on the way back to
    // inline, webkitDisplayingFullscreen is still true.
    it('uses the UI displayer when leaving fullscreen', () => {
      fakeVideo.webkitPresentationMode = 'inline';
      fakeVideo.webkitDisplayingFullscreen = true;
      textDisplayFactory(player);
      expect(shaka.text.UITextDisplayer).toHaveBeenCalled();
      expect(shaka.text.NativeTextDisplayer).not.toHaveBeenCalled();
    });

    it('uses webkitDisplayingFullscreen without presentation modes', () => {
      fakeVideo.webkitDisplayingFullscreen = true;
      textDisplayFactory(player);
      expect(shaka.text.NativeTextDisplayer).toHaveBeenCalled();
      expect(shaka.text.UITextDisplayer).not.toHaveBeenCalled();
    });
  });

  describe('config streaming.failureCallback default', () => {
    /** @type {jasmine.Spy} */
    let retryStreaming;
    /** @type {jasmine.Spy} */
    let isLive;

    /**
     * @suppress {accessControls}
     * @param {!shaka.util.Error} error
     */
    function defaultStreamingFailureCallback(error) {
      player.defaultStreamingFailureCallback_(error);
    }

    beforeEach(() => {
      retryStreaming = jasmine.createSpy('retryStreaming');
      isLive = jasmine.createSpy('isLive');

      player.retryStreaming = Util.spyFunc(retryStreaming);
      player.isLive = Util.spyFunc(isLive);
    });

    it('ignores VOD failures', () => {
      isLive.and.returnValue(false);

      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.BAD_HTTP_STATUS,
          /* url= */ '',
          /* http_status= */ 404);

      defaultStreamingFailureCallback(error);
      expect(retryStreaming).not.toHaveBeenCalled();
    });

    it('retries live on HTTP 404', () => {
      isLive.and.returnValue(true);

      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.BAD_HTTP_STATUS,
          /* url= */ '',
          /* http_status= */ 404);

      defaultStreamingFailureCallback(error);
      expect(retryStreaming).toHaveBeenCalled();
    });

    it('retries live on generic HTTP error', () => {
      isLive.and.returnValue(true);

      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.HTTP_ERROR);

      defaultStreamingFailureCallback(error);
      expect(retryStreaming).toHaveBeenCalled();
    });

    it('retries live on HTTP timeout', () => {
      isLive.and.returnValue(true);

      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.TIMEOUT);

      defaultStreamingFailureCallback(error);
      expect(retryStreaming).toHaveBeenCalled();
    });

    it('ignores other live failures', () => {
      isLive.and.returnValue(true);

      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MEDIA,
          shaka.util.Error.Code.VIDEO_ERROR);

      defaultStreamingFailureCallback(error);
      expect(retryStreaming).not.toHaveBeenCalled();
    });
  });

  it('getAssetUri and getMimeType', async () => {
    // null before we've loaded anything.
    expect(player.getMimeType()).toBeNull();
    expect(player.getAssetUri()).toBeNull();

    await player.load(fakeManifestUri, 0, fakeMimeType);

    expect(player.getMimeType()).toBe(fakeMimeType);
    expect(player.getAssetUri()).toBe(fakeManifestUri);

    await player.unload();

    expect(player.getMimeType()).toBeNull();
    expect(player.getAssetUri()).toBeNull();
  });

  it('getMimeType case insensitive', async () => {
    await player.load(fakeManifestUri, 0, fakeMimeType.toUpperCase());
    expect(player.getMimeType()).toBe(fakeMimeType);
  });

  /**
   * Gets the currently active variant track.
   * @return {shaka.extern.Track}
   */
  function getActiveVariantTrack() {
    const activeTracks = player.getVariantTracks().filter((track) => {
      return track.active;
    });

    expect(activeTracks.length).toBe(1);
    return activeTracks[0];
  }

  /**
   * Gets the currently active text track.
   * @return {?shaka.extern.TextTrack}
   */
  function getActiveTextTrack() {
    const activeTracks = player.getTextTracks().filter((track) => {
      return track.active;
    });

    return activeTracks[0] || null;
  }

  /**
   * A Jasmine asymmetric matcher for substring matches.
   * @param {string} substring
   * @return {!Object}
   */
  function stringContaining(substring) {
    return {
      asymmetricMatch: (actual) => actual.includes(substring),
    };
  }

  /**
   * @param {!Object<string, string>} keyStatusMap
   * @suppress {accessControls}
   */
  function onKeyStatus(keyStatusMap) {
    player.onKeyStatus_(keyStatusMap);
  }

  /**
   * Create a fake text displayer with a little extra logic to work with the
   * test cases.
   *
   * @return {!shaka.test.FakeTextDisplayer}
   */
  function createTextDisplayer() {
    /** @type {!shaka.test.FakeTextDisplayer} */
    const displayer = new shaka.test.FakeTextDisplayer();

    // Allow the tests to set and check if we are showing text.
    let isVisible = false;
    displayer.isTextVisibleSpy.and.callFake(() => {
      return isVisible;
    });
    displayer.setTextVisibilitySpy.and.callFake((on) => {
      isVisible = on;
    });

    return displayer;
  }
});
