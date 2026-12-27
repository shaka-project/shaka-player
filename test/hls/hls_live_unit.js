/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * @typedef {{
 *   discontinuity: boolean,
 *   duration: number,
 *   date: ?number,
 * }}
 */
let HlsTestSegment;

describe('HlsParser live', () => {
  const ManifestParser = shaka.test.ManifestParser;

  const master = [
    '#EXTM3U\n',
    '#EXT-X-STREAM-INF:BANDWIDTH=200,CODECS="avc1",',
    'RESOLUTION=960x540,FRAME-RATE=60\n',
    'video\n',
  ].join('');

  /** @type {!shaka.test.FakeNetworkingEngine} */
  let fakeNetEngine;
  /** @type {!shaka.hls.HlsParser} */
  let parser;
  /** @type {shaka.extern.ManifestParser.PlayerInterface} */
  let playerInterface;
  /** @type {shaka.extern.ManifestConfiguration} */
  let config;
  /** @type {!Uint8Array} */
  let initSegmentData;
  /** @type {!Uint8Array} */
  let segmentData;
  /** @type {!Uint8Array} */
  let selfInitializingSegmentData;

  beforeEach(() => {
    // TODO: use StreamGenerator?
    initSegmentData = new Uint8Array([
      0x00, 0x00, 0x00, 0x36, // size (54)
      0x6D, 0x6F, 0x6F, 0x76, // type (moov)
      0x00, 0x00, 0x00, 0x2E, // trak size (46)
      0x74, 0x72, 0x61, 0x6B, // type (trak)
      0x00, 0x00, 0x00, 0x26, // mdia size (38)
      0x6D, 0x64, 0x69, 0x61, // type (mdia)

      0x00, 0x00, 0x00, 0x1E, // mdhd size (30)
      0x6D, 0x64, 0x68, 0x64, // type (mdhd)
      0x00, 0x00, 0x00, 0x00, // version and flags

      0x00, 0x00, 0x00, 0x00, // creation time (0)
      0x00, 0x00, 0x00, 0x00, // modification time (0)
      0x00, 0x00, 0x03, 0xe8, // timescale (1000)
      0x00, 0x00, 0x00, 0x00, // duration (0)
      0x55, 0xC4, // language (und)
    ]);
    segmentData = new Uint8Array([
      0x00, 0x00, 0x00, 0x24, // size (36)
      0x6D, 0x6F, 0x6F, 0x66, // type (moof)
      0x00, 0x00, 0x00, 0x1C, // traf size (28)
      0x74, 0x72, 0x61, 0x66, // type (traf)
      0x00, 0x00, 0x00, 0x14, // tfdt size (20)
      0x74, 0x66, 0x64, 0x74, // type (tfdt)
      0x01, 0x00, 0x00, 0x00, // version and flags
      0x00, 0x00, 0x00, 0x00, // baseMediaDecodeTime first 4 bytes
      0x00, 0x00, 0x07, 0xd0, // baseMediaDecodeTime last 4 bytes (2000)
    ]);

    selfInitializingSegmentData =
        shaka.util.Uint8ArrayUtils.concat(initSegmentData, segmentData);

    fakeNetEngine = new shaka.test.FakeNetworkingEngine();

    const dConfig = shaka.util.PlayerConfiguration.createDefault();
    config = dConfig.manifest;
    playerInterface = {
      filter: () => Promise.resolve(),
      makeTextStreamsForClosedCaptions: (manifest) => {},
      networkingEngine: fakeNetEngine,
      onError: fail,
      onEvent: fail,
      onTimelineRegionAdded: fail,
      onScte35Event: fail,
      isLowLatencyMode: () => false,
      updateDuration: () => {},
      newDrmInfo: (stream) => {},
      onManifestUpdated: () => {},
      getBandwidthEstimate: () => 1e6,
      onMetadata: () => {},
      disableStream: (stream) => {},
      addFont: (name, url) => {},
      getStreamingRetryParameters: () => dConfig.streaming.retryParameters,
      onSegmentReceived: (deltaTimeMs, numBytes) => {},
    };

    parser = new shaka.hls.HlsParser();
    parser.configure(config);
  });

  afterEach(() => {
    // HLS parser stop is synchronous.
    parser.stop();
  });

  /**
   * Gets a spy on the function that sets the update period.
   * @return {!jasmine.Spy}
   * @suppress {accessControls}
   */
  function updateTickSpy() {
    return spyOn(parser.updatePlaylistTimer_, 'tickAfter');
  }

  /**
   * Trigger a manifest update.
   * @suppress {accessControls}
   */
  async function delayForUpdatePeriod() {
    parser.updatePlaylistTimer_.tickNow();
    await shaka.test.Util.shortDelay();  // Allow update to finish.
  }

  /**
   * @param {string} master
   * @param {string} media1
   * @param {string} media2
   */
  function configureNetEngineForInitialManifest(master, media1, media2) {
    fakeNetEngine
        .setResponseText('test:/master', master)
        .setResponseText('test:/video', media1)
        .setResponseText('test:/redirected/video', media1)
        .setResponseText('test:/video2', media2)
        .setResponseText('test:/audio', media1)
        .setResponseValue('test:/init.mp4', initSegmentData)
        .setResponseValue('test:/main.mp4', segmentData)
        .setResponseValue('test:/main0.mp4', segmentData)
        .setResponseValue('test:/main2.mp4', segmentData)
        .setResponseValue('test:/main3.mp4', segmentData)
        .setResponseValue('test:/main4.mp4', segmentData)
        .setResponseValue('test:/partial.mp4', segmentData)
        .setResponseValue('test:/partial2.mp4', segmentData)
        .setResponseValue('test:/ref1.mp4', segmentData)
        .setResponseValue('test:/selfInit.mp4', selfInitializingSegmentData);
  }

  /**
   * @param {string} master
   * @param {string} initialMedia
   * @param {Array=} initialReferences
   * @return {!Promise<shaka.extern.Manifest>}
   */
  async function testInitialManifest(
      master, initialMedia, initialReferences=null) {
    configureNetEngineForInitialManifest(master, initialMedia, initialMedia);

    const manifest = await parser.start('test:/master', playerInterface);

    // Create the segment index for the variants, to finish the lazy-loading.
    await Promise.all(manifest.variants.map(async (variant) => {
      await variant.video.createSegmentIndex();

      if (initialReferences) {
        ManifestParser.verifySegmentIndex(variant.video, initialReferences);
      }

      if (variant.audio) {
        await variant.audio.createSegmentIndex();
        if (initialReferences) {
          ManifestParser.verifySegmentIndex(variant.audio, initialReferences);
        }
      }
    }));

    return manifest;
  }

  /**
   * @param {shaka.extern.Manifest} manifest
   * @param {string} updatedMedia
   * @param {Array=} updatedReferences
   */
  async function testUpdate(manifest, updatedMedia, updatedReferences=null) {
    // Replace the entries with the updated values.
    fakeNetEngine
        .setResponseText('test:/video', updatedMedia)
        .setResponseText('test:/redirected/video', updatedMedia)
        .setResponseText('test:/video2', updatedMedia)
        .setResponseText('test:/audio', updatedMedia);

    await delayForUpdatePeriod();

    if (updatedReferences) {
      for (const variant of manifest.variants) {
        ManifestParser.verifySegmentIndex(variant.video, updatedReferences);
        if (variant.audio) {
          ManifestParser.verifySegmentIndex(variant.audio, updatedReferences);
        }
      }
    }
  }

  it('reports SCTE-35 OUT and IN from date ranges', async () => {
    const onScte35 = jasmine.createSpy('onScte35');
    playerInterface.onScte35Event = shaka.test.Util.spyFunc(onScte35);
    playerInterface.onTimelineRegionAdded = () => {};
    const hex = shaka.test.Scte35.hex();
    const header = '#EXTM3U\n#EXT-X-TARGETDURATION:5\n' +
        '#EXT-X-MAP:URI="init.mp4"\n';
    const initial = header + '#EXT-X-MEDIA-SEQUENCE:0\n' +
        '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00Z\n' +
        '#EXT-X-DATERANGE:ID="splice",' +
        'START-DATE="2000-01-01T00:00:01Z",DURATION=12,' +
        'SCTE35-OUT=' + hex + '\n' +
        '#EXTINF:5,\nmain0.mp4\n#EXTINF:5,\nmain.mp4\n';
    const manifest = await testInitialManifest(master, initial);
    expect(manifest.presentationTimeline.isLive()).toBe(true);
    // The OUT applies at the start of the range and spans its duration.
    expect(onScte35).toHaveBeenCalledWith(jasmine.objectContaining({
      startTime: 1, endTime: 13, kind: 'out', source: 'hls', id: 'splice',
    }));

    onScte35.calls.reset();
    await testUpdate(manifest, header + '#EXT-X-MEDIA-SEQUENCE:0\n' +
        '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00Z\n' +
        '#EXT-X-DATERANGE:ID="splice",' +
        'START-DATE="2000-01-01T00:00:01Z",DURATION=12,' +
        'SCTE35-IN=' + hex + '\n' +
        '#EXTINF:5,\nmain0.mp4\n#EXTINF:5,\nmain.mp4\n');
    // The IN closes the range, so it applies at its end.
    expect(onScte35).toHaveBeenCalledWith(jasmine.objectContaining({
      startTime: 13, endTime: 13, kind: 'in', source: 'hls',
    }));
  });

  describe('playlist type EVENT', () => {
    const media = [
      '#EXTM3U\n',
      '#EXT-X-PLAYLIST-TYPE:EVENT\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXTINF:2,\n',
      'main.mp4\n',
    ].join('');

    const mediaWithAdditionalSegment = [
      '#EXTM3U\n',
      '#EXT-X-PLAYLIST-TYPE:EVENT\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXTINF:2,\n',
      'main.mp4\n',
      '#EXTINF:2,\n',
      'main2.mp4\n',
    ].join('');

    it('treats already ended presentation like VOD', async () => {
      const manifest = await testInitialManifest(
          master, media + '#EXT-X-ENDLIST');
      expect(manifest.presentationTimeline.isLive()).toBe(false);
      expect(manifest.presentationTimeline.isInProgress()).toBe(false);
    });

    describe('update', () => {
      it('adds new segments when they appear', async () => {
        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);

        const manifest = await testInitialManifest(master, media, [ref1]);
        await testUpdate(manifest, mediaWithAdditionalSegment, [ref1, ref2]);
      });

      it('pushes the grown duration to the player', async () => {
        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);
        const updateDuration = spyOn(playerInterface, 'updateDuration');

        const manifest = await testInitialManifest(master, media, [ref1]);
        expect(manifest.presentationTimeline.getDuration()).toBe(2);
        updateDuration.calls.reset();

        await testUpdate(manifest, mediaWithAdditionalSegment, [ref1, ref2]);
        expect(manifest.presentationTimeline.getDuration()).toBe(4);
        expect(updateDuration).toHaveBeenCalledTimes(1);

        // Nothing new in the playlist: the duration is not pushed again.
        await testUpdate(manifest, mediaWithAdditionalSegment, [ref1, ref2]);
        expect(updateDuration).toHaveBeenCalledTimes(1);
      });

      it('updates all variants', async () => {
        const secondVariant = [
          '#EXT-X-STREAM-INF:BANDWIDTH=300,CODECS="avc1",',
          'RESOLUTION=1200x940,FRAME-RATE=60\n',
          'video2',
        ].join('');

        const masterWithTwoVariants = master + secondVariant;
        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);

        const manifest = await testInitialManifest(
            masterWithTwoVariants, media, [ref1]);
        await testUpdate(manifest, mediaWithAdditionalSegment, [ref1, ref2]);
      });

      it('updates all streams', async () => {
        const masterlist = [
          '#EXTM3U\n',
          '#EXT-X-STREAM-INF:BANDWIDTH=200,CODECS="avc1",AUDIO="aud1",',
          'RESOLUTION=960x540,FRAME-RATE=60\n',
          'video\n',
        ].join('');
        const audio = [
          '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud1",LANGUAGE="eng",',
          'URI="audio"\n',
        ].join('');

        const masterWithAudio = masterlist + audio;
        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);

        const manifest = await testInitialManifest(
            masterWithAudio, media, [ref1]);
        await testUpdate(manifest, mediaWithAdditionalSegment, [ref1, ref2]);
      });

      it('handles multiple updates', async () => {
        const newSegment1 = [
          '#EXTINF:2,\n',
          'main2.mp4\n',
        ].join('');

        const newSegment2 = [
          '#EXTINF:2,\n',
          'main3.mp4\n',
        ].join('');

        const updatedMedia1 = media + newSegment1;
        const updatedMedia2 = updatedMedia1 + newSegment2;
        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);
        const ref3 = makeReference(
            'test:/main3.mp4', 4, 6, /* syncTime= */ null);

        const manifest = await testInitialManifest(master, media, [ref1]);
        await testUpdate(manifest, updatedMedia1, [ref1, ref2]);
        await testUpdate(manifest, updatedMedia2, [ref1, ref2, ref3]);
      });

      it('converts presentation to VOD when it is finished', async () => {
        const manifest = await testInitialManifest(master, media);
        expect(manifest.presentationTimeline.isLive()).toBe(false);
        expect(manifest.presentationTimeline.isInProgress()).toBe(true);

        await testUpdate(
            manifest, mediaWithAdditionalSegment + '#EXT-X-ENDLIST\n');
        expect(manifest.presentationTimeline.isInProgress()).toBe(false);
      });

      it('starts presentation as VOD when ENDLIST is present', async () => {
        const manifest = await testInitialManifest(
            master, media + '#EXT-X-ENDLIST');
        expect(manifest.presentationTimeline.isLive()).toBe(false);
        expect(manifest.presentationTimeline.isInProgress()).toBe(false);
      });

      it('does not throw when interrupted by stop', async () => {
        const manifest = await testInitialManifest(master, media);
        expect(manifest.presentationTimeline.isLive()).toBe(false);
        expect(manifest.presentationTimeline.isInProgress()).toBe(true);

        // Block the next request so that update() is still happening when we
        // call stop().
        /** @type {!Promise.PromiseWithResolvers} */
        const delay = fakeNetEngine.delayNextRequest();
        // Trigger an update.
        await delayForUpdatePeriod();
        // Stop the parser mid-update, but don't wait for stop to complete.
        const stopPromise = parser.stop();
        // Unblock the request.
        delay.resolve();
        // Allow update to finish.
        await shaka.test.Util.shortDelay();
        // Wait for stop to complete.
        await stopPromise;
      });

      it('calls notifySegments on each update', async () => {
        const manifest = await testInitialManifest(master, media);
        const notifySegmentsSpy = spyOn(
            manifest.presentationTimeline, 'notifySegments').and.callThrough();

        // Trigger an update.
        await delayForUpdatePeriod();

        expect(notifySegmentsSpy).toHaveBeenCalled();
        notifySegmentsSpy.calls.reset();

        // Trigger another update.
        await delayForUpdatePeriod();

        expect(notifySegmentsSpy).toHaveBeenCalled();
      });

      it('fatal error on manifest update request failure when ' +
          'raiseFatalErrorOnManifestUpdateRequestFailure is true', async () => {
        const manifestConfig =
        shaka.util.PlayerConfiguration.createDefault().manifest;
        manifestConfig.raiseFatalErrorOnManifestUpdateRequestFailure = true;
        parser.configure(manifestConfig);

        const updateTick = updateTickSpy();

        await testInitialManifest(master, media);
        expect(updateTick).toHaveBeenCalledTimes(1);

        /** @type {!jasmine.Spy} */
        const onError = jasmine.createSpy('onError');
        playerInterface.onError = shaka.test.Util.spyFunc(onError);

        const error = new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.NETWORK,
            shaka.util.Error.Code.BAD_HTTP_STATUS);
        const operation = shaka.util.AbortableOperation.failed(error);
        fakeNetEngine.request.and.returnValue(operation);

        await delayForUpdatePeriod();
        expect(onError).toHaveBeenCalledWith(error);
        expect(updateTick).toHaveBeenCalledTimes(1);
      });

      it('converts to VOD only after all playlists end', async () => {
        const master = [
          '#EXTM3U\n',
          '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud1",LANGUAGE="eng",',
          'URI="audio"\n',
          '#EXT-X-STREAM-INF:BANDWIDTH=200,CODECS="avc1",AUDIO="aud1",',
          'RESOLUTION=960x540,FRAME-RATE=60\n',
          'video\n',
        ].join('');

        const mediaWithEndList = media + '#EXT-X-ENDLIST';

        const manifest = await testInitialManifest(master, media);
        expect(manifest.presentationTimeline.isLive()).toBe(false);
        expect(manifest.presentationTimeline.isInProgress()).toBe(true);

        // Update video only.
        fakeNetEngine.setResponseText('test:/video', mediaWithEndList);
        await delayForUpdatePeriod();

        // Audio hasn't "ended" yet, so we're still in progress.
        expect(manifest.presentationTimeline.isInProgress()).toBe(true);

        // Update audio.
        fakeNetEngine.setResponseText('test:/audio', mediaWithEndList);
        await delayForUpdatePeriod();

        // Now both have "ended", so we're no longer in progress.
        expect(manifest.presentationTimeline.isInProgress()).toBe(false);
      });

      it('stops updating after all playlists end', async () => {
        const manifest = await testInitialManifest(master, media);
        expect(manifest.presentationTimeline.isLive()).toBe(false);
        expect(manifest.presentationTimeline.isInProgress()).toBe(true);

        fakeNetEngine.request.calls.reset();
        await testUpdate(
            manifest, mediaWithAdditionalSegment + '#EXT-X-ENDLIST\n');

        // We saw one request for the video playlist, which signalled "ENDLIST".
        const type =
            shaka.net.NetworkingEngine.AdvancedRequestType.MEDIA_PLAYLIST;

        fakeNetEngine.expectRequest(
            'test:/video',
            shaka.net.NetworkingEngine.RequestType.MANIFEST,
            {type});
        expect(manifest.presentationTimeline.isInProgress()).toBe(false);

        fakeNetEngine.request.calls.reset();
        await delayForUpdatePeriod();

        // No new updates were requested.
        expect(fakeNetEngine.request).not.toHaveBeenCalled();
      });

      it('convert variant to encrypted on update', async () => {
        const manifest = await testInitialManifest(master, media);
        expect(manifest.variants[0].video.encrypted).toBe(false);

        const initDataBase64 =
            'dGhpcyBpbml0IGRhdGEgY29udGFpbnMgaGlkZGVuIHNlY3JldHMhISE=';

        const keyId = 'abc123';

        const mediaWithAdditionalInfo = [
          '#EXTM3U\n',
          '#EXT-X-PLAYLIST-TYPE:EVENT\n',
          '#EXT-X-TARGETDURATION:5\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXTINF:2,\n',
          'main.mp4\n',
          '#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,',
          'KEYID=0X' + keyId + ',',
          'KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed",',
          'URI="data:text/plain;base64,',
          initDataBase64, '",\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXTINF:2,\n',
          'main2.mp4\n',
        ].join('');

        await testUpdate(manifest, mediaWithAdditionalInfo);
        expect(manifest.variants[0].video.encrypted).toBe(true);
      });
    });  // describe('update')
  });  // describe('playlist type EVENT')

  describe('playlist type LIVE', () => {
    const media = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXTINF:2,\n',
      'main.mp4\n',
    ].join('');

    const mediaWithoutSequenceNumber = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXTINF:2,\n',
      'main.mp4\n',
    ].join('');

    const mediaWithAdditionalSegment = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXTINF:2,\n',
      'main.mp4\n',
      '#EXTINF:2,\n',
      'main2.mp4\n',
    ].join('');

    const mediaWithRemovedSegment = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXT-X-MEDIA-SEQUENCE:1\n',
      '#EXTINF:2,\n',
      'main2.mp4\n',
    ].join('');

    const mediaWithAdditionalSegment2 = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXTINF:2,\n',
      'main3.mp4\n',
      '#EXTINF:2,\n',
      'main4.mp4\n',
    ].join('');

    const mediaWithRemovedSegment2 = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXT-X-MEDIA-SEQUENCE:1\n',
      '#EXTINF:2,\n',
      'main4.mp4\n',
    ].join('');

    let mediaWithManySegments = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
    ].join('');

    for (let i = 0; i < 1000; i++) {
      mediaWithManySegments += '#EXTINF:2,\n';
      mediaWithManySegments += 'main.mp4\n';
    }

    const mediaWithDiscontinuity = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXT-X-DISCONTINUITY-SEQUENCE:30\n',
      '#EXTINF:2,\n',
      'main.mp4\n',
      '#EXT-X-DISCONTINUITY\n',
      '#EXTINF:2,\n',
      'main2.mp4\n',
    ].join('');

    const mediaWithUpdatedDiscontinuitySegment = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXT-X-MEDIA-SEQUENCE:1\n',
      '#EXT-X-DISCONTINUITY-SEQUENCE:31\n',
      '#EXTINF:2,\n',
      'main2.mp4\n',
    ].join('');

    it('starts presentation as VOD when ENDLIST is present', async () => {
      const manifest = await testInitialManifest(
          master, media + '#EXT-X-ENDLIST');
      expect(manifest.presentationTimeline.isLive()).toBe(false);
    });

    it('does not fail on a missing sequence number', async () => {
      await testInitialManifest(master, mediaWithoutSequenceNumber);
    });

    it('sets presentation delay as configured', async () => {
      config.defaultPresentationDelay = 10;
      parser.configure(config);

      const manifest = await testInitialManifest(master, media);
      expect(manifest.presentationTimeline.getDelay()).toBe(
          config.defaultPresentationDelay);
    });

    it('sets 3 times target duration as presentation delay if not configured',
        async () => {
          const media = [
            '#EXTM3U\n',
            '#EXT-X-TARGETDURATION:2\n',
            '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
            '#EXT-X-MEDIA-SEQUENCE:0\n',
            '#EXTINF:2,\n',
            'main.mp4\n',
            '#EXTINF:2,\n',
            'main.mp4\n',
            '#EXTINF:2,\n',
            'main.mp4\n',
            '#EXTINF:2,\n',
            'main.mp4\n',
            '#EXTINF:2,\n',
            'main.mp4\n',
            '#EXTINF:2,\n',
            'main.mp4\n',
          ].join('');
          const manifest = await testInitialManifest(master, media);
          expect(manifest.presentationTimeline.getDelay()).toBe(6);
        });

    it('sets 3 times target duration as presentation delay if not configured and clamped to the start', async () => { // eslint-disable-line @stylistic/max-len
      const media = [
        '#EXTM3U\n',
        '#EXT-X-TARGETDURATION:2\n',
        '#EXT-X-START:TIME-OFFSET=-4\n',
        '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
        '#EXT-X-MEDIA-SEQUENCE:0\n',
        '#EXTINF:2,\n',
        'main.mp4\n',
        '#EXTINF:2,\n',
        'main.mp4\n',
        '#EXTINF:2,\n',
        'main.mp4\n',
        '#EXTINF:2,\n',
        'main.mp4\n',
        '#EXTINF:2,\n',
        'main.mp4\n',
        '#EXTINF:2,\n',
        'main.mp4\n',
      ].join('');
      const manifest = await testInitialManifest(master, media);
      expect(manifest.presentationTimeline.getDelay()).toBe(4);
      expect(manifest.startTime).toBe(0);
    });

    it('sets 2 times target duration as presentation delay if there are not enough segments', async () => { // eslint-disable-line @stylistic/max-len
      const media = [
        '#EXTM3U\n',
        '#EXT-X-TARGETDURATION:2\n',
        '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
        '#EXT-X-MEDIA-SEQUENCE:0\n',
        '#EXTINF:2,\n',
        'main.mp4\n',
        '#EXTINF:2,\n',
        'main.mp4\n',
      ].join('');
      const manifest = await testInitialManifest(master, media);
      expect(manifest.presentationTimeline.getDelay()).toBe(4);
    });

    it('sets presentation delay if defined', async () => {
      const media = [
        '#EXTM3U\n',
        '#EXT-X-SERVER-CONTROL:HOLD-BACK=2\n',
        '#EXT-X-TARGETDURATION:5\n',
        '#EXT-X-PART-INF:PART-TARGET=0.5\n',
        '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
        '#EXT-X-MEDIA-SEQUENCE:0\n',
        '#EXTINF:2,\n',
        'main.mp4\n',
      ].join('');

      const manifest = await testInitialManifest(master, media);
      // Presentation delay should be the value of 'HOLD-BACK' if not
      // configured.
      expect(manifest.presentationTimeline.getDelay()).toBe(2);
    });

    it('sets presentation delay for low latency mode', async () => {
      const mediaWithLowLatency = [
        '#EXTM3U\n',
        '#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,PART-HOLD-BACK=1.8\n',
        '#EXT-X-TARGETDURATION:5\n',
        '#EXT-X-PART-INF:PART-TARGET=0.5\n',
        '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
        '#EXT-X-MEDIA-SEQUENCE:0\n',
        '#EXTINF:2,\n',
        'main.mp4\n',
      ].join('');

      playerInterface.isLowLatencyMode = () => true;

      const manifest = await testInitialManifest(master, mediaWithLowLatency);
      // Presentation delay should be the value of 'PART-HOLD-BACK' if not
      // configured.
      expect(manifest.presentationTimeline.getDelay()).toBe(1.8);
    });

    describe('availabilityWindowOverride', () => {
      async function testWindowOverride(expectedWindow) {
        const manifest = await testInitialManifest(
            master, mediaWithManySegments);
        expect(manifest).toBeTruthy();
        const timeline = manifest.presentationTimeline;
        expect(timeline).toBeTruthy();

        const start = timeline.getSegmentAvailabilityStart();
        const end = timeline.getSegmentAvailabilityEnd();
        expect(end - start).toBeCloseTo(expectedWindow, 1);
      }

      it('does not affect seek range if unset', async () => {
        await testWindowOverride(2000);
      });

      it('overrides default seek range if set', async () => {
        config.availabilityWindowOverride = 240;
        parser.configure(config);
        await testWindowOverride(240);
      });
    });

    it('sets discontinuity sequence numbers', async () => {
      const ref1 = makeReference(
          'test:/main.mp4', 0, 2, /* syncTime= */ null,
          /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null,
          /* timestampOffset= */ 0);
      ref1.discontinuitySequence = 30;

      const ref2 = makeReference(
          'test:/main2.mp4', 2, 4, /* syncTime= */ null,
          /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null,
          /* timestampOffset= */ 0);
      ref2.discontinuitySequence = 31;

      const manifest = await testInitialManifest(
          master, mediaWithDiscontinuity, [ref1, ref2]);

      await testUpdate(
          manifest, mediaWithUpdatedDiscontinuitySegment, [ref2]);
    });

    // Test for https://github.com/shaka-project/shaka-player/issues/4223
    it('parses streams with partial and preload hinted segments', async () => {
      playerInterface.isLowLatencyMode = () => true;
      const mediaWithPartialSegments = [
        '#EXTM3U\n',
        '#EXT-X-TARGETDURATION:5\n',
        '#EXT-X-PART-INF:PART-TARGET=1.5\n',
        '#EXT-X-MAP:URI="init.mp4"\n',
        '#EXT-X-MEDIA-SEQUENCE:0\n',
        // ref includes partialRef, partialRef2
        // partialRef
        '#EXT-X-PART:DURATION=2,URI="partial.mp4",INDEPENDENT=YES\n',
        // partialRef2
        '#EXT-X-PART:DURATION=2,URI="partial2.mp4",INDEPENDENT=YES\n',
        '#EXTINF:4,\n',
        'main.mp4\n',
        // ref2 includes partialRef3, preloadRef
        // partialRef3
        '#EXT-X-PART:DURATION=2,URI="partial.mp4",INDEPENDENT=YES\n',
        // preloadRef
        '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="partial.mp4"\n',
      ].join('');

      const partialRef = makeReference(
          'test:/partial.mp4', 0, 2, /* syncTime= */ null,
          /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null);
      partialRef.partial = true;

      const partialRef2 = makeReference(
          'test:/partial2.mp4', 2, 4, /* syncTime= */ null,
          /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null);
      partialRef2.partial = true;
      partialRef2.lastPartial = true;

      const ref = makeReference(
          'test:/main.mp4', 0, 4, /* syncTime= */ null,
          /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null,
          /* timestampOffset= */ 0, [partialRef, partialRef2]);
      ref.allPartialSegments = true;

      const partialRef3 = makeReference(
          'test:/partial.mp4', 4, 6, /* syncTime= */ null,
          /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null);
      partialRef3.partial = true;

      const preloadRef = makeReference(
          'test:/partial.mp4', 6, 7.5, /* syncTime= */ null,
          /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null);
      preloadRef.partial = true;
      preloadRef.markAsPreload();
      preloadRef.markAsNonIndependent();

      // ref2 is not fully published yet, so it doesn't have a segment uri.
      const ref2 = makeReference(
          '', 4, 7.5, /* syncTime= */ null,
          /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null,
          /* timestampOffset= */ 0, [partialRef3, preloadRef]);

      await testInitialManifest(master, mediaWithPartialSegments, [ref, ref2]);
    });

    describe('with partial and preload hinted segments and BYTERANGE', () => {
      const mediaWithPartialSegments = [
        '#EXTM3U\n',
        '#EXT-X-TARGETDURATION:5\n',
        '#EXT-X-PART-INF:PART-TARGET=1.5\n',
        '#EXT-X-MAP:URI="init.mp4"\n',
        '#EXT-X-MEDIA-SEQUENCE:0\n',
        // ref includes partialRef, partialRef2
        // partialRef
        '#EXT-X-PART:DURATION=2,URI="ref1.mp4",BYTERANGE=200@0,',
        'INDEPENDENT=YES\n',
        // partialRef2
        '#EXT-X-PART:DURATION=2,URI="ref1.mp4",BYTERANGE=230@200,',
        'INDEPENDENT=YES\n',
        '#EXTINF:4,\n',
        'ref1.mp4\n',
        // ref2 includes partialRef3, preloadRef
        // partialRef3
        '#EXT-X-PART:DURATION=2,URI="ref2.mp4",BYTERANGE=210@0,',
        'INDEPENDENT=YES\n',
        // preloadRef
        '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="ref2.mp4",BYTERANGE-START=210,',
        'BYTERANGE-LENGTH=210\n',
      ].join('');

      beforeEach(() => {
        playerInterface.isLowLatencyMode = () => true;
      });

      afterEach(() => {
        // Put back the global test scheme (test/test/util/test_scheme.js) that
        // the plugin registered by these tests replaced; other suites load
        // test: URIs through it.
        shaka.net.NetworkingEngine.unregisterScheme('test');
        shaka.net.NetworkingEngine.registerScheme(
            'test', shaka.test.TestScheme.plugin);
      });

      /** @param {boolean} streamingSupport */
      function registerTestScheme(streamingSupport) {
        // The fake networking engine handles the requests; this only tells
        // the parser what the plugin of the segments supports.
        shaka.net.NetworkingEngine.registerScheme('test',
            () => shaka.util.AbortableOperation.aborted(),
            shaka.net.NetworkingEngine.PluginPriority.APPLICATION,
            /* progressSupport= */ true, streamingSupport);
      }

      it('joins the parts with a streaming plugin', async () => {
        registerTestScheme(/* streamingSupport= */ true);

        const ref = makeReference(
            'test:/ref1.mp4', 0, 4, /* syncTime= */ null,
            /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null,
            /* timestampOffset= */ 0);
        ref.markAsByterangeOptimization();

        // ref2 is not fully published yet, so it doesn't have a segment uri.
        const ref2 = makeReference(
            'test:/ref2.mp4', 4, 7.5, /* syncTime= */ null,
            /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null,
            /* timestampOffset= */ 0);
        ref2.markAsByterangeOptimization();
        ref2.markAsPreload();

        await testInitialManifest(master, mediaWithPartialSegments,
            [ref, ref2]);
      });

      it('keeps the parts with a plugin that does not stream', async () => {
        // Joining the parts would append nothing of a segment until all of it
        // is downloaded, which is later than with the parts.
        registerTestScheme(/* streamingSupport= */ false);
        await testInitialManifest(master, mediaWithPartialSegments,
            makePartialRefs());
      });

      /** @return {!Array<!shaka.media.SegmentReference>} */
      function makePartialRefs() {
        const partialRef = makeReference(
            'test:/ref1.mp4', 0, 2, /* syncTime= */ null,
            /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ 199);
        partialRef.partial = true;

        const partialRef2 = makeReference(
            'test:/ref1.mp4', 2, 4, /* syncTime= */ null,
            /* baseUri= */ '', /* startByte= */ 200, /* endByte= */ 429);
        partialRef2.partial = true;
        partialRef2.lastPartial = true;

        const ref = makeReference(
            'test:/ref1.mp4', 0, 4, /* syncTime= */ null,
            /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ 429,
            /* timestampOffset= */ 0, [partialRef, partialRef2]);
        ref.allPartialSegments = true;

        const partialRef3 = makeReference(
            'test:/ref2.mp4', 4, 6, /* syncTime= */ null,
            /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ 209);
        partialRef3.partial = true;

        const preloadRef = makeReference(
            'test:/ref2.mp4', 6, 7.5, /* syncTime= */ null,
            /* baseUri= */ '', /* startByte= */ 210, /* endByte= */ 419);
        preloadRef.partial = true;
        preloadRef.markAsPreload();
        preloadRef.markAsNonIndependent();

        // ref2 is not fully published yet, so it doesn't have a segment uri.
        const ref2 = makeReference(
            '', 4, 7.5, /* syncTime= */ null,
            /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ 419,
            /* timestampOffset= */ 0, [partialRef3, preloadRef]);
        return [ref, ref2];
      }
    });

    // Test for https://github.com/shaka-project/shaka-player/issues/4223
    it('ignores preload hinted segments without target duration', async () => {
      playerInterface.isLowLatencyMode = () => true;

      // Missing PART-TARGET, so preload hints are skipped.
      const mediaWithPartialSegments = [
        '#EXTM3U\n',
        '#EXT-X-TARGETDURATION:5\n',
        '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
        '#EXT-X-MEDIA-SEQUENCE:0\n',
        '#EXTINF:4,\n',
        // ref1
        'main.mp4\n',
        // ref2 includes partialRef, but not preloadRef
        // partialRef
        '#EXT-X-PART:DURATION=2,URI="partial.mp4",INDEPENDENT=YES\n',
        // preloadRef
        '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="partial.mp4"\n',
      ].join('');

      const ref = makeReference(
          'test:/main.mp4', 0, 4, /* syncTime= */ null,
          /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null,
          /* timestampOffset= */ 0, []);

      const partialRef = makeReference(
          'test:/partial.mp4', 4, 6, /* syncTime= */ null,
          /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null);

      // ref2 is not fully published yet, so it doesn't have a segment uri.
      const ref2 = makeReference(
          '', 4, 6, /* syncTime= */ null,
          /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null,
          /* timestampOffset= */ 0, [partialRef]);

      await testInitialManifest(master, mediaWithPartialSegments, [ref, ref2]);
    });

    // Test for https://github.com/shaka-project/shaka-player/issues/4185
    it('does not fail on preload hints with LL mode off', async () => {
      // LL mode must be off for this test!
      playerInterface.isLowLatencyMode = () => false;

      const mediaWithPartialSegments = [
        '#EXTM3U\n',
        '#EXT-X-TARGETDURATION:5\n',
        '#EXT-X-PART-INF:PART-TARGET=1.5\n',
        '#EXTINF:4,\n',
        'main.mp4\n',
        '#EXT-X-PART:DURATION=2,URI="partial.mp4",BYTERANGE=210@0\n',
        '#EXT-X-PRELOAD-HINT:TYPE=PART,URI="partial.mp4",BYTERANGE-START=210\n',
      ].join('');

      // If this throws, the test fails.  Otherwise, it passes.
      await testInitialManifest(master, mediaWithPartialSegments);
    });

    describe('update', () => {
      it('adds new segments when they appear', async () => {
        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);

        const manifest = await testInitialManifest(master, media, [ref1]);
        await testUpdate(manifest, mediaWithAdditionalSegment, [ref1, ref2]);
      });

      it('does not push the duration to the player when it ends', async () => {
        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);
        const updateDuration = spyOn(playerInterface, 'updateDuration');

        const manifest = await testInitialManifest(master, media, [ref1]);
        await testUpdate(manifest, mediaWithAdditionalSegment, [ref1, ref2]);
        // The MediaSource duration of a live stream stays infinite, also
        // after the transition to VOD.
        await testUpdate(
            manifest, mediaWithAdditionalSegment + '#EXT-X-ENDLIST\n',
            [ref1, ref2]);
        expect(manifest.presentationTimeline.isLive()).toBe(false);
        expect(updateDuration).not.toHaveBeenCalled();
      });

      it('evicts removed segments', async () => {
        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);

        const manifest = await testInitialManifest(
            master, mediaWithAdditionalSegment, [ref1, ref2]);
        await testUpdate(manifest, mediaWithRemovedSegment, [ref2]);
      });

      it('keeps listed segments when the clock ran ahead of the content',
          async () => {
            const ref1 = makeReference(
                'test:/main.mp4', 0, 2, /* syncTime= */ null);
            const ref2 = makeReference(
                'test:/main2.mp4', 2, 4, /* syncTime= */ null);

            const manifest = await testInitialManifest(
                master, mediaWithAdditionalSegment, [ref1, ref2]);

            // The wall clock moves on but the playlist does not: the
            // extrapolated availability window has passed every listed
            // segment.  Nothing the server still lists may be evicted, or
            // the window would shrink on every update.
            const realNow = Date.now();
            spyOn(Date, 'now').and.callFake(() => realNow + 60 * 1000);

            await testUpdate(
                manifest, mediaWithAdditionalSegment, [ref1, ref2]);
          });

      it('has correct references if switching after update', async () => {
        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);
        const ref4 = makeReference(
            'test:/main4.mp4', 2, 4, /* syncTime= */ null);

        const secondVariant = [
          '#EXT-X-STREAM-INF:BANDWIDTH=300,CODECS="avc1",',
          'RESOLUTION=1200x940,FRAME-RATE=60\n',
          'video2',
        ].join('');
        const masterWithTwoVariants = master + secondVariant;
        configureNetEngineForInitialManifest(masterWithTwoVariants,
            mediaWithAdditionalSegment, mediaWithAdditionalSegment2);

        const manifest = await parser.start('test:/master', playerInterface);
        await manifest.variants[0].video.createSegmentIndex();
        ManifestParser.verifySegmentIndex(
            manifest.variants[0].video, [ref1, ref2]);
        expect(manifest.variants[1].video.segmentIndex).toBeNull();

        // Update.
        fakeNetEngine
            .setResponseText('test:/video', mediaWithRemovedSegment)
            .setResponseText('test:/video2', mediaWithRemovedSegment2);
        await delayForUpdatePeriod();

        // Switch.
        await manifest.variants[0].video.closeSegmentIndex();
        await manifest.variants[1].video.createSegmentIndex();

        // Check for variants to be as expected.
        expect(manifest.variants[0].video.segmentIndex).toBeNull();
        ManifestParser.verifySegmentIndex(
            manifest.variants[1].video, [ref4]);
      });

      it('aligns a separate audio loaded after muxed audio', async () => {
        const masterWithMuxedAndSeparateAudio = [
          '#EXTM3U\n',
          '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",LANGUAGE="es",',
          'NAME="Muxed",DEFAULT=YES\n',
          '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",LANGUAGE="qaa",',
          'NAME="Original",URI="audio2"\n',
          '#EXT-X-STREAM-INF:BANDWIDTH=200,CODECS="avc1,mp4a",AUDIO="aud",',
          'RESOLUTION=960x540,FRAME-RATE=60\n',
          'video\n',
        ].join('');
        configureNetEngineForInitialManifest(masterWithMuxedAndSeparateAudio,
            mediaWithAdditionalSegment, mediaWithAdditionalSegment);

        const manifest = await parser.start('test:/master', playerInterface);
        const muxedVariant =
            manifest.variants.find((v) => v.audio.isAudioMuxedInVideo);
        const separateVariant =
            manifest.variants.find((v) => !v.audio.isAudioMuxedInVideo);
        await muxedVariant.audio.createSegmentIndex();
        await muxedVariant.video.createSegmentIndex();

        // The live window slides before the separate audio is selected.
        fakeNetEngine
            .setResponseText('test:/video', mediaWithRemovedSegment)
            .setResponseText('test:/audio2', mediaWithRemovedSegment);
        await delayForUpdatePeriod();
        await separateVariant.audio.createSegmentIndex();

        // Sequence 1 starts at 2 in the video, so it must in the audio too.
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);
        ManifestParser.verifySegmentIndex(separateVariant.video, [ref2]);
        ManifestParser.verifySegmentIndex(separateVariant.audio, [ref2]);
      });

      describe('when ignoreManifestProgramDateTime is set', () => {
        const config = shaka.util.PlayerConfiguration.createDefault().manifest;
        config.hls.ignoreManifestProgramDateTime = true;

        it('does not reset segment times when switching', async () => {
          parser.configure(config);

          const ref1 = makeReference(
              'test:/main.mp4', 0, 2, /* syncTime= */ null);
          const ref2 = makeReference(
              'test:/main2.mp4', 2, 4, /* syncTime= */ null);

          const secondVariant = [
            '#EXT-X-STREAM-INF:BANDWIDTH=300,CODECS="avc1",',
            'RESOLUTION=1200x940,FRAME-RATE=60\n',
            'video2',
          ].join('');
          const masterWithTwoVariants = master + secondVariant;
          configureNetEngineForInitialManifest(masterWithTwoVariants,
              mediaWithAdditionalSegment, mediaWithAdditionalSegment2);

          const manifest = await parser.start('test:/master', playerInterface);
          await manifest.variants[0].video.createSegmentIndex();
          ManifestParser.verifySegmentIndex(
              manifest.variants[0].video, [ref1, ref2]);
          expect(manifest.variants[1].video.segmentIndex).toBeNull();

          // In the initial playlist, we know the earliest start time is 0, at
          // EXT-X-MEDIA-SEQUENCE of 0.
          expect(
              manifest.variants[0].video.segmentIndex.earliestReference()
                  .getStartTime())
              .toBe(0);

          // Update.
          fakeNetEngine
              .setResponseText('test:/video', mediaWithRemovedSegment)
              .setResponseText('test:/video2', mediaWithRemovedSegment2);
          await delayForUpdatePeriod();

          // Switch. The new variant starts at EXT-X-MEDIA-SEQUENCE of 1.
          await manifest.variants[0].video.closeSegmentIndex();
          await manifest.variants[1].video.createSegmentIndex();

          // The earliest start time of the new segmentIndex should therefore be
          // 2.
          expect(manifest.variants[0].video.segmentIndex).toBeNull();
          const segIdx = manifest.variants[1].video.segmentIndex;
          expect(segIdx.earliestReference().getStartTime()).toBe(2);
        });
      });

      it('handles switching during update', async () => {
        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);
        const ref4 = makeReference(
            'test:/main4.mp4', 2, 4, /* syncTime= */ null);

        const secondVariant = [
          '#EXT-X-STREAM-INF:BANDWIDTH=300,CODECS="avc1",',
          'RESOLUTION=1200x940,FRAME-RATE=60\n',
          'video2',
        ].join('');
        const masterWithTwoVariants = master + secondVariant;
        configureNetEngineForInitialManifest(masterWithTwoVariants,
            mediaWithAdditionalSegment, mediaWithAdditionalSegment2);

        const manifest = await parser.start('test:/master', playerInterface);
        await manifest.variants[0].video.createSegmentIndex();
        ManifestParser.verifySegmentIndex(
            manifest.variants[0].video, [ref1, ref2]);
        expect(manifest.variants[1].video.segmentIndex).toBe(null);

        // Update.
        fakeNetEngine
            .setResponseText('test:/video', mediaWithRemovedSegment)
            .setResponseText('test:/video2', mediaWithRemovedSegment2);

        const updatePromise = parser.update();

        // Verify that the update is not yet complete.
        expect(manifest.variants[0].video.segmentIndex).not.toBe(null);
        ManifestParser.verifySegmentIndex(
            manifest.variants[0].video, [ref1, ref2]);

        // Mid-update, switch.
        await manifest.variants[0].video.closeSegmentIndex();
        await manifest.variants[1].video.createSegmentIndex();

        // Finish the update.
        await updatePromise;

        // Check for variants to be as expected.
        expect(manifest.variants[0].video.segmentIndex).toBe(null);
        ManifestParser.verifySegmentIndex(
            manifest.variants[1].video, [ref4]);
      });

      it('handles updates with redirects', async () => {
        const oldRef1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);

        const newRef1 = makeReference(
            ['test:/redirected/main.mp4', 'test:/main.mp4'],
            0, 2, /* syncTime= */ null);
        const newRef2 = makeReference(
            ['test:/redirected/main2.mp4', 'test:/main2.mp4'],
            2, 4, /* syncTime= */ null);

        let playlistFetchCount = 0;

        fakeNetEngine.setResponseFilter((type, response) => {
          // Simulate a redirect on the updated playlist by changing the
          // response URI on the second playlist fetch.
          if (response.uri == 'test:/video') {
            playlistFetchCount++;
            if (playlistFetchCount == 2) {
              response.uri = 'test:/redirected/video';
            }
          }
        });

        const manifest = await testInitialManifest(master, media, [oldRef1]);
        await testUpdate(
            manifest, mediaWithAdditionalSegment, [newRef1, newRef2]);
      });

      it('only creates references for the new tail on update', async () => {
        const createSegmentReferenceSpy =
            spyOn(parser, 'createSegmentReference_').and.callThrough();

        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);

        const manifest = await testInitialManifest(
            master, mediaWithAdditionalSegment, [ref1, ref2]);

        createSegmentReferenceSpy.calls.reset();

        const ref3 = makeReference(
            'test:/main3.mp4', 4, 6, /* syncTime= */ null);
        const mediaWithAdditionalSegmentAndNewSegment = [
          mediaWithAdditionalSegment,
          '#EXTINF:2,\n',
          'main3.mp4\n',
        ].join('');
        await testUpdate(
            manifest, mediaWithAdditionalSegmentAndNewSegment,
            [ref1, ref2, ref3]);

        expect(createSegmentReferenceSpy).toHaveBeenCalledTimes(1);
      });

      it('falls back to rebuilding all refs on redirect updates', async () => {
        const createSegmentReferenceSpy =
            spyOn(parser, 'createSegmentReference_').and.callThrough();

        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);

        let playlistFetchCount = 0;
        fakeNetEngine.setResponseFilter((type, response) => {
          if (response.uri == 'test:/video') {
            playlistFetchCount++;
            if (playlistFetchCount == 2) {
              response.uri = 'test:/redirected/video';
            }
          }
        });

        const manifest = await testInitialManifest(master, media, [ref1]);

        createSegmentReferenceSpy.calls.reset();

        const redirectedRef1 = makeReference(
            ['test:/redirected/main.mp4', 'test:/main.mp4'],
            0, 2, /* syncTime= */ null);
        const redirectedRef2 = makeReference(
            ['test:/redirected/main2.mp4', 'test:/main2.mp4'],
            2, 4, /* syncTime= */ null);
        await testUpdate(
            manifest, mediaWithAdditionalSegment,
            [redirectedRef1, redirectedRef2]);

        expect(createSegmentReferenceSpy).toHaveBeenCalledTimes(2);
      });

      it('extrapolates syncTime for new tail ref via anchor on update',
          async () => {
            const createSegmentReferenceSpy =
                spyOn(parser, 'createSegmentReference_').and.callThrough();

            // Corresponds to "2000-01-01T00:00:00.00Z".
            const syncTimeBase = 946684800;

            const mediaWithPdt = [
              '#EXTM3U\n',
              '#EXT-X-TARGETDURATION:5\n',
              '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
              '#EXT-X-MEDIA-SEQUENCE:0\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main.mp4\n',
              '#EXTINF:2,\n',
              'main2.mp4\n',
            ].join('');

            const mediaWithPdtAndNewSegment = [
              '#EXTM3U\n',
              '#EXT-X-TARGETDURATION:5\n',
              '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
              '#EXT-X-MEDIA-SEQUENCE:0\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main.mp4\n',
              '#EXTINF:2,\n',
              'main2.mp4\n',
              '#EXTINF:2,\n',
              'main3.mp4\n',
            ].join('');

            const ref1 = makeReference(
                'test:/main.mp4', 0, 2, syncTimeBase);
            const ref2 = makeReference(
                'test:/main2.mp4', 2, 4, syncTimeBase + 2);
            const ref3 = makeReference(
                'test:/main3.mp4', 4, 6, syncTimeBase + 4);

            const manifest = await testInitialManifest(
                master, mediaWithPdt, [ref1, ref2]);

            createSegmentReferenceSpy.calls.reset();

            await testUpdate(
                manifest, mediaWithPdtAndNewSegment, [ref1, ref2, ref3]);

            // Only the new tail segment was created — the two known segments
            // were skipped and their anchor used to extrapolate syncTime.
            expect(createSegmentReferenceSpy).toHaveBeenCalledTimes(1);
          });

      it('keeps playhead date accurate after a discontinuity leaves the window',
          async () => {
            // Corresponds to "2000-01-01T00:00:00.00Z" and one hour later.
            const pdt0 = 946684800;
            const pdt1 = pdt0 + 3600;

            // Initial live window with a discontinuity that jumps the PDT
            // forward by an hour.
            const mediaWithDiscontinuity = [
              '#EXTM3U\n',
              '#EXT-X-TARGETDURATION:5\n',
              '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
              '#EXT-X-MEDIA-SEQUENCE:0\n',
              '#EXT-X-DISCONTINUITY-SEQUENCE:0\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main.mp4\n',
              '#EXT-X-DISCONTINUITY\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T01:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main2.mp4\n',
            ].join('');

            // The window has slid forward: the pre-discontinuity segment and
            // the discontinuity tag are gone.
            const mediaAfterSlide = [
              '#EXTM3U\n',
              '#EXT-X-TARGETDURATION:5\n',
              '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
              '#EXT-X-MEDIA-SEQUENCE:1\n',
              '#EXT-X-DISCONTINUITY-SEQUENCE:1\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T01:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main2.mp4\n',
            ].join('');

            const manifest =
                await testInitialManifest(master, mediaWithDiscontinuity);
            const timeline = manifest.presentationTimeline;

            // main2 (post-discontinuity) sits at presentation time 2.
            expect(timeline.getProgramDateTimeForTime(2)).toBe(pdt1);

            await testUpdate(manifest, mediaAfterSlide);

            // Even though the discontinuity is no longer visible in the
            // manifest, the date for main2 must still reflect the
            // post-discontinuity PDT instead of reverting to extrapolating
            // from the initial (pre-jump) program date time.
            expect(timeline.getProgramDateTimeForTime(2)).toBe(pdt1);
          });

      it('stays continuous across two scrolled-out discontinuities',
          async () => {
            const hour = 3600;
            const pdtA = 946684800; // 2000-01-01T00:00:00Z
            const pdtB = pdtA + hour; // 01:00:00Z
            const pdtC = pdtA + 2 * hour; // 02:00:00Z

            // Three discontinuity sequences, each jumping the PDT forward by an
            // hour.
            const mediaInitial = [
              '#EXTM3U\n',
              '#EXT-X-TARGETDURATION:5\n',
              '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
              '#EXT-X-MEDIA-SEQUENCE:0\n',
              '#EXT-X-DISCONTINUITY-SEQUENCE:0\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main0.mp4\n',
              '#EXT-X-DISCONTINUITY\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T01:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main2.mp4\n',
              '#EXT-X-DISCONTINUITY\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T02:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main3.mp4\n',
            ].join('');
            // The first discontinuity has scrolled out, and a brand-new segment
            // (main4) continues the last discontinuity sequence.
            const mediaSlide = [
              '#EXTM3U\n',
              '#EXT-X-TARGETDURATION:5\n',
              '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
              '#EXT-X-MEDIA-SEQUENCE:1\n',
              '#EXT-X-DISCONTINUITY-SEQUENCE:1\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T01:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main2.mp4\n',
              '#EXT-X-DISCONTINUITY\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T02:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main3.mp4\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T02:00:02.00Z\n',
              '#EXTINF:2,\n',
              'main4.mp4\n',
            ].join('');

            const manifest = await testInitialManifest(master, mediaInitial);
            const timeline = manifest.presentationTimeline;
            await testUpdate(manifest, mediaSlide);

            const byUri = new Map();
            const segmentIndex = /** @type {!shaka.media.SegmentIndex} */ (
              manifest.variants[0].video.segmentIndex);
            for (const ref of segmentIndex) {
              if (ref) {
                byUri.set(ref.getUris()[0], ref);
              }
            }
            const main2 = byUri.get('test:/main2.mp4');
            const main3 = byUri.get('test:/main3.mp4');
            const main4 = byUri.get('test:/main4.mp4');

            // The presentation timeline stays continuous - the new segment is
            // not stranded far in the future by syncAgainst().
            expect(main2.startTime).toBe(2);
            expect(main3.startTime).toBe(4);
            expect(main4.startTime).toBe(6);

            // And each segment's date reflects its own PROGRAM-DATE-TIME.
            expect(timeline.getProgramDateTimeForTime(main2.startTime))
                .toBe(pdtB);
            expect(timeline.getProgramDateTimeForTime(main3.startTime))
                .toBe(pdtC);
            expect(timeline.getProgramDateTimeForTime(main4.startTime))
                .toBe(pdtC + 2);
          });

      it('keeps playhead date accurate after a disconnect', async () => {
        const pdtA = 946684800; // 2000-01-01T00:00:00Z
        const pdtB = pdtA + 3600; // 01:00:00Z

        const mediaInitial = [
          '#EXTM3U\n',
          '#EXT-X-TARGETDURATION:5\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXT-X-MEDIA-SEQUENCE:0\n',
          '#EXT-X-DISCONTINUITY-SEQUENCE:0\n',
          '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00.00Z\n',
          '#EXTINF:2,\n',
          'main.mp4\n',
          '#EXT-X-DISCONTINUITY\n',
          '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T01:00:00.00Z\n',
          '#EXTINF:2,\n',
          'main2.mp4\n',
        ].join('');

        // After a disconnect: the media sequence jumped past every position we
        // know about, so the parser cannot chain the new segments to a cached
        // position.  The availability-start estimate must not be used to
        // derive the accumulated-gap correction; instead the gap in effect at
        // the end of the known window carries over (a brief outage is unlikely
        // to have crossed another discontinuity), which keeps the recovered
        // segments media-continuous with the missed ones.
        const mediaAfterDisconnect = [
          '#EXTM3U\n',
          '#EXT-X-TARGETDURATION:5\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXT-X-MEDIA-SEQUENCE:5\n',
          '#EXT-X-DISCONTINUITY-SEQUENCE:1\n',
          '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T01:00:10.00Z\n',
          '#EXTINF:2,\n',
          'main3.mp4\n',
          '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T01:00:12.00Z\n',
          '#EXTINF:2,\n',
          'main4.mp4\n',
        ].join('');

        const manifest = await testInitialManifest(master, mediaInitial);
        const timeline = manifest.presentationTimeline;

        // main2 (post-discontinuity) sits at presentation time 2.
        expect(timeline.getProgramDateTimeForTime(2)).toBe(pdtB);

        await testUpdate(manifest, mediaAfterDisconnect);

        const byUri = new Map();
        const segmentIndex = /** @type {!shaka.media.SegmentIndex} */ (
          manifest.variants[0].video.segmentIndex);
        for (const ref of segmentIndex) {
          if (ref) {
            byUri.set(ref.getUris()[0], ref);
          }
        }
        const main3 = byUri.get('test:/main3.mp4');
        const main4 = byUri.get('test:/main4.mp4');

        // main2 ended at 4 with PDT 01:00:02; main3's PDT is 01:00:10, i.e. 8
        // seconds of media were missed during the outage.  Carrying over the
        // last known discontinuity gap places main3 media-continuously at
        // 4 + 8 = 12 (not pinned to the availability-start estimate, and not
        // thrown to raw wall-clock position 3610).
        expect(main3.startTime).toBe(12);
        expect(main4.startTime).toBe(14);

        // main2 is no longer listed, so it has been evicted.
        expect(byUri.has('test:/main2.mp4')).toBe(false);

        // And every segment's date still reflects its own PROGRAM-DATE-TIME.
        expect(timeline.getProgramDateTimeForTime(main3.startTime))
            .toBe(pdtB + 10);
        expect(timeline.getProgramDateTimeForTime(main4.startTime))
            .toBe(pdtB + 12);
      });

      it('does not treat PROGRAM-DATE-TIME jitter as a discontinuity gap',
          async () => {
            const pdtA = 946684800; // 2000-01-01T00:00:00Z

            // Real streams commonly have sub-second drift between EXTINF
            // durations and PROGRAM-DATE-TIME deltas.  When such a segment is
            // added on an update, the drift must not be picked up as an
            // accumulated discontinuity gap.
            const mediaInitial = [
              '#EXTM3U\n',
              '#EXT-X-TARGETDURATION:5\n',
              '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
              '#EXT-X-MEDIA-SEQUENCE:0\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main.mp4\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:02.00Z\n',
              '#EXTINF:2,\n',
              'main2.mp4\n',
            ].join('');
            // The new segment's PDT has drifted 0.1s from the EXTINF chain
            // (main2 ends at 4, but the PDT says 4.1).
            const mediaUpdated = [
              '#EXTM3U\n',
              '#EXT-X-TARGETDURATION:5\n',
              '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
              '#EXT-X-MEDIA-SEQUENCE:0\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main.mp4\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:02.00Z\n',
              '#EXTINF:2,\n',
              'main2.mp4\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:04.10Z\n',
              '#EXTINF:2,\n',
              'main3.mp4\n',
            ].join('');

            const manifest = await testInitialManifest(master, mediaInitial);
            const timeline = manifest.presentationTimeline;
            await testUpdate(manifest, mediaUpdated);

            const byUri = new Map();
            const segmentIndex = /** @type {!shaka.media.SegmentIndex} */ (
              manifest.variants[0].video.segmentIndex);
            for (const ref of segmentIndex) {
              if (ref) {
                byUri.set(ref.getUris()[0], ref);
              }
            }
            const main3 = byUri.get('test:/main3.mp4');

            // main3 follows its own PROGRAM-DATE-TIME (4.1s from the origin).
            // If the jitter had been treated as a gap, it would land at 4
            // (the previous segment's end time) instead.
            expect(main3.startTime).toBeCloseTo(4.1, 5);
            expect(timeline.getProgramDateTimeForTime(main3.startTime))
                .toBeCloseTo(pdtA + 4.1, 5);
          });

      // https://github.com/shaka-project/shaka-player/issues/11214
      it('keeps the live edge moving with a discontinuity in the window',
          async () => {
            const createSegmentReferenceSpy =
                spyOn(parser, 'createSegmentReference_').and.callThrough();

            // 2000-01-01T00:00:00Z
            const pdt0 = 946684800;
            const discontinuityAt = 4;
            const windowSize = 6;
            const durationOf = (n) => n % 2 ? 2.016 : 1.984;

            // The PROGRAM-DATE-TIME tags are rounded to whole seconds, so the
            // segments' synced start times differ slightly from their EXTINF
            // chain.  The discontinuity jumps the PROGRAM-DATE-TIME forward by
            // 2 seconds.
            const makeMedia = (firstSegment) => {
              const lines = [
                '#EXTM3U\n',
                '#EXT-X-TARGETDURATION:3\n',
                '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
                `#EXT-X-MEDIA-SEQUENCE:${firstSegment}\n`,
              ];
              for (let n = firstSegment; n < firstSegment + windowSize; n++) {
                if (n == discontinuityAt) {
                  lines.push('#EXT-X-DISCONTINUITY\n');
                }
                const jump = n >= discontinuityAt ? 2 : 0;
                const pdt = new Date((pdt0 + 2 * n + jump) * 1000);
                lines.push(
                    `#EXT-X-PROGRAM-DATE-TIME:${pdt.toISOString()}\n`,
                    `#EXTINF:${durationOf(n)},\n`,
                    `seg${n}.mp4\n`);
              }
              return lines.join('');
            };
            for (let n = 0; n < 10; n++) {
              fakeNetEngine.setResponseValue(`test:/seg${n}.mp4`, segmentData);
            }

            const manifest = await testInitialManifest(master, makeMedia(0));
            const segmentIndex = /** @type {!shaka.media.SegmentIndex} */ (
              manifest.variants[0].video.segmentIndex);
            const getLastReference = () => {
              const references = Array.from(segmentIndex).filter((r) => r);
              return references[references.length - 1];
            };

            for (let firstSegment = 1; firstSegment <= 3; firstSegment++) {
              const previousEnd = getLastReference().endTime;
              createSegmentReferenceSpy.calls.reset();

              // eslint-disable-next-line no-await-in-loop
              await testUpdate(manifest, makeMedia(firstSegment));

              // Only the new segment is built: the known ones are found again
              // after their start times were synced to the PDT.
              expect(createSegmentReferenceSpy).toHaveBeenCalledTimes(1);
              // The new segment follows the previous live edge, instead of
              // being pulled back by the discontinuity's gap on every update.
              const last = getLastReference();
              const n = firstSegment + windowSize - 1;
              expect(last.getUris()).toEqual([`test:/seg${n}.mp4`]);
              expect(last.startTime).toBeCloseTo(previousEnd, 1);
              expect(last.endTime - previousEnd)
                  .toBeCloseTo(durationOf(n), 1);
            }
          });

      it('anchors a new post-discontinuity segment by its own PDT',
          async () => {
            const pdt0 = 946684800;
            const pdt1 = pdt0 + 3600;

            const mediaWithDiscontinuity = [
              '#EXTM3U\n',
              '#EXT-X-TARGETDURATION:5\n',
              '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
              '#EXT-X-MEDIA-SEQUENCE:0\n',
              '#EXT-X-DISCONTINUITY-SEQUENCE:0\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main.mp4\n',
              '#EXT-X-DISCONTINUITY\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T01:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main2.mp4\n',
            ].join('');

            // main scrolled out; a brand-new post-discontinuity segment (main3)
            // arrives while the discontinuity is no longer visible.
            const mediaAfterSlide = [
              '#EXTM3U\n',
              '#EXT-X-TARGETDURATION:5\n',
              '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
              '#EXT-X-MEDIA-SEQUENCE:1\n',
              '#EXT-X-DISCONTINUITY-SEQUENCE:1\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T01:00:00.00Z\n',
              '#EXTINF:2,\n',
              'main2.mp4\n',
              '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T01:00:02.00Z\n',
              '#EXTINF:2,\n',
              'main3.mp4\n',
            ].join('');

            const manifest =
                await testInitialManifest(master, mediaWithDiscontinuity);
            const timeline = manifest.presentationTimeline;

            await testUpdate(manifest, mediaAfterSlide);

            const segmentIndex = /** @type {!shaka.media.SegmentIndex} */ (
              manifest.variants[0].video.segmentIndex);
            let main3 = null;
            for (const ref of segmentIndex) {
              if (ref) {
                main3 = ref;
              }
            }
            // main3 stays on the continuous timeline (right after main2, which
            // ends at 4) and its date reflects its own PROGRAM-DATE-TIME.
            expect(main3.startTime).toBe(4);
            expect(timeline.getProgramDateTimeForTime(main3.startTime))
                .toBe(pdt1 + 2);
            // main2 remains correct too.
            expect(timeline.getProgramDateTimeForTime(2)).toBe(pdt1);
          });

      it('falls back to full rebuild when anchor reference is unavailable',
          async () => {
            const createSegmentReferenceSpy =
                spyOn(parser, 'createSegmentReference_').and.callThrough();

            const ref1 = makeReference(
                'test:/main.mp4', 0, 2, /* syncTime= */ null);
            const ref2 = makeReference(
                'test:/main2.mp4', 2, 4, /* syncTime= */ null);
            const ref3 = makeReference(
                'test:/main3.mp4', 4, 6, /* syncTime= */ null);

            const manifest = await testInitialManifest(
                master, mediaWithAdditionalSegment, [ref1, ref2]);

            createSegmentReferenceSpy.calls.reset();
            // Force anchor lookup to fail, triggering full-rebuild fallback.
            spyOn(parser, 'getReferenceForMediaSequence_')
                .and.returnValue(null);

            const mediaWithThreeSegments = [
              mediaWithAdditionalSegment,
              '#EXTINF:2,\n',
              'main3.mp4\n',
            ].join('');

            await testUpdate(
                manifest, mediaWithThreeSegments, [ref1, ref2, ref3]);

            // All 3 segments rebuilt since the anchor was unavailable.
            expect(createSegmentReferenceSpy).toHaveBeenCalledTimes(3);
          });

      it('parses start time from mp4 segments', async () => {
        const ref = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        // In live content, we do not set timestampOffset.
        ref.timestampOffset = 0;

        await testInitialManifest(master, media, [ref]);
      });

      it('gets start time on update without segment request', async () => {
        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);

        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);

        const manifest = await testInitialManifest(
            master, mediaWithAdditionalSegment, [ref1, ref2]);

        fakeNetEngine.request.calls.reset();
        await testUpdate(manifest, mediaWithRemovedSegment, [ref2]);

        // Only one request was made, and it was for the playlist.
        // No segment requests were needed to get the start time.
        expect(fakeNetEngine.request).toHaveBeenCalledTimes(1);
        const type =
            shaka.net.NetworkingEngine.AdvancedRequestType.MEDIA_PLAYLIST;
        fakeNetEngine.expectRequest(
            'test:/video',
            shaka.net.NetworkingEngine.RequestType.MANIFEST,
            {type});
      });

      it('request playlist delta updates to skip segments', async () => {
        const mediaWithDeltaUpdates = [
          '#EXTM3U\n',
          '#EXT-X-PLAYLIST-TYPE:LIVE\n',
          '#EXT-X-TARGETDURATION:5\n',
          '#EXT-X-MEDIA-SEQUENCE:0\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,CAN-SKIP-UNTIL=60.0,\n',
          '#EXTINF:2,\n',
          'main0.mp4\n',
          '#EXTINF:2,\n',
          'main1.mp4\n',
        ].join('');

        const mediaWithSkippedSegments1 = [
          '#EXTM3U\n',
          '#EXT-X-TARGETDURATION:5\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXT-X-MEDIA-SEQUENCE:1\n',
          '#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,CAN-SKIP-UNTIL=60.0,\n',
          '#EXT-X-SKIP:SKIPPED-SEGMENTS=1\n',
          '#EXTINF:2,\n',
          'main1.mp4\n',
          '#EXTINF:2,\n',
          'main2.mp4\n',
        ].join('');

        const mediaWithSkippedSegments2 = [
          '#EXTM3U\n',
          '#EXT-X-TARGETDURATION:5\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXT-X-MEDIA-SEQUENCE:2\n',
          '#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,CAN-SKIP-UNTIL=60.0,\n',
          '#EXT-X-SKIP:SKIPPED-SEGMENTS=1\n',
          '#EXTINF:2,\n',
          'main2.mp4\n',
          '#EXTINF:2,\n',
          'main3.mp4\n',
        ].join('');

        fakeNetEngine.setResponseText(
            'test:/video?_HLS_msn=2&_HLS_skip=YES', mediaWithSkippedSegments1);

        fakeNetEngine.setResponseText(
            'test:/video?_HLS_msn=4&_HLS_skip=YES', mediaWithSkippedSegments2);

        playerInterface.isLowLatencyMode = () => true;

        await testInitialManifest(master, mediaWithDeltaUpdates);

        fakeNetEngine.request.calls.reset();

        await delayForUpdatePeriod();
        fakeNetEngine.expectRequest(
            'test:/video?_HLS_msn=2&_HLS_skip=YES',
            shaka.net.NetworkingEngine.RequestType.MANIFEST,
            {type:
              shaka.net.NetworkingEngine.AdvancedRequestType.MEDIA_PLAYLIST});

        await delayForUpdatePeriod();
        fakeNetEngine.expectRequest(
            'test:/video?_HLS_msn=4&_HLS_skip=YES',
            shaka.net.NetworkingEngine.RequestType.MANIFEST,
            {type:
              shaka.net.NetworkingEngine.AdvancedRequestType.MEDIA_PLAYLIST});
      });

      // eslint-disable-next-line @stylistic/max-len
      it('request playlist delta updates to skip segments and EXT-X-DATERANGE', async () => {
        const mediaWithDeltaUpdates = [
          '#EXTM3U\n',
          '#EXT-X-PLAYLIST-TYPE:LIVE\n',
          '#EXT-X-TARGETDURATION:5\n',
          '#EXT-X-MEDIA-SEQUENCE:0\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,CAN-SKIP-UNTIL=60.0,',
          'CAN-SKIP-DATERANGES=YES\n',
          '#EXTINF:2,\n',
          'main0.mp4\n',
          '#EXTINF:2,\n',
          'main1.mp4\n',
        ].join('');

        const mediaWithSkippedSegments1 = [
          '#EXTM3U\n',
          '#EXT-X-TARGETDURATION:5\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXT-X-MEDIA-SEQUENCE:1\n',
          '#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,CAN-SKIP-UNTIL=60.0,',
          'CAN-SKIP-DATERANGES=YES\n',
          '#EXT-X-SKIP:SKIPPED-SEGMENTS=1\n',
          '#EXTINF:2,\n',
          'main1.mp4\n',
          '#EXTINF:2,\n',
          'main2.mp4\n',
        ].join('');

        const mediaWithSkippedSegments2 = [
          '#EXTM3U\n',
          '#EXT-X-TARGETDURATION:5\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXT-X-MEDIA-SEQUENCE:2\n',
          '#EXT-X-SERVER-CONTROL:CAN-BLOCK-RELOAD=YES,CAN-SKIP-UNTIL=60.0,',
          'CAN-SKIP-DATERANGES=YES\n',
          '#EXT-X-SKIP:SKIPPED-SEGMENTS=1\n',
          '#EXTINF:2,\n',
          'main2.mp4\n',
          '#EXTINF:2,\n',
          'main3.mp4\n',
        ].join('');

        fakeNetEngine.setResponseText(
            'test:/video?_HLS_msn=2&_HLS_skip=v2', mediaWithSkippedSegments1);

        fakeNetEngine.setResponseText(
            'test:/video?_HLS_msn=4&_HLS_skip=v2', mediaWithSkippedSegments2);

        playerInterface.isLowLatencyMode = () => true;

        await testInitialManifest(master, mediaWithDeltaUpdates);

        fakeNetEngine.request.calls.reset();

        await delayForUpdatePeriod();
        fakeNetEngine.expectRequest(
            'test:/video?_HLS_msn=2&_HLS_skip=v2',
            shaka.net.NetworkingEngine.RequestType.MANIFEST,
            {type:
              shaka.net.NetworkingEngine.AdvancedRequestType.MEDIA_PLAYLIST});

        await delayForUpdatePeriod();
        fakeNetEngine.expectRequest(
            'test:/video?_HLS_msn=4&_HLS_skip=v2',
            shaka.net.NetworkingEngine.RequestType.MANIFEST,
            {type:
              shaka.net.NetworkingEngine.AdvancedRequestType.MEDIA_PLAYLIST});
      });

      it('skips older segments', async () => {
        const mediaWithSkippedSegments = [
          '#EXTM3U\n',
          '#EXT-X-TARGETDURATION:5\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXT-X-MEDIA-SEQUENCE:0\n',
          '#EXT-X-SKIP:SKIPPED-SEGMENTS=1\n',
          '#EXTINF:2,\n',
          'main2.mp4\n',
          '#EXTINF:2,\n',
          'main3.mp4\n',
        ].join('');

        playerInterface.isLowLatencyMode = () => true;
        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null);
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null);
        const ref3 = makeReference(
            'test:/main3.mp4', 4, 6, /* syncTime= */ null);

        const manifest = await testInitialManifest(
            master, mediaWithAdditionalSegment, [ref1, ref2]);

        // With 'SKIPPED-SEGMENTS', ref1 is skipped from the playlist,
        // and ref1 should be in the SegmentReferences list.
        // ref3 should be appended to the SegmentReferences list.
        await testUpdate(
            manifest, mediaWithSkippedSegments, [ref1, ref2, ref3]);
      });

      it('skips older segments with discontinuity', async () => {
        const mediaWithDiscontinuity2 = [
          '#EXTM3U\n',
          '#EXT-X-PLAYLIST-TYPE:LIVE\n',
          '#EXT-X-TARGETDURATION:5\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXT-X-DISCONTINUITY-SEQUENCE:30\n',
          '#EXTINF:2,\n',
          'main.mp4\n',
          '#EXT-X-DISCONTINUITY\n',
          '#EXTINF:2,\n',
          'main2.mp4\n',
          '#EXTINF:2,\n',
          'main3.mp4\n',
        ].join('');

        const mediaWithSkippedSegments2 = [
          '#EXTM3U\n',
          '#EXT-X-TARGETDURATION:5\n',
          '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
          '#EXT-X-MEDIA-SEQUENCE:0\n',
          '#EXT-X-DISCONTINUITY-SEQUENCE:30\n',
          '#EXT-X-SKIP:SKIPPED-SEGMENTS=2\n',
          '#EXTINF:2,\n',
          'main3.mp4\n',
          '#EXTINF:2,\n',
          'main4.mp4\n',
        ].join('');

        playerInterface.isLowLatencyMode = () => true;

        const ref1 = makeReference(
            'test:/main.mp4', 0, 2, /* syncTime= */ null,
            /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null,
            /* timestampOffset= */ 0);

        // Expect the timestamp offset to be set for the segment after the
        // EXT-X-DISCONTINUITY tag.
        const ref2 = makeReference(
            'test:/main2.mp4', 2, 4, /* syncTime= */ null,
            /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null,
            /* timestampOffset= */ 0);

        // Expect the timestamp offset to be set for the segment, with the
        // EXT-X-DISCONTINUITY tag skipped in the playlist.
        const ref3 = makeReference(
            'test:/main3.mp4', 4, 6, /* syncTime= */ null,
            /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null,
            /* timestampOffset= */ 0);

        const ref4 = makeReference(
            'test:/main4.mp4', 6, 8, /* syncTime= */ null,
            /* baseUri= */ '', /* startByte= */ 0, /* endByte= */ null,
            /* timestampOffset= */ 0);

        const manifest = await testInitialManifest(
            master, mediaWithDiscontinuity2, [ref1, ref2, ref3]);

        // With 'SKIPPED-SEGMENTS', ref1, ref2 are skipped from the playlist,
        // and ref1,ref2 should be in the SegmentReferences list.
        // ref3,ref4 should be appended to the SegmentReferences list.
        await testUpdate(
            manifest, mediaWithSkippedSegments2, [ref1, ref2, ref3, ref4]);
      });

      it('updates encryption keys', async () => {
        const initialKey = 'abc123';
        const media = [
          '#EXTM3U\n',
          '#EXT-X-TARGETDURATION:6\n',
          '#EXT-X-PLAYLIST-TYPE:EVENT\n',
          '#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,',
          'KEYID=0X' + initialKey + ',',
          'KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed",',
          'URI="data:text/plain;base64,',
          'dGhpcyBpbml0IGRhdGEgY29udGFpbnMgaGlkZGVuIHNlY3JldHMhISE', '",\n',
          '#EXT-X-MAP:URI="init.mp4"\n',
          '#EXTINF:5,\n',
          '#EXT-X-BYTERANGE:121090@616\n',
          'main.mp4',
        ].join('');

        const updatedKey = 'xyz345';
        const updatedMedia = [
          '#EXTM3U\n',
          '#EXT-X-TARGETDURATION:6\n',
          '#EXT-X-PLAYLIST-TYPE:EVENT\n',
          '#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,',
          'KEYID=0X' + updatedKey + ',',
          'KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed",',
          'URI="data:text/plain;base64,',
          'dGhpcyBpbml0IGRhdGEgY29udGFpbnMgaGlkZGVuIHNlY3JldHMhISE', '",\n',
          '#EXT-X-MAP:URI="init.mp4"\n',
          '#EXTINF:5,\n',
          '#EXT-X-BYTERANGE:121090@616\n',
          'main.mp4',
        ].join('');

        const manifest = await testInitialManifest(master, media, null);
        await testUpdate(manifest, updatedMedia, null);
        const keys = Array.from(manifest.variants[0].video.keyIds);
        expect(keys[0]).toBe(updatedKey);
      });

      describe('with Widevine init data and no KEYID', () => {
        /**
         * @param {string} pssh
         * @return {string}
         */
        function makeMedia(pssh) {
          return [
            '#EXTM3U\n',
            '#EXT-X-TARGETDURATION:6\n',
            '#EXT-X-PLAYLIST-TYPE:EVENT\n',
            '#EXT-X-KEY:METHOD=SAMPLE-AES-CTR,',
            'KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed",',
            'URI="data:text/plain;base64,', pssh, '",\n',
            '#EXT-X-MAP:URI="init.mp4"\n',
            '#EXTINF:5,\n',
            '#EXT-X-BYTERANGE:121090@616\n',
            'main.mp4',
          ].join('');
        }

        // 'init data one' and 'init data two'
        const initialPssh = 'aW5pdCBkYXRhIG9uZQ';
        const rotatedPssh = 'aW5pdCBkYXRhIHR3bw';

        /**
         * @param {?shaka.extern.Stream} stream
         * @return {!Array<string>}
         */
        function getInitData(stream) {
          goog.asserts.assert(stream, 'Stream should exist');
          return stream.drmInfos[0].initData.map(
              (initData) => shaka.util.StringUtils.fromUTF8(initData.initData));
        }

        it('reports rotated init data', async () => {
          const newDrmInfo = jasmine.createSpy('newDrmInfo');
          playerInterface.newDrmInfo = shaka.test.Util.spyFunc(newDrmInfo);

          const manifest =
              await testInitialManifest(master, makeMedia(initialPssh), null);
          const video = manifest.variants[0].video;
          expect(getInitData(video)).toEqual(['init data one']);
          newDrmInfo.calls.reset();

          await testUpdate(manifest, makeMedia(rotatedPssh), null);
          expect(newDrmInfo).toHaveBeenCalledWith(video);
          expect(getInitData(video)).toEqual(['init data two']);
        });

        it('does not report unchanged init data', async () => {
          const newDrmInfo = jasmine.createSpy('newDrmInfo');
          playerInterface.newDrmInfo = shaka.test.Util.spyFunc(newDrmInfo);

          const manifest =
              await testInitialManifest(master, makeMedia(initialPssh), null);
          newDrmInfo.calls.reset();

          await testUpdate(manifest, makeMedia(initialPssh), null);
          expect(newDrmInfo).not.toHaveBeenCalled();
        });
      });
    });  // describe('update')

    describe('createSegmentIndex', () => {
      it('handles multiple concurrent calls', async () => {
        const secondVariant = [
          '#EXT-X-STREAM-INF:BANDWIDTH=300,CODECS="avc1",',
          'RESOLUTION=1200x940,FRAME-RATE=60\n',
          'video2',
        ].join('');
        const masterWithTwoVariants = master + secondVariant;
        configureNetEngineForInitialManifest(masterWithTwoVariants,
            mediaWithAdditionalSegment, mediaWithAdditionalSegment2);

        const manifest = await parser.start('test:/master', playerInterface);

        // No segment index yet.
        expect(manifest.variants[0].video.segmentIndex).toBe(null);

        // Make two calls to create the segment index.
        const created1 = manifest.variants[0].video.createSegmentIndex();
        const created2 = manifest.variants[0].video.createSegmentIndex();

        // Still no segment index yet.
        expect(manifest.variants[0].video.segmentIndex).toBe(null);

        // Without caring what order these Promises complete in, we should be
        // able to see that neither resolves without a full segment index being
        // ready.
        created1.then(() => {
          expect(manifest.variants[0].video.segmentIndex).not.toBe(null);
        });
        created2.then(() => {
          expect(manifest.variants[0].video.segmentIndex).not.toBe(null);
        });

        // Now wait for both Promises to resolve.
        await Promise.all([created1, created2]);
      });

      it('handles switching during createSegmentIndex', async () => {
        const secondVariant = [
          '#EXT-X-STREAM-INF:BANDWIDTH=300,CODECS="avc1",',
          'RESOLUTION=1200x940,FRAME-RATE=60\n',
          'video2',
        ].join('');
        const masterWithTwoVariants = master + secondVariant;
        configureNetEngineForInitialManifest(masterWithTwoVariants,
            mediaWithAdditionalSegment, mediaWithAdditionalSegment2);

        const manifest = await parser.start('test:/master', playerInterface);

        // No segment index yet.
        expect(manifest.variants[0].video.segmentIndex).toBe(null);

        // Make a call to create the segment index.
        const created1 = manifest.variants[0].video.createSegmentIndex();

        // Still no segment index yet.
        expect(manifest.variants[0].video.segmentIndex).toBe(null);

        // Mid-create, switch.
        await manifest.variants[0].video.closeSegmentIndex();
        const created2 = manifest.variants[1].video.createSegmentIndex();

        // Finish the original creation call.
        await created1;

        // The first segment index should never have been created, because the
        // close call should have cancelled the work in progress.
        expect(manifest.variants[0].video.segmentIndex).toBe(null);

        // Finish the second creation call.
        await created2;

        // The second segment index is complete, because the create call was
        // never interrupted.
        expect(manifest.variants[1].video.segmentIndex).not.toBe(null);
      });
    });  // describe('createSegmentIndex')
  });  // describe('playlist type LIVE')

  it('Live updates: adds new chapter when new segments arrive', async () => {
    async function loadAllStreamsFor(manifest) {
      const promises = [];
      for (const stream of [
        ...(manifest.videoStreams || []),
        ...(manifest.audioStreams || []),
        ...(manifest.textStreams || []),
        ...(manifest.chapterStreams || []),
      ]) {
        if (!stream.segmentIndex) {
          promises.push(stream.createSegmentIndex());
        }
      }
      await Promise.all(promises);
    }

    const master = [
      '#EXTM3U\n',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub1",LANGUAGE="eng",URI="text"\n',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud1",LANGUAGE="eng",CHANNELS="2",',
      'URI="audio"\n',
      '#EXT-X-STREAM-INF:BANDWIDTH=200,CODECS="avc1,mp4a",',
      'AUDIO="aud1",SUBTITLES="sub1"\n',
      'video\n',
      '#EXT-X-SESSION-DATA:DATA-ID="com.apple.hls.chapters",',
      'URI="chapters.json"\n',
    ].join('');

    const videoLive1 = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXTINF:5,\n',
      'main1.mp4\n',
    ].join('');

    const videoLive2 = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXTINF:5,\n',
      'main1.mp4\n',
      '#EXTINF:5,\n',
      'main2.mp4\n',
    ].join('');

    const audioLive = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXTINF:5,\n',
      'audio1.mp4\n',
    ].join('');

    const textLive = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXTINF:5,\n',
      'main.vtt\n',
    ].join('');

    const chaptersJson1 = JSON.stringify([
      {
        'chapter': 1,
        'start-time': 0,
        'duration': 5,
        'titles': [
          {
            language: 'en',
            title: 'Intro',
          },
        ],
      },
    ]);

    const chaptersJson2 = JSON.stringify([
      {
        'chapter': 1,
        'start-time': 0,
        'duration': 5,
        'titles': [
          {
            language: 'en',
            title: 'Intro',
          },
        ],
      },
      {
        'chapter': 2,
        'start-time': 5,
        'duration': 5,
        'titles': [
          {
            language: 'en',
            title: 'Live Part 1',
          },
        ],
      },
    ]);

    /** @type {!jasmine.Spy} */
    const onEvent = jasmine.createSpy('onEvent');
    playerInterface.onEvent = shaka.test.Util.spyFunc(onEvent);

    fakeNetEngine
        .setResponseText('test:/master', master)
        .setResponseText('test:/video', videoLive1)
        .setResponseText('test:/audio', audioLive)
        .setResponseText('test:/text', textLive)
        .setResponseText('test:/chapters.json', chaptersJson1)
        .setResponseValue('test:/main1.mp4', segmentData)
        .setResponseValue('test:/main2.mp4', segmentData);

    const actual = await parser.start('test:/master', playerInterface);

    await loadAllStreamsFor(actual);
    expect(actual.chapterStreams.length).toBe(1);
    const chapters = actual.chapterStreams[0];
    expect(chapters).toBeDefined();

    await chapters.createSegmentIndex();
    const segmentIndex = chapters.segmentIndex;
    expect(segmentIndex.getNumReferences()).toBe(1);
    expect(segmentIndex.get(0).getMetadata().title).toBe('Intro');

    fakeNetEngine.setResponseText('test:/video', videoLive2);
    fakeNetEngine.setResponseText('test:/chapters.json', chaptersJson2);

    await parser.update();

    expect(segmentIndex.getNumReferences()).toBe(2);
    expect(segmentIndex.get(0).getMetadata().title).toBe('Intro');
    expect(segmentIndex.get(1).getMetadata().title).toBe('Live Part 1');
  });

  it('Live updates: adds new chapter streams', async () => {
    async function loadAllStreamsFor(manifest) {
      const promises = [];
      for (const stream of [
        ...(manifest.videoStreams || []),
        ...(manifest.audioStreams || []),
        ...(manifest.textStreams || []),
        ...(manifest.chapterStreams || []),
      ]) {
        if (!stream.segmentIndex) {
          promises.push(stream.createSegmentIndex());
        }
      }
      await Promise.all(promises);
    }

    const master = [
      '#EXTM3U\n',
      '#EXT-X-MEDIA:TYPE=SUBTITLES,GROUP-ID="sub1",LANGUAGE="eng",URI="text"\n',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud1",LANGUAGE="eng",CHANNELS="2",',
      'URI="audio"\n',
      '#EXT-X-STREAM-INF:BANDWIDTH=200,CODECS="avc1,mp4a",',
      'AUDIO="aud1",SUBTITLES="sub1"\n',
      'video\n',
      '#EXT-X-SESSION-DATA:DATA-ID="com.apple.hls.chapters",',
      'URI="chapters.json"\n',
    ].join('');

    const videoLive1 = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXTINF:5,\n',
      'main1.mp4\n',
    ].join('');

    const videoLive2 = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXTINF:5,\n',
      'main1.mp4\n',
      '#EXTINF:5,\n',
      'main2.mp4\n',
    ].join('');

    const audioLive = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXTINF:5,\n',
      'audio1.mp4\n',
    ].join('');

    const textLive = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXTINF:5,\n',
      'main.vtt\n',
    ].join('');

    const chaptersJson1 = JSON.stringify([]);

    const chaptersJson2 = JSON.stringify([
      {
        'chapter': 1,
        'start-time': 0,
        'duration': 5,
        'titles': [
          {
            language: 'en',
            title: 'Intro',
          },
        ],
      },
    ]);

    /** @type {!jasmine.Spy} */
    const onEvent = jasmine.createSpy('onEvent');
    playerInterface.onEvent = shaka.test.Util.spyFunc(onEvent);

    fakeNetEngine
        .setResponseText('test:/master', master)
        .setResponseText('test:/video', videoLive1)
        .setResponseText('test:/audio', audioLive)
        .setResponseText('test:/text', textLive)
        .setResponseText('test:/chapters.json', chaptersJson1)
        .setResponseValue('test:/main1.mp4', segmentData)
        .setResponseValue('test:/main2.mp4', segmentData);

    const actual = await parser.start('test:/master', playerInterface);

    await loadAllStreamsFor(actual);
    expect(actual.chapterStreams.length).toBe(0);

    fakeNetEngine.setResponseText('test:/video', videoLive2);
    fakeNetEngine.setResponseText('test:/chapters.json', chaptersJson2);

    await parser.update();

    await loadAllStreamsFor(actual);
    expect(actual.chapterStreams.length).toBe(1);
    const chapters = actual.chapterStreams[0];
    expect(chapters).toBeDefined();

    await chapters.createSegmentIndex();
    const segmentIndex = chapters.segmentIndex;
    expect(segmentIndex.getNumReferences()).toBe(1);
    expect(segmentIndex.get(0).getMetadata().title).toBe('Intro');
  });

  describe('key preload hints', () => {
    const KEY = shaka.net.NetworkingEngine.RequestType.KEY;

    // The playlists end at 2000-01-01T00:00:10Z.
    const mediaWithKeyHint = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4"\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00Z\n',
      '#EXTINF:5,\n',
      'main0.mp4\n',
      '#EXTINF:5,\n',
      'main.mp4\n',
      '#EXT-X-PRELOAD-HINT:TYPE=KEY,METHOD=AES-128,URI="next.key",',
      'DATE-OF-FIRST-USE="2000-01-01T00:00:18Z"\n',
    ].join('');

    const mediaWithKeyHintWithoutDate = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4"\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00Z\n',
      '#EXTINF:5,\n',
      'main0.mp4\n',
      '#EXTINF:5,\n',
      'main.mp4\n',
      '#EXT-X-PRELOAD-HINT:TYPE=KEY,METHOD=AES-128,URI="next.key"\n',
    ].join('');

    const mediaWithTwoKeyHints = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4"\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00Z\n',
      '#EXTINF:5,\n',
      'main0.mp4\n',
      '#EXTINF:5,\n',
      'main.mp4\n',
      '#EXT-X-PRELOAD-HINT:TYPE=KEY,METHOD=AES-128,URI="next.key",',
      'DATE-OF-FIRST-USE="2000-01-01T00:00:18Z"\n',
      '#EXT-X-PRELOAD-HINT:TYPE=KEY,METHOD=AES-128,URI="other.key"\n',
    ].join('');

    const mediaWithDrmKeyHint = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4"\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00Z\n',
      '#EXTINF:5,\n',
      'main0.mp4\n',
      '#EXTINF:5,\n',
      'main.mp4\n',
      '#EXT-X-PRELOAD-HINT:TYPE=KEY,METHOD=SAMPLE-AES-CTR,',
      'KEYFORMAT="urn:uuid:edef8ba9-79d6-4ace-a3c8-27dcd51d21ed",',
      'URI="data:text/plain;base64,AAAA"\n',
    ].join('');

    const mediaWithoutKeyHint = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4"\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00Z\n',
      '#EXTINF:5,\n',
      'main0.mp4\n',
      '#EXTINF:5,\n',
      'main.mp4\n',
      '#EXTINF:5,\n',
      'main2.mp4\n',
    ].join('');

    const mediaWithKeyAndKeyHint = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MAP:URI="init.mp4"\n',
      '#EXT-X-MEDIA-SEQUENCE:0\n',
      '#EXT-X-PROGRAM-DATE-TIME:2000-01-01T00:00:00Z\n',
      '#EXTINF:5,\n',
      'main0.mp4\n',
      '#EXT-X-KEY:METHOD=AES-128,URI="next.key"\n',
      '#EXTINF:5,\n',
      'main.mp4\n',
      '#EXT-X-PRELOAD-HINT:TYPE=KEY,METHOD=AES-128,URI="next.key",',
      'DATE-OF-FIRST-USE="2000-01-01T00:00:18Z"\n',
    ].join('');

    /** @type {!jasmine.Spy} */
    let delaySpy;

    /** @suppress {accessControls} */
    function spyOnKeyPreloadDelay() {
      delaySpy = spyOn(parser, 'getKeyPreloadDelay_').and.callThrough();
    }

    beforeEach(() => {
      spyOnKeyPreloadDelay();
      fakeNetEngine.setResponseValue('test:/next.key', new Uint8Array(16));
    });

    /**
     * @return {number}
     * @suppress {accessControls}
     */
    function numKeyPreloads() {
      return parser.keyPreloads_.size;
    }

    /** @suppress {accessControls} */
    async function preloadKeysNow() {
      for (const {timer} of parser.keyPreloads_.values()) {
        timer.tickNow();
      }
      await shaka.test.Util.shortDelay();
    }

    it('preloads at a random point before the first use', async () => {
      spyOn(Math, 'random').and.returnValue(0.25);
      await testInitialManifest(master, mediaWithKeyHint);

      // 8 seconds between the end of the playlist and the first use.
      expect(delaySpy.calls.mostRecent().returnValue).toBe(2);
      fakeNetEngine.expectNoRequest('test:/next.key', KEY);

      await preloadKeysNow();
      fakeNetEngine.expectRequest('test:/next.key', KEY);
      expect(numKeyPreloads()).toBe(0);
    });

    it('preloads within a target duration without DATE-OF-FIRST-USE',
        async () => {
          spyOn(Math, 'random').and.returnValue(0.3);
          await testInitialManifest(master, mediaWithKeyHintWithoutDate);

          expect(delaySpy.calls.mostRecent().returnValue).toBe(1.5);
          await preloadKeysNow();
          fakeNetEngine.expectRequest('test:/next.key', KEY);
        });

    it('ignores all but the first hint of each KEYFORMAT', async () => {
      await testInitialManifest(master, mediaWithTwoKeyHints);

      expect(numKeyPreloads()).toBe(1);
      await preloadKeysNow();
      fakeNetEngine.expectRequest('test:/next.key', KEY);
      fakeNetEngine.expectNoRequest('test:/other.key', KEY);
    });

    it('ignores hints of keys that are not AES', async () => {
      await testInitialManifest(master, mediaWithDrmKeyHint);

      expect(numKeyPreloads()).toBe(0);
    });

    it('cancels the preload of a hint that disappears', async () => {
      spyOn(Math, 'random').and.returnValue(0.99);
      const manifest = await testInitialManifest(master, mediaWithKeyHint);
      expect(numKeyPreloads()).toBe(1);

      await testUpdate(manifest, mediaWithoutKeyHint);
      expect(numKeyPreloads()).toBe(0);
      fakeNetEngine.expectNoRequest('test:/next.key', KEY);
    });

    it('requests the key again after a failed preload', async () => {
      let keyRequests = 0;
      fakeNetEngine.setResponse('test:/next.key', () => {
        keyRequests++;
        if (keyRequests == 1) {
          return Promise.reject(new shaka.util.Error(
              shaka.util.Error.Severity.RECOVERABLE,
              shaka.util.Error.Category.NETWORK,
              shaka.util.Error.Code.BAD_HTTP_STATUS));
        }
        return Promise.resolve(new Uint8Array(16));
      });
      const manifest =
          await testInitialManifest(master, mediaWithKeyAndKeyHint);

      await preloadKeysNow();
      expect(keyRequests).toBe(1);

      const segmentIndex = manifest.variants[0].video.segmentIndex;
      goog.asserts.assert(segmentIndex, 'Null segmentIndex!');
      const aesKey = Array.from(segmentIndex).pop().aesKey;
      goog.asserts.assert(aesKey && aesKey.fetchKey, 'Missing AES key!');
      await aesKey.fetchKey();
      expect(keyRequests).toBe(2);
      expect(aesKey.cryptoKey).toBeDefined();
    });
  });

  /**
   * @param {string | Array<string>} uri A relative URI to http://example.com
   * @param {number} start
   * @param {number} end
   * @param {?number} syncTime
   * @param {string=} baseUri
   * @param {number=} startByte
   * @param {?number=} endByte
   * @param {number=} timestampOffset
   * @param {!Array<!shaka.media.SegmentReference>=} partialReferences
   * @param {?string=} tilesLayout
   * @return {!shaka.media.SegmentReference}
   */
  function makeReference(uri, start, end, syncTime, baseUri, startByte, endByte,
      timestampOffset, partialReferences, tilesLayout) {
    return ManifestParser.makeReference(uri, start, end, baseUri, startByte,
        endByte, timestampOffset, partialReferences, tilesLayout, syncTime);
  }

  it('calls mergeAndEvict on update when segment has partials', async () => {
    // Regression test for #9998. When a segment has partial segments, it gets
    // rebuilt on every live update, but without the fix the rebuilt reference
    // was discarded from mergeAndEvict because its position was already in
    // mediaSequenceToStartTime. This caused LL-HLS streams to stall.

    const mediaWithPartials = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MEDIA-SEQUENCE:100\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXTINF:2,\n',
      'main.mp4\n',
      '#EXTINF:2,\n',
      'main2.mp4\n',
      '#EXT-X-PART:DURATION=1.0,URI="partial.mp4"\n',
      '#EXT-X-PART:DURATION=1.0,URI="partial2.mp4"\n',
      '#EXTINF:2,\n',
      'main3.mp4\n',
    ].join('');

    const mediaWithMorePartials = [
      '#EXTM3U\n',
      '#EXT-X-TARGETDURATION:5\n',
      '#EXT-X-MEDIA-SEQUENCE:100\n',
      '#EXT-X-MAP:URI="init.mp4",BYTERANGE="616@0"\n',
      '#EXTINF:2,\n',
      'main.mp4\n',
      '#EXTINF:2,\n',
      'main2.mp4\n',
      '#EXT-X-PART:DURATION=1.0,URI="partial.mp4"\n',
      '#EXT-X-PART:DURATION=1.0,URI="partial2.mp4"\n',
      '#EXT-X-PART:DURATION=1.0,URI="partial3.mp4"\n',
      '#EXT-X-PART:DURATION=1.0,URI="partial4.mp4"\n',
      '#EXTINF:2,\n',
      'main3.mp4\n',
    ].join('');

    const manifest = await testInitialManifest(
        master, mediaWithPartials);

    const video = manifest.variants[0].video;
    goog.asserts.assert(video.segmentIndex, 'Segment index should exist!');

    spyOn(video.segmentIndex, 'mergeAndEvict').and.callThrough();

    await testUpdate(manifest, mediaWithMorePartials);

    expect(video.segmentIndex.mergeAndEvict).toHaveBeenCalled();
  });

  describe('ads with another duration than their ad break', () => {
    // 2026-01-01T00:00:00Z
    const pdt0 = 1767225600;
    const adBreakDuration = 10;
    const contentSegments = 3;
    // The duration of the ad minus the one of the ad break.
    const allDifferences = [-2, -1, -0.98, -0.5, -0.02, 0.02, 0.5, 1, 2];

    const masterWithAudio = [
      '#EXTM3U\n',
      '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",LANGUAGE="en",NAME="en",',
      'DEFAULT=YES,URI="audio"\n',
      '#EXT-X-STREAM-INF:BANDWIDTH=200,CODECS="avc1.42c00d,mp4a.40.2",',
      'RESOLUTION=640x360,AUDIO="aud"\n',
      'video\n',
      '#EXT-X-STREAM-INF:BANDWIDTH=400,CODECS="avc1.42c00d,mp4a.40.2",',
      'RESOLUTION=1280x720,AUDIO="aud"\n',
      'video2\n',
    ].join('');

    /** @type {!Array<HlsTestSegment>} */
    let videoSegments;
    /** @type {!Array<HlsTestSegment>} */
    let audioSegments;

    /**
     * Content and ads by turns.  Like in the output of most ad stitchers, only
     * the content has PROGRAM-DATE-TIME, and it skips the whole ad break.
     *
     * @param {boolean} isAudio
     * @param {!Array<number>} differences One for each ad.
     * @return {!Array<HlsTestSegment>}
     */
    function makeSegments(isAudio, differences) {
      // Audio can only be cut between frames.
      const cut = (time) => {
        return isAudio ? Math.ceil(time * 48000 / 1024) * 1024 / 48000 : time;
      };
      const segments = [];
      const add = (duration, date) => {
        for (let time = 0; time < duration; time += 2) {
          const end = Math.min(time + 2, duration);
          segments.push({
            discontinuity: time == 0 && segments.length > 0,
            duration: cut(end) - cut(time),
            date: date == null ? null : date + time,
          });
        }
      };
      let date = pdt0;
      for (const difference of [...differences, null]) {
        add(contentSegments * 2, date);
        date += contentSegments * 2 + adBreakDuration;
        if (difference != null) {
          add(adBreakDuration + difference, null);
        }
      }
      return segments;
    }

    /**
     * @param {!Array<HlsTestSegment>} segments
     * @param {number} first
     * @param {number} last
     * @param {!Array<string>=} extraTags
     * @return {string}
     */
    function makeMedia(segments, first, last, extraTags = []) {
      const discontinuitySequence =
          segments.slice(0, first).filter((s) => s.discontinuity).length;
      const lines = [
        '#EXTM3U',
        '#EXT-X-TARGETDURATION:3',
        '#EXT-X-MAP:URI="init.mp4"',
        `#EXT-X-MEDIA-SEQUENCE:${first}`,
        `#EXT-X-DISCONTINUITY-SEQUENCE:${discontinuitySequence}`,
        ...extraTags,
      ];
      for (let i = first; i <= last; i++) {
        const {discontinuity, duration, date} = segments[i];
        if (discontinuity) {
          lines.push('#EXT-X-DISCONTINUITY');
        }
        if (date != null) {
          lines.push('#EXT-X-PROGRAM-DATE-TIME:' +
              new Date(date * 1000).toISOString());
        }
        lines.push(`#EXTINF:${duration.toFixed(5)},`, `seg${i}.mp4`);
      }
      return lines.join('\n') + '\n';
    }

    /**
     * @param {!Array<number>} differences
     */
    function setDifferences(differences) {
      videoSegments = makeSegments(/* isAudio= */ false, differences);
      audioSegments = makeSegments(/* isAudio= */ true, differences);
      expect(audioSegments.length).toBe(videoSegments.length);
      fakeNetEngine
          .setResponseText('test:/master', masterWithAudio)
          .setResponseValue('test:/init.mp4', initSegmentData);
      for (let i = 0; i < videoSegments.length; i++) {
        fakeNetEngine.setResponseValue(`test:/seg${i}.mp4`, segmentData);
      }
    }

    /**
     * @param {number} first
     * @param {number} last
     * @param {!Array<string>=} extraTags
     */
    function setMedia(first, last, extraTags = []) {
      const video = makeMedia(videoSegments, first, last, extraTags);
      const audio = makeMedia(audioSegments, first, last, extraTags);
      fakeNetEngine
          .setResponseText('test:/video', video)
          .setResponseText('test:/video2', video)
          .setResponseText('test:/audio', audio);
    }

    /**
     * @param {?shaka.extern.Stream} stream
     * @return {!Map<number, !shaka.media.SegmentReference>} By the number of
     *   the segment.
     */
    function getReferences(stream) {
      const references = new Map();
      const segmentIndex =
        /** @type {!shaka.media.SegmentIndex} */ (stream.segmentIndex);
      for (const reference of segmentIndex) {
        if (reference) {
          const number = /seg(\d+)\.mp4/.exec(reference.getUris()[0])[1];
          references.set(Number(number), reference);
        }
      }
      return references;
    }

    /**
     * The largest gap or overlap between two segments.
     *
     * @param {?shaka.extern.Stream} stream
     * @return {number}
     */
    function getLargestGap(stream) {
      let largest = 0;
      let previous = null;
      for (const reference of getReferences(stream).values()) {
        if (previous) {
          largest = Math.max(
              largest, Math.abs(reference.startTime - previous.endTime));
        }
        previous = reference;
      }
      return largest;
    }

    /**
     * The largest difference between the start times of the same content
     * segments in two streams.
     *
     * @param {?shaka.extern.Stream} stream1
     * @param {?shaka.extern.Stream} stream2
     * @return {number}
     */
    function getLargestShift(stream1, stream2) {
      let largest = 0;
      const references1 = getReferences(stream1);
      const references2 = getReferences(stream2);
      for (const number of references1.keys()) {
        if (videoSegments[number].date != null && references2.has(number)) {
          largest = Math.max(largest, Math.abs(
              references1.get(number).startTime -
              references2.get(number).startTime));
        }
      }
      return largest;
    }

    // One audio frame at the end of the content and another one at the end of
    // the ad.
    const maxAudioGap = 2 * 1024 / 48000 + 0.001;

    for (const difference of allDifferences) {
      it(`don't leave a gap or an overlap (${difference} s)`, async () => {
        setDifferences([difference, difference, difference]);
        setMedia(0, videoSegments.length - 1, ['#EXT-X-PLAYLIST-TYPE:VOD']);
        const manifest = await parser.start('test:/master', playerInterface);
        const {video, audio} = manifest.variants[0];
        await video.createSegmentIndex();
        await audio.createSegmentIndex();

        expect(getLargestGap(video)).toBeLessThan(0.001);
        expect(getLargestGap(audio)).toBeLessThan(maxAudioGap);
        expect(getLargestShift(video, audio)).toBeLessThan(0.001);
      });
    }

    it('keep audio and video in sync if audio is loaded first', async () => {
      setDifferences(allDifferences);
      setMedia(0, videoSegments.length - 1, ['#EXT-X-PLAYLIST-TYPE:VOD']);
      const manifest = await parser.start('test:/master', playerInterface);
      const {video, audio} = manifest.variants[0];
      await audio.createSegmentIndex();
      await video.createSegmentIndex();

      expect(getLargestGap(audio)).toBeLessThan(maxAudioGap);
      expect(getLargestGap(video)).toBeLessThan(maxAudioGap);
      expect(getLargestShift(video, audio)).toBeLessThan(0.001);
    });

    it('stay continuous and in sync on live updates', async () => {
      setDifferences(allDifferences);
      const windowSize = 7;
      setMedia(0, windowSize - 1);
      const manifest = await parser.start('test:/master', playerInterface);
      const {video, audio} = manifest.variants[0];
      await Promise.all(
          [video.createSegmentIndex(), audio.createSegmentIndex()]);
      const timeline = manifest.presentationTimeline;

      const startTimes = new Map();
      for (let first = 1; first + windowSize <= videoSegments.length;
        first++) {
        setMedia(first, first + windowSize - 1);
        // eslint-disable-next-line no-await-in-loop
        await delayForUpdatePeriod();

        expect(getLargestGap(video)).toBeLessThan(maxAudioGap);
        expect(getLargestGap(audio)).toBeLessThan(maxAudioGap);
        expect(getLargestShift(video, audio)).toBeLessThan(0.001);
        const references = getReferences(video);
        expect(references.has(first + windowSize - 1)).toBe(true);
        for (const number of references.keys()) {
          const {startTime} = references.get(number);
          // The known segments don't move.
          if (startTimes.has(number)) {
            expect(startTime).toBe(startTimes.get(number));
          }
          startTimes.set(number, startTime);
          // The date of the content is still its real one.
          const date = videoSegments[number].date;
          if (date != null) {
            expect(timeline.getProgramDateTimeForTime(startTime))
                .toBeCloseTo(date, 3);
          }
        }
      }
    });

    it('stay in sync on a quality change after they left the window',
        async () => {
          setDifferences([-0.5, -1, -2, 1]);
          const windowSize = 4;
          for (let first = 0; first + windowSize <= videoSegments.length;
            first++) {
            setMedia(0, 6);
            parser.stop();
            parser = new shaka.hls.HlsParser();
            parser.configure(config);
            // eslint-disable-next-line no-await-in-loop
            const manifest = await parser.start(
                'test:/master', playerInterface);
            const {video, audio} = manifest.variants[0];
            const video2 = manifest.variants[1].video;
            // eslint-disable-next-line no-await-in-loop
            await Promise.all(
                [video.createSegmentIndex(), audio.createSegmentIndex()]);
            for (let i = 1; i <= first; i++) {
              setMedia(i, i + windowSize - 1);
              // eslint-disable-next-line no-await-in-loop
              await delayForUpdatePeriod();
            }
            setMedia(first, first + windowSize - 1);
            // The window may start in the middle of an ad, which has no date.
            // eslint-disable-next-line no-await-in-loop
            await video2.createSegmentIndex();

            const references = getReferences(video);
            const references2 = getReferences(video2);
            for (let i = first; i < first + windowSize; i++) {
              expect(references2.get(i).startTime)
                  .withContext(`segment ${i} of the window at ${first}`)
                  .toBeCloseTo(references.get(i).startTime, 1);
            }
            expect(getLargestShift(video, video2)).toBeLessThan(0.001);
          }
        });

    it('stay in sync after a disconnect', async () => {
      setDifferences([-0.5, -1, 0.5]);
      setMedia(0, 9);
      const manifest = await parser.start('test:/master', playerInterface);
      const {video, audio} = manifest.variants[0];
      await Promise.all(
          [video.createSegmentIndex(), audio.createSegmentIndex()]);

      // The ad at 11-15 was missed.
      setMedia(16, 24);
      await delayForUpdatePeriod();

      expect(getReferences(video).has(24)).toBe(true);
      expect(getLargestGap(video)).toBeLessThan(maxAudioGap);
      expect(getLargestGap(audio)).toBeLessThan(maxAudioGap);
      expect(getLargestShift(video, audio)).toBeLessThan(0.001);
    });

    it('are removed again if the discontinuities are not counted', async () => {
      // Some servers don't add EXT-X-DISCONTINUITY-SEQUENCE.
      setDifferences([-0.5, -0.5, -0.5, -0.5]);
      const windowSize = 7;
      const setUncountedMedia = (first) => {
        for (const [uri, segments] of [
          ['test:/video', videoSegments],
          ['test:/audio', audioSegments],
        ]) {
          fakeNetEngine.setResponseText(uri,
              makeMedia(segments, first, first + windowSize - 1)
                  .replace(/#EXT-X-DISCONTINUITY-SEQUENCE:\d+\n/, ''));
        }
      };
      setUncountedMedia(0);
      const manifest = await parser.start('test:/master', playerInterface);
      const {video, audio} = manifest.variants[0];
      await Promise.all(
          [video.createSegmentIndex(), audio.createSegmentIndex()]);
      for (let first = 1; first + windowSize <= videoSegments.length;
        first++) {
        setUncountedMedia(first);
        // eslint-disable-next-line no-await-in-loop
        await delayForUpdatePeriod();
        expect(getLargestGap(video)).toBeLessThan(maxAudioGap);
        expect(getLargestGap(audio)).toBeLessThan(maxAudioGap);
        expect(getLargestShift(video, audio)).toBeLessThan(0.001);
      }
    });

    it('keep the date ranges at the same content', async () => {
      const onTimelineRegionAdded = jasmine.createSpy('onTimelineRegionAdded');
      playerInterface.onTimelineRegionAdded =
          shaka.test.Util.spyFunc(onTimelineRegionAdded);
      setDifferences([-0.5, 0.5, -2, -1]);
      const isoDate = (date) => new Date(date * 1000).toISOString();
      const starts = [];
      const tags = ['#EXT-X-PLAYLIST-TYPE:VOD'];
      for (let i = 0; i < videoSegments.length; i++) {
        const {date} = videoSegments[i];
        if (date != null) {
          starts.push(i);
          // In the middle of each content segment, until its end.
          tags.push(`#EXT-X-DATERANGE:ID="${i}",` +
              `START-DATE="${isoDate(date + 1)}",` +
              `END-DATE="${isoDate(date + 1.5)}"`);
        }
      }
      setMedia(0, videoSegments.length - 1, tags);
      const manifest = await parser.start('test:/master', playerInterface);
      const {video, audio} = manifest.variants[0];
      await video.createSegmentIndex();
      await audio.createSegmentIndex();

      const regions = new Map(onTimelineRegionAdded.calls.allArgs()
          .map(([region]) => [Number(region.id), region]));
      const references = getReferences(video);
      expect(Array.from(regions.keys())).toEqual(starts);
      for (const [number, region] of regions) {
        const {startTime} = references.get(number);
        expect(region.startTime).toBeCloseTo(startTime + 1, 3);
        expect(region.endTime).toBeCloseTo(startTime + 1.5, 3);
      }
    });

    it('do not move a date range on live updates', async () => {
      const onTimelineRegionAdded = jasmine.createSpy('onTimelineRegionAdded');
      playerInterface.onTimelineRegionAdded =
          shaka.test.Util.spyFunc(onTimelineRegionAdded);
      setDifferences([-0.5, -1, 1]);
      // At the start of the second ad break.
      const date = new Date((pdt0 + 22) * 1000).toISOString();
      const tags = [`#EXT-X-DATERANGE:ID="1",START-DATE="${date}",DURATION=10`];
      const windowSize = 7;
      setMedia(0, windowSize - 1);
      const manifest = await parser.start('test:/master', playerInterface);
      const {video, audio} = manifest.variants[0];
      await Promise.all(
          [video.createSegmentIndex(), audio.createSegmentIndex()]);
      let adStartTime = NaN;
      for (let first = 1; first + windowSize <= videoSegments.length;
        first++) {
        setMedia(first, first + windowSize - 1,
            first + windowSize > 11 ? tags : []);
        // eslint-disable-next-line no-await-in-loop
        await delayForUpdatePeriod();
        const adReference = getReferences(video).get(11);
        if (adReference) {
          adStartTime = adReference.startTime;
        }
      }

      const startTimes = new Set(onTimelineRegionAdded.calls.allArgs()
          .map(([region]) => region.startTime));
      expect(startTimes.size).toBe(1);
      expect(Array.from(startTimes)[0]).toBeCloseTo(adStartTime, 1);
    });
  });
});  // describe('HlsParser live')
