/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.PublicInterstitial');

goog.require('shaka.ads.LayoutRenderer');
goog.require('shaka.ads.SvtaInterstitialParser');
goog.require('shaka.ads.Utils');


/**
 * Translates between the public <code>shaka.extern.AdInterstitial</code>,
 * which applications add and receive in events, and the interstitial the
 * player schedules and presents.
 */
shaka.ads.PublicInterstitial = class {
  /**
   * Translates an interstitial added by the application. The fields the
   * application leaves out take their defaults, and the application keeps its
   * own object.
   *
   * @param {shaka.extern.AdInterstitial} interstitial
   * @return {!shaka.ads.Interstitial}
   */
  static toInternal(interstitial) {
    const tracking = [];
    const custom = interstitial.tracking || {};
    for (const type of Object.keys(custom)) {
      const urls = custom[type];
      if (urls && urls.length) {
        tracking.push({type, urls});
      }
    }
    const positioned = interstitial.overlay || interstitial.currentVideo ||
        interstitial.displayOnBackground || interstitial.background;
    return shaka.ads.Utils.createInterstitial(Object.assign({}, interstitial, {
      tracking,
      layouts: positioned ?
          [shaka.ads.PublicInterstitial.toLayout_(interstitial)] : [],
    }));
  }

  /**
   * Translates an ad break added by the application into an interstitial for
   * each of its ads, which are played one after the other.
   *
   * @param {shaka.extern.AdBreak} adBreak
   * @return {!Array<!shaka.ads.Interstitial>}
   */
  static fromAdBreak(adBreak) {
    const startTime = adBreak.startTime;
    return adBreak.ads.map((ad, i) => {
      const layouts = ad.layouts || [];
      const duration = ad.duration;
      const fields = {
        id: ad.id || (adBreak.id ? adBreak.id + '_' + i : null),
        groupId: adBreak.id || null,
        startTime,
        endTime: adBreak.endTime ?? null,
        uri: ad.uri || null,
        mimeType: ad.mimeType || null,
        isSkippable: ad.skipOffset != null,
        skipOffset: ad.skipOffset ?? null,
        skipFor: ad.skipFor ?? null,
        canJump: adBreak.canJump ?? true,
        resumeOffset: adBreak.resumeOffset ?? null,
        playoutLimit: adBreak.playoutLimit ?? null,
        once: !!adBreak.once,
        pre: startTime == 0,
        post: startTime == Infinity,
        timelineRange: !!adBreak.timelineRange,
        resolutionTimeOffset: adBreak.resolutionTimeOffset,
        loop: !!ad.loop,
        clickThroughUrl: ad.clickThroughUrl || null,
        tracking: ad.tracking || [],
      };
      if (layouts.length) {
        // Presented with the content for its duration, with the media of the
        // assets of its layouts, or else in place of the content with its
        // own media, while the content keeps playing (as an SVTA2053
        // concurrent slot).
        Object.assign(fields, {
          uri: null,
          layouts: shaka.ads.SvtaInterstitialParser.toLayouts(
              layouts, ad.uri, ad.mimeType),
          layoutOptions: layouts,
        });
        if (duration) {
          Object.assign(fields, {
            endTime: startTime + duration,
            playoutLimit: duration,
            resumeOffset: duration,
          });
        }
      }
      return shaka.ads.Utils.createInterstitial(fields);
    });
  }

  /**
   * Translates an interstitial into the one given to the application in
   * events. The tracking events at an offset cannot be represented, so they
   * are left out. The positions are not derived from the layouts, which they
   * can only describe approximately: they are those the interstitial was
   * given, if any.
   *
   * @param {shaka.ads.Interstitial} interstitial
   * @return {shaka.extern.AdInterstitial}
   */
  static fromInternal(interstitial) {
    let tracking = null;
    for (const event of interstitial.tracking) {
      if (event.offset == null) {
        tracking = tracking || {};
        tracking[event.type] = (tracking[event.type] || []).concat(event.urls);
      }
    }
    return /** @type {shaka.extern.AdInterstitial} */ (Object.assign({
      overlay: null,
      displayOnBackground: false,
      currentVideo: null,
      background: null,
    }, interstitial, {
      tracking,
    }));
  }

  /**
   * Translates an interstitial into the ad break of a single ad given to the
   * application in events. The layouts of the ad are the SVTA2053 layout
   * options the interstitial was given, if any: those translated from other
   * formats cannot be described with them exactly, so they are left out.
   *
   * @param {shaka.ads.Interstitial} interstitial
   * @return {shaka.extern.AdBreak}
   */
  static toAdBreak(interstitial) {
    const options = interstitial.layoutOptions;
    const last = interstitial.layouts[interstitial.layouts.length - 1];
    // With layouts, its media is only played in place of the content as
    // their linear default.
    const media = !options ? interstitial :
        last && last.linear ? last.assets[0] : null;
    return {
      id: interstitial.groupId || undefined,
      startTime: interstitial.pre ? 0 :
          interstitial.post ? Infinity : interstitial.startTime,
      endTime: interstitial.endTime ?? undefined,
      once: interstitial.once,
      canJump: interstitial.canJump,
      timelineRange: interstitial.timelineRange,
      resumeOffset: interstitial.resumeOffset,
      playoutLimit: interstitial.playoutLimit,
      resolutionTimeOffset: interstitial.resolutionTimeOffset,
      ads: [{
        id: interstitial.id || undefined,
        uri: media && media.uri,
        mimeType: media && media.mimeType,
        duration: options ? interstitial.playoutLimit ?? undefined : undefined,
        skipOffset: interstitial.skipOffset,
        skipFor: interstitial.skipFor,
        loop: interstitial.loop,
        clickThroughUrl: interstitial.clickThroughUrl,
        tracking: interstitial.tracking,
        layouts: options,
      }],
    };
  }

  /**
   * Adds the descriptions of an interstitial to the data of an event: the
   * ad break and, deprecated, the interstitial.
   *
   * @param {!Map<string, ?>} data
   * @param {shaka.ads.Interstitial} interstitial
   * @return {!Map<string, ?>}
   */
  static describe(data, interstitial) {
    const PublicInterstitial = shaka.ads.PublicInterstitial;
    return data
        .set('adBreak', PublicInterstitial.toAdBreak(interstitial))
        .set('interstitial', PublicInterstitial.fromInternal(interstitial));
  }

  /**
   * The layout of the positions of an interstitial added by the application,
   * placed within the whole container.
   *
   * @param {shaka.extern.AdInterstitial} interstitial
   * @return {!shaka.ads.LayoutRenderer.Layout}
   * @private
   */
  static toLayout_(interstitial) {
    const PublicInterstitial = shaka.ads.PublicInterstitial;
    const overlay = interstitial.overlay;
    const currentVideo = interstitial.currentVideo;
    // The asset is drawn below the primary video when the primary video is
    // displayed on top of it, and above it otherwise.
    const primaryOnTop = !!interstitial.displayOnBackground;
    const layout = shaka.ads.LayoutRenderer.createLayout(!overlay, {
      uri: interstitial.uri || null,
      mimeType: interstitial.mimeType || null,
      zDepth: primaryOnTop ? 0 : 1,
    });
    const asset = layout.assets[0];
    if (overlay) {
      if (overlay.viewport.x && overlay.viewport.y) {
        asset.viewport = PublicInterstitial.toViewport_(overlay);
      } else {
        // Without a viewport, the size is the intrinsic size of the asset
        // in pixels.
        asset.viewport = null;
        asset.width = overlay.size.x;
        asset.height = overlay.size.y;
      }
    }
    layout.primary = {
      viewport: currentVideo ? PublicInterstitial.toViewport_(currentVideo) :
          null,
      zDepth: primaryOnTop ? 1 : 0,
    };
    const background = interstitial.background;
    if (background) {
      // Over the whole container, just below the asset and on the same side
      // of the primary video, as the background of the container of the
      // assets used to be.
      layout.assets.push(/** @type {!shaka.ads.LayoutRenderer.Asset} */ (
        Object.assign({}, shaka.ads.LayoutRenderer.LINEAR.assets[0], {
          mimeType: 'text/css',
          zDepth: asset.zDepth - 0.5,
          background,
        })));
    }
    return layout;
  }

  /**
   * @param {!shaka.extern.AdPositionInfo} position
   * @return {!shaka.ads.LayoutRenderer.Viewport}
   * @private
   */
  static toViewport_(position) {
    const left = position.topLeft.x / position.viewport.x * 100;
    const top = position.topLeft.y / position.viewport.y * 100;
    return {
      top,
      right: 100 - left - position.size.x / position.viewport.x * 100,
      bottom: 100 - top - position.size.y / position.viewport.y * 100,
      left,
    };
  }
};
