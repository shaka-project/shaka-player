/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Test basic manifest parsing functionality.
describe('DashParser Manifest', () => {
  const ContentType = shaka.util.ManifestParserUtils.ContentType;
  const Dash = shaka.test.Dash;
  const mp4IndexSegmentUri = '/base/test/test/assets/index-segment.mp4';

  /** @type {!shaka.test.FakeNetworkingEngine} */
  let fakeNetEngine;
  /** @type {!shaka.dash.DashParser} */
  let parser;
  /** @type {!jasmine.Spy} */
  let onEventSpy;
  /** @type {!jasmine.Spy} */
  let addFontSpy;
  /** @type {shaka.extern.ManifestParser.PlayerInterface} */
  let playerInterface;
  /** @type {!ArrayBuffer} */
  let mp4Index;

  /** @type {string} */
  const thumbnailScheme = 'http://dashif.org/guidelines/thumbnail_tile';
  /**
   * CICP scheme. parameter must be one of the following: "ColourPrimaries",
   * "TransferCharacteristics", or "MatrixCoefficients".
   *
   * @param {string} parameter
   * @return {string}
   */
  const cicpScheme = (parameter) => `urn:mpeg:mpegB:cicp:${parameter}`;

  beforeAll(async () => {
    mp4Index = await shaka.test.Util.fetch(mp4IndexSegmentUri);
  });

  beforeEach(() => {
    const config = shaka.util.PlayerConfiguration.createDefault();
    fakeNetEngine = new shaka.test.FakeNetworkingEngine();
    parser = shaka.test.Dash.makeDashParser();
    onEventSpy = jasmine.createSpy('onEvent');
    addFontSpy = jasmine.createSpy('addFont');
    playerInterface = {
      networkingEngine: fakeNetEngine,
      modifyManifestRequest: (request, manifestInfo) => {},
      modifySegmentRequest: (request, segmentInfo) => {},
      filter: (manifest) => Promise.resolve(),
      makeTextStreamsForClosedCaptions: (manifest) => {},
      onTimelineRegionAdded: fail,  // Should not have any EventStream elements.
      onScte35Event: fail,
      onEvent: shaka.test.Util.spyFunc(onEventSpy),
      onError: fail,
      isLowLatencyMode: () => false,
      updateDuration: () => {},
      newDrmInfo: (stream) => {},
      onManifestUpdated: () => {},
      getBandwidthEstimate: () => 1e6,
      onMetadata: () => {},
      disableStream: (stream) => {},
      addFont: shaka.test.Util.spyFunc(addFontSpy),
      getStreamingRetryParameters: () => config.streaming.retryParameters,
      onSegmentReceived: (deltaTimeMs, numBytes) => {},
    };
  });

  afterEach(() => {
    // Dash parser stop is synchronous.
    parser.stop();
  });

  /**
   * Makes a series of tests for the given manifest type.
   *
   * @param {!Array<string>} startLines
   * @param {!Array<string>} endLines
   * @param {shaka.extern.Manifest} expected
   */
  function makeTestsForEach(startLines, endLines, expected) {
    /**
     * Makes manifest text for testing.
     *
     * @param {!Array<string>} lines
     * @return {string}
     */
    function makeTestManifest(lines) {
      return startLines.concat(lines, endLines).join('\n');
    }

    /**
     * Tests that the parser produces the correct results.
     *
     * @param {string} manifestText
     * @return {!Promise}
     */
    async function testDashParser(manifestText) {
      fakeNetEngine.setResponseText('https://foo', manifestText);
      const actual = await parser.start('https://foo', playerInterface);
      expect(actual).toEqual(expected);
    }

    it('with SegmentBase', async () => {
      const source = makeTestManifest([
        '    <SegmentBase indexRange="100-200" timescale="9000">',
        '      <Initialization sourceURL="init.mp4" range="201-300" />',
        '    </SegmentBase>',
      ]);
      await testDashParser(source);
    });

    it('with SegmentList', async () => {
      const source = makeTestManifest([
        '    <SegmentList startNumber="1" duration="10">',
        '      <Initialization sourceURL="init.mp4" range="201-300" />',
        '      <SegmentURL media="s1.mp4" />',
        '    </SegmentList>',
      ]);
      await testDashParser(source);
    });

    it('with SegmentTemplate', async () => {
      const source = makeTestManifest([
        '    <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '        initialization="init.mp4">',
        '      <Initialization sourceURL="init.mp4" range="201-300" />',
        '      <SegmentTimeline>',
        '        <S t="0" d="30" />',
        '      </SegmentTimeline>',
        '    </SegmentTemplate>',
      ]);
      await testDashParser(source);
    });
  }

  describe('parses and inherits attributes with sequenceMode', () => {
    beforeEach(() => {
      const config = shaka.util.PlayerConfiguration.createDefault().manifest;
      config.dash.sequenceMode = true;
      parser.configure(config);
    });

    makeTestsForEach(
        [
          '<MPD minBufferTime="PT75S">',
          '  <Period id="1" duration="PT30S">',
          '    <BaseURL>http://example.com</BaseURL>',
        ],
        [
          '    <AdaptationSet contentType="video" mimeType="video/mp4"',
          '        codecs="avc1.4d401f" frameRate="1000000/42000">',
          '      <Representation bandwidth="100" width="768" height="576" />',
          '      <Representation bandwidth="50" width="576" height="432" />',
          '    </AdaptationSet>',
          '    <AdaptationSet mimeType="text/vtt"',
          '        lang="spa" label="spanish">',
          '      <Role value="caption" />',
          '      <Role value="main" />',
          '      <Representation bandwidth="100" />',
          '    </AdaptationSet>',
          '    <AdaptationSet mimeType="audio/mp4" lang="en" ',
          '                             codecs="mp4a.40.29">',
          '      <Role value="main" />',
          '      <Representation bandwidth="100" />',
          '    </AdaptationSet>',
          '  </Period>',
          '</MPD>',
        ],
        shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.sequenceMode = true;
          manifest.type = shaka.media.ManifestParser.DASH;
          manifest.anyTimeline();
          manifest.addPartialVariant((variant) => {
            variant.language = 'en';
            variant.bandwidth = 200;
            variant.primary = true;
            variant.addPartialStream(ContentType.VIDEO, (stream) => {
              stream.bandwidth = 100;
              stream.frameRate = 1000000 / 42000;
              stream.size(768, 576);
              stream.mime('video/mp4', 'avc1.4d401f');
            });
            variant.addPartialStream(ContentType.AUDIO, (stream) => {
              stream.bandwidth = 100;
              stream.primary = true;
              stream.roles = ['main'];
              stream.mime('audio/mp4', 'mp4a.40.29');
            });
          });
          manifest.addPartialVariant((variant) => {
            variant.language = 'en';
            variant.bandwidth = 150;
            variant.primary = true;
            variant.addPartialStream(ContentType.VIDEO, (stream) => {
              stream.bandwidth = 50;
              stream.frameRate = 1000000 / 42000;
              stream.size(576, 432);
              stream.mime('video/mp4', 'avc1.4d401f');
            });
            variant.addPartialStream(ContentType.AUDIO, (stream) => {
              stream.bandwidth = 100;
              stream.primary = true;
              stream.roles = ['main'];
              stream.mime('audio/mp4', 'mp4a.40.29');
            });
          });
          manifest.addPartialTextStream((stream) => {
            stream.language = 'es';
            stream.originalLanguage = 'spa';
            stream.label = 'spanish';
            stream.primary = true;
            stream.mimeType = 'text/vtt';
            stream.bandwidth = 100;
            stream.kind = 'caption';
            // The Role value that set "kind" (caption) is not duplicated
            // into roles; other Role values (main) still are.
            stream.roles = ['main'];
          });
        }));
  });

  describe('parses and inherits attributes without sequenceMode', () => {
    beforeEach(() => {
      const config = shaka.util.PlayerConfiguration.createDefault().manifest;
      config.dash.sequenceMode = false;
      parser.configure(config);
    });


    makeTestsForEach(
        [
          '<MPD minBufferTime="PT75S">',
          '  <Period id="1" duration="PT30S">',
          '    <BaseURL>http://example.com</BaseURL>',
        ],
        [
          '    <AdaptationSet contentType="video" mimeType="video/mp4"',
          '        codecs="avc1.4d401f" frameRate="1000000/42000">',
          '      <Representation bandwidth="100" width="768" height="576" />',
          '      <Representation bandwidth="50" width="576" height="432" />',
          '    </AdaptationSet>',
          '    <AdaptationSet mimeType="text/vtt"',
          '        lang="es" label="spanish">',
          '      <Role value="caption" />',
          '      <Role value="main" />',
          '      <Representation bandwidth="100" />',
          '    </AdaptationSet>',
          '    <AdaptationSet mimeType="audio/mp4" lang="en" ',
          '                             codecs="mp4a.40.29">',
          '      <Role value="main" />',
          '      <Representation bandwidth="100" />',
          '    </AdaptationSet>',
          '  </Period>',
          '</MPD>',
        ],
        shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.sequenceMode = false;
          manifest.type = shaka.media.ManifestParser.DASH;
          manifest.anyTimeline();
          manifest.addPartialVariant((variant) => {
            variant.language = 'en';
            variant.bandwidth = 200;
            variant.primary = true;
            variant.addPartialStream(ContentType.VIDEO, (stream) => {
              stream.bandwidth = 100;
              stream.frameRate = 1000000 / 42000;
              stream.size(768, 576);
              stream.mime('video/mp4', 'avc1.4d401f');
            });
            variant.addPartialStream(ContentType.AUDIO, (stream) => {
              stream.bandwidth = 100;
              stream.primary = true;
              stream.roles = ['main'];
              stream.mime('audio/mp4', 'mp4a.40.29');
            });
          });
          manifest.addPartialVariant((variant) => {
            variant.language = 'en';
            variant.bandwidth = 150;
            variant.primary = true;
            variant.addPartialStream(ContentType.VIDEO, (stream) => {
              stream.bandwidth = 50;
              stream.frameRate = 1000000 / 42000;
              stream.size(576, 432);
              stream.mime('video/mp4', 'avc1.4d401f');
            });
            variant.addPartialStream(ContentType.AUDIO, (stream) => {
              stream.bandwidth = 100;
              stream.primary = true;
              stream.roles = ['main'];
              stream.mime('audio/mp4', 'mp4a.40.29');
            });
          });
          manifest.addPartialTextStream((stream) => {
            stream.language = 'es';
            stream.label = 'spanish';
            stream.primary = true;
            stream.mimeType = 'text/vtt';
            stream.bandwidth = 100;
            stream.kind = 'caption';
            // The Role value that set "kind" (caption) is not duplicated
            // into roles; other Role values (main) still are.
            stream.roles = ['main'];
          });
        }));
  });

  it('calculates Period times when missing', async () => {
    const periodContents = [
      '    <AdaptationSet mimeType="video/mp4" lang="en" group="1">',
      '      <Representation bandwidth="100">',
      '        <SegmentTemplate duration="2" media="s$Number$.mp4" />',
      '      </Representation>',
      '    </AdaptationSet>',
    ].join('\n');
    const template = [
      '<MPD>',
      '  <Period id="1" start="PT10S">',
      '%(periodContents)s',
      '  </Period>',
      '  <Period id="2" start="PT20S" duration="PT10S">',
      '%(periodContents)s',
      '  </Period>',
      '  <Period id="3" duration="PT10S">',
      '%(periodContents)s',
      '  </Period>',
      '</MPD>',
    ].join('\n');
    const source = sprintf(template, {periodContents: periodContents});

    fakeNetEngine.setResponseText('https://foo', source);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const timeline = manifest.presentationTimeline;
    expect(timeline.getDuration()).toBe(40);
  });

  it('defaults to SegmentBase with multiple Segment*', async () => {
    const source = Dash.makeSimpleManifestText([
      '<SegmentBase presentationTimeOffset="1" indexRange="100-200">',
      '  <Initialization sourceURL="init.mp4" range="201-300" />',
      '</SegmentBase>',
      '<SegmentList presentationTimeOffset="2" duration="10">',
      '  <Initialization sourceURL="init.mp4" range="201-300" />',
      '  <SegmentURL media="s1.mp4" />',
      '</SegmentList>',
    ]);

    fakeNetEngine.setResponseText('https://foo', source);
    fakeNetEngine.setResponseValue('http://example.com', mp4Index);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const stream = manifest.variants[0].video;
    await stream.createSegmentIndex();
    goog.asserts.assert(stream.segmentIndex != null, 'Null segmentIndex!');

    const ref = Array.from(stream.segmentIndex)[0];
    expect(ref.timestampOffset).toBe(-1);
  });

  it('defaults to SegmentList with SegmentTemplate', async () => {
    const source = Dash.makeSimpleManifestText([
      '<SegmentList presentationTimeOffset="2" duration="10">',
      '  <Initialization sourceURL="init.mp4" range="201-300" />',
      '  <SegmentURL media="s1.mp4" />',
      '</SegmentList>',
      '<SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
      '    presentationTimeOffset="3" initialization="init.mp4">',
      '  <Initialization sourceURL="init.mp4" range="201-300" />',
      '  <SegmentTimeline>',
      '    <S t="0" d="30" />',
      '  </SegmentTimeline>',
      '</SegmentTemplate>',
    ]);

    fakeNetEngine.setResponseText('https://foo', source);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const stream = manifest.variants[0].video;
    await stream.createSegmentIndex();
    goog.asserts.assert(stream.segmentIndex != null, 'Null segmentIndex!');

    const ref = Array.from(stream.segmentIndex)[0];
    expect(ref.timestampOffset).toBe(-2);
  });

  it('generates a correct index for non-segmented text', async () => {
    const source = [
      '<MPD mediaPresentationDuration="PT30S">',
      '  <Period>',
      '    <AdaptationSet mimeType="video/mp4">',
      '      <Representation bandwidth="1">',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet mimeType="text/vtt" lang="de">',
      '      <Representation>',
      '        <BaseURL>http://example.com/de.vtt</BaseURL>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', source);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const stream = manifest.textStreams[0];
    await stream.createSegmentIndex();
    goog.asserts.assert(stream.segmentIndex != null, 'Null segmentIndex!');

    const ref = Array.from(stream.segmentIndex)[0];
    expect(ref).toEqual(new shaka.media.SegmentReference(
        /* startTime= */ 0,
        /* endTime= */ 30,
        /* getUris= */ () => ['http://example.com/de.vtt'],
        /* startByte= */ 0,
        /* endBytes= */ null,
        /* initSegmentReference= */ null,
        /* timestampOffset= */ 0,
        /* appendWindowStart= */ 0,
        /* appendWindowEnd= */ 30));
  });

  it('correctly parses mixed captions with channels, services, and languages',
      async () => {
        const source = [
          '<MPD minBufferTime="PT75S">',
          '  <Period id="1" duration="PT30S">',
          '    <AdaptationSet mimeType="video/mp4" lang="en" group="1">',
          '      <Accessibility schemeIdUri="urn:scte:dash:cc:cea-608:2015"',
          '         value="CC1=eng;CC3=swe"/>',
          '      <Representation bandwidth="200">',
          '        <SegmentTemplate media="1.mp4" duration="1" />',
          '      </Representation>',
          '    </AdaptationSet>',
          '    <AdaptationSet mimeType="video/mp4" lang="ru" group="1">',
          '      <Accessibility schemeIdUri="urn:scte:dash:cc:cea-708:2015"',
          '         value="1=lang:bos;3=lang:cze,war:1,er:1"/>',
          '      <Representation bandwidth="200">',
          '        <SegmentTemplate media="1.mp4" duration="1" />',
          '      </Representation>',
          '    </AdaptationSet>',
          '  </Period>',
          '</MPD>',
        ].join('\n');

        fakeNetEngine.setResponseText('https://foo', source);

        /** @type {shaka.extern.Manifest} */
        const manifest = await parser.start('https://foo', playerInterface);
        const stream1 = manifest.variants[0].video;
        const stream2 = manifest.variants[1].video;

        const expectedClosedCaptions1 = new Map([
          ['CC1', shaka.util.LanguageUtils.normalize('eng')],
          ['CC3', shaka.util.LanguageUtils.normalize('swe')],
        ]);

        const expectedClosedCaptions2 = new Map([
          ['svc1', shaka.util.LanguageUtils.normalize('bos')],
          ['svc3', shaka.util.LanguageUtils.normalize('cze')],
        ]);
        expect(stream1.closedCaptions).toEqual(expectedClosedCaptions1);
        expect(stream2.closedCaptions).toEqual(expectedClosedCaptions2);
      });

  it('correctly parses CEA-708 caption tags with service numbers and languages',
      async () => {
        const source = [
          '<MPD minBufferTime="PT75S">',
          '  <Period id="1" duration="PT30S">',
          '    <AdaptationSet mimeType="video/mp4" lang="en" group="1">',
          '      <Accessibility schemeIdUri="urn:scte:dash:cc:cea-708:2015"',
          '         value="1=lang:eng;3=lang:swe,er"/>',
          '      <Representation bandwidth="200">',
          '        <SegmentTemplate media="1.mp4" duration="1" />',
          '      </Representation>',
          '    </AdaptationSet>',
          '  </Period>',
          '</MPD>',
        ].join('\n');

        fakeNetEngine.setResponseText('https://foo', source);

        /** @type {shaka.extern.Manifest} */
        const manifest = await parser.start('https://foo', playerInterface);
        const stream = manifest.variants[0].video;
        const expectedClosedCaptions = new Map([
          ['svc1', shaka.util.LanguageUtils.normalize('eng')],
          ['svc3', shaka.util.LanguageUtils.normalize('swe')],
        ]);
        expect(stream.closedCaptions).toEqual(expectedClosedCaptions);
      });

  it('correctly parses CEA-708 caption tags without service #s and languages',
      async () => {
        const source = [
          '<MPD minBufferTime="PT75S">',
          '  <Period id="1" duration="PT30S">',
          '    <AdaptationSet mimeType="video/mp4" lang="en" group="1">',
          '      <Accessibility schemeIdUri="urn:scte:dash:cc:cea-708:2015"',
          '         value="eng;swe"/>',
          '      <Representation bandwidth="200">',
          '        <SegmentTemplate media="1.mp4" duration="1" />',
          '      </Representation>',
          '    </AdaptationSet>',
          '  </Period>',
          '</MPD>',
        ].join('\n');

        fakeNetEngine.setResponseText('https://foo', source);

        /** @type {shaka.extern.Manifest} */
        const manifest = await parser.start('https://foo', playerInterface);
        const stream = manifest.variants[0].video;
        const expectedClosedCaptions = new Map([
          ['svc1', shaka.util.LanguageUtils.normalize('eng')],
          ['svc2', shaka.util.LanguageUtils.normalize('swe')],
        ]);
        expect(stream.closedCaptions).toEqual(expectedClosedCaptions);
      });

  it('Detects spatial audio', async () => {
    const idUri = 'tag:dolby.com,2018:dash:EC3_ExtensionType:2018';
    const source = [
      '<MPD>',
      '  <Period duration="PT30M">',
      '    <AdaptationSet mimeType="audio/mp4" lang="\u2603">',
      '      <Representation bandwidth="500">',
      '        <SupplementalProperty schemeIdUri="' + idUri + '" value="JOC"/>',
      '        <BaseURL>http://example.com</BaseURL>',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', source);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const stream = manifest.variants[0].audio;
    expect(stream.spatialAudio).toBe(true);
  });

  // eslint-disable-next-line @stylistic/max-len
  it('Detect spatial audio in Dolby AC-4 for immersive stereo content', async () => {
    const idUri = 'tag:dolby.com,2016:dash:virtualized_content:2016';
    const source = [
      '<MPD>',
      '  <Period duration="PT30M">',
      '    <AdaptationSet mimeType="audio/mp4" lang="\u2603">',
      '      <Representation bandwidth="500">',
      '        <SupplementalProperty schemeIdUri="' + idUri + '" value="1"/>',
      '        <BaseURL>http://example.com</BaseURL>',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', source);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const stream = manifest.variants[0].audio;
    expect(stream.spatialAudio).toBe(true);
  });

  it('correctly parses CEA-608 closed caption tags without channel numbers',
      async () => {
        const source = [
          '<MPD minBufferTime="PT75S">',
          '  <Period id="1" duration="PT30S">',
          '    <AdaptationSet mimeType="video/mp4" lang="en" group="1">',
          '      <Accessibility schemeIdUri="urn:scte:dash:cc:cea-608:2015"',
          '         value="eng;swe"/>',
          '      <Representation bandwidth="200">',
          '        <SegmentTemplate media="1.mp4" duration="1" />',
          '      </Representation>',
          '    </AdaptationSet>',
          '    <AdaptationSet mimeType="video/mp4" lang="en" group="1">',
          '      <Accessibility schemeIdUri="urn:scte:dash:cc:cea-608:2015"',
          '         value="eng;swe;fre;pol"/>',
          '      <Representation bandwidth="200">',
          '        <SegmentTemplate media="1.mp4" duration="1" />',
          '      </Representation>',
          '    </AdaptationSet>',
          '  </Period>',
          '</MPD>',
        ].join('\n');

        fakeNetEngine.setResponseText('https://foo', source);

        /** @type {shaka.extern.Manifest} */
        const manifest = await parser.start('https://foo', playerInterface);
        const stream1 = manifest.variants[0].video;
        const stream2 = manifest.variants[1].video;

        const expectedClosedCaptions1 = new Map([
          ['CC1', shaka.util.LanguageUtils.normalize('eng')],
          ['CC3', shaka.util.LanguageUtils.normalize('swe')],
        ]);

        const expectedClosedCaptions2 = new Map([
          ['CC1', shaka.util.LanguageUtils.normalize('eng')],
          ['CC2', shaka.util.LanguageUtils.normalize('swe')],
          ['CC3', shaka.util.LanguageUtils.normalize('fre')],
          ['CC4', shaka.util.LanguageUtils.normalize('pol')],
        ]);

        expect(stream1.closedCaptions).toEqual(expectedClosedCaptions1);
        expect(stream2.closedCaptions).toEqual(expectedClosedCaptions2);
      });

  it('correctly parses CEA-608 caption tags with no channel and language info',
      async () => {
        const source = [
          '<MPD minBufferTime="PT75S">',
          '  <Period id="1" duration="PT30S">',
          '    <AdaptationSet mimeType="video/mp4" lang="en" group="1">',
          '      <Accessibility schemeIdUri="urn:scte:dash:cc:cea-608:2015"/>',
          '      <Representation bandwidth="200">',
          '        <SegmentTemplate media="1.mp4" duration="1" />',
          '      </Representation>',
          '    </AdaptationSet>',
          '  </Period>',
          '</MPD>',
        ].join('\n');

        fakeNetEngine.setResponseText('https://foo', source);

        /** @type {shaka.extern.Manifest} */
        const manifest = await parser.start('https://foo', playerInterface);
        const stream = manifest.variants[0].video;
        const expectedClosedCaptions = new Map([['CC1', 'und']]);
        expect(stream.closedCaptions).toEqual(expectedClosedCaptions);
      });

  it('correctly parses UTF-8', async () => {
    const source = [
      '<MPD>',
      '  <Period duration="PT30M">',
      '    <AdaptationSet mimeType="audio/mp4" lang="\u2603">',
      '      <Representation bandwidth="500">',
      '        <BaseURL>http://example.com</BaseURL>',
      '        <SegmentTemplate media="2.mp4" duration="1"',
      '            initialization="\u0227.mp4" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', source);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const variant = manifest.variants[0];
    const stream = variant.audio;
    await stream.createSegmentIndex();
    goog.asserts.assert(stream.segmentIndex != null, 'Null segmentIndex!');

    const segment = Array.from(stream.segmentIndex)[0];
    expect(segment.initSegmentReference.getUris()[0])
        .toBe('http://example.com/%C8%A7.mp4');
    expect(variant.language).toBe('\u2603');
  });

  describe('UTCTiming', () => {
    const originalNow = Date.now;
    const dateRequestType = shaka.net.NetworkingEngine.RequestType.TIMING;

    beforeAll(() => {
      Date.now = () => 10 * 1000;
    });

    beforeEach(() => {
      const config = shaka.util.PlayerConfiguration.createDefault().manifest;
      config.dash.autoCorrectDrift = false;
      parser.configure(config);
    });

    afterAll(() => {
      Date.now = originalNow;
    });

    /**
     * @param {!Array<string>} lines
     * @return {string}
     */
    function makeManifest(lines) {
      const template = [
        '<MPD type="dynamic"',
        '     availabilityStartTime="1970-01-01T00:00:00Z"',
        '     timeShiftBufferDepth="PT60S"',
        '     maxSegmentDuration="PT5S"',
        '     suggestedPresentationDelay="PT0S">',
        '  %s',
        '  <Period>',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation bandwidth="500">',
        '        <BaseURL>http://example.com</BaseURL>',
        '        <SegmentList>',
        '          <SegmentURL media="s1.mp4" />',
        '          <SegmentTimeline>',
        '            <S d="5" t="0" />',
        '          </SegmentTimeline>',
        '        </SegmentList>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');
      return sprintf(template, lines.join('\n'));
    }

    /**
     * @param {number} expectedTime
     * @return {!Promise}
     */
    async function runTest(expectedTime) {
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start(
          'http://foo.bar/manifest', playerInterface);
      expect(manifest.presentationTimeline).toBeTruthy();
      expect(manifest.presentationTimeline.getSegmentAvailabilityEnd())
          .toBe(expectedTime);
    }

    it('with direct', async () => {
      const source = makeManifest([
        '<UTCTiming schemeIdUri="urn:mpeg:dash:utc:direct:2014"',
        '    value="1970-01-01T00:00:30Z" />',
      ]);

      fakeNetEngine.setResponseText('http://foo.bar/manifest', source);
      await runTest(25);
    });

    it('does not produce errors', async () => {
      const source = makeManifest([
        '<UTCTiming schemeIdUri="unknown scheme" value="foobar" />',
      ]);

      fakeNetEngine.setResponseText('http://foo.bar/manifest', source);
      await runTest(5);
    });

    it('tries multiple sources', async () => {
      const source = makeManifest([
        '<UTCTiming schemeIdUri="unknown scheme" value="foobar" />',
        '<UTCTiming schemeIdUri="urn:mpeg:dash:utc:direct:2014"',
        '    value="1970-01-01T00:00:55Z" />',
      ]);

      fakeNetEngine.setResponseText('http://foo.bar/manifest', source);
      await runTest(50);
    });

    it('with HEAD', async () => {
      const source = makeManifest([
        '<UTCTiming schemeIdUri="urn:mpeg:dash:utc:http-head:2014"',
        '    value="http://foo.bar/date" />',
      ]);

      fakeNetEngine.request.and.callFake((type, request, context) => {
        if (request.uris[0] == 'http://foo.bar/manifest') {
          const data = shaka.util.StringUtils.toUTF8(source);
          return shaka.util.AbortableOperation.completed({
            data: data,
            headers: {},
            uri: request.uris[0],
          });
        } else {
          expect(request.uris[0]).toBe('http://foo.bar/date');
          return shaka.util.AbortableOperation.completed({
            data: new ArrayBuffer(0),
            headers: {'date': '1970-01-01T00:00:40Z'},
            uri: request.uris[0],
          });
        }
      });
      await runTest(35);
      fakeNetEngine.expectRequest('http://foo.bar/date', dateRequestType);
    });

    it('with xsdate', async () => {
      const source = makeManifest([
        '<UTCTiming schemeIdUri="urn:mpeg:dash:utc:http-xsdate:2014"',
        '    value="http://foo.bar/date" />',
      ]);

      fakeNetEngine
          .setResponseText('http://foo.bar/manifest', source)
          .setResponseText('http://foo.bar/date', '1970-01-01T00:00:50Z');
      await runTest(45);
      fakeNetEngine.expectRequest('http://foo.bar/date', dateRequestType);
    });

    it('with relative paths', async () => {
      const source = makeManifest([
        '<UTCTiming schemeIdUri="urn:mpeg:dash:utc:http-xsdate:2014"',
        '    value="/date" />',
      ]);

      fakeNetEngine
          .setResponseText('http://foo.bar/manifest', source)
          .setResponseText('http://foo.bar/date', '1970-01-01T00:00:50Z');
      await runTest(45);
      fakeNetEngine.expectRequest('http://foo.bar/date', dateRequestType);
    });

    it('with paths relative to BaseURLs', async () => {
      const source = makeManifest([
        '<BaseURL>http://example.com</BaseURL>',
        '<UTCTiming schemeIdUri="urn:mpeg:dash:utc:http-xsdate:2014"',
        '    value="/date" />',
      ]);

      fakeNetEngine
          .setResponseText('http://foo.bar/manifest', source)
          .setResponseText('http://example.com/date', '1970-01-01T00:00:50Z');
      await runTest(45);
      fakeNetEngine.expectRequest('http://example.com/date', dateRequestType);
    });

    it('ignored with autoCorrectDrift', async () => {
      const config = shaka.util.PlayerConfiguration.createDefault().manifest;
      config.dash.autoCorrectDrift = true;
      parser.configure(config);

      const source = makeManifest([
        '<UTCTiming schemeIdUri="urn:mpeg:dash:utc:http-xsdate:2014"',
        '    value="http://foo.bar/date" />',
      ]);

      fakeNetEngine
          .setResponseText('http://foo.bar/manifest', source)
          .setResponseText('http://foo.bar/date', '1970-01-01T00:00:50Z');
      // Expect the presentation timeline to end at 5 based on the segments
      // instead of 45 based on the UTCTiming element.
      await runTest(5);
    });
  });

  it('handles missing Segment* elements', async () => {
    const source = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet mimeType="video/mp4" lang="en" group="1">',
      '      <Representation bandwidth="100" />',
      '      <Representation bandwidth="200">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', source);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    // First Representation should be dropped.
    expect(manifest.variants.length).toBe(1);
    expect(manifest.variants[0].bandwidth).toBe(200);
  });

  describe('allows missing Segment* elements for text', () => {
    it('specified via AdaptationSet@contentType', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation bandwidth="1">',
        '        <SegmentBase indexRange="100-200" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '    <AdaptationSet contentType="text" lang="en" group="1">',
        '      <Representation />',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', source);

      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);
      expect(manifest.textStreams.length).toBe(1);
    });

    it('specified via AdaptationSet@mimeType', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation bandwidth="1">',
        '        <SegmentBase indexRange="100-200" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '    <AdaptationSet mimeType="text/vtt" lang="en" group="1">',
        '      <Representation />',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', source);

      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);
      expect(manifest.textStreams.length).toBe(1);
    });

    it('specified via Representation@mimeType', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation bandwidth="1">',
        '        <SegmentBase indexRange="100-200" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '    <AdaptationSet>',
        '      <Representation mimeType="text/vtt" />',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', source);

      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);
      expect(manifest.textStreams.length).toBe(1);
    });
  });

  describe('fails for', () => {
    it('xlink problems when xlinkFailGracefully is false', async () => {
      const source = [
        '<MPD minBufferTime="PT75S" xmlns="urn:mpeg:dash:schema:mpd:2011" ' +
        '  xmlns:xlink="http://www.w3.org/1999/xlink">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4" xlink:href="https://xlink1" ' +
        '      xlink:actuate="onInvalid">', // Incorrect actuate
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');
      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.DASH_UNSUPPORTED_XLINK_ACTUATE);

      await Dash.testFails(source, error);
    });

    it('failed network requests', async () => {
      const expectedError = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.BAD_HTTP_STATUS);

      fakeNetEngine.request.and.returnValue(
          shaka.util.AbortableOperation.failed(expectedError));
      await expectAsync(parser.start('', playerInterface))
          .toBeRejectedWith(shaka.test.Util.jasmineError(expectedError));
    });

    it('missing MPD element', async () => {
      const source = '<XML></XML>';
      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.DASH_INVALID_XML,
          'https://foo');
      await Dash.testFails(source, error);
    });

    it('empty AdaptationSet', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4" lang="en" group="1" />',
        '  </Period>',
        '</MPD>',
      ].join('\n');
      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.DASH_EMPTY_ADAPTATION_SET);
      await Dash.testFails(source, error);
    });

    it('empty Period', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S" />',
        '</MPD>',
      ].join('\n');
      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.DASH_EMPTY_PERIOD);
      await Dash.testFails(source, error);
    });

    it('duplicate Representation ids with live', async () => {
      const source = [
        '<MPD minBufferTime="PT75S" type="dynamic"',
        '     availabilityStartTime="1970-01-01T00:00:00Z">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentTemplate media="1.mp4" duration="1" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentTemplate media="2.mp4" duration="1" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');
      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.DASH_DUPLICATE_REPRESENTATION_ID);
      await Dash.testFails(source, error);
    });

    it('unsupported MPD-level EssentialProperty', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <EssentialProperty schemeIdUri="urn:example:unsupported:2024" />',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation bandwidth="1">',
        '        <SegmentTemplate media="1.mp4" duration="1" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');
      const error = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.MANIFEST,
          shaka.util.Error.Code.DASH_UNSUPPORTED_ESSENTIAL_PROPERTY,
          ['urn:example:unsupported:2024']);
      await Dash.testFails(source, error);
    });
  });

  it('parses dependencyStream tracks', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="main" bandwidth="1" codecs="avc1.4d401f"',
      '          bandwidth="2">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="enhance" dependencyId="main"',
      '          bandwidth="1" codecs="avc1.4d401f">',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(2);
    expect(manifest.textStreams.length).toBe(0);

    let variant = manifest.variants[0];
    expect(variant.bandwidth).toBe(2);
    let video = variant && variant.video;
    expect(video).toEqual(jasmine.objectContaining({
      originalId: 'main',
      type: shaka.util.ManifestParserUtils.ContentType.VIDEO,
      bandwidth: 2,
    }));
    let dependencyStream = video && video.dependencyStream;
    expect(dependencyStream).toBeNull();

    variant = manifest.variants[1];
    expect(variant.bandwidth).toBe(3);
    video = variant && variant.video;
    expect(video).toEqual(jasmine.objectContaining({
      originalId: 'mainenhance',
      type: shaka.util.ManifestParserUtils.ContentType.VIDEO,
      bandwidth: 2,
    }));
    dependencyStream = video && video.dependencyStream;
    expect(dependencyStream).toEqual(jasmine.objectContaining({
      originalId: 'enhance',
      type: shaka.util.ManifestParserUtils.ContentType.VIDEO,
      bandwidth: 1,
      baseOriginalId: 'main',
    }));
  });

  it('parses trickmode tracks', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation bandwidth="1" codecs="avc1.4d401f">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <EssentialProperty value="1" ',
      '        schemeIdUri="http://dashif.org/guidelines/trickmode" />',
      '      <Representation bandwidth="1" codecs="avc1.4d401f">',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(1);
    expect(manifest.textStreams.length).toBe(0);

    const variant = manifest.variants[0];
    const trickModeVideo = variant && variant.video &&
                         variant.video.trickModeVideo;
    expect(trickModeVideo).toEqual(jasmine.objectContaining({
      id: 2,
      type: shaka.util.ManifestParserUtils.ContentType.VIDEO,
      isIframe: true,
    }));
  });

  it('trick-mode track with multiple AdaptationSet elements', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation bandwidth="1" codecs="avc1.4d401f">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation bandwidth="2" codecs="avc1.4d401f">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="video/mp4">',
      '      <EssentialProperty value="1 2" ',
      '        schemeIdUri="http://dashif.org/guidelines/trickmode" />',
      '      <Representation bandwidth="1" codecs="avc1.4d401f">',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(2);
    expect(manifest.textStreams.length).toBe(0);

    const variant = manifest.variants[0];
    const trickModeVideo = variant && variant.video &&
                         variant.video.trickModeVideo;
    expect(trickModeVideo).toEqual(jasmine.objectContaining({
      id: 3,
      type: shaka.util.ManifestParserUtils.ContentType.VIDEO,
    }));

    const variant2 = manifest.variants[1];
    const trickModeVideo2 = variant2 && variant2.video &&
                         variant2.video.trickModeVideo;
    expect(trickModeVideo2).toEqual(jasmine.objectContaining({
      id: 3,
      type: shaka.util.ManifestParserUtils.ContentType.VIDEO,
    }));
  });

  it('multiple trick-mode tracks with multiple AdaptationSet elements', async () => { // eslint-disable-line @stylistic/max-len
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation bandwidth="1" codecs="avc1.4d401f"',
      '          width="640" height="360">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '      <Representation bandwidth="2" codecs="avc1.4d401f"',
      '          width="1024" height="576">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="video/mp4">',
      '      <EssentialProperty value="1" ',
      '        schemeIdUri="http://dashif.org/guidelines/trickmode" />',
      '      <Representation bandwidth="1" codecs="avc1.4d401f"',
      '          width="640" height="360">',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '      <Representation bandwidth="2" codecs="avc1.4d401f"',
      '          width="1024" height="576">',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(2);
    expect(manifest.textStreams.length).toBe(0);

    const variant = manifest.variants[0];
    const trickModeVideo = variant && variant.video &&
                         variant.video.trickModeVideo;
    expect(trickModeVideo).toEqual(jasmine.objectContaining({
      id: 3,
      type: shaka.util.ManifestParserUtils.ContentType.VIDEO,
    }));
    expect(trickModeVideo.bandwidth).toBe(1);

    const variant2 = manifest.variants[1];
    const trickModeVideo2 = variant2 && variant2.video &&
                         variant2.video.trickModeVideo;
    expect(trickModeVideo2).toEqual(jasmine.objectContaining({
      id: 4,
      type: shaka.util.ManifestParserUtils.ContentType.VIDEO,
    }));
    expect(trickModeVideo2.bandwidth).toBe(2);
  });

  it('ignore incompatible trickmode tracks', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation bandwidth="1" codecs="avc1.4d401f">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <EssentialProperty value="1" ',
      '        schemeIdUri="http://dashif.org/guidelines/trickmode" />',
      '      <Representation bandwidth="1" codecs="foo">',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(1);
    expect(manifest.textStreams.length).toBe(0);
    expect(manifest.variants[0].video.trickModeVideo).toBeUndefined();
  });

  it('Disable I-Frame does not create I-Frame streams', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation bandwidth="1" codecs="avc1.4d401f">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <EssentialProperty value="1" ',
      '        schemeIdUri="http://dashif.org/guidelines/trickmode" />',
      '      <Representation bandwidth="1" codecs="avc1.4d401f">',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    const config = shaka.util.PlayerConfiguration.createDefault().manifest;
    config.disableIFrames = true;
    parser.configure(config);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(1);
    expect(manifest.textStreams.length).toBe(0);

    const trickModeVideo = manifest.variants[0].video.trickModeVideo;
    expect(trickModeVideo).toBeNull();
  });

  it('skips unrecognized EssentialProperty elements', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation bandwidth="1">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <EssentialProperty schemeIdUri="http://foo.bar/" />',
      '      <Representation bandwidth="1">',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    // The bogus EssentialProperty did not result in a variant.
    expect(manifest.variants.length).toBe(1);
    expect(manifest.textStreams.length).toBe(0);

    // The bogus EssentialProperty did not result in a trick mode track.
    const variant = manifest.variants[0];
    const trickModeVideo = variant && variant.video &&
                         variant.video.trickModeVideo;
    expect(trickModeVideo).toBe(null);
  });

  it('ignores unsupported MPD-level SupplementalProperty', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <SupplementalProperty schemeIdUri="urn:example:unsupported:2024" />',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation bandwidth="1">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    // A SupplementalProperty is not essential, so it does not block parsing.
    expect(manifest.variants.length).toBe(1);
  });

  it('allows supported MPD-level EssentialProperty', async () => {
    // Regression test: a recognized EssentialProperty scheme at MPD level (e.g.
    // SGAI manifests carrying urlparam:2025) must not terminate parsing.
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation bandwidth="1">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '  <EssentialProperty schemeIdUri="urn:mpeg:dash:urlparam:2025" />',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    expect(manifest.variants.length).toBe(1);
  });

  it('populates groupId', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" contentType="text">',
      '      <Representation id="text-en" mimeType="text/webvtt">',
      '        <BaseURL>t-en.vtt</BaseURL>',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);


    expect(manifest.variants.length).toBe(1);
    const variant = manifest.variants[0];
    expect(variant.audio.groupId).toBe('3');
  });

  it('parses IAMF audio', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet mimeType="video/mp4" codecs="avc1.4d401f">',
      '      <Representation bandwidth="1">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet mimeType="audio/mp4" lang="en"',
      '        codecs="iamf.000.000.Opus">',
      '      <AudioChannelConfiguration schemeIdUri=',
      '          "urn:mpeg:dash:23003:3:audio_channel_configuration:2011"',
      '          value="6" />',
      '      <Representation bandwidth="100">',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet mimeType="audio/mp4" lang="es"',
      '        codecs="iamf.001.000.mp4a.40.2">',
      '      <Representation bandwidth="100">',
      '        <SegmentTemplate media="3.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    expect(manifest.variants.length).toBe(2);

    const english = manifest.variants.find((v) => v.language == 'en');
    goog.asserts.assert(english && english.audio, 'Missing English variant');
    expect(english.audio.mimeType).toBe('audio/mp4');
    expect(english.audio.codecs).toBe('iamf.000.000.Opus');
    expect(english.audio.channelsCount).toBe(6);

    const spanish = manifest.variants.find((v) => v.language == 'es');
    goog.asserts.assert(spanish && spanish.audio, 'Missing Spanish variant');
    expect(spanish.audio.type).toBe(shaka.util.ManifestParserUtils
        .ContentType.AUDIO);
    expect(spanish.audio.codecs).toBe('iamf.001.000.mp4a.40.2');
  });

  it('sets contentType to text for embedded text mime types', async () => {
    // One MIME type for embedded TTML, one for embedded WebVTT.
    // One MIME type specified on AdaptationSet, on one Representation.
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet mimeType="video/mp4">',
      '      <Representation bandwidth="1">',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet',
      '      id="1"',
      '      mimeType="application/mp4"',
      '      codecs="stpp"',
      '      lang="en"',
      '    >',
      '      <Representation>',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="2" lang="fr">',
      '      <Representation mimeType="application/mp4" codecs="wvtt">',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.textStreams.length).toBe(2);
    // At one time, these came out as 'application' rather than 'text'.
    const ContentType = shaka.util.ManifestParserUtils.ContentType;
    expect(manifest.textStreams[0].type).toBe(ContentType.TEXT);
    expect(manifest.textStreams[1].type).toBe(ContentType.TEXT);
  });

  it('handles text with mime and codecs on different levels', async () => {
    // Regression test for #875
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet mimeType="video/mp4">',
      '      <Representation bandwidth="1">',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="1" mimeType="application/mp4">',
      '      <Representation codecs="stpp">',
      '        <SegmentTemplate media="1.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    // In #875, this was an empty list.
    expect(manifest.textStreams.length).toBe(1);
    if (manifest.textStreams.length) {
      const ContentType = shaka.util.ManifestParserUtils.ContentType;
      expect(manifest.textStreams[0].type).toBe(ContentType.TEXT);
    }
  });

  it('ignores duplicate Representation IDs for VOD', async () => {
    const source = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet mimeType="video/mp4">',
      '      <Representation id="1" bandwidth="1">',
      '        <SegmentTemplate media="1.mp4">',
      '          <SegmentTimeline>',
      '            <S t="0" d="30" />',
      '          </SegmentTimeline>',
      '        </SegmentTemplate>',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet mimeType="video/mp4">',
      '      <Representation id="1" bandwidth="2">',
      '        <SegmentTemplate media="2.mp4">',
      '          <SegmentTimeline>',
      '            <S t="0" d="30" />',
      '          </SegmentTimeline>',
      '        </SegmentTemplate>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    // See https://bit.ly/2tx7f7A
    // The old error was that with SegmentTimeline, duplicate Representation IDs
    // would use the same segment index, so they would have the same references.
    // This test proves that duplicate Representation IDs are allowed for VOD
    // and that error doesn't occur.
    fakeNetEngine.setResponseText('https://foo', source);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(2);

    const variant1 = manifest.variants[0];
    const variant2 = manifest.variants[1];

    await variant1.video.createSegmentIndex();
    await variant2.video.createSegmentIndex();
    goog.asserts.assert(variant1.video.segmentIndex, 'Null segmentIndex!');
    goog.asserts.assert(variant2.video.segmentIndex, 'Null segmentIndex!');

    const variant1Ref = Array.from(variant1.video.segmentIndex)[0];
    const variant2Ref = Array.from(variant2.video.segmentIndex)[0];

    expect(variant1Ref.getUris()).toEqual(['https://foo/1.mp4']);
    expect(variant2Ref.getUris()).toEqual(['https://foo/2.mp4']);
  });

  it('handles bandwidth of 0 or missing', async () => {
    // Regression test for
    // https://github.com/shaka-project/shaka-player/issues/938
    const source = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet mimeType="video/mp4">',
      '      <Representation id="1" bandwidth="1">',
      '        <SegmentTemplate media="1-$Number$.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet mimeType="audio/mp4" lang="en">',
      '      <Representation id="2" bandwidth="0">',
      '        <SegmentTemplate media="2-$Number$.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet mimeType="audio/mp4" lang="de">',
      '      <Representation id="3" >',
      '        <SegmentTemplate media="3-$Number$.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', source);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(2);

    const variant1 = manifest.variants[0];
    expect(isNaN(variant1.bandwidth)).toBe(false);
    expect(variant1.bandwidth).toBeGreaterThan(0);

    const variant2 = manifest.variants[1];
    expect(isNaN(variant2.bandwidth)).toBe(false);
    expect(variant2.bandwidth).toBeGreaterThan(0);
  });

  describe('AudioChannelConfiguration', () => {
    /**
     * @param {?number} expectedNumChannels The expected number of channels
     * @param {!Object<string, string>} schemeMap A map where the map key is
     *   the AudioChannelConfiguration's schemeIdUri attribute, and the map
     *   value is the value attribute.
     * @return {!Promise}
     */
    async function testAudioChannelConfiguration(
        expectedNumChannels, schemeMap) {
      const header = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="audio/mp4">',
        '      <Representation id="1" bandwidth="1">',
      ].join('\n');

      const configs = [];
      for (const scheme in schemeMap) {
        const value = schemeMap[scheme];
        configs.push('<AudioChannelConfiguration schemeIdUri="' + scheme +
                     '" value="' + value + '" />');
      }

      const footer = [
        '        <SegmentTemplate media="1-$Number$.mp4" duration="1" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      const source = header + configs.join('\n') + footer;

      // Create a fresh parser, to avoid issues when we chain multiple tests
      // together.
      parser = shaka.test.Dash.makeDashParser();

      fakeNetEngine.setResponseText('https://foo', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);
      expect(manifest.variants.length).toBe(1);

      const variant = manifest.variants[0];
      expect(variant.audio.channelsCount).toBe(expectedNumChannels);
    }

    it('parses outputChannelPositionList scheme', async () => {
      // Parses the space-separated list and finds 8 channels.
      await testAudioChannelConfiguration(8,
          {'urn:mpeg:dash:outputChannelPositionList:2012':
                '2 0 1 4 5 3 17 1'});

      // Does not get confused about extra spaces.
      await testAudioChannelConfiguration(7,
          {'urn:mpeg:dash:outputChannelPositionList:2012':
                '  5 2 1 12   8 9   1  '});
    });

    it('parses 23003:3 scheme', async () => {
      // Parses a simple channel count.
      await testAudioChannelConfiguration(2,
          {'urn:mpeg:dash:23003:3:audio_channel_configuration:2011': '2'});

      // This scheme seems to use the same format.
      await testAudioChannelConfiguration(6,
          {'urn:dts:dash:audio_channel_configuration:2012': '6'});

      // Results in null if the value is not an integer.
      await testAudioChannelConfiguration(null,
          {'urn:mpeg:dash:23003:3:audio_channel_configuration:2011': 'foo'});
    });

    it('parses dolby scheme', async () => {
      // L,R,C,LFE,Ls,Rs (5.1)
      await testAudioChannelConfiguration(6,
          {'tag:dolby.com,2014:dash:audio_channel_configuration:2011':
             'F801'});

      // L,R,C,LFE,Ls,Rs,Lrs,Rrs (7.1)
      await testAudioChannelConfiguration(8,
          {'tag:dolby.com,2014:dash:audio_channel_configuration:2011':
             'FA01'});

      // L,R,C,LFE,Ls,Rs,Ltm,Rtm (5.1.2)
      await testAudioChannelConfiguration(8,
          {'tag:dolby.com,2014:dash:audio_channel_configuration:2011':
             'F805'});

      // L,R,C,LFE,Ls,Rs (5.1)
      await testAudioChannelConfiguration(6,
          {'urn:dolby:dash:audio_channel_configuration:2011': 'F801'});

      // L,R,C,LFE,Ls,Rs,Lrs,Rrs (7.1)
      await testAudioChannelConfiguration(8,
          {'urn:dolby:dash:audio_channel_configuration:2011': 'FA01'});

      // L,R,C,LFE,Ls,Rs,Ltm,Rtm (5.1.2)
      await testAudioChannelConfiguration(8,
          {'urn:dolby:dash:audio_channel_configuration:2011': 'F805'});

      // Results in null if the value is not a valid hex number.
      await testAudioChannelConfiguration(null,
          {'urn:dolby:dash:audio_channel_configuration:2011': 'x'});

      // L,R,C,LFE,Ls,Rs (5.1)
      await testAudioChannelConfiguration(6,
          {'tag:dolby.com,2015:dash:audio_channel_configuration:2015':
             '000047'});

      // L,R,C,LFE,Ls,Rs,Lrs,Rrs (7.1)
      await testAudioChannelConfiguration(8,
          {'tag:dolby.com,2015:dash:audio_channel_configuration:2015':
             '00004F'});

      // L,R,C,LFE,Ls,Rs,Ltm,Rtm (5.1.2)
      await testAudioChannelConfiguration(8,
          {'tag:dolby.com,2015:dash:audio_channel_configuration:2015':
             '0000c7'});

      // Results in null if the value is not a valid hex number.
      await testAudioChannelConfiguration(null,
          {'tag:dolby.com,2015:dash:audio_channel_configuration:2015': 'x'});
    });

    it('parses MPEG channel configuration scheme', async () => {
      // Parses a simple channel count.
      await testAudioChannelConfiguration(2,
          {'urn:mpeg:mpegB:cicp:ChannelConfiguration': '2'});

      // Parses a high channel count.
      await testAudioChannelConfiguration(24,
          {'urn:mpeg:mpegB:cicp:ChannelConfiguration': '13'});

      // Results in null if the value is not an integer.
      await testAudioChannelConfiguration(null,
          {'urn:mpeg:mpegB:cicp:ChannelConfiguration': 'foo'});

      // Results in null if the value is not in a spec range.
      await testAudioChannelConfiguration(null,
          {'urn:mpeg:mpegB:cicp:ChannelConfiguration': '100'});
    });

    it('ignores unrecognized schemes', async () => {
      await testAudioChannelConfiguration(null, {'foo': 'bar'});

      await testAudioChannelConfiguration(2, {
        'foo': 'bar',
        'urn:mpeg:dash:23003:3:audio_channel_configuration:2011': '2',
      });
    });
  });

  it('does not fail on AdaptationSets without segment info', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" contentType="text">',
      '      <Representation mimeType="application/mp4" codecs="stpp">',
      '        <SegmentTemplate media="$Number$.mp4" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation bandwidth="1">',
      '        <SegmentTemplate media="2.mp4" duration="1" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    await parser.start('https://foo', playerInterface);
  });

  it('exposes Representation IDs', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" contentType="text">',
      '      <Representation id="text-en" mimeType="text/webvtt">',
      '        <BaseURL>t-en.vtt</BaseURL>',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const variant = manifest.variants[0];
    const textStream = manifest.textStreams[0];
    expect(variant.audio.originalId).toBe('audio-en');
    expect(variant.video.originalId).toBe('video-sd');
    expect(textStream.originalId).toBe('text-en');
  });

  it('Disable audio does not create audio streams', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    const config = shaka.util.PlayerConfiguration.createDefault().manifest;
    config.disableAudio = true;
    parser.configure(config);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const variant = manifest.variants[0];
    expect(variant.audio).toBe(null);
    expect(variant.video).toBeTruthy();
  });

  it('Disable video does not create video streams', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    const config = shaka.util.PlayerConfiguration.createDefault().manifest;
    config.disableVideo = true;
    parser.configure(config);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const variant = manifest.variants[0];
    expect(variant.audio).toBeTruthy();
    expect(variant.video).toBe(null);
  });

  it('Disable text does not create text streams', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet mimeType="text/vtt" lang="de">',
      '      <Representation>',
      '        <BaseURL>http://example.com/de.vtt</BaseURL>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    const config = shaka.util.PlayerConfiguration.createDefault().manifest;
    config.disableText = true;
    parser.configure(config);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const stream = manifest.textStreams[0];
    expect(stream).toBeUndefined();
  });

  it('honors the ignoreMaxSegmentDuration config', async () => {
    const manifestText = [
      '<MPD maxSegmentDuration="PT5S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    const config = shaka.util.PlayerConfiguration.createDefault().manifest;
    config.dash.ignoreMaxSegmentDuration = true;
    parser.configure(config);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const maxSegmentDuration =
        manifest.presentationTimeline.getMaxSegmentDuration();
    expect(maxSegmentDuration).toBe(1);
  });

  it('gets manifest value if ignoreMaxSegmentDuration is false', async () => {
    const manifestText = [
      '<MPD maxSegmentDuration="PT5S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    const config = shaka.util.PlayerConfiguration.createDefault().manifest;
    config.dash.ignoreMaxSegmentDuration = false;
    parser.configure(config);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const maxSegmentDuration =
        manifest.presentationTimeline.getMaxSegmentDuration();
    expect(maxSegmentDuration).toBe(5);
  });

  it('does not set presentationDelay to NaN', async () => {
    // NOTE: This is a regression test for #2015. It ensures that, if
    // ignoreMinBufferTime is true and there is no suggestedPresentationDelay,
    // we do not erroneously set presentationDelay to NaN.
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    const config = shaka.util.PlayerConfiguration.createDefault().manifest;
    config.dash.ignoreMinBufferTime = true;
    parser.configure(config);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const presentationTimeline = manifest.presentationTimeline;
    const presentationDelay = presentationTimeline.getDelay();
    expect(presentationDelay).not.toBeNaN();
    expect(presentationDelay).toBe(config.defaultPresentationDelay);
  });

  it('Honors the ignoreSuggestedPresentationDelay config', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT2S" suggestedPresentationDelay="PT25S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    const config = shaka.util.PlayerConfiguration.createDefault().manifest;
    config.dash.ignoreSuggestedPresentationDelay = true;
    config.defaultPresentationDelay = 10;
    parser.configure(config);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const presentationTimeline = manifest.presentationTimeline;
    const presentationDelay = presentationTimeline.getDelay();
    expect(presentationDelay).toBe(config.defaultPresentationDelay);
  });

  it('Uses 1.5 times minBufferTime as default presentation delay', async () => {
    // When suggestedPresentDelay should be ignored, and
    // config.defaultPresentationDelay is not set other than 0,
    // use 1.5*minBufferTime as the presentationDelay.
    const manifestText = [
      '<MPD minBufferTime="PT2S" suggestedPresentationDelay="PT25S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    const config = shaka.util.PlayerConfiguration.createDefault().manifest;
    config.dash.ignoreSuggestedPresentationDelay = true;
    parser.configure(config);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const presentationTimeline = manifest.presentationTimeline;
    const presentationDelay = presentationTimeline.getDelay();
    expect(presentationDelay).toBe(3);
  });

  it('Honors the ignoreEmptyAdaptationSet config', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT2S" suggestedPresentationDelay="PT25S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="2" mimeType="audio/mp4">',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    const config = shaka.util.PlayerConfiguration.createDefault().manifest;
    config.dash.ignoreEmptyAdaptationSet = true;
    parser.configure(config);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.presentationTimeline).toBeTruthy();
  });

  it('Invokes manifestPreprocessorTXml in config', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet mimeType="text/vtt" lang="de">',
      '      <Representation>',
      '        <BaseURL>http://example.com/de.vtt</BaseURL>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    const config = shaka.util.PlayerConfiguration.createDefault().manifest;
    config.dash.manifestPreprocessorTXml = (mpd) => {
      /** @type {shaka.extern.xml.Node} */
      const manifest = /** @type {shaka.extern.xml.Node} */ (
        /** @type {shaka.extern.xml.Node} */(mpd).children[0]);
      manifest.children = [
        manifest.children[0],
        manifest.children[1],
      ];
    };
    parser.configure(config);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const stream = manifest.textStreams[0];
    expect(stream).toBeUndefined();
  });

  it('reads accessibility purpose elements', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" contentType="text">',
      '      <Accessibility ',
      '          schemeIdUri="urn:tva:metadata:cs:AudioPurposeCS:2007"',
      '          value="2" />',
      '      <Representation id="text-en" mimeType="text/webvtt">',
      '        <BaseURL>t-en.vtt</BaseURL>',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="1" mimeType="audio/mp4">',
      '      <Accessibility ',
      '          schemeIdUri="urn:tva:metadata:cs:AudioPurposeCS:2007"',
      '          value="1" />',
      '      <Representation id="audio-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const textStream = manifest.textStreams[0];
    expect(textStream.accessibilityPurpose).toBe(
        shaka.media.ManifestParser.AccessibilityPurpose.HARD_OF_HEARING);
    const variant = manifest.variants[0];
    expect(variant.video.accessibilityPurpose).toBeUndefined();
    expect(variant.audio.accessibilityPurpose).toBe(
        shaka.media.ManifestParser.AccessibilityPurpose.VISUALLY_IMPAIRED);
  });

  it('converts Accessibility element to "kind"', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" contentType="text">',
      '      <Accessibility schemeIdUri="urn:mpeg:dash:role:2011" ',
      '          value="captions" />',
      '      <Accessibility schemeIdUri="urn:mpeg:dash:role:2011" ',
      '          value="foo" />',
      '      <Accessibility schemeIdUri="foobar" value="bar" />',
      '      <Representation id="text-en" mimeType="text/webvtt">',
      '        <BaseURL>t-en.vtt</BaseURL>',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const textStream = manifest.textStreams[0];
    expect(textStream.roles).toEqual(['captions', 'foo']);
    expect(textStream.kind).toBe('caption');
  });

  it('converts Roles element to "forced" (old role)', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" contentType="text">',
      '      <Accessibility schemeIdUri="urn:mpeg:dash:role:2011" ',
      '          value="captions" />',
      '      <Accessibility schemeIdUri="urn:mpeg:dash:role:2011" ',
      '          value="forced_subtitle" />',
      '      <Accessibility schemeIdUri="foobar" value="bar" />',
      '      <Representation id="text-en" mimeType="text/webvtt">',
      '        <BaseURL>t-en.vtt</BaseURL>',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const textStream = manifest.textStreams[0];
    expect(textStream.roles).toEqual(['captions', 'forced_subtitle']);
    expect(textStream.forced).toBe(true);
  });

  it('converts Roles element to "forced"', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" contentType="text">',
      '      <Accessibility schemeIdUri="urn:mpeg:dash:role:2011" ',
      '          value="captions" />',
      '      <Accessibility schemeIdUri="urn:mpeg:dash:role:2011" ',
      '          value="forced-subtitle" />',
      '      <Accessibility schemeIdUri="foobar" value="bar" />',
      '      <Representation id="text-en" mimeType="text/webvtt">',
      '        <BaseURL>t-en.vtt</BaseURL>',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const textStream = manifest.textStreams[0];
    expect(textStream.roles).toEqual(['captions', 'forced-subtitle']);
    expect(textStream.forced).toBe(true);
  });

  // https://github.com/shaka-project/shaka-player/issues/11271
  it('matches explicit text roles without changing language-only selection',
      async () => {
        const period = [
          '  <Period duration="PT30S">',
          '    <AdaptationSet mimeType="video/mp4">',
          '      <Representation id="video">',
          '        <BaseURL>v.mp4</BaseURL>',
          '        <SegmentBase indexRange="100-200" />',
          '      </Representation>',
          '    </AdaptationSet>',
          '    <AdaptationSet mimeType="text/vtt" lang="en">',
          '      <Role value="subtitle"/><Role value="main"/>',
          '      <Representation id="sub"><BaseURL>s.vtt</BaseURL>',
          '      </Representation>',
          '    </AdaptationSet>',
          '    <AdaptationSet mimeType="text/vtt" lang="en">',
          '      <Role value="caption"/>',
          '      <Representation id="cc"><BaseURL>c.vtt</BaseURL>',
          '      </Representation>',
          '    </AdaptationSet>',
          '    <AdaptationSet mimeType="text/vtt" lang="fr">',
          '      <Role value="main"/>',
          '      <Representation id="fr"><BaseURL>f.vtt</BaseURL>',
          '      </Representation>',
          '    </AdaptationSet>',
          '  </Period>',
        ].join('\n');

        // Only the second period explicitly declares the subtitle role.
        const first = period.replace('<Role value="subtitle"/>', '');
        const source = `<MPD minBufferTime="PT1S">${first}${period}</MPD>`;
        fakeNetEngine.setResponseText('dummy://foo', source);
        const manifest = await parser.start('dummy://foo', playerInterface);
        const StreamUtils = shaka.util.StreamUtils;
        const tracks = manifest.textStreams.map(StreamUtils.textStreamToTrack);
        const [sub, cc, main] = manifest.textStreams;
        const select = (language, role) => {
          return shaka.util.StreamUtils.filterStreamsByTextPreferences(
              manifest.textStreams, [
                {language, role, format: '', forced: false},
              ]);
        };
        expect(sub.roles).toEqual(['main']);
        expect(cc.roles).toEqual([]);
        expect(main.kind).toBe('subtitle');
        expect(select('en', 'subtitle')).toEqual([sub]);
        expect(select('en', 'caption')).toEqual([cc]);
        expect(select('en', 'main')).toEqual([sub]);
        expect(select('en', '')).toEqual([cc]);
        expect(select('fr', 'subtitle')).toEqual([]);
        expect(StreamUtils.filterStreamsByTextPreferences(tracks, [
          {language: 'en', role: 'caption', format: '', forced: false},
        ])).toEqual([tracks[1]]);
      });

  it('adds an implied subtitle role when kind defaults to subtitle',
      async () => {
        // A text AdaptationSet with no Role/Accessibility elements at all
        // defaults its "kind" to subtitle, but historically left `roles`
        // empty, so nothing signaled that this was a subtitle track.
        const manifestText = [
          '<MPD minBufferTime="PT75S">',
          '  <Period id="1" duration="PT30S">',
          '    <AdaptationSet id="1" contentType="text">',
          '      <Representation id="text-en" mimeType="text/webvtt">',
          '        <BaseURL>t-en.vtt</BaseURL>',
          '      </Representation>',
          '    </AdaptationSet>',
          '    <AdaptationSet id="1" mimeType="video/mp4">',
          '      <Representation id="video-sd" width="640" height="480">',
          '        <BaseURL>v-sd.mp4</BaseURL>',
          '        <SegmentBase indexRange="100-200" />',
          '      </Representation>',
          '    </AdaptationSet>',
          '  </Period>',
          '</MPD>',
        ].join('\n');

        fakeNetEngine.setResponseText('dummy://foo', manifestText);
        /** @type {shaka.extern.Manifest} */
        const manifest = await parser.start('dummy://foo', playerInterface);
        const textStream = manifest.textStreams[0];
        expect(textStream.kind).toBe('subtitle');
        expect(textStream.roles).toEqual(['subtitle']);
      });

  it('adds an implied subtitle role for an explicit Role value="subtitle"',
      async () => {
        const manifestText = [
          '<MPD minBufferTime="PT75S">',
          '  <Period id="1" duration="PT30S">',
          '    <AdaptationSet id="1" contentType="text">',
          '      <Role schemeIdUri="urn:mpeg:dash:role:2011" ',
          '          value="subtitle" />',
          '      <Representation id="text-en" mimeType="text/webvtt">',
          '        <BaseURL>t-en.vtt</BaseURL>',
          '      </Representation>',
          '    </AdaptationSet>',
          '    <AdaptationSet id="1" mimeType="video/mp4">',
          '      <Representation id="video-sd" width="640" height="480">',
          '        <BaseURL>v-sd.mp4</BaseURL>',
          '        <SegmentBase indexRange="100-200" />',
          '      </Representation>',
          '    </AdaptationSet>',
          '  </Period>',
          '</MPD>',
        ].join('\n');

        fakeNetEngine.setResponseText('dummy://foo', manifestText);
        /** @type {shaka.extern.Manifest} */
        const manifest = await parser.start('dummy://foo', playerInterface);
        const textStream = manifest.textStreams[0];
        expect(textStream.kind).toBe('subtitle');
        expect(textStream.roles).toEqual(['subtitle']);
      });

  it('does not add an implied subtitle role when a Role already exists',
      async () => {
        // Explicit Role value="caption" overrides the default "subtitle"
        // kind, so the implied-subtitle-role branch must not fire. The
        // Role value that set "kind" isn't duplicated into `roles`, and
        // since there are no other Role/Accessibility values here, `roles`
        // stays empty.
        const manifestText = [
          '<MPD minBufferTime="PT75S">',
          '  <Period id="1" duration="PT30S">',
          '    <AdaptationSet id="1" contentType="text">',
          '      <Role schemeIdUri="urn:mpeg:dash:role:2011" ',
          '          value="caption" />',
          '      <Representation id="text-en" mimeType="text/webvtt">',
          '        <BaseURL>t-en.vtt</BaseURL>',
          '      </Representation>',
          '    </AdaptationSet>',
          '    <AdaptationSet id="1" mimeType="video/mp4">',
          '      <Representation id="video-sd" width="640" height="480">',
          '        <BaseURL>v-sd.mp4</BaseURL>',
          '        <SegmentBase indexRange="100-200" />',
          '      </Representation>',
          '    </AdaptationSet>',
          '  </Period>',
          '</MPD>',
        ].join('\n');

        fakeNetEngine.setResponseText('dummy://foo', manifestText);
        /** @type {shaka.extern.Manifest} */
        const manifest = await parser.start('dummy://foo', playerInterface);
        const textStream = manifest.textStreams[0];
        expect(textStream.kind).toBe('caption');
        expect(textStream.roles).toEqual([]);
      });

  it('supports HDR signaling via profiles', async () => {
    // (DASH-IF IOP v4.3 10.3.3.)
    const hdrProfile =
        'http://dashif.org/guidelines/dash-if-uhd#hevc-hdr-pq10';
    const manifestText = [
      `<MPD minBufferTime="PT75S" profiles="${hdrProfile}">`,
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation codecs="hvc1.2.4.L153.B0">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(1);
    const stream = manifest.variants[0].video;
    expect(stream.hdr).toBe('PQ');
  });

  it('supports HDR signaling via SupplementalProperty', async () => {
    // (DASH-IF IOP v4.3 6.2.5.1.)
    const hdrScheme = cicpScheme('TransferCharacteristics');
    const pq = 16;
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      `      <SupplementalProperty schemeIdUri="${hdrScheme}" value="${pq}" />`,
      '      <Representation codecs="hvc1.2.4.L150.90">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(1);
    const stream = manifest.variants[0].video;
    expect(stream.hdr).toBe('PQ');
  });

  it('supports SupplementalProperty MatrixCoefficients', async () => {
    // (DASH-IF IOP v4.3 6.2.5.1.)
    const scheme = cicpScheme('MatrixCoefficients');
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      `      <SupplementalProperty schemeIdUri="${scheme}" value="9" />`,
      '      <Representation codecs="hvc1.2.4.L153.B0">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(1);
  });

  it('supports SupplementalProperty ColourPrimaries', async () => {
    // (DASH-IF IOP v4.3 6.2.5.1.)
    const scheme = cicpScheme('ColourPrimaries');
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      `      <SupplementalProperty schemeIdUri="${scheme}" value="9" />`,
      '      <Representation codecs="hvc1.2.4.L153.B0">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(1);
    const stream = manifest.variants[0].video;
    expect(stream.colorGamut).toBe('rec2020');
  });

  it('supports HDR signaling via EssentialProperty', async () => {
    // (DASH-IF IOP v4.3 6.2.5.1.)
    const hdrScheme = cicpScheme('TransferCharacteristics');
    const hlg = 18;
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      `      <EssentialProperty schemeIdUri="${hdrScheme}" value="${hlg}" />`,
      '      <Representation codecs="hvc1.2.4.L153.B0">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(1);
    const stream = manifest.variants[0].video;
    expect(stream.hdr).toBe('HLG');
  });

  it('supports EssentialProperty MatrixCoefficients', async () => {
    // (DASH-IF IOP v4.3 6.2.5.1.)
    const hdrScheme = cicpScheme('MatrixCoefficients');
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      `      <EssentialProperty schemeIdUri="${hdrScheme}" value="9" />`,
      '      <Representation codecs="hvc1.2.4.L153.B0">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(1);
  });

  it('supports EssentialProperty ColourPrimaries', async () => {
    // (DASH-IF IOP v4.3 6.2.5.1.)
    const hdrScheme = cicpScheme('ColourPrimaries');
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      `      <EssentialProperty schemeIdUri="${hdrScheme}" value="9" />`,
      '      <Representation codecs="hvc1.2.4.L153.B0">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(1);
  });

  it('supports SDR signalling via EssentialProperty', async () => {
    // (DASH-IF IOP v4.3 6.2.5.1.)
    const scheme = cicpScheme('TransferCharacteristics');
    const sdrValues = [1, 6, 13, 14, 15];
    for (const value of sdrValues) {
      const manifestText = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="2" mimeType="video/mp4">',
        `      <EssentialProperty schemeIdUri="${scheme}" value="${value}" />`,
        '      <Representation codecs="avc1.640028">',
        '        <BaseURL>v-sd.mp4</BaseURL>',
        '        <SegmentBase indexRange="100-200" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '    <AdaptationSet id="3" mimeType="audio/mp4">',
        '      <Representation id="audio-en">',
        '        <BaseURL>a-en.mp4</BaseURL>',
        '        <SegmentBase indexRange="100-200" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', manifestText);

      /** @type {shaka.extern.Manifest} */
      // eslint-disable-next-line no-await-in-loop
      const manifest = await parser.start('https://foo', playerInterface);
      expect(manifest.variants.length).toBe(1);
      const stream = manifest.variants[0].video;
      expect(stream.hdr).toBe('SDR');
    }
  });

  it('signaling last segment number via SupplementalProperty', async () => {
    // (DASH-IF IOP v4.3 4.4.3.6.)
    const scheme = 'http://dashif.org/guidelines/last-segment-number';
    const value = 368;
    const manifestText = [
      '<MPD minBufferTime="PT75S" type="static">',
      '  <Period id="1" duration="PT0H12M14.167S">',
      '    <AdaptationSet id="2">',
      `      <SupplementalProperty schemeIdUri="${scheme}" value="${value}" />`,
      '      <Representation codecs="avc1.640028" mimeType="video/mp4">',
      '        <SegmentTemplate startNumber="1" media="m-$Number$.mp4"',
      '          initialization="i.mp4" timescale="12288" duration="24576"/>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(1);
    const stream = manifest.variants[0].video;
    await stream.createSegmentIndex();
    goog.asserts.assert(stream.segmentIndex, 'Null segmentIndex!');
    expect(Array.from(stream.segmentIndex).length).toBe(367);
  });

  it('Does not error when image adaptation sets are present', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet contentType="image" id="3">',
      '      <SegmentTemplate media="$Number$.jpg" ',
      '        duration="2" startNumber="1"/>',
      '      <Representation id="thumbnails" width="1024" height="1152">',
      `        <EssentialProperty schemeIdUri="${thumbnailScheme}" value="10x20"/>`, // eslint-disable-line @stylistic/max-len
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    const variant = manifest.variants[0];
    expect(variant.audio).toBeTruthy();
    expect(variant.video).toBeTruthy();
  });

  it('parse single representation of image adaptation sets', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet contentType="image" id="3">',
      '      <SegmentTemplate media="$Number$.jpg" ',
      '        duration="2" startNumber="1"/>',
      '      <Representation id="thumbnails" width="1024" height="1152">',
      `        <EssentialProperty schemeIdUri="${thumbnailScheme}" value="10x20"/>`, // eslint-disable-line @stylistic/max-len
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.imageStreams.length).toBe(1);
    expect(manifest.presentationTimeline.getMaxSegmentDuration()).toBe(1);
    const imageStream = manifest.imageStreams[0];
    expect(imageStream.width).toBe(1024);
    expect(imageStream.height).toBe(1152);
    expect(imageStream.tilesLayout).toBe('10x20');
  });


  it('parse multiple representation of image adaptation sets', async () => {
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>v-sd.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="3" mimeType="audio/mp4">',
      '      <Representation id="audio-en">',
      '        <BaseURL>a-en.mp4</BaseURL>',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet contentType="image" id="3">',
      '      <SegmentTemplate media="$Number$.jpg" ',
      '        duration="2" startNumber="1"/>',
      '      <Representation id="thumbnails" width="1024" height="1152">',
      `        <EssentialProperty schemeIdUri="${thumbnailScheme}" value="10x20"/>`, // eslint-disable-line @stylistic/max-len
      '      </Representation>',
      '      <Representation id="thumbnails" width="2048" height="1152">',
      `        <EssentialProperty schemeIdUri="${thumbnailScheme}" value="20x20"/>`, // eslint-disable-line @stylistic/max-len
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.imageStreams.length).toBe(2);
    const firstImageStream = manifest.imageStreams[0];
    expect(firstImageStream.width).toBe(1024);
    expect(firstImageStream.height).toBe(1152);
    expect(firstImageStream.tilesLayout).toBe('10x20');
    const secondImageStream = manifest.imageStreams[1];
    expect(secondImageStream.width).toBe(2048);
    expect(secondImageStream.height).toBe(1152);
    expect(secondImageStream.tilesLayout).toBe('20x20');
  });

  // Regression #2650 in v3.0.0
  // A later BaseURL was being applied to earlier Representations, specifically
  // in the context of SegmentTimeline.
  it('uses the correct BaseURL for SegmentTimeline', async () => {
    const manifestText = [
      '<MPD type="static">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <SegmentTemplate media="$Number$.mp4" startNumber="1">',
      '        <SegmentTimeline>',
      '          <S t="0" d="30" />',
      '        </SegmentTimeline>',
      '      </SegmentTemplate>',
      '      <Representation id="video-sd" width="640" height="480">',
      '        <BaseURL>http://example.com/r0/</BaseURL>',
      '      </Representation>',
      '      <Representation id="video-hd" width="1920" height="1080">',
      '        <BaseURL>http://example.com/r1/</BaseURL>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    const video0 = manifest.variants[0].video;
    await video0.createSegmentIndex();
    goog.asserts.assert(video0.segmentIndex, 'Null segmentIndex!');
    const segment0 = Array.from(video0.segmentIndex)[0];
    const uri0 = segment0.getUris()[0];

    const video1 = manifest.variants[1].video;
    await video1.createSegmentIndex();
    goog.asserts.assert(video1.segmentIndex, 'Null segmentIndex!');
    const segment1 = Array.from(video1.segmentIndex)[0];
    const uri1 = segment1.getUris()[0];

    expect(uri0).toBe('http://example.com/r0/1.mp4');
    expect(uri1).toBe('http://example.com/r1/1.mp4');
  });

  describe('Continuity Timelines', () => {
    it('are tagged correctly on the segment index for matching timelines',
        async () => {
          const manifestText = [
            `<MPD type="static">`,
            '  <Period id="1" duration="PT30S">',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <SegmentTemplate media="$Number$.mp4" presentationTimeOffset="0">', // eslint-disable-line @stylistic/max-len
            '        <SegmentTimeline>',
            '          <S t="0" d="30" />',
            '        </SegmentTimeline>',
            '      </SegmentTemplate>',
            '      <Representation id="2" width="640" height="480">',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '  <Period id="3" duration="PT30S">',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <SegmentTemplate media="$Number$.mp4" presentationTimeOffset="30">', // eslint-disable-line @stylistic/max-len
            '        <SegmentTimeline>',
            '          <S t="30" d="30" />',
            '        </SegmentTimeline>',
            '      </SegmentTemplate>',
            '      <Representation id="2" width="640" height="480">',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('https://foo', manifestText);

          /** @type {shaka.extern.Manifest} */
          const manifest = await parser.start('https://foo', playerInterface);

          const video0 = manifest.variants[0].video;
          await video0.createSegmentIndex();

          expect(video0.segmentIndex)
              .toBeInstanceOf(shaka.media.MetaSegmentIndex);

          if (video0.segmentIndex instanceof shaka.media.MetaSegmentIndex) {
            const continuityTimelines = [];
            video0.segmentIndex.forEachIndex((index) => {
              continuityTimelines.push(index.continuityTimeline());
            });

            expect(continuityTimelines).toEqual([0, 0]);
          }
        });

    it('are tagged correctly on the segment index for non-matching timelines',
        async () => {
          const manifestText = [
            `<MPD type="static">`,
            '  <Period id="1" duration="PT30S">',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <SegmentTemplate media="$Number$.mp4" presentationTimeOffset="0" startNumber="0">', // eslint-disable-line @stylistic/max-len
            '        <SegmentTimeline>',
            '          <S t="0" d="30" />',
            '        </SegmentTimeline>',
            '      </SegmentTemplate>',
            '      <Representation id="2" width="640" height="480">',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '  <Period id="3" duration="PT30S">',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <SegmentTemplate media="$Number$.mp4" presentationTimeOffset="0" startNumber="0">', // eslint-disable-line @stylistic/max-len
            '        <SegmentTimeline>',
            '          <S t="0" d="30" />',
            '        </SegmentTimeline>',
            '      </SegmentTemplate>',
            '      <Representation id="4" width="640" height="480">',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('https://foo', manifestText);

          /** @type {shaka.extern.Manifest} */
          const manifest = await parser.start('https://foo', playerInterface);

          const video0 = manifest.variants[0].video;
          await video0.createSegmentIndex();

          expect(video0.segmentIndex)
              .toBeInstanceOf(shaka.media.MetaSegmentIndex);

          if (video0.segmentIndex instanceof shaka.media.MetaSegmentIndex) {
            const continuityTimelines = [];
            video0.segmentIndex.forEachIndex((index) => {
              continuityTimelines.push(index.continuityTimeline());
            });
            expect(continuityTimelines).toEqual([0, 1]);
          }
        });

    it('are tagged correctly on the segment index for mixed timelines',
        async () => {
          const manifestText = [
            `<MPD type="static">`,
            '  <Period id="1" duration="PT30S">',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <SegmentTemplate media="$Number$.mp4" presentationTimeOffset="0" startNumber="0">', // eslint-disable-line @stylistic/max-len
            '        <SegmentTimeline>',
            '          <S t="0" d="30" />',
            '        </SegmentTimeline>',
            '      </SegmentTemplate>',
            '      <Representation id="2" width="640" height="480">',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '  <Period id="3" duration="PT30S">',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <SegmentTemplate media="$Number$.mp4" presentationTimeOffset="0" startNumber="0">', // eslint-disable-line @stylistic/max-len
            '        <SegmentTimeline>',
            '          <S t="0" d="30" />',
            '        </SegmentTimeline>',
            '      </SegmentTemplate>',
            '      <Representation id="4" width="640" height="480">',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '  <Period id="5" duration="PT30S">',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <SegmentTemplate media="$Number$.mp4" presentationTimeOffset="30">', // eslint-disable-line @stylistic/max-len
            '        <SegmentTimeline>',
            '          <S t="30" d="30" />',
            '        </SegmentTimeline>',
            '      </SegmentTemplate>',
            '      <Representation id="2" width="640" height="480">',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '  <Period id="6" duration="PT30S">',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <SegmentTemplate media="$Number$.mp4" presentationTimeOffset="0" startNumber="0">', // eslint-disable-line @stylistic/max-len
            '        <SegmentTimeline>',
            '          <S t="0" d="30" />',
            '        </SegmentTimeline>',
            '      </SegmentTemplate>',
            '      <Representation id="7" width="640" height="480">',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('https://foo', manifestText);

          /** @type {shaka.extern.Manifest} */
          const manifest = await parser.start('https://foo', playerInterface);

          const video0 = manifest.variants[0].video;
          await video0.createSegmentIndex();

          expect(video0.segmentIndex)
              .toBeInstanceOf(shaka.media.MetaSegmentIndex);

          if (video0.segmentIndex instanceof shaka.media.MetaSegmentIndex) {
            const continuityTimelines = [];
            video0.segmentIndex.forEachIndex((index) => {
              continuityTimelines.push(index.continuityTimeline());
            });
            expect(continuityTimelines).toEqual([0, 1, 0, 2]);
          }
        });
  });

  // b/179025415: A "future" period (past the segment availability window end)
  // would cause us to generate bogus segment references for that period.  This
  // would happen upon update (once per segment duration), but not on initial
  // load.
  it('creates no references for future Periods', async () => {
    // Pretend the live stream started 10 seconds ago.  This is long enough to
    // have segments (1s each), but not long enough to have segments in the
    // second period (30s into the live stream).
    const availabilityStartTimeMilliseconds = Date.now() - 10e3;
    const availabilityStartTime =
        (new Date(availabilityStartTimeMilliseconds)).toISOString();
    const manifestText = [
      `<MPD type="dynamic" availabilityStartTime="${availabilityStartTime}">`,
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <SegmentTemplate media="$Number$.mp4" duration="1" />',
      '      <Representation id="3" width="640" height="480">',
      '        <BaseURL>http://example.com/p1/</BaseURL>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '  <Period id="4" duration="PT30S">',
      '    <AdaptationSet id="5" mimeType="video/mp4">',
      '      <SegmentTemplate media="$Number$.mp4" duration="1" />',
      '      <Representation id="6" width="640" height="480">',
      '        <BaseURL>http://example.com/p2/</BaseURL>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    const video0 = manifest.variants[0].video;
    await video0.createSegmentIndex();

    // Wait two segment durations, so that the updateEvery callback fires.
    // In the original bug, we generated bogus references during update.
    await shaka.test.Util.delay(2);

    goog.asserts.assert(video0.segmentIndex, 'Null segmentIndex!');
    const segments = Array.from(video0.segmentIndex);

    // There should be some segments, but not more than the 30 that would appear
    // in the complete first period.
    expect(segments.length).toBeGreaterThan(0);
    expect(segments.length).toBeLessThanOrEqual(30);

    // We should also not find /p2/ (the second period URL) in any of them.
    const segmentUris = segments.map((s) => s.getUris()[0]);
    for (const uri of segmentUris) {
      expect(uri).not.toContain('/p2/');
    }
  });

  /**
   * @param {!Array<number>} periods Start time of multiple periods
   * @return {string}
   */
  function buildManifestWithPeriodStartTime(periods) {
    const mpdTemplate = [
      `<MPD type="dynamic"`,
      'availabilityStartTime="1970-01-01T00:00:00Z"',
      'timeShiftBufferDepth="PT10H">',
      '    %(periods)s',
      '</MPD>',
    ].join('\n');
    const periodTemplate = (id, period, duration) => {
      return [
        `    <Period id="${id}" start="PT${period}S">`,
        '        <AdaptationSet mimeType="video/mp4" lang="en" group="1">',
        '            <SegmentTemplate startNumber="1" media="l-$Number$.mp4">',
        '                <SegmentTimeline>',
        `                    <S t="0" d="${duration}" />`,
        '                </SegmentTimeline>',
        '            </SegmentTemplate>',
        '            <Representation id="1"/>',
        '        </AdaptationSet>',
        '    </Period>',
      ].join('\n');
    };
    const periodXmls = periods.map((period, i) => {
      const duration = i+1 === periods.length ? 10 : periods[i+1] - period;
      // Period start time as ID here. If we use index then there will be
      // periods with same period ID and different start time which are invalid.
      return periodTemplate(period, period, duration);
    });
    return sprintf(mpdTemplate, {
      periods: periodXmls.join('\n'),
    });
  }

  // Bug description: Inconsistent period start time in the manifests due
  // to failover triggered in backend servers

  // When one of the servers is down, the manifest will be served by other
  // redundant servers. The period start time might become out of sync
  // during the switch-over/recovery.

  it('skip periods that are earlier than max period start time', async () => {
    const sources = [
      buildManifestWithPeriodStartTime([5, 15]),
      buildManifestWithPeriodStartTime([6, 15]), // simulate out-of-sync of +1s
      buildManifestWithPeriodStartTime([4, 15]), // simulate out-of-sync of -1s
    ];
    const segments = [];

    for (const source of sources) {
      fakeNetEngine.setResponseText('https://foo', source);
      /** @type {shaka.extern.Manifest} */
      // eslint-disable-next-line no-await-in-loop
      const manifest = await parser.start('https://foo', playerInterface);
      const video = manifest.variants[0].video;
      // eslint-disable-next-line no-await-in-loop
      await video.createSegmentIndex();
      goog.asserts.assert(video.segmentIndex, 'Null segmentIndex!');
      segments.push(Array.from(video.segmentIndex));
    }

    // Expect identical segments
    expect(segments[0].length).toBe(2);
    expect(segments[1].length).toBe(2);
    expect(segments[0][0].startTime).toBe(5);
    expect(segments[1][0].startTime).toBe(5);
    expect(segments[0][1].startTime).toBe(15);
    expect(segments[1][1].startTime).toBe(15);
  });

  describe('Parses ServiceDescription', () => {
    it('with PlaybackRate and Latency', async () => {
      const source = [
        '<MPD minBufferTime="PT75S" type="dynamic"',
        '     availabilityStartTime="1970-01-01T00:00:00Z">',
        '  <ServiceDescription id="0">',
        '    <Latency max="4000" min="1000" referenceId="0" target="2000" />',
        '    <PlaybackRate max="1.10" min="0.95" />',
        '  </ServiceDescription>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', source);

      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);

      expect(manifest.serviceDescription.targetLatency).toBe(2);
      expect(manifest.serviceDescription.maxLatency).toBe(4);
      expect(manifest.serviceDescription.maxPlaybackRate).toBe(1.1);
      expect(manifest.serviceDescription.minLatency).toBe(1);
      expect(manifest.serviceDescription.minPlaybackRate).toBe(0.95);
    });

    it('and excludes missing attributes', async () => {
      const source = [
        '<MPD minBufferTime="PT75S" type="dynamic"',
        '     availabilityStartTime="1970-01-01T00:00:00Z">',
        '  <ServiceDescription id="0">',
        '    <Latency referenceId="0" target="2000" />',
        '    <PlaybackRate max="1.10" min="0.95" />',
        '  </ServiceDescription>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', source);

      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);

      expect(manifest.serviceDescription.targetLatency).toBe(2);
      expect(manifest.serviceDescription.maxLatency).toBeUndefined();
      expect(manifest.serviceDescription.maxPlaybackRate).toBe(1.1);
      expect(manifest.serviceDescription.minLatency).toBeUndefined();
      expect(manifest.serviceDescription.minPlaybackRate).toBe(0.95);
    });

    it('with ClientDataReporting CMCD parameters', async () => {
      const source = [
        '<MPD minBufferTime="PT75S" type="dynamic"',
        '     availabilityStartTime="1970-01-01T00:00:00Z">',
        '  <BaseURL serviceLocation="beta">https://cdn2.example.com/</BaseURL>',
        '  <ServiceDescription id="0">',
        '    <ClientDataReporting schemeIdUri="urn:mpeg:dash:cta-5004:2023"',
        '        serviceLocations="beta">',
        '      <CMCDParameters mode="header" keys="br bl cid"',
        '          contentID="c-1"/>',
        '    </ClientDataReporting>',
        '  </ServiceDescription>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', source);

      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);

      const reporting = manifest.serviceDescription.clientDataReporting;
      expect(reporting.serviceLocations).toEqual(['beta']);
      expect(reporting.serviceLocationBaseUris).toEqual([
        {serviceLocation: 'beta', uri: 'https://cdn2.example.com/'},
      ]);
      expect(reporting.cmcdParameters.mode).toBe('header');
      expect(reporting.cmcdParameters.keys).toEqual(['br', 'bl', 'cid']);
      expect(reporting.cmcdParameters.contentId).toBe('c-1');
      expect(manifest.serviceDescription.targetLatency).toBeUndefined();
    });

    it('resolves relative Location and BaseURL service locations once',
        async () => {
          // Location resolves against the manifest URI and BaseURL against
          // the updated manifest location, exactly like the request URIs
          // this parser builds, so the CMCD service-location filter can
          // match requests by prefix.
          const source = [
            '<MPD minBufferTime="PT75S" type="dynamic"',
            '     availabilityStartTime="1970-01-01T00:00:00Z">',
            '  <Location serviceLocation="mpd-next">',
            '    next/manifest.mpd',
            '  </Location>',
            '  <BaseURL serviceLocation="cdn">media/</BaseURL>',
            '  <ServiceDescription id="0">',
            '    <ClientDataReporting',
            '        schemeIdUri="urn:mpeg:dash:cta-5004:2023"',
            '        serviceLocations="mpd-next cdn">',
            '      <CMCDParameters keys="br"/>',
            '    </ClientDataReporting>',
            '  </ServiceDescription>',
            '</MPD>',
          ].join('\n');

          const manifestUri = 'https://example.com/dash/manifest.mpd';
          fakeNetEngine.setResponseText(manifestUri, source);

          /** @type {shaka.extern.Manifest} */
          const manifest = await parser.start(manifestUri, playerInterface);

          const reporting = manifest.serviceDescription.clientDataReporting;
          expect(reporting.serviceLocationBaseUris).toEqual([
            {
              serviceLocation: 'mpd-next',
              uri: 'https://example.com/dash/next/manifest.mpd',
            },
            {
              serviceLocation: 'cdn',
              uri: 'https://example.com/dash/next/media/',
            },
          ]);
        });

    it('ignores descriptions scoped to service-description events',
        async () => {
          const source = [
            '<MPD minBufferTime="PT75S" type="dynamic"',
            '     availabilityStartTime="1970-01-01T00:00:00Z">',
            '  <ServiceDescription id="1250">',
            '    <Scope schemeIdUri=',
            '        "urn:mpeg:dash:event:service-description:2024"/>',
            '    <Latency target="1250"/>',
            '    <ClientDataReporting',
            '        schemeIdUri="urn:mpeg:dash:cta-5004:2023">',
            '      <CMCDParameters keys="br"/>',
            '    </ClientDataReporting>',
            '  </ServiceDescription>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('https://foo', source);

          /** @type {shaka.extern.Manifest} */
          const manifest = await parser.start('https://foo', playerInterface);
          expect(manifest.serviceDescription).toBeNull();
        });
  });

  it('parses urn:mpeg:dash:chaining:2016', async () => {
    const source = [
      '<MPD minBufferTime="PT75S" type="dynamic"',
      '     availabilityStartTime="1970-01-01T00:00:00Z">',
      '  <SupplementalProperty schemeIdUri="urn:mpeg:dash:chaining:2016"',
      '    value="https://nextUrl" />',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', source);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    expect(manifest.nextUrl).toBe('https://nextUrl');
  });

  it('parses urn:mpeg:dash:ssr:2023', async () => { // eslint-disable-line @stylistic/max-len
    const manifestText = [
      '<MPD minBufferTime="PT75S">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation bandwidth="2" codecs="avc1.4d401f"',
      '          height="1080" width="1920">',
      '        <SegmentTemplate startNumber="1" media="l2-$Number$.mp4"',
      '          initialization="init.mp4" timescale="50" duration="100">',
      '          <SegmentTimeline>',
      '            <S t="0" d="100"/>',
      '            <S d="100"/>',
      '          </SegmentTimeline>',
      '        </SegmentTemplate>',
      '      </Representation>',
      '    </AdaptationSet>',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <EssentialProperty value="video_primary" ',
      '        schemeIdUri="urn:mpeg:dash:ssr:2023" />',
      '      <Representation bandwidth="1" codecs="avc1.4d401f"',
      '          height="720" width="1280">',
      '        <SegmentTemplate startNumber="1"',
      '          media="l-$Number$-p$SubNumber$.mp4"',
      '          initialization="init.mp4" timescale="50" duration="100">',
      '            <SegmentTimeline>',
      '              <S t="0" d="100" k="4"/>',
      '              <S d="100" k="4"/>',
      '            </SegmentTimeline>',
      '        </SegmentTemplate>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);
    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.variants.length).toBe(2);

    const normalStream = manifest.variants[0].video;
    expect(normalStream.width).toBe(1920);
    expect(normalStream.height).toBe(1080);
    expect(normalStream.fastSwitching).toBe(false);
    await normalStream.createSegmentIndex();
    goog.asserts.assert(normalStream.segmentIndex != null,
        'Null segmentIndex!');

    const firstNormalReference = normalStream.segmentIndex.get(0);
    expect(firstNormalReference.partialReferences.length).toBe(0);

    const stream = manifest.variants[1].video;
    expect(stream.width).toBe(1280);
    expect(stream.height).toBe(720);
    expect(stream.fastSwitching).toBe(true);
    await stream.createSegmentIndex();
    goog.asserts.assert(stream.segmentIndex != null,
        'Null segmentIndex!');

    const firstReference = stream.segmentIndex.get(0);
    expect(firstReference.partialReferences.length).toBe(4);
  });

  describe('parses partial segments correctly', () => {
    it('without cadence', async () => {
      const manifestText = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="1" mimeType="video/mp4">',
        '      <Representation bandwidth="1" codecs="avc1.4d401f">',
        '        <SegmentTemplate startNumber="1"',
        '          media="l-$Number$-p$SubNumber$.mp4"',
        '          initialization="init.mp4" timescale="50" duration="100">',
        '            <SegmentTimeline>',
        '              <S t="0" d="100" k="4"/>',
        '              <S d="100" k="4"/>',
        '            </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', manifestText);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);
      const stream = manifest.variants[0].video;
      await stream.createSegmentIndex();
      goog.asserts.assert(stream.segmentIndex != null, 'Null segmentIndex!');

      const firstReference = stream.segmentIndex.get(0);
      expect(firstReference.startTime).toBe(0);
      expect(firstReference.endTime).toBe(2);
      expect(firstReference.getUris()).toEqual([]);
      expect(firstReference.partialReferences.length).toBe(4);
      const firstPartialReference = firstReference.partialReferences[0];
      expect(firstPartialReference.startTime).toBe(0);
      expect(firstPartialReference.endTime).toBe(0.5);
      expect(firstPartialReference.getUris())
          .toEqual(['https://foo/l-1-p0.mp4']);
      const secondPartialReference = firstReference.partialReferences[1];
      expect(secondPartialReference.startTime).toBe(0.5);
      expect(secondPartialReference.endTime).toBe(1);
      expect(secondPartialReference.getUris())
          .toEqual(['https://foo/l-1-p1.mp4']);
      const thirdPartialReference = firstReference.partialReferences[2];
      expect(thirdPartialReference.startTime).toBe(1);
      expect(thirdPartialReference.endTime).toBe(1.5);
      expect(thirdPartialReference.getUris())
          .toEqual(['https://foo/l-1-p2.mp4']);
      const fourthPartialReference = firstReference.partialReferences[3];
      expect(fourthPartialReference.startTime).toBe(1.5);
      expect(fourthPartialReference.endTime).toBe(2);
      expect(fourthPartialReference.getUris())
          .toEqual(['https://foo/l-1-p3.mp4']);
    });

    it('with cadence equal to 1', async () => {
      const manifestText = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="1" mimeType="video/mp4">',
        '      <Representation bandwidth="1" codecs="avc1.4d401f">',
        '        <SegmentTemplate startNumber="1"',
        '          media="l-$Number$-p$SubNumber$.mp4"',
        '          initialization="init.mp4" timescale="50" duration="100">',
        '            <SegmentTimeline>',
        '              <S t="0" d="100" k="4"/>',
        '              <S d="100" k="4"/>',
        '            </SegmentTimeline>',
        '        </SegmentTemplate>',
        '        <SegmentSequenceProperties sapType="1" cadence="1"/>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', manifestText);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);
      const stream = manifest.variants[0].video;
      await stream.createSegmentIndex();
      goog.asserts.assert(stream.segmentIndex != null, 'Null segmentIndex!');

      const firstReference = stream.segmentIndex.get(0);
      const firstPartialReference = firstReference.partialReferences[0];
      expect(firstPartialReference.isIndependent()).toBeTruthy();
      const secondPartialReference = firstReference.partialReferences[1];
      expect(secondPartialReference.isIndependent()).toBeTruthy();
      const thirdPartialReference = firstReference.partialReferences[2];
      expect(thirdPartialReference.isIndependent()).toBeTruthy();
      const fourthPartialReference = firstReference.partialReferences[3];
      expect(fourthPartialReference.isIndependent()).toBeTruthy();
    });

    it('with cadence equal to 2', async () => {
      const manifestText = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="1" mimeType="video/mp4">',
        '      <SegmentSequenceProperties sapType="1" cadence="2"/>',
        '      <Representation bandwidth="1" codecs="avc1.4d401f">',
        '        <SegmentTemplate startNumber="1"',
        '          media="l-$Number$-p$SubNumber$.mp4"',
        '          initialization="init.mp4" timescale="50" duration="100">',
        '            <SegmentTimeline>',
        '              <S t="0" d="100" k="4"/>',
        '              <S d="100" k="4"/>',
        '            </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', manifestText);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);
      const stream = manifest.variants[0].video;
      await stream.createSegmentIndex();
      goog.asserts.assert(stream.segmentIndex != null, 'Null segmentIndex!');

      const firstReference = stream.segmentIndex.get(0);
      const firstPartialReference = firstReference.partialReferences[0];
      expect(firstPartialReference.isIndependent()).toBeTruthy();
      const secondPartialReference = firstReference.partialReferences[1];
      expect(secondPartialReference.isIndependent()).toBeFalsy();
      const thirdPartialReference = firstReference.partialReferences[2];
      expect(thirdPartialReference.isIndependent()).toBeTruthy();
      const fourthPartialReference = firstReference.partialReferences[3];
      expect(fourthPartialReference.isIndependent()).toBeFalsy();
    });

    it('with SegmentTemplate and $Number$', async () => {
      const manifestText = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="1" mimeType="video/mp4">',
        '      <Representation bandwidth="1" codecs="avc1.4d401f">',
        '        <SegmentTemplate startNumber="1" k="4"',
        '          media="l-$Number$-p$SubNumber$.mp4"',
        '          initialization="init.mp4" timescale="50" duration="100">',
        '        </SegmentTemplate>',
        '        <SegmentSequenceProperties sapType="1" cadence="1"/>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', manifestText);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);
      const stream = manifest.variants[0].video;
      await stream.createSegmentIndex();
      goog.asserts.assert(stream.segmentIndex != null, 'Null segmentIndex!');

      const firstReference = stream.segmentIndex.get(0);
      const firstPartialReference = firstReference.partialReferences[0];
      expect(firstPartialReference.isIndependent()).toBeTruthy();
      const secondPartialReference = firstReference.partialReferences[1];
      expect(secondPartialReference.isIndependent()).toBeTruthy();
      const thirdPartialReference = firstReference.partialReferences[2];
      expect(thirdPartialReference.isIndependent()).toBeTruthy();
      const fourthPartialReference = firstReference.partialReferences[3];
      expect(fourthPartialReference.isIndependent()).toBeTruthy();
    });
  });

  describe('supports ContentSteering', () => {
    it('with defaultServiceLocation', async () => {
      const manifestText = [
        '<MPD type="static">',
        '  <BaseURL serviceLocation="a">http://example.com/r0/</BaseURL>',
        '  <BaseURL serviceLocation="b">http://example.com/r1/</BaseURL>',
        '  <ContentSteering defaultServiceLocation="a,b" ',
        'queryBeforeStart="true">http://contentsteering</ContentSteering>',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="2" mimeType="video/mp4">',
        '      <SegmentTemplate media="$Number$.mp4" startNumber="1">',
        '        <SegmentTimeline>',
        '          <S t="0" d="30" />',
        '        </SegmentTimeline>',
        '      </SegmentTemplate>',
        '      <Representation id="video-sd" width="640" height="480">',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', manifestText);

      const contentSteering = JSON.stringify({
        'VERSION': 1,
        'TTL': 1,
        'RELOAD-URI': 'http://contentsteering/update',
        'PATHWAY-PRIORITY': [],
      });

      fakeNetEngine.setResponseText('http://contentsteering', contentSteering);

      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);

      const video0 = manifest.variants[0].video;
      await video0.createSegmentIndex();
      goog.asserts.assert(video0.segmentIndex, 'Null segmentIndex!');
      const segment0 = Array.from(video0.segmentIndex)[0];
      const uri0 = segment0.getUris()[0];
      const uri1 = segment0.getUris()[1];

      expect(uri0).toBe('http://example.com/r0/1.mp4');
      expect(uri1).toBe('http://example.com/r1/1.mp4');
    });

    it('without defaultServiceLocation', async () => {
      const manifestText = [
        '<MPD type="static">',
        '  <BaseURL serviceLocation="a">http://example.com/r0/</BaseURL>',
        '  <BaseURL serviceLocation="b">http://example.com/r1/</BaseURL>',
        '  <ContentSteering',
        'queryBeforeStart="true">http://contentsteering</ContentSteering>',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="2" mimeType="video/mp4">',
        '      <SegmentTemplate media="$Number$.mp4" startNumber="1">',
        '        <SegmentTimeline>',
        '          <S t="0" d="30" />',
        '        </SegmentTimeline>',
        '      </SegmentTemplate>',
        '      <Representation id="video-sd" width="640" height="480">',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', manifestText);

      const contentSteering = JSON.stringify({
        'VERSION': 1,
        'TTL': 1,
        'RELOAD-URI': 'http://contentsteering/update',
        'PATHWAY-PRIORITY': [
          'b',
          'a',
        ],
      });

      fakeNetEngine.setResponseText('http://contentsteering', contentSteering);

      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);

      const video0 = manifest.variants[0].video;
      await video0.createSegmentIndex();
      goog.asserts.assert(video0.segmentIndex, 'Null segmentIndex!');
      const segment0 = Array.from(video0.segmentIndex)[0];
      const uri0 = segment0.getUris()[0];
      const uri1 = segment0.getUris()[1];

      expect(uri0).toBe('http://example.com/r1/1.mp4');
      expect(uri1).toBe('http://example.com/r0/1.mp4');
    });

    it('with queryBeforeStart', async () => {
      const manifestText = [
        '<MPD type="static">',
        '  <BaseURL serviceLocation="a">http://example.com/r0/</BaseURL>',
        '  <BaseURL serviceLocation="b">http://example.com/r1/</BaseURL>',
        '  <ContentSteering defaultServiceLocation="b" ',
        'queryBeforeStart="true">http://contentsteering</ContentSteering>',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="2" mimeType="video/mp4">',
        '      <SegmentTemplate media="$Number$.mp4" startNumber="1">',
        '        <SegmentTimeline>',
        '          <S t="0" d="30" />',
        '        </SegmentTimeline>',
        '      </SegmentTemplate>',
        '      <Representation id="video-sd" width="640" height="480">',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', manifestText);

      const contentSteering = JSON.stringify({
        'VERSION': 1,
        'TTL': 1,
        'RELOAD-URI': 'http://contentsteering/update',
        'PATHWAY-PRIORITY': [
          'a',
        ],
      });

      fakeNetEngine.setResponseText('http://contentsteering', contentSteering);

      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);

      const video0 = manifest.variants[0].video;
      await video0.createSegmentIndex();
      goog.asserts.assert(video0.segmentIndex, 'Null segmentIndex!');
      const segment0 = Array.from(video0.segmentIndex)[0];
      expect(segment0.getUris().length).toBe(1);
      const uri0 = segment0.getUris()[0];

      expect(uri0).toBe('http://example.com/r0/1.mp4');
    });

    it('without queryBeforeStart', async () => {
      const manifestText = [
        '<MPD type="static">',
        '  <BaseURL serviceLocation="a">http://example.com/r0/</BaseURL>',
        '  <BaseURL serviceLocation="b">http://example.com/r1/</BaseURL>',
        '  <ContentSteering defaultServiceLocation="b">',
        'http://contentsteering</ContentSteering>',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="2" mimeType="video/mp4">',
        '      <SegmentTemplate media="$Number$.mp4" startNumber="1">',
        '        <SegmentTimeline>',
        '          <S t="0" d="30" />',
        '        </SegmentTimeline>',
        '      </SegmentTemplate>',
        '      <Representation id="video-sd" width="640" height="480">',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', manifestText);

      fakeNetEngine.setResponseText('http://contentsteering', 'foo');

      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);

      const video0 = manifest.variants[0].video;
      await video0.createSegmentIndex();
      goog.asserts.assert(video0.segmentIndex, 'Null segmentIndex!');
      const segment0 = Array.from(video0.segmentIndex)[0];
      expect(segment0.getUris().length).toBe(1);
      const uri0 = segment0.getUris()[0];

      expect(uri0).toBe('http://example.com/r1/1.mp4');
    });

    it('without serviceLocation in BaseURL', async () => {
      const manifestText = [
        '<MPD type="static">',
        '  <BaseURL>http://example.com/r0/</BaseURL>',
        '  <BaseURL>http://example.com/r1/</BaseURL>',
        '  <ContentSteering',
        'queryBeforeStart="true">http://contentsteering</ContentSteering>',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="2" mimeType="video/mp4">',
        '      <SegmentTemplate media="$Number$.mp4" startNumber="1">',
        '        <SegmentTimeline>',
        '          <S t="0" d="30" />',
        '        </SegmentTimeline>',
        '      </SegmentTemplate>',
        '      <Representation id="video-sd" width="640" height="480">',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', manifestText);

      fakeNetEngine.setResponseText('http://contentsteering', 'foo');

      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);

      const video0 = manifest.variants[0].video;
      await video0.createSegmentIndex();
      goog.asserts.assert(video0.segmentIndex, 'Null segmentIndex!');
      const segment0 = Array.from(video0.segmentIndex)[0];
      const uri0 = segment0.getUris()[0];
      const uri1 = segment0.getUris()[1];

      expect(uri0).toBe('http://example.com/r0/1.mp4');
      expect(uri1).toBe('http://example.com/r1/1.mp4');
    });

    it('specify MPD BaseURL and AdaptationSet BaseURL', async () => {
      const manifestText = [
        '<MPD type="static">',
        '  <BaseURL serviceLocation="a">http://example.com/r0/</BaseURL>',
        '  <BaseURL serviceLocation="b">http://example.com/r1/</BaseURL>',
        '  <ContentSteering defaultServiceLocation="a,b" ',
        'queryBeforeStart="true">http://contentsteering</ContentSteering>',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="2" mimeType="video/mp4">',
        '      <SegmentTemplate media="$Number$.mp4" startNumber="1">',
        '        <SegmentTimeline>',
        '          <S t="0" d="30" />',
        '        </SegmentTimeline>',
        '      </SegmentTemplate>',
        '      <Representation id="video-sd" width="640" height="480">',
        '      </Representation>',
        '    </AdaptationSet>',
        '    <AdaptationSet id="3" mimeType="audio/mp4">',
        '      <BaseURL serviceLocation="c">http://example.foo/r0/</BaseURL>',
        '      <BaseURL serviceLocation="d">http://example.foo/r1/</BaseURL>',
        '      <SegmentTemplate media="$Number$.mp4" startNumber="1">',
        '        <SegmentTimeline>',
        '          <S t="0" d="30" />',
        '        </SegmentTimeline>',
        '      </SegmentTemplate>',
        '      <Representation id="audio">',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', manifestText);

      const contentSteering = JSON.stringify({
        'VERSION': 1,
        'TTL': 1,
        'RELOAD-URI': 'http://contentsteering/update',
        'PATHWAY-PRIORITY': [
          'a',
          'c',
        ],
      });

      fakeNetEngine.setResponseText('http://contentsteering', contentSteering);

      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);

      const video0 = manifest.variants[0].video;
      await video0.createSegmentIndex();
      goog.asserts.assert(video0.segmentIndex, 'Null segmentIndex!');
      const videoSegment0 = Array.from(video0.segmentIndex)[0];
      expect(videoSegment0.getUris().length).toBe(1);
      const videoUri0 = videoSegment0.getUris()[0];

      expect(videoUri0).toBe('http://example.com/r0/1.mp4');

      const audio0 = manifest.variants[0].audio;
      await audio0.createSegmentIndex();
      goog.asserts.assert(audio0.segmentIndex, 'Null segmentIndex!');
      const audioSegment0 = Array.from(audio0.segmentIndex)[0];
      expect(audioSegment0.getUris().length).toBe(1);
      const audioUri0 = audioSegment0.getUris()[0];

      expect(audioUri0).toBe('http://example.foo/r0/1.mp4');
    });
  });

  it('counts gaps', async () => {
    const manifestText = [
      '<MPD type="static">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="video" bandwidth="1">',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '  <Period id="2" start="PT31S" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="video" bandwidth="1">',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    const manifest = await parser.start('https://foo', playerInterface);
    expect(manifest.gapCount).toBe(1);
  });

  it('supports dvb fonts', async () => {
    const manifestText = [
      '<MPD type="static">',
      '  <Period id="1" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <SupplementalProperty',
      '         schemeIdUri="urn:dvb:dash:fontdownload:2014"',
      '         value="1" dvb:url="foo.woff"',
      '         dvb:mimeType="application/font-woff" dvb:fontFamily="foo"/>',
      '      <Representation id="video" bandwidth="1">',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '  <Period id="2" start="PT31S" duration="PT30S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <EssentialProperty schemeIdUri="urn:dvb:dash:fontdownload:2014"',
      '         value="1" dvb:url="https://foo/foo2.woff"',
      '         dvb:mimeType="application/font-woff" dvb:fontFamily="foo2"/>',
      '      <Representation id="video" bandwidth="1">',
      '        <SegmentBase indexRange="100-200" />',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    await parser.start('https://foo', playerInterface);
    expect(addFontSpy).toHaveBeenCalledTimes(2);
    expect(addFontSpy).toHaveBeenCalledWith('foo', 'https://foo/foo.woff');
    expect(addFontSpy).toHaveBeenCalledWith('foo2', 'https://foo/foo2.woff');
  });

  // DASH: Annex I
  describe('supports flexible insertion of URL parameters', () => {
    it('with SegmentList', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <SupplementalProperty',
        '        schemeIdUri="urn:mpeg:dash:urlparam:2014"',
        '        xmlns:up="urn:mpeg:dash:schema:urlparam:2014">',
        '     <up:UrlQueryInfo queryTemplate="$querypart$&b=1"',
        '          useMPDUrlQuery="true"/>',
        '    </SupplementalProperty>',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentList startNumber="1" duration="10">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentURL media="s1.mp4" />',
        '        </SegmentList>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      expect(manifest.variants.length).toBe(1);

      const variant1 = manifest.variants[0];

      await variant1.video.createSegmentIndex();
      goog.asserts.assert(variant1.video.segmentIndex, 'Null segmentIndex!');

      const variant1Ref = Array.from(variant1.video.segmentIndex)[0];

      expect(variant1Ref.getUris()).toEqual(['https://foo/s1.mp4?a=1&b=1']);
      expect(variant1Ref.initSegmentReference.getUris())
          .toEqual(['https://foo/init.mp4?a=1&b=1']);
    });

    it('with SegmentTemplate', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <SupplementalProperty',
        '        schemeIdUri="urn:mpeg:dash:urlparam:2014"',
        '        xmlns:up="urn:mpeg:dash:schema:urlparam:2014">',
        '     <up:UrlQueryInfo queryTemplate="$querypart$"',
        '          useMPDUrlQuery="true"/>',
        '    </SupplementalProperty>',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      expect(manifest.variants.length).toBe(1);

      const variant1 = manifest.variants[0];

      await variant1.video.createSegmentIndex();
      goog.asserts.assert(variant1.video.segmentIndex, 'Null segmentIndex!');

      const variant1Ref = Array.from(variant1.video.segmentIndex)[0];

      expect(variant1Ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1']);
      expect(variant1Ref.initSegmentReference.getUris())
          .toEqual(['https://foo/init.mp4?a=1']);
    });

    it('with SupplementalProperty in AdaptationSet', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <SupplementalProperty',
        '          schemeIdUri="urn:mpeg:dash:urlparam:2014"',
        '          xmlns:up="urn:mpeg:dash:schema:urlparam:2014">',
        '       <up:UrlQueryInfo queryTemplate="$querypart$"',
        '            useMPDUrlQuery="true"/>',
        '      </SupplementalProperty>',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      expect(manifest.variants.length).toBe(1);

      const variant1 = manifest.variants[0];

      await variant1.video.createSegmentIndex();
      goog.asserts.assert(variant1.video.segmentIndex, 'Null segmentIndex!');

      const variant1Ref = Array.from(variant1.video.segmentIndex)[0];

      expect(variant1Ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1']);
      expect(variant1Ref.initSegmentReference.getUris())
          .toEqual(['https://foo/init.mp4?a=1']);
    });

    it('with EssentialProperty in AdaptationSet', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <EssentialProperty',
        '          schemeIdUri="urn:mpeg:dash:urlparam:2014"',
        '          xmlns:up="urn:mpeg:dash:schema:urlparam:2014">',
        '       <up:UrlQueryInfo queryTemplate="$querypart$"',
        '            useMPDUrlQuery="true"/>',
        '      </EssentialProperty>',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      expect(manifest.variants.length).toBe(1);

      const variant1 = manifest.variants[0];

      await variant1.video.createSegmentIndex();
      goog.asserts.assert(variant1.video.segmentIndex, 'Null segmentIndex!');

      const variant1Ref = Array.from(variant1.video.segmentIndex)[0];

      expect(variant1Ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1']);
      expect(variant1Ref.initSegmentReference.getUris())
          .toEqual(['https://foo/init.mp4?a=1']);
    });

    it('with SupplementalProperty in Representation', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SupplementalProperty',
        '            schemeIdUri="urn:mpeg:dash:urlparam:2014"',
        '            xmlns:up="urn:mpeg:dash:schema:urlparam:2014">',
        '          <up:UrlQueryInfo queryTemplate="$query:a$&b=foo"',
        '              useMPDUrlQuery="true"/>',
        '        </SupplementalProperty>',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      expect(manifest.variants.length).toBe(1);

      const variant1 = manifest.variants[0];

      await variant1.video.createSegmentIndex();
      goog.asserts.assert(variant1.video.segmentIndex, 'Null segmentIndex!');

      const variant1Ref = Array.from(variant1.video.segmentIndex)[0];

      expect(variant1Ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1&b=foo']);
      expect(variant1Ref.initSegmentReference.getUris())
          .toEqual(['https://foo/init.mp4?a=1&b=foo']);
    });

    it('with EssentialProperty in Representation', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <EssentialProperty',
        '            schemeIdUri="urn:mpeg:dash:urlparam:2014"',
        '            xmlns:up="urn:mpeg:dash:schema:urlparam:2014">',
        '          <up:UrlQueryInfo queryTemplate="$query:a$"',
        '              useMPDUrlQuery="true"/>',
        '        </EssentialProperty>',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      expect(manifest.variants.length).toBe(1);

      const variant1 = manifest.variants[0];

      await variant1.video.createSegmentIndex();
      goog.asserts.assert(variant1.video.segmentIndex, 'Null segmentIndex!');

      const variant1Ref = Array.from(variant1.video.segmentIndex)[0];

      expect(variant1Ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1']);
      expect(variant1Ref.initSegmentReference.getUris())
          .toEqual(['https://foo/init.mp4?a=1']);
    });

    it('supports urlparam:2016 ExtUrlQueryInfo', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SupplementalProperty',
        '            schemeIdUri="urn:mpeg:dash:urlparam:2016"',
        '            xmlns:up="urn:mpeg:dash:schema:urlparam:2016">',
        '          <up:ExtUrlQueryInfo queryTemplate="$query:a$&b=foo"',
        '              useMPDUrlQuery="true"/>',
        '        </SupplementalProperty>',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      const variant = manifest.variants[0];
      await variant.video.createSegmentIndex();
      goog.asserts.assert(variant.video.segmentIndex, 'Null segmentIndex!');
      const ref = Array.from(variant.video.segmentIndex)[0];
      expect(ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1&b=foo']);
    });

    it('uses @queryString as a parameter source', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SupplementalProperty',
        '            schemeIdUri="urn:mpeg:dash:urlparam:2014"',
        '            xmlns:up="urn:mpeg:dash:schema:urlparam:2014">',
        '          <up:UrlQueryInfo queryTemplate="$query:token$"',
        '              queryString="token=abc"/>',
        '        </SupplementalProperty>',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);
      const variant = manifest.variants[0];
      await variant.video.createSegmentIndex();
      goog.asserts.assert(variant.video.segmentIndex, 'Null segmentIndex!');
      const ref = Array.from(variant.video.segmentIndex)[0];
      expect(ref.getUris()).toEqual(['https://foo/l-1.mp4?token=abc']);
    });

    it('drops unknown $query:...$ identifiers instead of leaking them',
        async () => {
          const source = [
            '<MPD minBufferTime="PT75S">',
            '  <Period id="1" duration="PT30S">',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <Representation id="1" bandwidth="1">',
            '        <SupplementalProperty',
            '            schemeIdUri="urn:mpeg:dash:urlparam:2014"',
            '            xmlns:up="urn:mpeg:dash:schema:urlparam:2014">',
            '          <up:UrlQueryInfo queryTemplate="$query:missing$&b=foo"',
            '              useMPDUrlQuery="true"/>',
            '        </SupplementalProperty>',
            '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
            '            initialization="init.mp4">',
            '          <Initialization sourceURL="init.mp4" range="201-300" />',
            '          <SegmentTimeline>',
            '            <S t="0" d="30" />',
            '          </SegmentTimeline>',
            '        </SegmentTemplate>',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('https://foo?a=1', source);
          /** @type {shaka.extern.Manifest} */
          const manifest = await parser.start('https://foo?a=1', playerInterface);
          const variant = manifest.variants[0];
          await variant.video.createSegmentIndex();
          goog.asserts.assert(variant.video.segmentIndex, 'Null segmentIndex!');
          const ref = Array.from(variant.video.segmentIndex)[0];
          expect(ref.getUris()).toEqual(['https://foo/l-1.mp4?b=foo']);
        });

    it('concatenates the MPD query with @queryString', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SupplementalProperty',
        '            schemeIdUri="urn:mpeg:dash:urlparam:2014"',
        '            xmlns:up="urn:mpeg:dash:schema:urlparam:2014">',
        '          <up:UrlQueryInfo queryTemplate="$querypart$"',
        '              queryString="b=2" useMPDUrlQuery="true"/>',
        '        </SupplementalProperty>',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      const variant = manifest.variants[0];
      await variant.video.createSegmentIndex();
      goog.asserts.assert(variant.video.segmentIndex, 'Null segmentIndex!');
      const ref = Array.from(variant.video.segmentIndex)[0];
      expect(ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1&b=2']);
    });

    it('does not apply params when @queryTemplate is missing', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SupplementalProperty',
        '            schemeIdUri="urn:mpeg:dash:urlparam:2014"',
        '            xmlns:up="urn:mpeg:dash:schema:urlparam:2014">',
        '          <up:UrlQueryInfo useMPDUrlQuery="true"/>',
        '        </SupplementalProperty>',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      const variant = manifest.variants[0];
      await variant.video.createSegmentIndex();
      goog.asserts.assert(variant.video.segmentIndex, 'Null segmentIndex!');
      const ref = Array.from(variant.video.segmentIndex)[0];
      expect(ref.getUris()).toEqual(['https://foo/l-1.mp4']);
    });

    it('does not apply params without a parameter source', async () => {
      // @useMPDUrlQuery is false and there is no @queryString, so there is
      // nothing to insert even though a @queryTemplate is present.
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SupplementalProperty',
        '            schemeIdUri="urn:mpeg:dash:urlparam:2014"',
        '            xmlns:up="urn:mpeg:dash:schema:urlparam:2014">',
        '          <up:UrlQueryInfo queryTemplate="$querypart$"/>',
        '        </SupplementalProperty>',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      const variant = manifest.variants[0];
      await variant.video.createSegmentIndex();
      goog.asserts.assert(variant.video.segmentIndex, 'Null segmentIndex!');
      const ref = Array.from(variant.video.segmentIndex)[0];
      expect(ref.getUris()).toEqual(['https://foo/l-1.mp4']);
    });

    it('supports urlparam:2016 EssentialProperty in AdaptationSet',
        async () => {
          const source = [
            '<MPD minBufferTime="PT75S">',
            '  <Period id="1" duration="PT30S">',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <EssentialProperty',
            '          schemeIdUri="urn:mpeg:dash:urlparam:2016"',
            '          xmlns:up="urn:mpeg:dash:schema:urlparam:2016">',
            '        <up:ExtUrlQueryInfo queryTemplate="$querypart$"',
            '            useMPDUrlQuery="true"/>',
            '      </EssentialProperty>',
            '      <Representation id="1" bandwidth="1">',
            '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
            '            initialization="init.mp4">',
            '          <Initialization sourceURL="init.mp4" range="201-300" />',
            '          <SegmentTimeline>',
            '            <S t="0" d="30" />',
            '          </SegmentTimeline>',
            '        </SegmentTemplate>',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('https://foo?a=1', source);
          /** @type {shaka.extern.Manifest} */
          const manifest =
              await parser.start('https://foo?a=1', playerInterface);
          const variant = manifest.variants[0];
          await variant.video.createSegmentIndex();
          goog.asserts.assert(variant.video.segmentIndex, 'Null segmentIndex!');
          const ref = Array.from(variant.video.segmentIndex)[0];
          expect(ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1']);
        });

    it('supports urlparam:2016 at Period level', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <SupplementalProperty',
        '        schemeIdUri="urn:mpeg:dash:urlparam:2016"',
        '        xmlns:up="urn:mpeg:dash:schema:urlparam:2016">',
        '      <up:ExtUrlQueryInfo queryTemplate="$querypart$&b=1"',
        '          useMPDUrlQuery="true"/>',
        '    </SupplementalProperty>',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      const variant = manifest.variants[0];
      await variant.video.createSegmentIndex();
      goog.asserts.assert(variant.video.segmentIndex, 'Null segmentIndex!');
      const ref = Array.from(variant.video.segmentIndex)[0];
      expect(ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1&b=1']);
    });

    it('supports urlparam:2014 at MPD level', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <EssentialProperty',
        '      schemeIdUri="urn:mpeg:dash:urlparam:2014"',
        '      xmlns:up="urn:mpeg:dash:schema:urlparam:2014">',
        '    <up:UrlQueryInfo queryTemplate="$querypart$&b=1"',
        '        useMPDUrlQuery="true"/>',
        '  </EssentialProperty>',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      const variant = manifest.variants[0];
      await variant.video.createSegmentIndex();
      goog.asserts.assert(variant.video.segmentIndex, 'Null segmentIndex!');
      const ref = Array.from(variant.video.segmentIndex)[0];
      expect(ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1&b=1']);
    });

    it('supports urlparam:2016 at MPD level', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <SupplementalProperty',
        '      schemeIdUri="urn:mpeg:dash:urlparam:2016"',
        '      xmlns:up="urn:mpeg:dash:schema:urlparam:2016">',
        '    <up:ExtUrlQueryInfo queryTemplate="$querypart$"',
        '        useMPDUrlQuery="true"/>',
        '  </SupplementalProperty>',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <Initialization sourceURL="init.mp4" range="201-300" />',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      const variant = manifest.variants[0];
      await variant.video.createSegmentIndex();
      goog.asserts.assert(variant.video.segmentIndex, 'Null segmentIndex!');
      const ref = Array.from(variant.video.segmentIndex)[0];
      expect(ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1']);
    });
  });

  describe('RequestParam (urlparam:2025, DASH 6th ed.)', () => {
    /** @type {!jasmine.Spy} */
    let onTimelineRegionAddedSpy;

    beforeEach(() => {
      onTimelineRegionAddedSpy = jasmine.createSpy('onTimelineRegionAdded');
      playerInterface.onTimelineRegionAdded =
          shaka.test.Util.spyFunc(onTimelineRegionAddedSpy);
    });

    it('applies Period-level RequestParam to segment URLs', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <EssentialProperty schemeIdUri="urn:mpeg:dash:urlparam:2025"/>',
        '  <Period id="1" duration="PT30S">',
        '    <RequestParam queryTemplate="$querypart$&amp;b=1"',
        '        useMPDUrlQuery="true"/>',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      expect(manifest.variants.length).toBe(1);

      const variant1 = manifest.variants[0];
      await variant1.video.createSegmentIndex();
      goog.asserts.assert(variant1.video.segmentIndex, 'Null segmentIndex!');

      const variant1Ref = Array.from(variant1.video.segmentIndex)[0];
      expect(variant1Ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1&b=1']);
      expect(variant1Ref.initSegmentReference.getUris())
          .toEqual(['https://foo/init.mp4?a=1&b=1']);
    });

    it('applies AdaptationSet-level RequestParam to segment URLs', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <EssentialProperty schemeIdUri="urn:mpeg:dash:urlparam:2025"/>',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        // eslint-disable-next-line @stylistic/max-len
        '      <RequestParam queryTemplate="$querypart$" useMPDUrlQuery="true"/>',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      expect(manifest.variants.length).toBe(1);

      const variant1 = manifest.variants[0];
      await variant1.video.createSegmentIndex();
      goog.asserts.assert(variant1.video.segmentIndex, 'Null segmentIndex!');

      const variant1Ref = Array.from(variant1.video.segmentIndex)[0];
      expect(variant1Ref.getUris()).toEqual(['https://foo/l-1.mp4?a=1']);
      expect(variant1Ref.initSegmentReference.getUris())
          .toEqual(['https://foo/init.mp4?a=1']);
    });

    it('applies Representation-level RequestParam to segment URLs',
        async () => {
          const source = [
            '<MPD minBufferTime="PT75S">',
            '  <EssentialProperty schemeIdUri="urn:mpeg:dash:urlparam:2025"/>',
            '  <Period id="1" duration="PT30S">',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <Representation id="1" bandwidth="1">',
            '        <RequestParam queryTemplate="$query:a$&amp;b=foo"',
            '            useMPDUrlQuery="true"/>',
            '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
            '            initialization="init.mp4">',
            '          <SegmentTimeline>',
            '            <S t="0" d="30" />',
            '          </SegmentTimeline>',
            '        </SegmentTemplate>',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('https://foo?a=1', source);
          const manifest =
              await parser.start('https://foo?a=1', playerInterface);
          expect(manifest.variants.length).toBe(1);

          const variant1 = manifest.variants[0];
          await variant1.video.createSegmentIndex();
          goog.asserts.assert(
              variant1.video.segmentIndex, 'Null segmentIndex!');

          const variant1Ref = Array.from(variant1.video.segmentIndex)[0];
          expect(variant1Ref.getUris())
              .toEqual(['https://foo/l-1.mp4?a=1&b=foo']);
          expect(variant1Ref.initSegmentReference.getUris())
              .toEqual(['https://foo/init.mp4?a=1&b=foo']);
        });

    it('replaces unknown $...$ identifiers with empty string', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <EssentialProperty schemeIdUri="urn:mpeg:dash:urlparam:2025"/>',
        '  <Period id="1" duration="PT30S">',
        '    <RequestParam',
        '        queryTemplate=' +
        '"tok=$urn:example:state:token$&amp;$querypart$"',
        '        useMPDUrlQuery="true"/>',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo?a=1', source);
      const manifest = await parser.start('https://foo?a=1', playerInterface);
      expect(manifest.variants.length).toBe(1);

      const variant1 = manifest.variants[0];
      await variant1.video.createSegmentIndex();
      goog.asserts.assert(variant1.video.segmentIndex, 'Null segmentIndex!');

      const variant1Ref = Array.from(variant1.video.segmentIndex)[0];
      expect(variant1Ref.getUris()).toEqual(['https://foo/l-1.mp4?tok=&a=1']);
      expect(variant1Ref.initSegmentReference.getUris())
          .toEqual(['https://foo/init.mp4?tok=&a=1']);
    });

    // Annex I.4, Table I.5: the values for a player state that is not known.
    it('replaces player state parameters with their unknown values',
        async () => {
          const state = (name) => `$urn:mpeg:dash:state:${name}$`;
          // No @queryString and no @useMPDUrlQuery: the template's own content
          // is still inserted (see the Alternative MPD example in G.29.1).
          const template = [
            `d=${state('execution-delta#42')}`,
            `e=${state('expected-duration#42')}`,
            `c=${state('execution-count#42')}`,
            `p=${state('previous-state')}`,
            `l=${state('lang#audio')}`,
            `v=${state('video')}`,
          ].join('&amp;');
          const source = [
            '<MPD minBufferTime="PT75S">',
            '  <EssentialProperty schemeIdUri="urn:mpeg:dash:urlparam:2025"/>',
            '  <Period id="1" duration="PT30S">',
            `    <RequestParam queryTemplate="${template}"/>`,
            '    <AdaptationSet mimeType="video/mp4">',
            '      <Representation id="1" bandwidth="1">',
            '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
            '            initialization="init.mp4">',
            '          <SegmentTimeline>',
            '            <S t="0" d="30" />',
            '          </SegmentTimeline>',
            '        </SegmentTemplate>',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('https://foo', source);
          const manifest = await parser.start('https://foo', playerInterface);
          const variant = manifest.variants[0];
          await variant.video.createSegmentIndex();
          goog.asserts.assert(variant.video.segmentIndex, 'Null segmentIndex!');

          const ref = Array.from(variant.video.segmentIndex)[0];
          expect(ref.getUris()).toEqual([
            'https://foo/l-1.mp4?d=0&e=-1&c=-1&p=normal&l=und&v=',
          ]);
        });

    it('replaces player state parameters in @queryString', async () => {
      const source = [
        '<MPD minBufferTime="PT75S">',
        '  <EssentialProperty schemeIdUri="urn:mpeg:dash:urlparam:2025"/>',
        '  <Period id="1" duration="PT30S">',
        '    <RequestParam queryTemplate="$querypart$"',
        '        queryString=' +
        '"a=$urn:mpeg:dash:state:execution-count#1$&amp;b=$urn:x$"/>',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation id="1" bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
        '            initialization="init.mp4">',
        '          <SegmentTimeline>',
        '            <S t="0" d="30" />',
        '          </SegmentTimeline>',
        '        </SegmentTemplate>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', source);
      const manifest = await parser.start('https://foo', playerInterface);
      const variant = manifest.variants[0];
      await variant.video.createSegmentIndex();
      goog.asserts.assert(variant.video.segmentIndex, 'Null segmentIndex!');

      const ref = Array.from(variant.video.segmentIndex)[0];
      expect(ref.getUris()).toEqual(['https://foo/l-1.mp4?a=-1&b=']);
    });

    it('concatenates the MPD query with RequestParam @queryString',
        async () => {
          const source = [
            '<MPD minBufferTime="PT75S">',
            '  <EssentialProperty schemeIdUri="urn:mpeg:dash:urlparam:2025"/>',
            '  <Period id="1" duration="PT30S">',
            '    <RequestParam queryTemplate="$querypart$"',
            '        queryString="b=2" useMPDUrlQuery="true"/>',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <Representation id="1" bandwidth="1">',
            '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
            '            initialization="init.mp4">',
            '          <SegmentTimeline>',
            '            <S t="0" d="30" />',
            '          </SegmentTimeline>',
            '        </SegmentTemplate>',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('https://foo?a=1', source);
          const manifest =
              await parser.start('https://foo?a=1', playerInterface);
          const variant1 = manifest.variants[0];
          await variant1.video.createSegmentIndex();
          goog.asserts.assert(
              variant1.video.segmentIndex, 'Null segmentIndex!');
          const variant1Ref = Array.from(variant1.video.segmentIndex)[0];
          expect(variant1Ref.getUris())
              .toEqual(['https://foo/l-1.mp4?a=1&b=2']);
        });

    it('appends chaining RequestParam params to nextUrl', async () => {
      const source = [
        '<MPD minBufferTime="PT75S" type="dynamic"',
        '     availabilityStartTime="1970-01-01T00:00:00Z">',
        '  <RequestParam includeInRequests="chaining"',
        '      queryTemplate="$querypart$" useMPDUrlQuery="true"/>',
        '  <SupplementalProperty schemeIdUri="urn:mpeg:dash:chaining:2016"',
        '      value="https://next.example.com/manifest.mpd"/>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('dummy://foo?tok=abc', source);
      const manifest =
          await parser.start('dummy://foo?tok=abc', playerInterface);

      expect(manifest.nextUrl).toBe(
          'https://next.example.com/manifest.mpd?tok=abc');
    });

    it('does not modify nextUrl when no chaining RequestParam present',
        async () => {
          const source = [
            '<MPD minBufferTime="PT75S" type="dynamic"',
            '     availabilityStartTime="1970-01-01T00:00:00Z">',
            '  <SupplementalProperty schemeIdUri="urn:mpeg:dash:chaining:2016"',
            '      value="https://next.example.com/manifest.mpd"/>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('dummy://foo?tok=abc', source);
          const manifest =
              await parser.start('dummy://foo?tok=abc', playerInterface);

          expect(manifest.nextUrl)
              .toBe('https://next.example.com/manifest.mpd');
        });

    it('uses altmpd RequestParam for alternativeMPD:insert events',
        async () => {
          const source = [
            '<MPD>',
            '  <Period id="1" duration="PT30S">',
            '    <EventStream schemeIdUri=' +
            '"urn:mpeg:dash:event:alternativeMPD:insert:2025">',
            '      <RequestParam includeInRequests="altmpd"',
            '          queryTemplate="$querypart$" useMPDUrlQuery="true"/>',
            '      <Event id="1" presentationTime="0" duration="1"/>',
            '    </EventStream>',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <Representation bandwidth="1">',
            '        <SegmentTemplate startNumber="1" media="s$Number$.mp4"',
            '                         duration="2" />',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('dummy://foo?tok=abc', source);
          await parser.start('dummy://foo?tok=abc', playerInterface);

          expect(onTimelineRegionAddedSpy).toHaveBeenCalledTimes(1);
          const region = onTimelineRegionAddedSpy.calls.mostRecent().args[0];
          expect(region.urlParams).toEqual(jasmine.any(Function));
          expect(region.urlParams()).toBe('tok=abc');
        });

    it('uses altmpd RequestParam for alternativeMPD:replace events',
        async () => {
          const source = [
            '<MPD>',
            '  <Period id="1" duration="PT30S">',
            '    <EventStream schemeIdUri=' +
            '"urn:mpeg:dash:event:alternativeMPD:replace:2025">',
            '      <RequestParam includeInRequests="altmpd"',
            '          queryTemplate="$querypart$" useMPDUrlQuery="true"/>',
            '      <Event id="1" presentationTime="0" duration="1"/>',
            '    </EventStream>',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <Representation bandwidth="1">',
            '        <SegmentTemplate startNumber="1" media="s$Number$.mp4"',
            '                         duration="2" />',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('dummy://foo?tok=abc', source);
          await parser.start('dummy://foo?tok=abc', playerInterface);

          expect(onTimelineRegionAddedSpy).toHaveBeenCalledTimes(1);
          const region = onTimelineRegionAddedSpy.calls.mostRecent().args[0];
          expect(region.urlParams).toEqual(jasmine.any(Function));
          expect(region.urlParams()).toBe('tok=abc');
        });

    it('gives the player state to altmpd RequestParam', async () => {
      const source = [
        '<MPD>',
        '  <Period id="1" duration="PT30S">',
        '    <EventStream schemeIdUri=' +
        '"urn:mpeg:dash:event:alternativeMPD:replace:2025">',
        '      <RequestParam includeInRequests="altmpd"',
        '          queryTemplate=' +
        '"d=$urn:mpeg:dash:state:execution-delta#1$&amp;' +
        'c=$urn:mpeg:dash:state:execution-count#1$"/>',
        '      <Event id="1" presentationTime="0" duration="1"/>',
        '    </EventStream>',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="s$Number$.mp4"',
        '                         duration="2" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('dummy://foo', source);
      await parser.start('dummy://foo', playerInterface);

      expect(onTimelineRegionAddedSpy).toHaveBeenCalledTimes(1);
      const region = onTimelineRegionAddedSpy.calls.mostRecent().args[0];
      // Without a state resolver, the values of an unknown state.
      expect(region.urlParams()).toBe('d=0&c=-1');
      const resolver = jasmine.createSpy('resolver').and.callFake(
          (name, key) => name == 'execution-delta' ? '2.5' : null);
      expect(region.urlParams(shaka.test.Util.spyFunc(resolver)))
          .toBe('d=2.5&c=-1');
      expect(resolver).toHaveBeenCalledWith('execution-delta', '1');
      expect(resolver).toHaveBeenCalledWith('execution-count', '1');
    });

    it('uses callback RequestParam for callback events', async () => {
      const source = [
        '<MPD>',
        '  <Period id="1" duration="PT30S">',
        '    <EventStream schemeIdUri="urn:mpeg:dash:event:callback:2015">',
        '      <RequestParam includeInRequests="callback"',
        '          queryTemplate="$querypart$" useMPDUrlQuery="true"/>',
        '      <Event id="1" presentationTime="0" duration="1"/>',
        '    </EventStream>',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="s$Number$.mp4"',
        '                         duration="2" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('dummy://foo?tok=abc', source);
      await parser.start('dummy://foo?tok=abc', playerInterface);

      expect(onTimelineRegionAddedSpy).toHaveBeenCalledTimes(1);
      const region = onTimelineRegionAddedSpy.calls.mostRecent().args[0];
      expect(region.urlParams).toEqual(jasmine.any(Function));
      expect(region.urlParams()).toBe('tok=abc');
    });

    it('ignores altmpd RequestParam for unrelated event schemes', async () => {
      const source = [
        '<MPD>',
        '  <Period id="1" duration="PT30S">',
        '    <EventStream schemeIdUri="http://example.com/custom">',
        '      <RequestParam includeInRequests="altmpd"',
        '          queryTemplate="$querypart$" useMPDUrlQuery="true"/>',
        '      <Event id="1" presentationTime="0" duration="1"/>',
        '    </EventStream>',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation bandwidth="1">',
        '        <SegmentTemplate startNumber="1" media="s$Number$.mp4"',
        '                         duration="2" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('dummy://foo?tok=abc', source);
      await parser.start('dummy://foo?tok=abc', playerInterface);

      expect(onTimelineRegionAddedSpy).toHaveBeenCalledTimes(1);
      const region = onTimelineRegionAddedSpy.calls.mostRecent().args[0];
      expect(region.urlParams).toBeUndefined();
    });

    it('appends steering RequestParam params to ContentSteering URL',
        async () => {
          const source = [
            '<MPD type="static">',
            '  <RequestParam includeInRequests="steering"',
            '      queryTemplate="$querypart$" useMPDUrlQuery="true"/>',
            '  <ContentSteering queryBeforeStart="true">',
            '    https://steering.example.com/manifest',
            '  </ContentSteering>',
            '  <Period id="1" duration="PT30S">',
            '    <AdaptationSet mimeType="video/mp4">',
            '      <Representation bandwidth="1">',
            '        <SegmentTemplate media="s$Number$.mp4"',
            '            startNumber="1" duration="5"/>',
            '      </Representation>',
            '    </AdaptationSet>',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          const contentSteering = JSON.stringify({
            'VERSION': 1,
            'TTL': 300,
            'PATHWAY-PRIORITY': [],
          });

          fakeNetEngine.setResponseText(
              'https://foo.example.com/mpd?tok=abc', source);
          fakeNetEngine.setResponseText(
              'https://steering.example.com/manifest?tok=abc', contentSteering);

          await parser.start(
              'https://foo.example.com/mpd?tok=abc', playerInterface);

          const steeringType =
              shaka.net.NetworkingEngine.RequestType.CONTENT_STEERING;
          const steeringCall = fakeNetEngine.request.calls.all().find(
              (call) => call.args[0] === steeringType);
          expect(steeringCall).toBeDefined();
          expect(steeringCall.args[1].uris[0])
              .toBe('https://steering.example.com/manifest?tok=abc');
        });

    it('gives the player state to steering RequestParam', async () => {
      const source = [
        '<MPD type="static">',
        '  <RequestParam includeInRequests="steering"',
        '      queryTemplate="v=$urn:mpeg:dash:state:video$"/>',
        '  <ContentSteering queryBeforeStart="true">',
        '    https://steering.example.com/manifest',
        '  </ContentSteering>',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet mimeType="video/mp4">',
        '      <Representation bandwidth="1">',
        '        <SegmentTemplate media="s$Number$.mp4"',
        '            startNumber="1" duration="5"/>',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      const contentSteering = JSON.stringify({
        'VERSION': 1,
        'TTL': 300,
        'PATHWAY-PRIORITY': [],
      });

      fakeNetEngine.setResponseText('https://foo.example.com/mpd', source);
      fakeNetEngine.setResponseText(
          'https://steering.example.com/manifest?v=avc1.4d002a,420000',
          contentSteering);
      playerInterface.urlParamsStateResolver =
          (name, key) => name == 'video' ? 'avc1.4d002a,420000' : null;

      await parser.start('https://foo.example.com/mpd', playerInterface);

      const steeringType =
          shaka.net.NetworkingEngine.RequestType.CONTENT_STEERING;
      const steeringCall = fakeNetEngine.request.calls.all().find(
          (call) => call.args[0] === steeringType);
      expect(steeringCall).toBeDefined();
      expect(steeringCall.args[1].uris[0])
          .toBe('https://steering.example.com/manifest?v=avc1.4d002a,420000');
    });
  });

  it('mixing SegmentTemplate-SegmentTimeline with SegmentTemplate-numbering', async () => { // eslint-disable-line @stylistic/max-len
    const manifestText = [
      '<MPD type="static">',
      '  <Period id="1" duration="PT2S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="3" width="640" height="480">',
      '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4">',
      '          <SegmentTimeline>',
      '            <S t="0" d="2" />',
      '          </SegmentTimeline>',
      '        </SegmentTemplate>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '  <Period id="4" duration="PT30S">',
      '    <AdaptationSet id="5" mimeType="video/mp4">',
      '      <SegmentTemplate media="$Number$.mp4" duration="1" />',
      '      <Representation id="6" width="640" height="480" />',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    const timeline = manifest.presentationTimeline;
    expect(timeline.getSeekRangeStart()).toBe(0);
    expect(timeline.getSeekRangeEnd()).toBe(32);
  });

  it('mixing SegmentTemplate-numbering with SegmentTemplate-SegmentTimeline', async () => { // eslint-disable-line @stylistic/max-len
    const manifestText = [
      '<MPD type="static">',
      '  <Period id="4" duration="PT30S">',
      '    <AdaptationSet id="5" mimeType="video/mp4">',
      '      <SegmentTemplate media="$Number$.mp4" duration="1" />',
      '      <Representation id="6" width="640" height="480" />',
      '    </AdaptationSet>',
      '  </Period>',
      '  <Period id="1" duration="PT2S">',
      '    <AdaptationSet id="2" mimeType="video/mp4">',
      '      <Representation id="3" width="640" height="480">',
      '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4">',
      '          <SegmentTimeline>',
      '            <S t="0" d="2" />',
      '          </SegmentTimeline>',
      '        </SegmentTemplate>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    const timeline = manifest.presentationTimeline;
    expect(timeline.getSeekRangeStart()).toBe(0);
    expect(timeline.getSeekRangeEnd()).toBe(32);
  });

  it('supports scte214:supplementalCodecs', async () => {
    const manifestText = [
      '<MPD type="static" xmlns:scte214="urn:scte:dash:scte214-extensions">',
      '  <Period id="0" duration="PT2S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="2" width="640" height="480"',
      '          codecs="av01.0.04M.10.0.111.09.16.09.0"',
      '          scte214:supplementalCodecs="dav1.10.01">',
      '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4">',
      '          <SegmentTimeline>',
      '            <S t="0" d="2" />',
      '          </SegmentTimeline>',
      '        </SegmentTemplate>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    expect(manifest.variants.length).toBe(2);
    expect(manifest.textStreams.length).toBe(0);

    const video1 = manifest.variants[0] && manifest.variants[0].video;
    expect(video1.codecs).toBe('av01.0.04M.10.0.111.09.16.09.0');

    const video2 = manifest.variants[1] && manifest.variants[1].video;
    expect(video2.codecs).toBe('dav1.10.01');
  });

  it('ignore scte214:supplementalCodecs by config', async () => {
    const manifestText = [
      '<MPD type="static" xmlns:scte214="urn:scte:dash:scte214-extensions">',
      '  <Period id="0" duration="PT2S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <Representation id="2" width="640" height="480"',
      '          codecs="av01.0.04M.10.0.111.09.16.09.0"',
      '          scte214:supplementalCodecs="dav1.10.01">',
      '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4">',
      '          <SegmentTimeline>',
      '            <S t="0" d="2" />',
      '          </SegmentTimeline>',
      '        </SegmentTemplate>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    const config = shaka.util.PlayerConfiguration.createDefault().manifest;
    config.ignoreSupplementalCodecs = true;
    parser.configure(config);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    expect(manifest.variants.length).toBe(1);
    expect(manifest.textStreams.length).toBe(0);

    const video1 = manifest.variants[0] && manifest.variants[0].video;
    expect(video1.codecs).toBe('av01.0.04M.10.0.111.09.16.09.0');
  });

  it('parses ProducerReferenceTime', async () => {
    const manifestText = [
      '<MPD type="static">',
      '  <Period id="0" duration="PT2S">',
      '    <AdaptationSet id="1" mimeType="video/mp4">',
      '      <ProducerReferenceTime presentationTime="52431344916"',
      '                             wallClockTime="2025-04-09T14:53:43.797Z">',
      '        <UTCTiming schemeIdUri="urn:mpeg:dash:utc:http-iso:2014"/>',
      '      </ProducerReferenceTime>',
      '      <Representation id="2" width="640" height="480">',
      '        <SegmentTemplate startNumber="1" media="l-$Number$.mp4"',
      '                         timescale="10000000">',
      '          <SegmentTimeline>',
      '            <S t="0" d="20000000" />',
      '          </SegmentTimeline>',
      '        </SegmentTemplate>',
      '      </Representation>',
      '    </AdaptationSet>',
      '  </Period>',
      '</MPD>',
    ].join('\n');

    fakeNetEngine.setResponseText('https://foo', manifestText);

    /** @type {shaka.extern.Manifest} */
    const manifest = await parser.start('https://foo', playerInterface);

    const programStartTime = 1744205180.662;
    const expectedEvent = {
      type: shaka.util.FakeEvent.EventName.Prft,
      detail: {
        wallClockTime: 1744210423797,
        programStartDate: new Date(programStartTime * 1000),
      },
    };

    expect(onEventSpy).toHaveBeenCalledWith(
        jasmine.objectContaining(expectedEvent));

    const timeline = manifest.presentationTimeline;
    expect(timeline.getInitialProgramDateTime()).toBe(programStartTime);
  });

  describe('supports ImportedMPD (Linked Periods, DASH 6th ed. §5.3.2.6)',
      () => {
        // Minimal static MPD returned when an ImportedMPD URL is fetched.
        // Mirrors the structure of the real livesim2 namibia_ad MPD:
        //   mediaPresentationDuration / Period duration = 10 s
        //   SegmentTemplate: timescale=12288, segment duration=24576 → 2 s/seg
        //   5 segments total per period.
        const importedMpdSource = [
          '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="static"',
          '    mediaPresentationDuration="PT10S">',
          '  <Period duration="PT10S">',
          '    <AdaptationSet mimeType="video/mp4" segmentAlignment="true">',
          '      <SegmentTemplate media="$RepresentationID$/$Number$.m4s"',
          '          initialization="$RepresentationID$/init.mp4"',
          '          timescale="12288" startNumber="1" duration="24576"/>',
          '      <Representation id="V1" bandwidth="1000"',
          '          codecs="avc1.64001E" width="640" height="360"/>',
          '    </AdaptationSet>',
          '  </Period>',
          '</MPD>',
        ].join('\n');

        // List MPD with a single Linked Period.
        const singlePeriodListMpd = [
          '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="list"',
          '    minBufferTime="PT1S">',
          '  <Period id="1">',
          '    <ImportedMPD>https://imported/manifest.mpd</ImportedMPD>',
          '  </Period>',
          '</MPD>',
        ].join('\n');

        beforeEach(() => {
          fakeNetEngine
              .setResponseText('https://foo', singlePeriodListMpd)
              .setResponseText('https://imported/manifest.mpd', importedMpdSource);
        });

        it('resolves ImportedMPD and creates video variants', async () => {
          const manifest = await parser.start('https://foo', playerInterface);
          expect(manifest.variants.length).toBe(1);
          expect(manifest.variants[0].video).not.toBeNull();
        });

        it('segment URIs are resolved relative to the imported MPD URL',
            async () => {
              const manifest = await parser.start('https://foo', playerInterface);
              const video = manifest.variants[0].video;
              await video.createSegmentIndex();

              goog.asserts.assert(video.segmentIndex, 'Null segmentIndex!');
              const refs = Array.from(video.segmentIndex);
              expect(refs.length).toBe(5);

              // BaseURL = 'https://imported/manifest.mpd'
              // → directory base = 'https://imported/'
              // → segment V1/1.m4s resolves to 'https://imported/V1/1.m4s'
              expect(refs[0].getUris()).toEqual(['https://imported/V1/1.m4s']);
              expect(refs[4].getUris()).toEqual(['https://imported/V1/5.m4s']);
            });

        it('init segment URI is resolved relative to the imported MPD URL',
            async () => {
              const manifest = await parser.start('https://foo', playerInterface);
              const video = manifest.variants[0].video;
              await video.createSegmentIndex();

              goog.asserts.assert(video.segmentIndex, 'Null segmentIndex!');
              const ref = Array.from(video.segmentIndex)[0];
              expect(ref.initSegmentReference.getUris())
                  .toEqual(['https://imported/V1/init.mp4']);
            });

        it('period duration is inherited from the imported MPD', async () => {
          const manifest = await parser.start('https://foo', playerInterface);
          // Total presentation duration must equal the imported period's 10 s.
          expect(manifest.presentationTimeline.getDuration()).toBe(10);
        });

        it('segment timing spans the full period duration', async () => {
          const manifest = await parser.start('https://foo', playerInterface);
          const video = manifest.variants[0].video;
          await video.createSegmentIndex();

          goog.asserts.assert(video.segmentIndex, 'Null segmentIndex!');
          const refs = Array.from(video.segmentIndex);
          // First segment starts at 0 s.
          expect(refs[0].startTime).toBeCloseTo(0, 6);
          // Each segment is 2 s (24576 / 12288).
          expect(refs[0].endTime).toBeCloseTo(2, 6);
          // Last segment ends at 10 s.
          expect(refs[4].endTime).toBeCloseTo(10, 6);
        });

        it('makes one network request to fetch the imported MPD', async () => {
          await parser.start('https://foo', playerInterface);
          expect(fakeNetEngine.request).toHaveBeenCalledWith(
              shaka.net.NetworkingEngine.RequestType.MANIFEST,
              jasmine.objectContaining(
                  {uris: ['https://imported/manifest.mpd']}),
              jasmine.objectContaining({
                type: shaka.net.NetworkingEngine.AdvancedRequestType
                    .LINKED_MPD,
              }));
        });

        it('two linked periods produce correct total duration', async () => {
          // Second imported MPD (same structure, different Representation id).
          const importedMpd2 =
              importedMpdSource.replace(/V1/g, 'V2');
          fakeNetEngine
              .setResponseText('https://foo', [
                '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="list"',
                '    minBufferTime="PT1S">',
                '  <Period id="1">',
                '    <ImportedMPD>https://imported/manifest.mpd</ImportedMPD>',
                '  </Period>',
                '  <Period id="2">',
                '    <ImportedMPD>https://imported2/manifest.mpd</ImportedMPD>',
                '  </Period>',
                '</MPD>',
              ].join('\n'))
              .setResponseText(
                  'https://imported2/manifest.mpd', importedMpd2);

          const manifest = await parser.start('https://foo', playerInterface);
          // Two 10 s periods → total 20 s.
          expect(manifest.presentationTimeline.getDuration()).toBe(20);
        });

        it('two linked periods expose segments for both periods', async () => {
          const importedMpd2 = importedMpdSource.replace(/V1/g, 'V2');
          fakeNetEngine
              .setResponseText('https://foo', [
                '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="list"',
                '    minBufferTime="PT1S">',
                '  <Period id="1">',
                '    <ImportedMPD>https://imported/manifest.mpd</ImportedMPD>',
                '  </Period>',
                '  <Period id="2">',
                '    <ImportedMPD>https://imported2/manifest.mpd</ImportedMPD>',
                '  </Period>',
                '</MPD>',
              ].join('\n'))
              .setResponseText(
                  'https://imported2/manifest.mpd', importedMpd2);

          const manifest = await parser.start('https://foo', playerInterface);
          const video = manifest.variants[0].video;
          await video.createSegmentIndex();

          goog.asserts.assert(video.segmentIndex, 'Null segmentIndex!');
          const refs = Array.from(video.segmentIndex);
          // 5 segments per period × 2 periods = 10 total.
          expect(refs.length).toBe(10);

          // Period 1 segments start at 0; Period 2 segments start at 10 s.
          expect(refs[0].startTime).toBeCloseTo(0, 6);
          expect(refs[4].endTime).toBeCloseTo(10, 6);
          expect(refs[5].startTime).toBeCloseTo(10, 6);
          expect(refs[9].endTime).toBeCloseTo(20, 6);

          // Period 1 segments use https://imported/ base URL.
          expect(refs[0].getUris()).toEqual(['https://imported/V1/1.m4s']);
          // Period 2 segments use https://imported2/ base URL.
          expect(refs[5].getUris()).toEqual(['https://imported2/V2/1.m4s']);
        });

        it('EventStream children from the list MPD are preserved', async () => {
          const listMpdWithEvent = [
            '<MPD xmlns="urn:mpeg:dash:schema:mpd:2011" type="list"',
            '    minBufferTime="PT1S">',
            '  <EssentialProperty schemeIdUri="urn:mpeg:dash:urlparam:2025"/>',
            '  <Period id="1">',
            '    <ImportedMPD>https://imported/manifest.mpd</ImportedMPD>',
            '    <EventStream schemeIdUri="urn:mpeg:dash:event:callback:2015"',
            '        value="1" timescale="1000">',
            '      <Event presentationTime="0" id="1">',
            '        https://example.com/beacon/impression',
            '      </Event>',
            '    </EventStream>',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          const onTimelineRegionAdded =
              jasmine.createSpy('onTimelineRegionAdded');
          playerInterface.onTimelineRegionAdded =
              shaka.test.Util.spyFunc(onTimelineRegionAdded);
          fakeNetEngine.setResponseText('https://foo', listMpdWithEvent);

          await parser.start('https://foo', playerInterface);
          // The EventStream callback event from the list MPD must fire.
          expect(onTimelineRegionAdded).toHaveBeenCalled();
        });
      });

  describe('Preselection', () => {
    const preselectionScheme = 'urn:mpeg:dash:preselection:2016';
    const channelScheme =
        'urn:mpeg:dash:23003:3:audio_channel_configuration:2011';

    /**
     * A Period with one video AdaptationSet and one AC-4 audio AdaptationSet
     * whose presentations are multiplexed at the elementary-stream level.
     * The audio AdaptationSet is marked with a preselection descriptor of the
     * given property type, and two Preselection elements describe the two
     * audio experiences.
     *
     * @param {string} descriptorProperty
     * @return {string}
     */
    const makeFatStreamManifest = (descriptorProperty) => {
      return [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="1" mimeType="video/mp4">',
        '      <Representation id="v" bandwidth="1">',
        '        <SegmentTemplate media="v-$Number$.mp4" duration="1" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '    <AdaptationSet id="2" mimeType="audio/mp4"',
        '        codecs="ac-4.02.01.00">',
        `      <${descriptorProperty} schemeIdUri="${preselectionScheme}" />`,
        '      <Representation id="a" bandwidth="1">',
        '        <SegmentTemplate media="a-$Number$.mp4" duration="1" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '    <Preselection id="10" tag="1" lang="en"',
        '        preselectionComponents="2" codecs="ac-4.02.01.01">',
        `      <AudioChannelConfiguration schemeIdUri="${channelScheme}"`,
        '          value="2"/>',
        '      <Label>English dialogue</Label>',
        '      <Role schemeIdUri="urn:mpeg:dash:role:2011" value="main"/>',
        '    </Preselection>',
        '    <Preselection id="20" tag="2" lang="es"',
        '        preselectionComponents="2" codecs="ac-4.02.01.02">',
        `      <AudioChannelConfiguration schemeIdUri="${channelScheme}"`,
        '          value="6"/>',
        '      <Label>Spanish dub</Label>',
        '      <Role schemeIdUri="urn:mpeg:dash:role:2011" value="dub"/>',
        '    </Preselection>',
        '  </Period>',
        '</MPD>',
      ].join('\n');
    };

    it('creates a track per Preselection element', async () => {
      fakeNetEngine.setResponseText(
          'https://foo', makeFatStreamManifest('EssentialProperty'));
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);

      // The essential preselection descriptor means the AdaptationSet is only
      // consumable through its Preselections, so exactly one variant per
      // Preselection is exposed.
      expect(manifest.variants.length).toBe(2);

      const english = manifest.variants
          .map((variant) => variant.audio)
          .find((audio) => audio.language == 'en');
      expect(english).toEqual(jasmine.objectContaining({
        originalId: 'a_preselection_10',
        language: 'en',
        label: 'English dialogue',
        codecs: 'ac-4.02.01.01',
        channelsCount: 2,
        roles: ['main'],
        primary: true,
        preselection: {id: '10', tag: '1'},
      }));

      const spanish = manifest.variants
          .map((variant) => variant.audio)
          .find((audio) => audio.language == 'es');
      expect(spanish).toEqual(jasmine.objectContaining({
        originalId: 'a_preselection_20',
        language: 'es',
        label: 'Spanish dub',
        codecs: 'ac-4.02.01.02',
        channelsCount: 6,
        roles: ['dub'],
        primary: false,
        preselection: {id: '20', tag: '2'},
      }));
    });

    it('keeps the plain track with a supplemental descriptor', async () => {
      fakeNetEngine.setResponseText(
          'https://foo', makeFatStreamManifest('SupplementalProperty'));
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);

      // The supplemental preselection descriptor means the AdaptationSet is
      // also consumable on its own, so its plain track is exposed along with
      // one track per Preselection.
      expect(manifest.variants.length).toBe(3);
      const codecs = manifest.variants
          .map((variant) => variant.audio.codecs)
          .sort();
      expect(codecs).toEqual(
          ['ac-4.02.01.00', 'ac-4.02.01.01', 'ac-4.02.01.02']);
    });

    it('keeps sets with an essential single-set descriptor', async () => {
      const manifestText = [
        '<MPD minBufferTime="PT75S">',
        '  <Period id="1" duration="PT30S">',
        '    <AdaptationSet id="1" mimeType="video/mp4">',
        '      <Representation id="v" bandwidth="1">',
        '        <SegmentTemplate media="v-$Number$.mp4" duration="1" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '    <AdaptationSet id="2" mimeType="audio/mp4" codecs="ac-4.02.01.00"',
        '        lang="en">',
        `      <EssentialProperty schemeIdUri="${preselectionScheme}"`,
        '          value="1,2" />',
        '      <Representation id="a" bandwidth="1">',
        '        <SegmentTemplate media="a-$Number$.mp4" duration="1" />',
        '      </Representation>',
        '    </AdaptationSet>',
        '  </Period>',
        '</MPD>',
      ].join('\n');

      fakeNetEngine.setResponseText('https://foo', manifestText);
      /** @type {shaka.extern.Manifest} */
      const manifest = await parser.start('https://foo', playerInterface);

      // The AdaptationSet is itself the complete experience of the
      // Preselection defined by its own descriptor, so it is exposed as-is
      // rather than dropped as carrying an unrecognized EssentialProperty.
      expect(manifest.variants.length).toBe(1);
      expect(manifest.variants[0].audio.codecs).toBe('ac-4.02.01.00');
      expect(manifest.variants[0].audio.preselection)
          .toEqual({id: '1', tag: '1'});
    });

    it('ignores sets only consumable through unsupported Preselections',
        async () => {
          // Two audio components in separate AdaptationSets combined by
          // multi-set Preselections (ISO/IEC 23009-1 Annex G.16), which are
          // not supported yet.
          const manifestText = [
            '<MPD minBufferTime="PT75S">',
            '  <Period id="1" duration="PT30S">',
            '    <AdaptationSet id="1" mimeType="video/mp4">',
            '      <Representation id="v" bandwidth="1">',
            '        <SegmentTemplate media="v-$Number$.mp4" duration="1" />',
            '      </Representation>',
            '    </AdaptationSet>',
            '    <AdaptationSet id="2" mimeType="audio/mp4"',
            '        codecs="mhm2.0x0C">',
            `      <EssentialProperty schemeIdUri="${preselectionScheme}" />`,
            '      <Representation id="a1" bandwidth="1">',
            '        <SegmentTemplate media="a1-$Number$.mp4" duration="1" />',
            '      </Representation>',
            '    </AdaptationSet>',
            '    <AdaptationSet id="3" mimeType="audio/mp4" lang="en"',
            '        codecs="mhm2.0x0C">',
            `      <EssentialProperty schemeIdUri="${preselectionScheme}" />`,
            '      <Representation id="a2" bandwidth="1">',
            '        <SegmentTemplate media="a2-$Number$.mp4" duration="1" />',
            '      </Representation>',
            '    </AdaptationSet>',
            '    <Preselection id="1" tag="1" lang="en"',
            '        preselectionComponents="2 3" />',
            '  </Period>',
            '</MPD>',
          ].join('\n');

          fakeNetEngine.setResponseText('https://foo', manifestText);
          /** @type {shaka.extern.Manifest} */
          const manifest = await parser.start('https://foo', playerInterface);

          // The audio AdaptationSets cannot be consumed on their own and the
          // multi-set Preselection is not supported, so only video remains.
          expect(manifest.variants.length).toBe(1);
          expect(manifest.variants[0].audio).toBe(null);
          expect(manifest.variants[0].video).toBeTruthy();
        });
  });
});
