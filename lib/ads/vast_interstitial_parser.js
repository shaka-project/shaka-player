/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.VastInterstitialParser');

goog.require('shaka.ads.SvtaInterstitialParser');
goog.require('shaka.ads.Utils');
goog.require('shaka.device.DeviceFactory');
goog.require('shaka.media.ManifestParser');
goog.require('shaka.util.MimeUtils');
goog.require('shaka.util.StreamUtils');
goog.require('shaka.util.TextParser');
goog.require('shaka.util.TXml');
goog.requireType('shaka.ads.InterstitialTracker');


/**
 * A class responsible for parsing VAST/VMAP ad manifests into interstitials.
 */
shaka.ads.VastInterstitialParser = class {
  /**
   * @param {!shaka.extern.xml.Node} vast
   * @param {?number} currentTime
   * @return {!Promise<!Array<shaka.ads.Interstitial>>}
   */
  static async parseVastToInterstitials(vast, currentTime) {
    /** @type {!Array<shaka.ads.Interstitial>} */
    const interstitials = [];

    for (const ad of shaka.util.TXml.findChildren(vast, 'Ad')) {
      const adId = ad.attributes['id'] || null;
      const inline = shaka.util.TXml.findChild(ad, 'InLine');
      if (!inline) {
        continue;
      }
      const creatives = shaka.util.TXml.findChild(inline, 'Creatives');
      if (!creatives) {
        continue;
      }
      for (const creative of shaka.util.TXml.findChildren(creatives,
          'Creative')) {
        const linear = shaka.util.TXml.findChild(creative, 'Linear');
        if (linear) {
          const tracking =
              shaka.ads.VastInterstitialParser.parseInlineTracking_(inline);
          shaka.ads.VastInterstitialParser.processLinearAd_(
              interstitials, currentTime, linear, tracking, adId);
        }
        const nonLinearAds = shaka.util.TXml.findChild(creative,
            'NonLinearAds');
        if (nonLinearAds) {
          const nonLinears = shaka.util.TXml.findChildren(nonLinearAds,
              'NonLinear');
          for (const nonLinear of nonLinears) {
            // Keep interstitials in creative order.
            // eslint-disable-next-line no-await-in-loop
            const resource = await shaka.ads.VastInterstitialParser
                .selectNonLinearResource_(nonLinear);
            if (!resource) {
              continue;
            }
            const tracking =
                shaka.ads.VastInterstitialParser.parseInlineTracking_(inline);
            shaka.ads.VastInterstitialParser.processNonLinearAd_(
                interstitials, currentTime, nonLinearAds, nonLinear,
                resource, tracking, adId);
          }
        }
      }
    }
    return interstitials;
  }

  /**
   * @param {!Array<shaka.ads.Interstitial>} interstitials
   * @param {?number} currentTime
   * @param {!shaka.extern.xml.Node} linear
   * @param {!Array<shaka.ads.InterstitialTracker.Event>} tracking
   * @param {?string} adId
   * @private
   */
  static processLinearAd_(interstitials, currentTime, linear, tracking, adId) {
    const TXml = shaka.util.TXml;
    let startTime = 0;
    if (currentTime != null) {
      startTime = currentTime;
    }
    let skipOffset = null;
    if (linear.attributes['skipoffset']) {
      skipOffset = shaka.util.TextParser.parseTime(
          linear.attributes['skipoffset']);
      if (isNaN(skipOffset)) {
        skipOffset = null;
      }
    }
    const mediaFiles = TXml.findChild(linear, 'MediaFiles');
    if (!mediaFiles) {
      return;
    }
    let clickThroughUrl = null;
    const videoClicks = TXml.findChild(linear, 'VideoClicks');
    if (videoClicks) {
      const clickThroughElement = TXml.findChild(videoClicks, 'ClickThrough');
      if (clickThroughElement) {
        const clickUrl = TXml.getContents(clickThroughElement);
        if (clickUrl) {
          clickThroughUrl = clickUrl;
        }
      }
      shaka.ads.VastInterstitialParser.addEvents_(tracking, 'clickTracking',
          TXml.findChildren(videoClicks, 'ClickTracking'));
    }
    const durationElement = TXml.findChild(linear, 'Duration');
    shaka.ads.VastInterstitialParser.addTrackingEvents_(tracking,
        TXml.findChild(linear, 'TrackingEvents'), durationElement ?
            shaka.util.TextParser.parseTime(
                TXml.getContents(durationElement) || '') : null);
    const medias = TXml.findChildren(mediaFiles, 'MediaFile');
    let checkMedias = medias;
    const streamingMedias = medias.filter((media) => {
      return media.attributes['delivery'] == 'streaming';
    });
    if (streamingMedias.length) {
      checkMedias = streamingMedias;
    }
    const sortedMedias = checkMedias.sort((a, b) => {
      const aHeight = parseInt(a.attributes['height'], 10) || 0;
      const bHeight = parseInt(b.attributes['height'], 10) || 0;
      return bHeight - aHeight;
    });
    for (const media of sortedMedias) {
      if (media.attributes['apiFramework']) {
        continue;
      }
      const adUrl = TXml.getContents(media);
      if (!adUrl) {
        continue;
      }
      interstitials.push(shaka.ads.Utils.createInterstitial({
        id: adId,
        startTime: startTime,
        uri: adUrl,
        mimeType: media.attributes['type'] || null,
        isSkippable: skipOffset != null,
        skipOffset,
        canJump: false,
        resumeOffset: 0,
        once: true,
        pre: currentTime == null,
        post: currentTime == Infinity,
        clickThroughUrl: clickThroughUrl,
        tracking: tracking,
      }));
      break;
    }
  }

  /**
   * @param {!Array<shaka.ads.Interstitial>} interstitials
   * @param {?number} currentTime
   * @param {!shaka.extern.xml.Node} nonLinearAds
   * @param {!shaka.extern.xml.Node} nonLinear
   * @param {{uri: string, mimeType: string}} resource
   * @param {!Array<shaka.ads.InterstitialTracker.Event>} tracking
   * @param {?string} adId
   * @private
   */
  static processNonLinearAd_(interstitials, currentTime, nonLinearAds,
      nonLinear, resource, tracking, adId) {
    const TXml = shaka.util.TXml;
    const width = TXml.parseAttr(nonLinear, 'width', TXml.parseInt) ||
        TXml.parseAttr(nonLinear, 'expandedWidth', TXml.parseInt);
    const height = TXml.parseAttr(nonLinear, 'height', TXml.parseInt) ||
        TXml.parseAttr(nonLinear, 'expandedHeight', TXml.parseInt);
    if (!width && !height) {
      return;
    }
    let clickThroughUrl = null;
    const nonLinearClickThrough =
        TXml.findChild(nonLinear, 'NonLinearClickThrough');
    if (nonLinearClickThrough) {
      const clickUrl = TXml.getContents(nonLinearClickThrough);
      if (clickUrl) {
        clickThroughUrl = clickUrl;
      }
    }
    shaka.ads.VastInterstitialParser.addEvents_(tracking, 'clickTracking',
        TXml.findChildren(nonLinear, 'NonLinearClickTracking'));
    let playoutLimit = null;
    const minSuggestedDuration =
        nonLinear.attributes['minSuggestedDuration'];
    if (minSuggestedDuration) {
      playoutLimit = shaka.util.TextParser.parseTime(minSuggestedDuration);
    }
    shaka.ads.VastInterstitialParser.addTrackingEvents_(tracking,
        TXml.findChild(nonLinearAds, 'TrackingEvents'), playoutLimit);
    let startTime = 0;
    if (currentTime != null) {
      startTime = currentTime;
    }
    // A banner of the size of the creative, in pixels of a 1920x1080
    // picture, centered across the bottom, and only scaled down if it does
    // not fit (SVTA2053-3, 4.4.8).
    const boxWidth = width ? Math.min(width / 19.2, 100) : 100;
    const boxHeight = height ? Math.min(height / 10.8, 90) : 90;
    const side = (100 - boxWidth) / 2;
    /** @type {!Array<!shaka.extern.AdCreativeSignaling.LayoutOption>} */
    const layoutOptions = [{
      type: 'lowerThirdOverlay',
      layout: {
        assets: [{
          type: resource.mimeType,
          uri: resource.uri,
          viewport: [90 - boxHeight, side, 10, side]
              .map((inset) => Number(inset.toFixed(2))).join(' '),
          fit: 'scaleDown',
        }],
      },
    }];
    interstitials.push(shaka.ads.Utils.createInterstitial({
      id: adId,
      startTime: startTime,
      uri: resource.uri,
      mimeType: resource.mimeType,
      canJump: false,
      resumeOffset: 0,
      playoutLimit,
      once: true,
      pre: currentTime == null,
      post: currentTime == Infinity,
      // The position given to the application in events.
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
          x: width || 0,
          y: height || 0,
        },
      },
      layouts: shaka.ads.SvtaInterstitialParser.toLayouts(
          layoutOptions, null, null),
      layoutOptions,
      clickThroughUrl: clickThroughUrl,
      tracking: tracking,
    }));
  }

  /**
   * Reads the tracking of an ad that applies to every one of its creatives.
   *
   * @param {!shaka.extern.xml.Node} inline
   * @return {!Array<shaka.ads.InterstitialTracker.Event>}
   * @private
   */
  static parseInlineTracking_(inline) {
    const VastInterstitialParser = shaka.ads.VastInterstitialParser;
    const TXml = shaka.util.TXml;
    /** @type {!Array<shaka.ads.InterstitialTracker.Event>} */
    const tracking = [];
    VastInterstitialParser.addEvents_(
        tracking, 'error', TXml.findChildren(inline, 'Error'));
    VastInterstitialParser.addEvents_(
        tracking, 'impression', TXml.findChildren(inline, 'Impression'));
    return tracking;
  }

  /**
   * Adds an event of the given type for the URL of each element.
   *
   * @param {!Array<shaka.ads.InterstitialTracker.Event>} tracking
   * @param {string} type
   * @param {!Array<!shaka.extern.xml.Node>} elements
   * @private
   */
  static addEvents_(tracking, type, elements) {
    for (const element of elements) {
      const url = shaka.util.TXml.getTextContents(element);
      if (url) {
        tracking.push({type, urls: [url]});
      }
    }
  }

  /**
   * Adds the events of the Tracking elements of a TrackingEvents element. The
   * offset of a progress event, a time or a percentage of the duration of
   * the creative, is converted into seconds.
   *
   * @param {!Array<shaka.ads.InterstitialTracker.Event>} tracking
   * @param {?shaka.extern.xml.Node} trackingEvents
   * @param {?number} duration The duration of the creative, if known.
   * @private
   */
  static addTrackingEvents_(tracking, trackingEvents, duration) {
    if (!trackingEvents) {
      return;
    }
    for (const element of
      shaka.util.TXml.findChildren(trackingEvents, 'Tracking')) {
      const type = element.attributes['event'];
      const url = shaka.util.TXml.getTextContents(element);
      if (!type || !url) {
        continue;
      }
      /** @type {shaka.ads.InterstitialTracker.Event} */
      const event = {type, urls: [url]};
      if (type == 'progress') {
        const value = element.attributes['offset'] || '';
        const offset = value.endsWith('%') ?
            (duration == null ? null : duration * parseFloat(value) / 100) :
            shaka.util.TextParser.parseTime(value);
        // A progress event without a valid offset is never reached.
        if (offset == null || !(offset >= 0)) {
          continue;
        }
        event.offset = offset;
      }
      tracking.push(event);
    }
  }

  /**
   * Selects one resource per creative, in document order within each type.
   * @param {!shaka.extern.xml.Node} nonLinear
   * @return {!Promise<?{uri: string, mimeType: string}>}
   * @private
   */
  static async selectNonLinearResource_(nonLinear) {
    const types = ['StaticResource', 'HTMLResource', 'IFrameResource'];
    for (const type of types) {
      for (const node of shaka.util.TXml.findChildren(nonLinear, type)) {
        const contents = shaka.util.TXml.getContents(node);
        if (!contents) {
          continue;
        }
        if (type == 'IFrameResource') {
          if (shaka.ads.Utils.isHttpOrRelativeUri(contents)) {
            return {uri: contents, mimeType: 'text/html'};
          }
          continue;
        }
        const creativeType = node.attributes['creativeType'] || '';
        const mimeType = shaka.util.MimeUtils.getBasicType(creativeType)
            .trim().toLowerCase();
        if (type == 'HTMLResource' || mimeType == 'text/html') {
          const uri = 'data:text/html;charset=UTF-8,' +
              encodeURIComponent(contents);
          return {uri, mimeType: 'text/html'};
        }
        if (mimeType.startsWith('image/')) {
          // eslint-disable-next-line no-await-in-loop
          if (await shaka.util.StreamUtils.isImageTypeSupported(mimeType)) {
            return {uri: contents, mimeType};
          }
        } else if (creativeType) {
          const device = shaka.device.DeviceFactory.getDevice();
          if (device.supportsMediaType(creativeType) ||
              shaka.media.ManifestParser.isSupported(mimeType)) {
            return {uri: contents, mimeType: creativeType};
          }
        }
      }
    }
    return null;
  }

  /**
   * @param {!shaka.extern.xml.Node} vmap
   * @return {!Array<{time: ?number, uri: string}>}
   */
  static parseVMAP(vmap) {
    const TXml = shaka.util.TXml;
    /** @type {!Array<{time: ?number, uri: string}>} */
    const ads = [];
    for (const adBreak of TXml.findChildren(vmap, 'vmap:AdBreak')) {
      const timeOffset = adBreak.attributes['timeOffset'];
      if (!timeOffset) {
        continue;
      }
      let time = null;
      if (timeOffset == 'start') {
        time = null;
      } else if (timeOffset == 'end') {
        time = Infinity;
      } else {
        time = shaka.util.TextParser.parseTime(timeOffset);
      }
      const adSource = TXml.findChild(adBreak, 'vmap:AdSource');
      if (!adSource) {
        continue;
      }
      const adTagURI = TXml.findChild(adSource, 'vmap:AdTagURI');
      if (!adTagURI) {
        continue;
      }
      const uri = TXml.getTextContents(adTagURI);
      if (!uri) {
        continue;
      }
      ads.push({
        time,
        uri,
      });
    }
    return ads;
  }
};
