/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.PublicInterstitial');

goog.require('shaka.ads.LayoutRenderer');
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
