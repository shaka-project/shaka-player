/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('VastInterstitialParser', () => {
  /**
   * The tracking events of each type, one for each of its URLs, in any
   * order.
   *
   * @param {!Object<string, !Array<string>>} tracking
   * @return {?}
   */
  function trackingEvents(tracking) {
    const events = [];
    for (const type of Object.keys(tracking)) {
      for (const url of tracking[type]) {
        events.push({type, urls: [url]});
      }
    }
    return jasmine.arrayWithExactContents(events);
  }

  const TXml = shaka.util.TXml;
  const VastInterstitialParser = shaka.ads.VastInterstitialParser;

  const linearVast = [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<VAST version="3.0">',
    '<Ad id="5925573263">',
    '<InLine>',
    '<Error>error_url</Error>',
    '<Error>error_url2</Error>',
    '<Impression>impression_url</Impression>',
    '<Impression>impression_url2</Impression>',
    '<Creatives>',
    '<Creative id="138381721867" sequence="1">',
    '<Linear>',
    '<Duration>00:00:10</Duration>',
    '<TrackingEvents>',
    '<Tracking event="start">start_url</Tracking>',
    '<Tracking event="start">start_url2</Tracking>',
    '<Tracking event="firstQuartile">firstQuartile_url</Tracking>',
    '<Tracking event="midpoint">midpoint_url</Tracking>',
    '<Tracking event="thirdQuartile">thirdQuartile_url</Tracking>',
    '<Tracking event="complete">complete_url</Tracking>',
    '<Tracking event="skip">skip_url</Tracking>',
    '<Tracking event="resume">resume_url</Tracking>',
    '<Tracking event="pause">pause_url</Tracking>',
    '<Tracking event="mute">mute_url</Tracking>',
    '<Tracking event="unmute">unmute_url</Tracking>',
    '</TrackingEvents>',
    '<VideoClicks>',
    '<ClickThrough id="1">',
    '<![CDATA[ foo.bar ]]>',
    '</ClickThrough>',
    '<ClickTracking id="1">click_tracking</ClickTracking>',
    '</VideoClicks>',
    '<MediaFiles>',
    '<MediaFile bitrate="140" delivery="progressive" ',
    'height="360" type="video/mp4" width="640">',
    '<![CDATA[test.mp4]]>',
    '</MediaFile>',
    '</MediaFiles>',
    '</Linear>',
    '</Creative>',
    '</Creatives>',
    '</InLine>',
    '</Ad>',
    '</VAST>',
  ].join('');

  /**
   * @param {string} xmlString
   * @return {!shaka.extern.xml.Node}
   */
  function parseVast(xmlString) {
    const node = TXml.parseXmlString(xmlString, 'VAST');
    goog.asserts.assert(node, 'Should have a VAST node!');
    return node;
  }

  describe('parseVastToInterstitials', () => {
    it('parses a linear ad as a pre-roll for a null time', async () => {
      const interstitials = await VastInterstitialParser
          .parseVastToInterstitials(parseVast(linearVast), null);

      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: '5925573263',
        groupId: null,
        startTime: 0,
        endTime: null,
        uri: 'test.mp4',
        mimeType: 'video/mp4',
        isSkippable: false,
        skipOffset: null,
        skipFor: null,
        canJump: false,
        resumeOffset: 0,
        playoutLimit: null,
        once: true,
        pre: true,
        post: false,
        timelineRange: false,
        loop: false,
        layouts: [],
        clickThroughUrl: 'foo.bar',
        tracking: trackingEvents({
          impression: ['impression_url', 'impression_url2'],
          clickTracking: ['click_tracking'],
          start: ['start_url', 'start_url2'],
          firstQuartile: ['firstQuartile_url'],
          midpoint: ['midpoint_url'],
          thirdQuartile: ['thirdQuartile_url'],
          complete: ['complete_url'],
          skip: ['skip_url'],
          error: ['error_url', 'error_url2'],
          resume: ['resume_url'],
          pause: ['pause_url'],
          mute: ['mute_url'],
          unmute: ['unmute_url'],
        }),
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);
    });

    it('parses every tracking event, with the offset of progress', async () => {
      const vast = [
        '<VAST version="4.0">',
        '<Ad id="1">',
        '<InLine>',
        '<Creatives>',
        '<Creative>',
        '<Linear>',
        '<Duration>00:00:20.000</Duration>',
        '<TrackingEvents>',
        '<Tracking event="creativeView">creative_view_url</Tracking>',
        '<Tracking event="loaded">loaded_url</Tracking>',
        '<Tracking event="progress" offset="00:00:05">five_url</Tracking>',
        '<Tracking event="progress" offset="25%">quarter_url</Tracking>',
        '<Tracking event="progress">no_offset_url</Tracking>',
        '<Tracking event="progress" offset="bad">bad_offset_url</Tracking>',
        '<Tracking>no_event_url</Tracking>',
        '</TrackingEvents>',
        '<MediaFiles>',
        '<MediaFile delivery="progressive" type="video/mp4">',
        '<![CDATA[test.mp4]]>',
        '</MediaFile>',
        '</MediaFiles>',
        '</Linear>',
        '</Creative>',
        '</Creatives>',
        '</InLine>',
        '</Ad>',
        '</VAST>',
      ].join('');
      const interstitials = await VastInterstitialParser
          .parseVastToInterstitials(parseVast(vast), null);

      expect(interstitials.length).toBe(1);
      expect(interstitials[0].tracking).toEqual([
        {type: 'creativeView', urls: ['creative_view_url']},
        {type: 'loaded', urls: ['loaded_url']},
        {type: 'progress', offset: 5, urls: ['five_url']},
        {type: 'progress', offset: 5, urls: ['quarter_url']},
      ]);
    });

    it('uses currentTime as the start time for a mid-roll', async () => {
      const interstitials = await VastInterstitialParser
          .parseVastToInterstitials(parseVast(linearVast), 5);

      expect(interstitials.length).toBe(1);
      expect(interstitials[0].startTime).toBe(5);
      expect(interstitials[0].pre).toBe(false);
      expect(interstitials[0].post).toBe(false);
    });

    it('parses a linear ad as a post-roll for an infinite time', async () => {
      const interstitials = await VastInterstitialParser
          .parseVastToInterstitials(parseVast(linearVast), Infinity);

      expect(interstitials.length).toBe(1);
      expect(interstitials[0].pre).toBe(false);
      expect(interstitials[0].post).toBe(true);
    });

    it('parses a non-linear ad as an overlay', async () => {
      const vast = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<VAST version="3.0">',
        '<Ad id="5925573263">',
        '<InLine>',
        '<Error>error_url</Error>',
        '<Impression>impression_url</Impression>',
        '<Creatives>',
        '<Creative id="138381721867" sequence="1">',
        '<NonLinearAds>',
        '<TrackingEvents>',
        '<Tracking event="start">start_url</Tracking>',
        '<Tracking event="firstQuartile">firstQuartile_url</Tracking>',
        '<Tracking event="midpoint">midpoint_url</Tracking>',
        '<Tracking event="thirdQuartile">thirdQuartile_url</Tracking>',
        '<Tracking event="complete">complete_url</Tracking>',
        '<Tracking event="skip">skip_url</Tracking>',
        '<Tracking event="resume">resume_url</Tracking>',
        '<Tracking event="pause">pause_url</Tracking>',
        '<Tracking event="mute">mute_url</Tracking>',
        '<Tracking event="unmute">unmute_url</Tracking>',
        '</TrackingEvents>',
        '<NonLinear width="535" height="80" minSuggestedDuration="00:00:05">',
        '<StaticResource creativeType="image/png">',
        '<![CDATA[test.png]]>',
        '</StaticResource>',
        '<NonLinearClickThrough>',
        '<![CDATA[foo.bar]]>',
        '</NonLinearClickThrough>',
        '<NonLinearClickTracking>click_tracking</NonLinearClickTracking>',
        '</NonLinear>',
        '</NonLinearAds>',
        '</Creative>',
        '</Creatives>',
        '</InLine>',
        '</Ad>',
        '</VAST>',
      ].join('');

      const interstitials = await VastInterstitialParser
          .parseVastToInterstitials(parseVast(vast), null);

      expect(interstitials.length).toBe(1);
      /** @type {!shaka.ads.Interstitial} */
      const expectedInterstitial = {
        id: '5925573263',
        groupId: null,
        startTime: 0,
        endTime: null,
        uri: 'test.png',
        mimeType: 'image/png',
        isSkippable: false,
        skipOffset: null,
        skipFor: null,
        canJump: false,
        resumeOffset: 0,
        playoutLimit: 5,
        once: true,
        pre: true,
        post: false,
        timelineRange: false,
        loop: false,
        overlay: {
          viewport: {
            x: 0,
            y: 0,
          },
          topLeft: {
            x: 0,
            y: 0,
          },
          size: {
            x: 535,
            y: 80,
          },
        },
        // A banner of 535x80 pixels of a 1920x1080 picture, centered across
        // the bottom.
        layouts: [{
          linear: false,
          area: shaka.ads.LayoutRenderer.Area.PICTURE,
          primary: {
            viewport: null,
            zDepth: 0,
          },
          assets: [{
            uri: 'test.png',
            mimeType: 'image/png',
            viewport: {
              top: 82.59,
              right: 36.07,
              bottom: 10,
              left: 36.07,
            },
            width: 0,
            height: 0,
            zDepth: 1,
            fit: shaka.ads.LayoutRenderer.Fit.SCALE_DOWN,
            volume: 0,
            background: null,
          }],
        }],
        layoutOptions: [{
          type: 'lowerThirdOverlay',
          layout: {
            assets: [{
              type: 'image/png',
              uri: 'test.png',
              viewport: '82.59 36.07 10 36.07',
              fit: 'scaleDown',
            }],
          },
        }],
        clickThroughUrl: 'foo.bar',
        tracking: trackingEvents({
          impression: ['impression_url'],
          clickTracking: ['click_tracking'],
          start: ['start_url'],
          firstQuartile: ['firstQuartile_url'],
          midpoint: ['midpoint_url'],
          thirdQuartile: ['thirdQuartile_url'],
          complete: ['complete_url'],
          skip: ['skip_url'],
          error: ['error_url'],
          resume: ['resume_url'],
          pause: ['pause_url'],
          mute: ['mute_url'],
          unmute: ['unmute_url'],
        }),
      };
      expect(interstitials[0]).toEqual(expectedInterstitial);

      // The application is given the banner as its layout, which is not
      // played in place of the content.
      const adBreak = shaka.ads.PublicInterstitial.toAdBreak(interstitials[0]);
      const ad = adBreak.ads[0];
      expect(ad.uri).toBeNull();
      expect(ad.layouts).toEqual(expectedInterstitial.layoutOptions);
    });

    describe('non-linear resource selection', () => {
      /**
       * @param {string} resources
       * @return {!Promise<!Array<shaka.ads.Interstitial>>}
       */
      function parseResources(resources) {
        const vast = '<VAST><Ad><InLine><Creatives><Creative><NonLinearAds>' +
            '<NonLinear width="300" height="50">' + resources +
            '</NonLinear></NonLinearAds></Creative></Creatives></InLine>' +
            '</Ad></VAST>';
        return VastInterstitialParser.parseVastToInterstitials(
            parseVast(vast), /* currentTime= */ 0);
      }

      it('uses an external iframe URL verbatim', async () => {
        const ads = await parseResources('<IFrameResource>' +
            '<![CDATA[https://ads.example/frame?a=1&b=2]]></IFrameResource>');
        expect(ads).toEqual([jasmine.objectContaining({
          uri: 'https://ads.example/frame?a=1&b=2',
          mimeType: 'text/html',
        })]);
      });

      it('prefers inline HTML over an iframe', async () => {
        const ads = await parseResources(
            '<IFrameResource>https://ads.example/frame</IFrameResource>' +
            '<HTMLResource><![CDATA[<b>Ad</b>]]></HTMLResource>');
        expect(ads).toEqual([jasmine.objectContaining({
          uri: 'data:text/html;charset=UTF-8,%3Cb%3EAd%3C%2Fb%3E',
          mimeType: 'text/html',
        })]);
      });

      it('skips an iframe with an unsupported URI scheme', async () => {
        expect(await parseResources(
            '<IFrameResource>javascript:alert(1)</IFrameResource>'))
            .toEqual([]);
        expect(await parseResources('<IFrameResource/>')).toEqual([]);
      });

      it('prefers the first supported static resource', async () => {
        const webp = '<StaticResource creativeType="image/webp">' +
            'first.webp</StaticResource>';
        const png = '<StaticResource creativeType="image/png">' +
            'second.png</StaticResource>';
        const support = spyOn(shaka.util.StreamUtils, 'isImageTypeSupported');
        support.and.resolveTo(true);
        let ads = await parseResources(
            '<IFrameResource>https://ads.example/frame</IFrameResource>' +
            '<HTMLResource><![CDATA[<b>Ad</b>]]></HTMLResource>' + webp + png);
        expect(ads.map((ad) => ad.uri)).toEqual(['first.webp']);

        support.and.callFake((type) => Promise.resolve(type == 'image/png'));
        ads = await parseResources(webp + png);
        expect(ads.map((ad) => ad.uri)).toEqual(['second.png']);
      });

      it('skips empty and unsupported resources', async () => {
        const ads = await parseResources(
            '<IFrameResource>https://ads.example/frame</IFrameResource>' +
            '<HTMLResource/>' +
            '<HTMLResource><![CDATA[<b>Ad</b>]]></HTMLResource>' +
            '<StaticResource creativeType="image/unknown">a</StaticResource>' +
            '<StaticResource/>');
        expect(ads).toEqual([jasmine.objectContaining({
          uri: 'data:text/html;charset=UTF-8,%3Cb%3EAd%3C%2Fb%3E',
          mimeType: 'text/html',
        })]);
      });
    });

    it('returns an empty array for an empty VAST', async () => {
      const vast = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<VAST version="3.0">',
        '</VAST>',
      ].join('');

      const interstitials = await VastInterstitialParser
          .parseVastToInterstitials(parseVast(vast), null);
      expect(interstitials).toEqual([]);
    });
  });

  describe('parseVMAP', () => {
    it('parses ad breaks with start, mid and end offsets', () => {
      const vmap = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<vmap:VMAP xmlns:vmap="http://www.iab.net/videosuite/vmap"',
        ' version="1.0">',
        '<vmap:AdBreak timeOffset="start" breakType="linear"',
        ' breakId="preroll">',
        '<vmap:AdSource id="preroll-ad-1" allowMultipleAds="false"',
        ' followRedirects="true">',
        '<vmap:AdTagURI templateType="vast3"><![CDATA[test:/preroll]]>',
        '</vmap:AdTagURI>',
        '</vmap:AdSource>',
        '</vmap:AdBreak>',
        '<vmap:AdBreak timeOffset="00:00:15.000" breakType="linear"',
        ' breakId="midroll-1">',
        '<vmap:AdSource id="midroll-1-ad-1" allowMultipleAds="false"',
        ' followRedirects="true">',
        '<vmap:AdTagURI templateType="vast3"><![CDATA[test:/midroll]]>',
        '</vmap:AdTagURI>',
        '</vmap:AdSource>',
        '</vmap:AdBreak>',
        '<vmap:AdBreak timeOffset="end" breakType="linear"',
        ' breakId="postroll">',
        '<vmap:AdSource id="postroll-ad-1" allowMultipleAds="false"',
        ' followRedirects="true">',
        '<vmap:AdTagURI templateType="vast3"><![CDATA[test:/postroll]]>',
        '</vmap:AdTagURI>',
        '</vmap:AdSource>',
        '</vmap:AdBreak>',
        '</vmap:VMAP>',
      ].join('');

      const node = TXml.parseXmlString(vmap, 'vmap:VMAP');
      goog.asserts.assert(node, 'Should have a VMAP node!');
      const ads = VastInterstitialParser.parseVMAP(node);
      expect(ads).toEqual([
        {time: null, uri: 'test:/preroll'},
        {time: 15, uri: 'test:/midroll'},
        {time: Infinity, uri: 'test:/postroll'},
      ]);
    });

    it('skips ad breaks without a time offset or ad tag URI', () => {
      const vmap = [
        '<?xml version="1.0" encoding="UTF-8"?>',
        '<vmap:VMAP xmlns:vmap="http://www.iab.net/videosuite/vmap"',
        ' version="1.0">',
        '<vmap:AdBreak breakType="linear" breakId="no-offset">',
        '<vmap:AdSource>',
        '<vmap:AdTagURI templateType="vast3"><![CDATA[test:/vast]]>',
        '</vmap:AdTagURI>',
        '</vmap:AdSource>',
        '</vmap:AdBreak>',
        '<vmap:AdBreak timeOffset="start" breakType="linear"',
        ' breakId="no-source"/>',
        '</vmap:VMAP>',
      ].join('');

      const node = TXml.parseXmlString(vmap, 'vmap:VMAP');
      goog.asserts.assert(node, 'Should have a VMAP node!');
      expect(VastInterstitialParser.parseVMAP(node)).toEqual([]);
    });
  });
});
