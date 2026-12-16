/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('Ads', () => {
  const Util = shaka.test.Util;

  /** @type {!jasmine.Spy} */
  let onErrorSpy;

  /** @type {!jasmine.Spy} */
  let onAdErrorSpy;

  /** @type {!HTMLVideoElement} */
  let video;
  /** @type {!HTMLElement} */
  let adContainer;
  /** @type {shaka.Player} */
  let player;
  /** @type {shaka.extern.IAdManager} */
  let adManager;
  /** @type {!shaka.util.EventManager} */
  let eventManager;

  let compiledShaka;

  /** @type {!shaka.test.Waiter} */
  let waiter;

  beforeAll(async () => {
    video = shaka.test.UiUtils.createVideoElement();
    document.body.appendChild(video);
    adContainer =
      /** @type {!HTMLElement} */ (document.createElement('div'));
    adContainer.style.position = 'absolute';
    adContainer.style.top = '0px';
    adContainer.style.left = '0px';
    adContainer.style.width = '600px';
    adContainer.style.height = '400px';
    document.body.appendChild(adContainer);
    compiledShaka =
        await shaka.test.Loader.loadShaka(getClientArg('uncompiled'));
  });

  beforeEach(async () => {
    await shaka.test.TestScheme.createManifests(compiledShaka, '_compiled');
    player = new compiledShaka.Player();
    adManager = player.getAdManager();
    await player.attach(video);

    // Disable stall detection, which can interfere with playback tests.
    player.configure('streaming.stallEnabled', false);

    // Grab event manager from the uncompiled library:
    eventManager = new shaka.util.EventManager();
    waiter = new shaka.test.Waiter(eventManager);
    waiter.setPlayer(player);

    onErrorSpy = jasmine.createSpy('onError');
    onErrorSpy.and.callFake((event) => {
      fail(event.detail);
    });
    eventManager.listen(player, 'error', Util.spyFunc(onErrorSpy));

    onAdErrorSpy = jasmine.createSpy('onAdError');
    onAdErrorSpy.and.callFake((event) => {
      if (!event['originalEvent']) {
        fail(event);
        return;
      }
      if (event['originalEvent'] instanceof shaka.util.Error) {
        fail(event['originalEvent']);
        return;
      }
      const imaEvent =
      /** @type {!google.ima.AdErrorEvent} */ (event['originalEvent']);
      fail(imaEvent.getError());
    });
    eventManager.listen(adManager, shaka.ads.Utils.AD_ERROR,
        Util.spyFunc(onAdErrorSpy));
  });

  afterEach(async () => {
    eventManager.release();
    await player.destroy();
  });

  afterAll(() => {
    document.body.removeChild(video);
    document.body.removeChild(adContainer);
  });

  describe('support HLS Interstitials', () => {
    /**
     * @return {!Promise}
     */
    async function runAssetUriTest() {
      goog.asserts.assert(adManager, 'Must have adManager');
      await player.load('/base/test/test/assets/hls-interstitial/main.m3u8');
      video.play();
      expect(player.isLive()).toBe(false);

      expect(adManager.getCurrentAd()).toBeNull();

      // Wait a maximum of 10 seconds before the ad starts playing.
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);

      expect(adManager.getCurrentAd()).not.toBeNull();

      await waiter.timeoutAfter(20)
          .waitForEvent(adManager, shaka.ads.Utils.AD_STOPPED);

      expect(adManager.getCurrentAd()).toBeNull();

      await shaka.test.Util.delay(1);
      expect(video.currentTime).toBeLessThanOrEqual(3);

      // Wait a maximum of 10 seconds before the ad starts playing.
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);

      expect(adManager.getCurrentAd()).not.toBeNull();

      await waiter.timeoutAfter(20)
          .waitForEvent(adManager, shaka.ads.Utils.AD_STOPPED);

      expect(adManager.getCurrentAd()).toBeNull();

      // Play for 10 seconds, but stop early if the video ends.  If it takes
      // longer than 30 seconds, fail the test.
      await waiter.waitUntilPlayheadReachesOrFailOnTimeout(video, 10, 30);

      await player.unload();
    }

    it('with support for multiple media elements', async () => {
      if (player.getConfiguration().ads.maxConcurrentMediaElements < 2) {
        pending('Platform without support for multiple media elements.');
      }

      adManager.setContainers(adContainer, adContainer);

      await runAssetUriTest();
    });

    it('without support for multiple media elements', async () => {
      player.configure('ads.maxConcurrentMediaElements', 1);

      adManager.setContainers(adContainer, adContainer);

      await runAssetUriTest();
    });

    it('using the main media element', async () => {
      await runAssetUriTest();
    });

    it('can be destroyed during an ad on a single media element', async () => {
      player.configure('ads.maxConcurrentMediaElements', 1);

      adManager.setContainers(adContainer, adContainer);

      await player.load('/base/test/test/assets/hls-interstitial/main.m3u8');
      video.play();

      // Wait a maximum of 10 seconds before the ad starts playing.
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);

      // This must not leave an unhandled rejection behind, which would fail
      // this test.
      await player.destroy();
      await shaka.test.Util.shortDelay();
    });

    // https://github.com/shaka-project/shaka-player/issues/11155
    describe('with a post-roll on a single media element', () => {
      /** @type {!jasmine.Spy} */
      let onAdStarted;

      /**
       * TODO: Remove the diagnostics once Tizen 3 is understood.
       * @type {!Array<string>}
       */
      let trace;

      beforeEach(async () => {
        player.configure('ads.supportsMultipleMediaElements', false);

        adManager.setContainers(adContainer, adContainer);

        trace = [];
        const traceStart = Date.now();
        const record = (event) => {
          trace.push(event.type + '@' + video.currentTime.toFixed(2) +
              ' rs' + video.readyState + ' +' + (Date.now() - traceStart));
        };
        for (const type of ['seeking', 'seeked', 'playing', 'ended',
          'emptied', 'loadedmetadata']) {
          eventManager.listen(video, type, record);
        }
        for (const type of [
          shaka.ads.Utils.AD_STARTED,
          shaka.ads.Utils.AD_STOPPED,
          shaka.ads.Utils.AD_CONTENT_PAUSE_REQUESTED,
          shaka.ads.Utils.AD_CONTENT_RESUME_REQUESTED,
        ]) {
          eventManager.listen(adManager, type, record);
        }

        onAdStarted = jasmine.createSpy('onAdStarted');
        eventManager.listen(adManager, shaka.ads.Utils.AD_STARTED,
            Util.spyFunc(onAdStarted));

        // Start near the end of the content.
        await player.load(
            '/base/test/test/assets/hls-interstitial/post.m3u8',
            /* startTime= */ 17);
        video.play();
      });

      /** @return {!Promise} */
      async function waitForPostRoll() {
        goog.asserts.assert(adManager, 'Must have adManager');
        await waiter.timeoutAfter(10)
            .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);
        await waiter.timeoutAfter(20)
            .waitForEvent(adManager, shaka.ads.Utils.AD_STOPPED);
      }

      /**
       * Waits for the content to end.  The post-roll plays in the media
       * element of the content, and its own 'ended' can be delivered after
       * AD_STOPPED, while the content is being loaded again (e.g. on Tizen),
       * so an 'ended' that leaves the media element not ended is ignored.
       *
       * TODO: Remove the diagnostics once Tizen 3 is understood.
       *
       * @return {!Promise}
       */
      async function waitForContentEnd() {
        const seen = [];
        const describeState = () => JSON.stringify({
          t: Date.now(),
          ended: video.ended,
          currentTime: video.currentTime,
          duration: video.duration,
          readyState: video.readyState,
          paused: video.paused,
          src: video.src,
          asset: player.getAssetUri(),
          loadMode: player.getLoadMode(),
          ad: !!adManager.getCurrentAd(),
          adsStarted: onAdStarted.calls.count(),
        });
        const deadline = Date.now() + 10000;
        while (Date.now() < deadline) {
          let ended = false;
          // eslint-disable-next-line no-await-in-loop
          await waiter.failOnTimeout(false)
              .timeoutAfter(Math.max(0.1, (deadline - Date.now()) / 1000))
              .waitForPromise(new Promise((resolve) => {
                eventManager.listenOnce(video, 'ended', () => {
                  ended = true;
                  resolve();
                });
              }), '\'ended\'');
          waiter.failOnTimeout(true);
          if (!ended) {
            break;
          }
          seen.push(describeState());
          if (video.ended) {
            return;
          }
        }
        fail('The content did not end. \'ended\' events: [' +
            seen.join(', ') + '], now: ' + describeState() +
            ', trace: ' + trace.join(', '));
      }

      it('ends the content after it', async () => {
        await waitForPostRoll();

        const onComplete = jasmine.createSpy('onComplete');
        eventManager.listen(player, 'complete', Util.spyFunc(onComplete));

        // The content is loaded again, and ends.
        await waitForContentEnd();

        expect(video.ended).toBe(true);
        expect(video.currentTime).toBeCloseTo(video.duration, 1);
        expect(onComplete).toHaveBeenCalled();

        // The post-roll is not played again.
        await shaka.test.Util.delay(1);
        expect(onAdStarted).toHaveBeenCalledTimes(1);
        expect(adManager.getCurrentAd()).toBeNull();
      });

      it('plays it again when the content ends again', async () => {
        await waitForPostRoll();
        await waitForContentEnd();

        video.currentTime = 17;
        video.play();

        await waitForPostRoll();
        expect(onAdStarted).toHaveBeenCalledTimes(2);

        await waitForContentEnd();
        expect(onAdStarted).toHaveBeenCalledTimes(2);
      });

      it('plays it again after a seek back before the end', async () => {
        await waitForPostRoll();

        // The content is played again from before its end, which it has not
        // reached yet.
        await waiter.timeoutAfter(10).waitForEvent(video, 'playing');
        expect(video.ended).toBe(false);
        video.currentTime = 17;

        await waitForPostRoll();
        expect(onAdStarted).toHaveBeenCalledTimes(2);
      });
    });

    describe('with a video overlay', () => {
      const contentUri =
          '/base/test/test/assets/hls-interstitial/content.m3u8';

      /**
       * Adds an overlay on the right half, with the content squeezed into the
       * top left quarter, behind it.
       */
      function addOverlay() {
        goog.asserts.assert(adManager, 'Must have adManager');
        adManager.addCustomInterstitial({
          id: 'OVERLAY',
          groupId: null,
          startTime: 2,
          endTime: 8,
          uri: '/base/test/test/assets/hls-interstitial/ad.m3u8',
          mimeType: 'application/vnd.apple.mpegurl',
          isSkippable: false,
          skipOffset: null,
          skipFor: null,
          canJump: true,
          resumeOffset: null,
          playoutLimit: null,
          once: false,
          pre: false,
          post: false,
          timelineRange: true,
          loop: false,
          overlay: {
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
          },
          displayOnBackground: true,
          currentVideo: {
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
          background: null,
          clickThroughUrl: null,
          tracking: null,
        });
      }

      it('presents it over the content, which keeps playing', async () => {
        if (player.getConfiguration().ads.maxConcurrentMediaElements < 2) {
          pending('Platform without support for multiple media elements.');
        }
        adManager.setContainers(adContainer, adContainer);

        await player.load(contentUri);
        addOverlay();
        video.play();

        await waiter.timeoutAfter(10)
            .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);

        // The overlay is drawn in the ad container, on the right half, and
        // the content is squeezed into the top left quarter, behind it.
        const overlay = adContainer.querySelector('video');
        expect(overlay).not.toBeNull();
        expect(overlay.style.display).toBe('');
        expect(overlay.style.left).toBe('300px');
        expect(overlay.style.width).toBe('300px');
        expect(video.style.transform).toBe(
            'matrix(0.5, 0, 0, 0.5, 0, 0)');
        expect(video.style.zIndex).toBe('1');

        // The content is not paused for the overlay.
        const contentTime = video.currentTime;
        await waiter.timeoutAfter(10)
            .waitUntilPlayheadReaches(video, contentTime + 1);
        expect(video.paused).toBe(false);

        await waiter.timeoutAfter(20)
            .waitForEvent(adManager, shaka.ads.Utils.AD_STOPPED);

        expect(video.style.transform).toBe('');
        expect(video.style.zIndex).toBe('');
        expect(overlay.style.display).toBe('none');
        expect(video.paused).toBe(false);
        expect(adManager.getStats().overlayAds).toBe(1);

        await player.unload();
      });

      it('is not presented on a single media element', async () => {
        player.configure('ads.maxConcurrentMediaElements', 1);
        adManager.setContainers(adContainer, adContainer);
        const onStarted = jasmine.createSpy('onStarted');
        eventManager.listen(adManager, shaka.ads.Utils.AD_STARTED,
            Util.spyFunc(onStarted));

        await player.load(contentUri);
        addOverlay();
        video.play();

        // Play past the whole window of the overlay.
        await waiter.timeoutAfter(20)
            .waitUntilPlayheadReachesOrFailOnTimeout(video, 9, 20);

        expect(onStarted).not.toHaveBeenCalled();
        expect(video.style.transform).toBe('');

        await player.unload();
      });
    });

    describe('with an SVTA concurrent presentation', () => {
      const adUri = '/base/test/test/assets/hls-interstitial/ad.m3u8';

      /**
       * Signals a slot with the given layout from 2 to 8 seconds of the
       * content.
       *
       * @param {!Object} layout
       */
      function signalSlot(layout) {
        goog.asserts.assert(adManager, 'Must have adManager');
        const envelope = {
          version: 2,
          type: 'pod',
          features: {concurrentPresentation: true},
          payload: [{
            duration: 6,
            slots: [{
              start: 0,
              duration: 6,
              identifiers: [{
                scheme: 'test',
                value: 'double-box',
              }],
              layoutOptions: [{
                type: 'squeezebackDoubleBox',
                layout,
              }],
            }],
          }],
        };
        adManager.onDASHMetadata({
          schemeIdUri: 'urn:svta:advertising-wg:ad-creative-signaling',
          value: '',
          startTime: 2,
          endTime: 8,
          id: 'concurrent',
          timescale: 1,
          eventNode: {
            tagName: 'Event',
            attributes: {},
            children: [JSON.stringify(envelope)],
            parent: null,
          },
        });
      }

      beforeEach(async () => {
        if (player.getConfiguration().ads.maxConcurrentMediaElements < 2) {
          pending('Platform without support for multiple media elements.');
        }
        adManager.setContainers(adContainer, adContainer);

        await player.load(
            '/base/test/test/assets/hls-interstitial/content.m3u8');
      });

      it('presents its video with an independent volume', async () => {
        goog.asserts.assert(adManager, 'Must have adManager');
        signalSlot({
          primaryContent: {
            zDepth: 0,
            viewport: '25 50 25 0',
          },
          assets: [{
            type: 'application/vnd.apple.mpegurl',
            uri: adUri,
            viewport: '25 0 25 50',
            zDepth: 1,
            volume: 40,
          }],
        });
        const contentMuted = video.muted;
        video.play();

        await waiter.timeoutAfter(10)
            .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);

        // The video of the asset is in the right half of the picture, and
        // the content, scaled uniformly, in the left half.
        const overlay = /** @type {HTMLVideoElement} */ (
          adContainer.querySelector('video'));
        expect(overlay).not.toBeNull();
        expect(overlay.style.display).toBe('');
        expect(video.style.transform).toContain('matrix(0.5, 0, 0, 0.5,');
        // Its audio starts at its own volume, and leaves the content alone.
        expect(overlay.muted).toBe(false);
        expect(overlay.volume).toBeCloseTo(0.4, 5);
        expect(video.muted).toBe(contentMuted);

        await waiter.timeoutAfter(20)
            .waitForEvent(adManager, shaka.ads.Utils.AD_STOPPED);

        expect(video.style.transform).toBe('');
        expect(overlay.style.display).toBe('none');
        expect(video.paused).toBe(false);

        await player.unload();
      });

      it('draws a background below the content and its video', async () => {
        goog.asserts.assert(adManager, 'Must have adManager');
        const backgroundUri = 'data:image/svg+xml,' + encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg"/>');
        signalSlot({
          primaryContent: {
            zDepth: 1,
            viewport: '25 50 25 0',
          },
          assets: [
            {
              type: 'image/svg+xml',
              uri: backgroundUri,
              viewport: '0 0 0 0',
              zDepth: 0,
            },
            {
              type: 'application/vnd.apple.mpegurl',
              uri: adUri,
              viewport: '25 0 25 50',
              zDepth: 2,
            },
          ],
        });
        video.play();

        await waiter.timeoutAfter(10)
            .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);
        // The background is drawn once the video of the asset starts.
        const deadline = Date.now() + 10000;
        while (!adContainer.querySelector('img') && Date.now() < deadline) {
          // eslint-disable-next-line no-await-in-loop
          await shaka.test.Util.delay(0.1);
        }

        const overlay = adContainer.querySelector('video');
        const background = /** @type {HTMLImageElement} */ (
          adContainer.querySelector('img'));
        expect(overlay).not.toBeNull();
        expect(background).not.toBeNull();
        expect(background.src).toBe(backgroundUri);
        // The background is stacked below the content, and the video of the
        // asset over it.
        const children = Array.from(adContainer.childNodes);
        expect(children.indexOf(background))
            .toBeLessThan(children.indexOf(overlay));
        expect(background.style.zIndex).toBe('-1');
        expect(overlay.style.zIndex).toBe('');
        expect(video.style.zIndex).toBe('');

        await waiter.timeoutAfter(20)
            .waitForEvent(adManager, shaka.ads.Utils.AD_STOPPED);

        expect(adContainer.querySelector('img')).toBeNull();
        expect(video.parentElement.style.zIndex).toBe('');

        await player.unload();
      });
    });

    describe('with a custom ad break', () => {
      const contentUri =
          '/base/test/test/assets/hls-interstitial/content.m3u8';
      const adUri = '/base/test/test/assets/hls-interstitial/ad.m3u8';

      it('replaces a range of the content', async () => {
        goog.asserts.assert(adManager, 'Must have adManager');
        await player.load(contentUri);
        // The ad replaces the 4 seconds of the content from 2 to 6.
        adManager.addCustomAdBreak({
          startTime: 2,
          endTime: 6,
          timelineRange: true,
          ads: [{
            uri: adUri,
            mimeType: 'application/vnd.apple.mpegurl',
          }],
        });
        video.play();

        await waiter.timeoutAfter(10)
            .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);
        expect(adManager.getCurrentAd()).not.toBeNull();

        await waiter.timeoutAfter(20)
            .waitForEvent(adManager, shaka.ads.Utils.AD_STOPPED);

        // The content resumes at the end of the range it replaced.
        await waiter.timeoutAfter(10)
            .waitUntilPlayheadReaches(video, 6.5);
        expect(video.currentTime).toBeLessThan(10);
        expect(adManager.getStats().playedCompletely).toBe(1);

        await player.unload();
      });

      describe('with layouts', () => {
        beforeEach(async () => {
          if (player.getConfiguration().ads.maxConcurrentMediaElements < 2) {
            pending('Platform without support for multiple media elements.');
          }
          adManager.setContainers(adContainer, adContainer);

          await player.load(contentUri);
        });

        it('presents a video over the content, which keeps playing',
            async () => {
              goog.asserts.assert(adManager, 'Must have adManager');
              adManager.addCustomAdBreak({
                startTime: 2,
                ads: [{
                  duration: 6,
                  layouts: [{
                    type: 'squeezebackDoubleBox',
                    layout: {
                      primaryContent: {
                        zDepth: 0,
                        viewport: '25 50 25 0',
                      },
                      assets: [{
                        type: 'application/vnd.apple.mpegurl',
                        uri: adUri,
                        viewport: '25 0 25 50',
                        zDepth: 1,
                      }],
                    },
                  }],
                }],
              });
              video.play();

              await waiter.timeoutAfter(10)
                  .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);

              // The video of the ad is in the right half of the picture,
              // and the content, scaled uniformly, in the left half.
              const overlay = adContainer.querySelector('video');
              expect(overlay).not.toBeNull();
              expect(overlay.style.display).toBe('');
              expect(video.style.transform).toContain('matrix(0.5, 0, 0, 0.5,');

              // The content is not paused for the ad.
              const contentTime = video.currentTime;
              await waiter.timeoutAfter(10)
                  .waitUntilPlayheadReaches(video, contentTime + 1);
              expect(video.paused).toBe(false);

              await waiter.timeoutAfter(20)
                  .waitForEvent(adManager, shaka.ads.Utils.AD_STOPPED);

              expect(video.style.transform).toBe('');
              expect(overlay.style.display).toBe('none');
              expect(video.paused).toBe(false);
              // The content was not interrupted, so it did not go back.
              expect(video.currentTime).toBeGreaterThan(contentTime);

              await player.unload();
            });

        it('presents the next layout when one does not load', async () => {
          goog.asserts.assert(adManager, 'Must have adManager');
          const imageUri = 'data:image/svg+xml,' + encodeURIComponent(
              '<svg xmlns="http://www.w3.org/2000/svg"/>');
          adManager.addCustomAdBreak({
            startTime: 2,
            ads: [{
              // Long enough for slow devices to try both layouts.
              duration: 8,
              layouts: [
                {
                  type: 'cornerOverlay',
                  layout: {
                    assets: [{
                      type: 'application/vnd.apple.mpegurl',
                      uri: '/base/test/test/assets/hls-interstitial/none.m3u8',
                      viewport: '0 50 50 0',
                    }],
                  },
                },
                {
                  type: 'lowerThirdOverlay',
                  layout: {
                    assets: [{
                      type: 'image/svg+xml',
                      uri: imageUri,
                      viewport: '70 0 0 0',
                    }],
                  },
                },
              ],
            }],
          });
          /** @type {?shaka.extern.AdBreak} */
          let adBreak = null;
          eventManager.listenOnce(adManager, shaka.ads.Utils.AD_STARTED,
              (event) => {
                adBreak = event['adBreak'];
              });
          video.play();

          await waiter.timeoutAfter(20)
              .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);

          expect(adBreak.ads[0].layouts.length).toBe(2);
          // The video of the first layout is not shown.
          const adVideo = /** @type {HTMLVideoElement} */ (
            adContainer.querySelector('video'));
          if (adVideo) {
            expect(adVideo.style.display).toBe('none');
          }
          const image = /** @type {HTMLImageElement} */ (
            adContainer.querySelector('img'));
          expect(image).not.toBeNull();
          expect(image.src).toBe(imageUri);
          // The failed preload of the first layout is not an error of the ad.
          expect(onAdErrorSpy).not.toHaveBeenCalled();

          await waiter.timeoutAfter(30)
              .waitForEvent(adManager, shaka.ads.Utils.AD_STOPPED);
          expect(video.paused).toBe(false);

          await player.unload();
        });

        it('presents an image around the content', async () => {
          goog.asserts.assert(adManager, 'Must have adManager');
          const imageUri = 'data:image/svg+xml,' + encodeURIComponent(
              '<svg xmlns="http://www.w3.org/2000/svg"/>');
          adManager.addCustomAdBreak({
            startTime: 2,
            ads: [{
              duration: 4,
              layouts: [{
                type: 'squeezebackLShape',
                layout: {
                  primaryContent: {
                    zDepth: 1,
                    viewport: '0 25 25 0',
                  },
                  assets: [{
                    type: 'image/svg+xml',
                    uri: imageUri,
                    viewport: '0 0 0 0',
                    zDepth: 0,
                  }],
                },
              }],
            }],
          });
          video.play();

          await waiter.timeoutAfter(10)
              .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);

          const image = /** @type {HTMLImageElement} */ (
            adContainer.querySelector('img'));
          expect(image).not.toBeNull();
          expect(image.src).toBe(imageUri);
          // The content keeps the top left of the picture, scaled uniformly.
          expect(video.style.transform).toMatch(/matrix\(0\.75/);

          await waiter.timeoutAfter(20)
              .waitForEvent(adManager, shaka.ads.Utils.AD_STOPPED);

          expect(adContainer.querySelector('img')).toBeNull();
          expect(video.style.transform).toBe('');
          expect(video.paused).toBe(false);

          await player.unload();
        });

        it('presents several videos with the content', async () => {
          if (player.getConfiguration().ads.maxConcurrentMediaElements < 3) {
            pending('Platform without support for three media elements.');
          }
          goog.asserts.assert(adManager, 'Must have adManager');
          adManager.addCustomAdBreak({
            startTime: 2,
            ads: [{
              // Long enough for slow devices to start both videos.
              duration: 8,
              layouts: [{
                type: 'multiView',
                layout: {
                  primaryContent: {
                    zDepth: 0,
                    viewport: '0 50 50 0',
                  },
                  assets: [
                    {
                      type: 'application/vnd.apple.mpegurl',
                      uri: adUri,
                      viewport: '0 0 50 50',
                      zDepth: 1,
                    },
                    {
                      type: 'application/vnd.apple.mpegurl',
                      uri: adUri,
                      viewport: '50 50 0 0',
                      zDepth: 1,
                    },
                  ],
                },
              }],
            }],
          });
          video.play();

          await waiter.timeoutAfter(20)
              .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);

          // A media element for each video, besides the content's.
          const videos = Array.from(adContainer.querySelectorAll('video'))
              .filter((element) => element.style.display != 'none');
          expect(videos.length).toBe(2);
          expect(video.style.transform).toContain('matrix(0.5, 0, 0, 0.5,');
          // Both videos play.
          await waiter.timeoutAfter(20)
              .waitUntilPlayheadReaches(videos[0], 1);
          await waiter.timeoutAfter(20)
              .waitUntilPlayheadReaches(videos[1], 1);

          await waiter.timeoutAfter(30)
              .waitForEvent(adManager, shaka.ads.Utils.AD_STOPPED);

          expect(video.style.transform).toBe('');
          expect(video.paused).toBe(false);
          expect(Array.from(adContainer.querySelectorAll('video'))
              .filter((element) => element.style.display != 'none').length)
              .toBe(0);

          await player.unload();
        });
      });
    });

    describe('with X-ASSET-LIST', () => {
      /**
       * @return {!Promise}
       */
      async function runAssetListTest() {
        // Investigate and fix.
        if (deviceDetected.getDeviceName() === 'Tizen' &&
            deviceDetected.getVersion() === 3) {
          pending('Tizen 3 doesn\'t work with 2 ads in the same position.');
        }

        goog.asserts.assert(adManager, 'Must have adManager');

        await player.load('/base/test/test/assets/hls-interstitial/list.m3u8');
        video.play();
        expect(player.isLive()).toBe(false);

        // Wait a maximum of 10 seconds before the ad starts playing.
        await waiter.timeoutAfter(10)
            .waitForEvent(adManager, shaka.ads.Utils.AD_BREAK_STARTED);
        await waiter.timeoutAfter(60)
            .waitForEvent(adManager, shaka.ads.Utils.AD_BREAK_ENDED);

        // Play for 2 seconds, but stop early if the video ends.  If it takes
        // longer than 10 seconds, fail the test.
        await waiter.waitUntilPlayheadReachesOrFailOnTimeout(video, 2, 10);

        const stats = adManager.getStats();
        expect(stats.started).toBe(2);
        expect(stats.playedCompletely).toBe(2);

        await player.unload();
      }

      it('with support for multiple media elements', async () => {
        if (player.getConfiguration().ads.maxConcurrentMediaElements < 2) {
          pending('Platform without support for multiple media elements.');
        }

        adManager.setContainers(adContainer, adContainer);

        await runAssetListTest();
      });

      it('without support for multiple media elements', async () => {
        player.configure('ads.maxConcurrentMediaElements', 1);

        adManager.setContainers(adContainer, adContainer);

        await runAssetListTest();
      });

      it('using the main media element', async () => {
        await runAssetListTest();
      });
    });
  });

  describe('support MPD Alternate', () => {
    /** @type {string} */
    const streamUri = '/base/test/test/assets/dash-mpd-alternate/dash.mpd';

    it('without support for multiple media elements', async () => {
      player.configure('ads.maxConcurrentMediaElements', 1);

      adManager.setContainers(adContainer, adContainer);

      await player.load(streamUri);
      video.play();
      expect(player.isLive()).toBe(false);

      // Wait a maximum of 10 seconds before the ad starts playing.
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_FIRST_QUARTILE);
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_MIDPOINT);
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_THIRD_QUARTILE);
      await waiter.timeoutAfter(20)
          .waitForEvent(adManager, shaka.ads.Utils.AD_STOPPED);

      // Play for 5 seconds, but stop early if the video ends.  If it takes
      // longer than 30 seconds, fail the test.
      await waiter.waitUntilPlayheadReachesOrFailOnTimeout(video, 5, 30);

      await player.unload();
    });
  });

  describe('support SVTA2053-2', () => {
    it('HLS', async () => {
      /** @type {string} */
      const streamUri = '/base/test/test/assets/hls-svta-2053-2/main.m3u8';

      await player.load(streamUri);
      video.play();
      expect(player.isLive()).toBe(false);

      goog.asserts.assert(adManager, 'adManager must be non-null');

      // Wait a maximum of 10 seconds before the ad starts playing.
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_FIRST_QUARTILE);
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_MIDPOINT);
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_THIRD_QUARTILE);
      await waiter.timeoutAfter(20)
          .waitForEvent(adManager, shaka.ads.Utils.AD_COMPLETE);

      // Play for 5 seconds, but stop early if the video ends.  If it takes
      // longer than 30 seconds, fail the test.
      await waiter.waitUntilPlayheadReachesOrFailOnTimeout(video, 5, 30);

      await player.unload();
    });

    it('DASH', async () => {
      /** @type {string} */
      const streamUri = '/base/test/test/assets/dash-svta-2053-2/dash.mpd';

      await player.load(streamUri);
      video.play();
      expect(player.isLive()).toBe(false);

      goog.asserts.assert(adManager, 'adManager must be non-null');

      // Wait a maximum of 10 seconds before the ad starts playing.
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_STARTED);
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_FIRST_QUARTILE);
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_MIDPOINT);
      await waiter.timeoutAfter(10)
          .waitForEvent(adManager, shaka.ads.Utils.AD_THIRD_QUARTILE);
      await waiter.timeoutAfter(20)
          .waitForEvent(adManager, shaka.ads.Utils.AD_COMPLETE);

      // Play for 5 seconds, but stop early if the video ends.  If it takes
      // longer than 30 seconds, fail the test.
      await waiter.waitUntilPlayheadReachesOrFailOnTimeout(video, 5, 30);

      await player.unload();
    });
  });
});
