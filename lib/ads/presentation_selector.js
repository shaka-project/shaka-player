/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.PresentationSelector');

goog.require('shaka.ads.LayoutRenderer');
goog.require('shaka.ads.Utils');


/**
 * Chooses how an interstitial is presented from what the device can present.
 * It only reads the options it is given and the capabilities, so the choice
 * does not depend on the state of the player.
 */
shaka.ads.PresentationSelector = class {
  /**
   * The options an interstitial offers, in order of preference: each of its
   * layouts, presented with its own media if it has a URI, or else with the
   * media of the assets of the layout (SVTA2053-3, 5.3.3). A linear image or
   * HTML document is not offered, since it has no media to replace the
   * primary content with.
   *
   * @param {shaka.ads.Interstitial} interstitial
   * @return {!Array<shaka.ads.PresentationSelector.Option>}
   */
  static fromInterstitial(interstitial) {
    const LayoutRenderer = shaka.ads.LayoutRenderer;
    const Utils = shaka.ads.Utils;
    const Kind = shaka.ads.PresentationSelector.Kind;
    // An interstitial with a URI is presented with its first layout.
    const layouts = interstitial.uri ?
        [LayoutRenderer.getLayout(interstitial)] : interstitial.layouts;
    const options = [];
    for (const layout of layouts) {
      let option = interstitial;
      if (!interstitial.uri) {
        const media = LayoutRenderer.getMediaAsset(layout);
        option = /** @type {shaka.ads.Interstitial} */ (
          Object.assign({}, interstitial, {
            uri: media.uri,
            mimeType: media.mimeType,
            layouts: [layout],
          }));
      }
      if (layout.linear) {
        if (!Utils.isStatic(option)) {
          options.push({
            interstitial: option,
            kind: Kind.LINEAR,
            videos: 0,
            images: 0,
          });
        }
        continue;
      }
      const images = layout.assets.filter((asset) =>
        Utils.isStaticType(asset.mimeType)).length;
      const videos = layout.assets.length - images;
      options.push({
        interstitial: option,
        // The images of an option with a video are drawn while its video is
        // played.
        kind: videos ? Kind.CONCURRENT_MEDIA : Kind.CONCURRENT_ASSET,
        videos,
        images,
      });
    }
    return options;
  }

  /**
   * Selects the first option that can be presented, or null when the
   * interstitial is skipped.
   *
   * @param {!Array<shaka.ads.PresentationSelector.Option>} options
   * @param {shaka.ads.PresentationSelector.Capabilities} capabilities
   * @return {?shaka.ads.PresentationSelector.Option}
   */
  static select(options, capabilities) {
    return options.find((option) =>
      shaka.ads.PresentationSelector.canPresent(option, capabilities)) || null;
  }

  /**
   * Whether the option can be presented with the given capabilities: one
   * video decoder for the primary content and one for each video element
   * besides it, and images over video if it has any (SVTA2053-3, 5.3.3).
   *
   * @param {shaka.ads.PresentationSelector.Option} option
   * @param {shaka.ads.PresentationSelector.Capabilities} capabilities
   * @return {boolean}
   */
  static canPresent(option, capabilities) {
    // Only one video is presented with the primary content for now.
    return option.videos <= 1 &&
        option.videos + 1 <= capabilities.concurrentVideo &&
        (!option.images || capabilities.concurrentImage);
  }
};


/**
 * How an option is presented.
 *
 * @enum {number}
 */
shaka.ads.PresentationSelector.Kind = {
  // In place of the primary content.
  LINEAR: 0,
  // Images or HTML documents drawn with the primary content.
  CONCURRENT_ASSET: 1,
  // Media played in a media element of its own with the primary content,
  // along with the images or HTML documents of its layout, if any.
  CONCURRENT_MEDIA: 2,
};


/**
 * @typedef {{
 *   concurrentVideo: number,
 *   concurrentImage: boolean,
 * }}
 *
 * @property {number} concurrentVideo
 *   The number of videos that can be decoded and composed at the same time,
 *   the primary content included.
 * @property {boolean} concurrentImage
 *   Whether an image or an HTML document can be composed over the video.
 */
shaka.ads.PresentationSelector.Capabilities;


/**
 * @typedef {{
 *   interstitial: shaka.ads.Interstitial,
 *   kind: shaka.ads.PresentationSelector.Kind,
 *   videos: number,
 *   images: number,
 * }}
 *
 * @property {shaka.ads.Interstitial} interstitial
 *   The interstitial presented.
 * @property {shaka.ads.PresentationSelector.Kind} kind
 *   How it is presented.
 * @property {number} videos
 *   The number of video elements presented besides the primary content.
 * @property {number} images
 *   The number of images or HTML documents presented over the primary
 *   content.
 */
shaka.ads.PresentationSelector.Option;

