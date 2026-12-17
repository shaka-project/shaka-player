/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('Mixed variant types', () => {
  const Util = shaka.test.Util;
  const ContentType = shaka.util.ManifestParserUtils.ContentType;

  /**
   * A start time from which to hold segments, to let through only the first
   * one, which starts at 0 in these assets.
   */
  const FIRST_SEGMENT_ONLY = 1;

  /** @type {!jasmine.Spy} */
  let onErrorSpy;

  /** @type {!HTMLVideoElement} */
  let video;
  /** @type {shaka.Player} */
  let player;
  /** @type {!shaka.util.EventManager} */
  let eventManager;

  let compiledShaka;

  /** @type {!shaka.test.Waiter} */
  let waiter;

  /**
   * For each held content type, the start time, in seconds, of the first
   * media segment of that type to hold.  Segments are held by position rather
   * than by how many came before them, because they are prefetched in
   * parallel, so a later one may arrive first.
   * @type {!Map<string, number>}
   */
  let holdFrom;
  /**
   * For each content type, the media segments let through, by stream and
   * start time.  A segment fetched again (e.g. after a seek cleared the
   * buffer while it was being appended) is the same segment, so it is let
   * through again rather than held.
   * @type {!Map<string, !Set<string>>}
   */
  let segmentsLetThrough;
  /** @type {!Map<string, !Array<function()>>} */
  let releaseHeld;

  beforeAll(async () => {
    video = shaka.test.UiUtils.createVideoElement();
    document.body.appendChild(video);
    compiledShaka =
        await shaka.test.Loader.loadShaka(getClientArg('uncompiled'));
  });

  beforeEach(async () => {
    await shaka.test.TestScheme.createManifests(compiledShaka, '_compiled');
    player = new compiledShaka.Player();
    await player.attach(video);

    player.configure({
      abr: {enabled: false},
      streaming: {
        // Disable stall detection, which can interfere with playback tests.
        stallEnabled: false,
        bufferingGoal: 12,
      },
    });

    holdFrom = new Map();
    segmentsLetThrough = new Map();
    releaseHeld = new Map();
    player.getNetworkingEngine().registerResponseFilter(
        async (type, response, context) => {
          if (type != compiledShaka.net.NetworkingEngine.RequestType.SEGMENT ||
              !context || !context.stream || !context.segment) {
            return;
          }
          const contentType = context.stream.type;
          const startTime = context.segment.getStartTime();
          const segment = context.stream.id + ':' + startTime;
          const letThrough =
              segmentsLetThrough.getOrInsert(contentType, new Set());
          while (!letThrough.has(segment) && holdFrom.has(contentType) &&
              startTime >= holdFrom.get(contentType)) {
            // eslint-disable-next-line no-await-in-loop
            await new Promise((resolve) => {
              releaseHeld.getOrInsert(contentType, []).push(resolve);
            });
          }
          letThrough.add(segment);
        });

    // Grab event manager from the uncompiled library:
    eventManager = new shaka.util.EventManager();
    waiter = new shaka.test.Waiter(eventManager);
    waiter.setPlayer(player);

    onErrorSpy = jasmine.createSpy('onError');
    onErrorSpy.and.callFake((event) => fail(event.detail));
    eventManager.listen(player, 'error', Util.spyFunc(onErrorSpy));
  });

  afterEach(async () => {
    releaseAll();
    eventManager.release();
    await player.destroy();
  });

  afterAll(() => {
    document.body.removeChild(video);
  });

  it('switches between muxed TS and audio-only variants', async () => {
    // The audio moves from the muxed SourceBuffer to its own one, which
    // always requires a MediaSource reset.
    await testSwitches(
        '/base/test/test/assets/hls-audio-only-variant/muxed.m3u8',
        ContentType.VIDEO, /* alwaysReset= */ true);
  });

  it('switches between separate fMP4 and audio-only variants', async () => {
    await testSwitches(
        '/base/test/test/assets/hls-audio-only-variant/separate.m3u8',
        ContentType.VIDEO, /* alwaysReset= */ false);
  });

  it('switches between separate fMP4 and video-only variants', async () => {
    await testSwitches(
        '/base/test/test/assets/hls-audio-only-variant/video-only.m3u8',
        ContentType.AUDIO, /* alwaysReset= */ false);
  });

  it('keeps video-only variants for manual selection', async () => {
    await player.load(
        '/base/test/test/assets/hls-audio-only-variant/video-only.m3u8');
    const tracks = player.getVariantTracks();
    expect(tracks.length).toBe(2);
    expect(tracks.find((t) => t.active).audioId).not.toBe(null);
  });

  describe('video-only variants', () => {
    const VIDEO_ONLY_URI =
        '/base/test/test/assets/hls-audio-only-variant/video-only.m3u8';

    it('are never chosen by adaptation', async () => {
      // Even if the bandwidth can't sustain the audio-video variant, which
      // needs more than the video-only one.
      player.configure({
        abr: {
          enabled: true,
          switchInterval: 1,
          defaultBandwidthEstimate: 1e4,
        },
      });
      await player.load(VIDEO_ONLY_URI);
      const videoOnly = getVideoOnlyTrack();
      await video.play();
      await waiter.waitUntilPlayheadReachesOrFailOnTimeout(video, 6, 20);

      const tracks = player.getVariantTracks();
      expect(tracks.find((t) => t.active).id).not.toBe(videoOnly.id);
      expect(player.getStats().switchHistory.some(
          (entry) => entry.id == videoOnly.id)).toBe(false);
      expect(player.isPlayingVideoOnly()).toBe(false);
      expect(getBuffered(ContentType.AUDIO).length).toBeGreaterThan(0);
    });

    it('report playing only the video', async () => {
      holdAudio();
      await player.load(VIDEO_ONLY_URI);
      const audioVideo = player.getVariantTracks().find((t) => t.active);
      goog.asserts.assert(audioVideo, 'Must have an active variant');
      await video.play();
      await waiter.waitForMovementOrFailOnTimeout(video, 10);
      expect(player.isPlayingVideoOnly()).toBe(false);

      release(ContentType.AUDIO);
      player.selectVariantTrack(getVideoOnlyTrack());
      await waitFor(() => !getBuffered(ContentType.AUDIO).length, 20,
          'the audio to be removed');
      expect(player.isPlayingVideoOnly()).toBe(true);
      expect(player.isPlayingAudioOnly()).toBe(false);
      // The content still has audio.
      expect(player.isVideoOnly()).toBe(false);
      await waiter.waitUntilPlayheadReachesOrFailOnTimeout(
          video, video.currentTime + 1, 10);

      player.selectVariantTrack(audioVideo);
      await waitFor(() => getBuffered(ContentType.AUDIO).length > 0, 20,
          'the audio to be buffered again');
      expect(player.isPlayingVideoOnly()).toBe(false);
    });

    it('are left when adaptation is enabled again', async () => {
      player.configure('abr.switchInterval', 1);
      holdAudio();
      await player.load(VIDEO_ONLY_URI);
      await video.play();
      await waiter.waitForMovementOrFailOnTimeout(video, 10);

      const videoOnly = getVideoOnlyTrack();
      release(ContentType.AUDIO);
      player.selectVariantTrack(videoOnly);
      await waitFor(() => !getBuffered(ContentType.AUDIO).length, 20,
          'the audio to be removed');

      const timeBefore = video.currentTime;
      player.configure('abr.enabled', true);
      await waitFor(() => getBuffered(ContentType.AUDIO).length > 0, 20,
          'the audio to be buffered again');
      expect(player.getVariantTracks().find((t) => t.active).id)
          .not.toBe(videoOnly.id);
      expect(player.isPlayingVideoOnly()).toBe(false);
      await expectResumedAfterReset(timeBefore);
      await waiter.waitUntilPlayheadReachesOrFailOnTimeout(
          video, video.currentTime + 1, 10);
    });

    /**
     * Buffers a single audio segment, so that little audio has to play out
     * before it is removed, as slow devices start playing late.
     */
    function holdAudio() {
      holdFrom.set(ContentType.AUDIO, FIRST_SEGMENT_ONLY);
    }

    /** @return {shaka.extern.Track} */
    function getVideoOnlyTrack() {
      const track =
          player.getVariantTracks().find((t) => t.audioId == null);
      goog.asserts.assert(track, 'Must have a video-only variant');
      return track;
    }
  });

  /**
   * Switches to the variant without |removedType| and back.
   *
   * Where SourceBuffers can be removed, nothing is appended from the removal
   * until the playhead has moved on, so that the remaining SourceBuffer is
   * proven to play on its own.  Appending wakes up some platforms that stall
   * otherwise (e.g. WebKit), which would hide the problem.
   *
   * @param {string} uri
   * @param {string} removedType
   * @param {boolean} alwaysReset
   */
  async function testSwitches(uri, removedType, alwaysReset) {
    const keptType = removedType == ContentType.VIDEO ?
        ContentType.AUDIO : ContentType.VIDEO;
    const removes = !alwaysReset &&
        shaka.device.DeviceFactory.getDevice().supportsSourceBufferRemoval();

    // Buffer a single segment of the type to remove, so that the other one
    // is buffered much further when it is removed.
    if (!alwaysReset) {
      holdFrom.set(removedType, FIRST_SEGMENT_ONLY);
    }
    await player.load(uri);
    const tracks = player.getVariantTracks();
    const without = tracks.find((t) => removedType == ContentType.VIDEO ?
        t.videoId == null : t.audioId == null);
    const audioVideo = tracks.find((t) => t.active);
    goog.asserts.assert(without, 'Must have a variant without ' + removedType);
    goog.asserts.assert(audioVideo, 'Must have an active variant');
    // Adaptation starts with an audio-video variant.
    expect(audioVideo.id).not.toBe(without.id);

    await video.play();
    await waiter.waitForMovementOrFailOnTimeout(video, 10);
    if (!alwaysReset) {
      // Playback stops at the end of the held type, and the other one is
      // buffered as far ahead of it as StreamingEngine lets it.  The held
      // type must be buffered too: a seek (e.g. a gap jump at the start)
      // clears the buffer it is appending to, until it is fetched again.
      await waitFor(() => getBuffered(removedType).length > 0 &&
          bufferedEnd(keptType) >= bufferedEnd(removedType) + 7,
      20, 'the ' + keptType + ' to be buffered further');
    }

    const src = getSrc();
    const timeAtRemoval = video.currentTime;
    if (removes) {
      // Hold every segment of it not let through yet.
      holdFrom.set(keptType, -Infinity);
    }
    // Let the segment being fetched through, as the network would.  It is
    // appended before the removal.
    release(removedType);
    player.selectVariantTrack(without);
    await waitFor(() => !getBuffered(removedType).length, 20,
        'the ' + removedType + ' to be removed');
    expect(player.getVariantTracks().find((t) => t.active).id)
        .toBe(without.id);
    if (removes) {
      // Removed from the same MediaSource, not by resetting it.
      expect(getSrc()).toBe(src);
      await waitFor(() => isBuffered(video.currentTime), 2,
          'the playhead to be buffered after the removal');
    } else {
      expect(getSrc()).not.toBe(src);
      await expectResumedAfterReset(timeAtRemoval);
    }
    const appendedBefore = countSegments();
    await waiter.waitUntilPlayheadReachesOrFailOnTimeout(
        video, video.currentTime + 2, 10);
    if (removes) {
      // Played without any help from new appends.
      expect(countSegments()).toBe(appendedBefore);
    }
    releaseAll();

    // MediaSource is reset to add the stream back.
    const srcWithout = getSrc();
    const timeAtReset = video.currentTime;
    player.selectVariantTrack(audioVideo);
    await waitFor(() => getBuffered(removedType).length > 0, 20,
        'the ' + removedType + ' to be buffered again');
    expect(getSrc()).not.toBe(srcWithout);
    await expectResumedAfterReset(timeAtReset);
    await waiter.waitUntilPlayheadReachesOrFailOnTimeout(
        video, video.currentTime + 1, 10);
    expect(player.getVariantTracks().find((t) => t.active).id)
        .toBe(audioVideo.id);
  }

  /**
   * Checks that playback goes on from where it was before a MediaSource
   * reset, instead of from the start.
   *
   * @param {number} time The playhead position before the reset.
   */
  async function expectResumedAfterReset(time) {
    await waitFor(
        () => video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA &&
            !video.seeking, 10,
        'the element to be ready to play after the reset');
    // Tizen goes back to the keyframe before, at the start of the segment,
    // and the segments of these assets are 4 seconds at most.
    const isTizen =
        shaka.device.DeviceFactory.getDevice().getDeviceName() == 'Tizen';
    expect(video.currentTime).toBeGreaterThan(time - (isTizen ? 4 : 0.5));
    // Chromecast extends the duration to the end of the last audio frame,
    // a few milliseconds past it.
    expect(video.duration).toBeCloseTo(player.seekRange().end, 1);
  }

  /**
   * Identifies the current MediaSource.  Unlike currentSrc, which the element
   * updates asynchronously (late on slow devices such as Chromecast), it
   * changes as soon as the MediaSource is recreated.  The <source> element is
   * compared rather than its URL: Tizen 3 has been seen to give a new
   * MediaSource the same object URL as the previous, revoked one.
   *
   * @return {(HTMLSourceElement|string)}
   */
  function getSrc() {
    const source = /** @type {HTMLSourceElement} */ (
      video.querySelector('source'));
    return source || video.src;
  }

  /** @param {string} type */
  function release(type) {
    holdFrom.delete(type);
    for (const resolve of releaseHeld.get(type) || []) {
      resolve();
    }
    releaseHeld.delete(type);
  }

  function releaseAll() {
    for (const type of Array.from(releaseHeld.keys())) {
      release(type);
    }
    holdFrom.clear();
  }

  /** @return {number} The number of distinct media segments let through. */
  function countSegments() {
    let count = 0;
    for (const segments of segmentsLetThrough.values()) {
      count += segments.size;
    }
    return count;
  }

  /**
   * @param {string} type
   * @return {!Array<shaka.extern.BufferedRange>}
   */
  function getBuffered(type) {
    const info = player.getBufferedInfo();
    return type == ContentType.AUDIO ? info.audio : info.video;
  }

  /**
   * @param {string} type
   * @return {number}
   */
  function bufferedEnd(type) {
    const ranges = getBuffered(type);
    return ranges.length ? ranges[ranges.length - 1].end : 0;
  }

  /**
   * @param {number} time
   * @return {boolean}
   */
  function isBuffered(time) {
    const ranges = video.buffered;
    for (let i = 0; i < ranges.length; i++) {
      if (ranges.start(i) <= time && time < ranges.end(i)) {
        return true;
      }
    }
    return false;
  }

  /**
   * @param {function():boolean} condition
   * @param {number} timeout In seconds.
   * @param {string} what
   * @return {!Promise}
   */
  async function waitFor(condition, timeout, what) {
    const start = Date.now();
    while (!condition()) {
      if (Date.now() - start > timeout * 1000) {
        fail('Timed out waiting for ' + what + ' at ' + video.currentTime +
            ' (readyState ' + video.readyState + ', buffered ' +
            JSON.stringify(player.getBufferedInfo()) + ')');
        return;
      }
      // eslint-disable-next-line no-await-in-loop
      await Util.delay(0.1);
    }
  }
});
