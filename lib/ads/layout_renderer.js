/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */


goog.provide('shaka.ads.LayoutRenderer');

goog.require('shaka.ads.Utils');
goog.require('shaka.util.EventManager');
goog.require('shaka.util.IReleasable');


/**
 * Places the elements of an interstitial presentation, the primary video and
 * the assets presented with it, from a layout that does not depend on the
 * format that signaled it.
 *
 * A layout is placed either within the whole primary video or within the
 * picture of the primary content (SVTA2053-3, 4.2.3, 5.3.1), in pixels. Since
 * both change with the size of the container, and the picture also with the
 * resolution of the primary content, the layout is placed again whenever
 * either changes.
 *
 * @implements {shaka.util.IReleasable}
 */
shaka.ads.LayoutRenderer = class {
  /**
   * @param {!HTMLElement} video The primary video.
   * @param {?HTMLElement} container The container of the assets, which covers
   *   the primary video.
   */
  constructor(video, container) {
    /** @private {!HTMLElement} */
    this.video_ = video;

    /** @private {?HTMLElement} */
    this.container_ = container;

    /**
     * The layout being rendered.
     * @private {?shaka.ads.LayoutRenderer.Layout}
     */
    this.layout_ = null;

    /**
     * The asset elements placed, with where they are placed.
     * @private {!Map<!HTMLElement, !shaka.ads.LayoutRenderer.Asset>}
     */
    this.placed_ = new Map();

    /**
     * The elements drawn for the static assets of a layout, and the layout.
     * @private {!Array<!HTMLElement>}
     */
    this.drawn_ = [];

    /** @private {?shaka.ads.LayoutRenderer.Layout} */
    this.drawnLayout_ = null;

    /**
     * Listens to the changes that move the area of the layout while it is
     * placed.
     * @private {!shaka.util.EventManager}
     */
    this.eventManager_ = new shaka.util.EventManager();

    /** @private {?ResizeObserver} */
    this.resizeObserver_ = null;

    /**
     * The parent of the primary video, if it was made a stacking context to
     * draw assets below the primary video.
     * @private {?HTMLElement}
     */
    this.stackedParent_ = null;
  }

  /**
   * The layout an interstitial is presented with: its first one, or else the
   * whole container, in place of the primary content.
   *
   * @param {shaka.ads.Interstitial} interstitial
   * @return {!shaka.ads.LayoutRenderer.Layout}
   */
  static getLayout(interstitial) {
    return interstitial.layouts[0] || shaka.ads.LayoutRenderer.LINEAR;
  }

  /**
   * A layout over the whole container with a single asset, whose given
   * fields replace those of the asset of
   * {@link shaka.ads.LayoutRenderer.LINEAR}.
   *
   * @param {boolean} linear
   * @param {!Object} asset
   * @return {!shaka.ads.LayoutRenderer.Layout}
   */
  static createLayout(linear, asset) {
    const LINEAR = shaka.ads.LayoutRenderer.LINEAR;
    return /** @type {!shaka.ads.LayoutRenderer.Layout} */ (
      Object.assign({}, LINEAR, {
        linear,
        assets: [Object.assign({}, LINEAR.assets[0], asset)],
      }));
  }

  /**
   * Parses an SVTA Viewport (SVTA2053-3, 4.2.3): four percentages separated
   * by white space, the insets of the top, right, bottom and left edges.
   *
   * @param {string} value
   * @return {?shaka.ads.LayoutRenderer.Viewport} Null if the value is not a
   *   valid Viewport.
   */
  static parseViewport(value) {
    const parts = value.trim().split(/\s+/);
    // Number() accepts forms such as '' or '0x10', which are not numbers
    // here.
    if (parts.length != 4 ||
        !parts.every((part) => /^\d*\.?\d+$/.test(part))) {
      return null;
    }
    // The insets are not negative, so each is at most 100 if each pair is.
    const [top, right, bottom, left] = parts.map(Number);
    if (left + right > 100 || top + bottom > 100) {
      return null;
    }
    return {
      top,
      right,
      bottom,
      left,
    };
  }

  /**
   * Applies the layout to the primary video and to the container of the
   * assets.
   *
   * @param {!shaka.ads.LayoutRenderer.Layout} layout
   */
  render(layout) {
    const LayoutRenderer = shaka.ads.LayoutRenderer;
    this.layout_ = layout;
    const video = this.video_;
    const stacking = LayoutRenderer.getStacking_(layout);
    if (stacking == LayoutRenderer.Stacking_.PRIMARY_ON_TOP) {
      video.style.zIndex = '1';
    } else if (stacking == LayoutRenderer.Stacking_.PRIMARY_BETWEEN) {
      // The UI draws its controls over the primary video, at the same z-index
      // as an asset over it would have, so the assets below the primary video
      // are drawn at a negative z-index instead. To keep them above the
      // background of the parent of the primary video, the parent is made a
      // stacking context, unless it already is one. A z-index is used rather
      // than "isolation", which older browsers do not support.
      const parent = /** @type {HTMLElement} */ (video.parentElement);
      if (parent && !parent.style.zIndex &&
          window.getComputedStyle(parent).zIndex == 'auto') {
        parent.style.zIndex = '0';
        this.stackedParent_ = parent;
      }
    }
    const viewport = layout.primary.viewport;
    if (viewport) {
      video.style.transformOrigin = 'top left';
      // In the case of double box ads, which move the video, we do not want
      // transitions.
      const moved = (viewport.left > 0 && viewport.left <= 100) ||
          (viewport.top > 0 && viewport.top <= 100);
      if (!moved) {
        video.style.transition = 'transform 250ms';
      }
    }
    this.observe_();
    this.update_();
  }

  /**
   * Places an asset element within the container, according to the layout
   * being rendered.
   *
   * @param {!HTMLElement} element
   * @param {!shaka.ads.LayoutRenderer.Asset} asset
   */
  place(element, asset) {
    const layout = this.layout_;
    if (layout && asset.zDepth < layout.primary.zDepth &&
        shaka.ads.LayoutRenderer.getStacking_(layout) ==
            shaka.ads.LayoutRenderer.Stacking_.PRIMARY_BETWEEN) {
      element.style.zIndex = '-1';
    }
    this.placed_.set(element, asset);
    if (asset.fit == shaka.ads.LayoutRenderer.Fit.SCALE_DOWN) {
      // The intrinsic size of the content is only known once it is loaded.
      this.eventManager_.listenMulti(element, ['load', 'resize'],
          () => this.update_());
    }
    this.placeElement_(element, asset);
  }

  /**
   * Adds an asset element to the container, in the order in which the assets
   * are stacked, and places it. Only the new element is moved, since moving a
   * media element in the document pauses it.
   *
   * @param {!HTMLElement} element
   * @param {!shaka.ads.LayoutRenderer.Asset} asset
   */
  add(element, asset) {
    const container = this.container_;
    if (container) {
      let next = null;
      for (const child of container.childNodes) {
        const placed = this.placed_.get(/** @type {!HTMLElement} */ (child));
        if (placed && placed.zDepth > asset.zDepth) {
          next = child;
          break;
        }
      }
      container.insertBefore(element, next);
    }
    this.place(element, asset);
  }

  /**
   * Draws the images, HTML documents and CSS backgrounds of a layout in the
   * container, stacked with the elements already placed, unless they have
   * been drawn already. {@link shaka.ads.LayoutRenderer#clear} removes them.
   *
   * @param {!shaka.ads.LayoutRenderer.Layout} layout
   * @param {?function(!Event)=} onError Called when an image fails to load.
   * @param {?function(string):?HTMLImageElement=} takeImage Takes the
   *   element an image was preloaded in, if any, to be drawn.
   * @return {!Array<!HTMLElement>} The elements drawn.
   */
  draw(layout, onError, takeImage) {
    if (!this.container_ || layout == this.drawnLayout_) {
      return [];
    }
    this.drawnLayout_ = layout;
    const elements = [];
    for (const asset of layout.assets) {
      const mimeType = asset.mimeType;
      if (!mimeType || !shaka.ads.Utils.isStaticType(mimeType) ||
          !(asset.uri || asset.background)) {
        continue;
      }
      const isImage = mimeType.startsWith('image/');
      // A preloaded image is drawn as it is. Otherwise, as when its preload
      // failed, it is requested again.
      /** @type {?HTMLElement} */
      let element = isImage && asset.uri && takeImage ?
          takeImage(asset.uri) : null;
      if (!element) {
        element = /** @type {!HTMLElement} */ (document.createElement(
            isImage ? 'img' : asset.background ? 'div' : 'iframe'));
        if (asset.background) {
          element.style.background = asset.background;
        } else {
          /** @type {!(HTMLImageElement|HTMLIFrameElement)} */ (element).src =
              asset.uri;
        }
      }
      const style = element.style;
      style.position = 'absolute';
      style.objectFit = 'contain';
      style.border = 'none';
      if (onError && isImage) {
        this.eventManager_.listen(element, 'error', onError);
      }
      this.add(element, asset);
      elements.push(element);
      this.drawn_.push(element);
    }
    return elements;
  }

  /**
   * Undoes what {@link shaka.ads.LayoutRenderer#render} did for the layout,
   * or for any layout if none is given, and forgets the placed assets.
   *
   * @param {?shaka.ads.LayoutRenderer.Layout=} layout
   */
  clear(layout) {
    const LayoutRenderer = shaka.ads.LayoutRenderer;
    const video = this.video_;
    const stacking = layout ? LayoutRenderer.getStacking_(layout) : null;
    if (!layout || stacking == LayoutRenderer.Stacking_.PRIMARY_ON_TOP) {
      video.style.zIndex = '';
    }
    if ((!layout || stacking == LayoutRenderer.Stacking_.PRIMARY_BETWEEN) &&
        this.stackedParent_) {
      this.stackedParent_.style.zIndex = '';
      this.stackedParent_ = null;
    }
    this.placed_.forEach((asset, element) => {
      element.style.zIndex = '';
    });
    if (!layout || layout.primary.viewport) {
      video.style.transformOrigin = '';
      video.style.transition = '';
      video.style.transform = '';
    }
    for (const element of this.drawn_) {
      element.remove();
    }
    this.drawn_ = [];
    this.drawnLayout_ = null;
    this.layout_ = null;
    this.placed_.clear();
    this.unobserve_();
  }

  /** @override */
  release() {
    this.clear();
    this.eventManager_.release();
  }

  /**
   * Places the primary video and the assets again.
   *
   * @private
   */
  update_() {
    const layout = this.layout_;
    if (layout) {
      this.placePrimary_(layout);
    }
    this.placed_.forEach((asset, element) => {
      this.placeElement_(element, asset);
    });
  }

  /**
   * @param {!shaka.ads.LayoutRenderer.Layout} layout
   * @private
   */
  placePrimary_(layout) {
    const LayoutRenderer = shaka.ads.LayoutRenderer;
    const viewport = layout.primary.viewport;
    const area = this.getArea_();
    if (!viewport || !area) {
      return;
    }
    // Within the whole video, the video is scaled on each axis independently
    // to cover its viewport. Within the picture, the picture is scaled
    // uniformly, so that it fits within its viewport.
    const picture = layout.area == LayoutRenderer.Area.PICTURE;
    let target = LayoutRenderer.getBox(area, viewport);
    if (picture) {
      target = LayoutRenderer.fit(target, area.width, area.height,
          LayoutRenderer.Fit.CONTAIN, area);
    }
    const scaleX = target.width / area.width;
    const scaleY = picture ? scaleX : target.height / area.height;
    const x = target.left - scaleX * area.left;
    const y = target.top - scaleY * area.top;
    // A matrix is serialized the same way by every browser, unlike
    // translate() and scale(), whose default arguments some of them omit.
    this.video_.style.transform =
        `matrix(${scaleX}, 0, 0, ${scaleY}, ${x}, ${y})`;
  }

  /**
   * @param {!HTMLElement} element
   * @param {!shaka.ads.LayoutRenderer.Asset} asset
   * @private
   */
  placeElement_(element, asset) {
    const LayoutRenderer = shaka.ads.LayoutRenderer;
    const style = element.style;
    if (!asset.viewport) {
      // A banner of the intrinsic size of the asset, across the bottom.
      element.setAttribute('width', String(asset.width));
      element.setAttribute('height', String(asset.height));
      style.left = '0';
      style.top = '';
      style.right = '0';
      style.bottom = '10%';
      style.width = '100%';
      style.height = asset.height ? '' : 'auto';
      return;
    }
    // While the size of the primary video is unknown, the asset is placed in
    // percentages of the container.
    const known = this.getArea_();
    const area = known || LayoutRenderer.getArea(100, 100, 0, 0);
    const unit = known ? 'px' : '%';
    let rect = LayoutRenderer.getBox(area, asset.viewport);
    if (asset.fit == LayoutRenderer.Fit.SCALE_DOWN) {
      const size = LayoutRenderer.getIntrinsicSize_(element);
      if (size) {
        rect = LayoutRenderer.fit(rect, size.width, size.height, asset.fit,
            area);
      }
    }
    // With "contain", the element covers its viewport and its content is
    // fitted in it by the browser (object-fit).
    style.left = rect.left + unit;
    style.top = rect.top + unit;
    style.right = '';
    style.bottom = '';
    style.width = rect.width + unit;
    style.height = rect.height + unit;
  }

  /**
   * The area the layout is placed in, within the primary video, in pixels, or
   * null if there is no layout or the size of the primary video is unknown.
   *
   * @return {?shaka.ads.LayoutRenderer.Rect}
   * @private
   */
  getArea_() {
    const LayoutRenderer = shaka.ads.LayoutRenderer;
    const video = /** @type {!HTMLVideoElement} */ (this.video_);
    const layout = this.layout_;
    const width = video.clientWidth;
    const height = video.clientHeight;
    if (!layout || !width || !height) {
      return null;
    }
    const picture = layout.area == LayoutRenderer.Area.PICTURE;
    return LayoutRenderer.getArea(width, height,
        picture ? video.videoWidth : 0, picture ? video.videoHeight : 0);
  }

  /**
   * Starts placing the layout again whenever its area changes.
   *
   * @private
   */
  observe_() {
    if (this.resizeObserver_) {
      return;
    }
    const update = () => this.update_();
    this.eventManager_.listenMulti(this.video_, ['resize', 'loadedmetadata'],
        update);
    if ('ResizeObserver' in window) {
      this.resizeObserver_ = new ResizeObserver(update);
      this.resizeObserver_.observe(this.video_);
    } else {
      this.eventManager_.listen(window, 'resize', update);
    }
  }

  /**
   * @private
   */
  unobserve_() {
    this.eventManager_.removeAll();
    if (this.resizeObserver_) {
      this.resizeObserver_.disconnect();
      this.resizeObserver_ = null;
    }
  }

  /**
   * The area of a picture fitted, preserving its aspect ratio, within an
   * element, where a video element draws it. Without the size of the picture,
   * the area is the whole element.
   *
   * @param {number} width The width of the element.
   * @param {number} height The height of the element.
   * @param {number} pictureWidth
   * @param {number} pictureHeight
   * @return {!shaka.ads.LayoutRenderer.Rect}
   */
  static getArea(width, height, pictureWidth, pictureHeight) {
    const element = {
      left: 0,
      top: 0,
      width,
      height,
    };
    if (!pictureWidth || !pictureHeight) {
      return element;
    }
    return shaka.ads.LayoutRenderer.fit(element, pictureWidth, pictureHeight,
        shaka.ads.LayoutRenderer.Fit.CONTAIN, element);
  }

  /**
   * The box of a viewport within an area, with its edges rounded to whole
   * pixels.
   *
   * @param {!shaka.ads.LayoutRenderer.Rect} area
   * @param {!shaka.ads.LayoutRenderer.Viewport} viewport
   * @return {!shaka.ads.LayoutRenderer.Rect}
   */
  static getBox(area, viewport) {
    return shaka.ads.LayoutRenderer.round_(
        area.left + area.width * viewport.left / 100,
        area.top + area.height * viewport.top / 100,
        area.left + area.width * (100 - viewport.right) / 100,
        area.top + area.height * (100 - viewport.bottom) / 100);
  }

  /**
   * Where content of the given size is drawn within a box: scaled uniformly
   * and centered, as the fit requires.
   *
   * @param {!shaka.ads.LayoutRenderer.Rect} box
   * @param {number} width The intrinsic width of the content.
   * @param {number} height The intrinsic height of the content.
   * @param {shaka.ads.LayoutRenderer.Fit} fit
   * @param {!shaka.ads.LayoutRenderer.Rect} area The area the layout is placed
   *   in. With "scaleDown", the intrinsic size of the content is relative to
   *   a reference area of 1920x1080.
   * @return {!shaka.ads.LayoutRenderer.Rect}
   */
  static fit(box, width, height, fit, area) {
    if (!width || !height) {
      return box;
    }
    let scale = Math.min(box.width / width, box.height / height);
    if (fit == shaka.ads.LayoutRenderer.Fit.SCALE_DOWN) {
      scale = Math.min(scale, area.width / 1920, area.height / 1080);
    }
    const left = box.left + (box.width - width * scale) / 2;
    const top = box.top + (box.height - height * scale) / 2;
    return shaka.ads.LayoutRenderer.round_(left, top,
        left + width * scale, top + height * scale);
  }

  /**
   * @param {number} left
   * @param {number} top
   * @param {number} right
   * @param {number} bottom
   * @return {!shaka.ads.LayoutRenderer.Rect}
   * @private
   */
  static round_(left, top, right, bottom) {
    left = Math.round(left);
    top = Math.round(top);
    return {
      left,
      top,
      width: Math.round(right) - left,
      height: Math.round(bottom) - top,
    };
  }

  /**
   * @param {!HTMLElement} element
   * @return {?{width: number, height: number}}
   * @private
   */
  static getIntrinsicSize_(element) {
    const image = /** @type {!HTMLImageElement} */ (element);
    const video = /** @type {!HTMLVideoElement} */ (element);
    const width = image.naturalWidth || video.videoWidth;
    const height = image.naturalHeight || video.videoHeight;
    return width && height ? {width, height} : null;
  }


  /**
   * @param {!shaka.ads.LayoutRenderer.Layout} layout
   * @return {shaka.ads.LayoutRenderer.Stacking_}
   * @private
   */
  static getStacking_(layout) {
    const Stacking = shaka.ads.LayoutRenderer.Stacking_;
    const zDepth = layout.primary.zDepth;
    if (!layout.assets.some((asset) => asset.zDepth < zDepth)) {
      return Stacking.PRIMARY_BELOW;
    }
    if (layout.assets.some((asset) => asset.zDepth >= zDepth)) {
      return Stacking.PRIMARY_BETWEEN;
    }
    return Stacking.PRIMARY_ON_TOP;
  }

  /**
   * The asset of a layout that is played as a media stream: the first one
   * that is not an image or an HTML document, or else the first one.
   *
   * @param {!shaka.ads.LayoutRenderer.Layout} layout
   * @return {!shaka.ads.LayoutRenderer.Asset}
   */
  static getMediaAsset(layout) {
    return layout.assets.find((asset) =>
      !shaka.ads.Utils.isStaticType(asset.mimeType)) || layout.assets[0];
  }
};


/**
 * Where the viewports of a layout are placed.
 *
 * @enum {number}
 */
shaka.ads.LayoutRenderer.Area = {
  // The whole primary video. The primary video is scaled on each axis
  // independently.
  CONTAINER: 0,
  // The picture of the primary content (SVTA2053-3, 4.2.3). The primary video
  // is scaled uniformly.
  PICTURE: 1,
};


/**
 * Where the primary video is stacked among the assets.
 *
 * @enum {number}
 * @private
 */
shaka.ads.LayoutRenderer.Stacking_ = {
  // Every asset is drawn over the primary video.
  PRIMARY_BELOW: 0,
  // Some assets are drawn below the primary video, and others over it.
  PRIMARY_BETWEEN: 1,
  // Every asset is drawn below the primary video.
  PRIMARY_ON_TOP: 2,
};


/**
 * How the content of an asset is fitted into its viewport (SVTA2053-3,
 * 4.4.8). In both cases the content is scaled uniformly and centered.
 *
 * @enum {number}
 */
shaka.ads.LayoutRenderer.Fit = {
  // Scaled up or down to the largest size that fits.
  CONTAIN: 0,
  // Drawn at its intrinsic size, relative to a 1920x1080 area, and only
  // scaled down if it does not fit.
  SCALE_DOWN: 1,
};


/**
 * Insets of each edge of an element from the same edge of its area, as a
 * percentage of the size of the area.
 *
 * @typedef {{
 *   top: number,
 *   right: number,
 *   bottom: number,
 *   left: number,
 * }}
 */
shaka.ads.LayoutRenderer.Viewport;


/**
 * A rectangle in pixels.
 *
 * @typedef {{
 *   left: number,
 *   top: number,
 *   width: number,
 *   height: number,
 * }}
 */
shaka.ads.LayoutRenderer.Rect;


/**
 * @typedef {{
 *   viewport: ?shaka.ads.LayoutRenderer.Viewport,
 *   zDepth: number,
 * }}
 *
 * @property {?shaka.ads.LayoutRenderer.Viewport} viewport
 *   Where the primary video is placed, or null to leave it where it is.
 * @property {number} zDepth
 *   The stacking order of the primary video. Elements with a higher value are
 *   drawn on top.
 */
shaka.ads.LayoutRenderer.Primary;


/**
 * @typedef {{
 *   uri: ?string,
 *   mimeType: ?string,
 *   viewport: ?shaka.ads.LayoutRenderer.Viewport,
 *   width: number,
 *   height: number,
 *   zDepth: number,
 *   fit: shaka.ads.LayoutRenderer.Fit,
 *   volume: ?number,
 *   background: ?string,
 * }}
 *
 * @property {?string} uri
 *   The URI of the content of the asset, or null for the media of the
 *   interstitial or for a CSS background.
 * @property {?string} mimeType
 *   The MIME type of the content of the asset, if known.
 * @property {?shaka.ads.LayoutRenderer.Viewport} viewport
 *   Where the asset is placed. If null, the asset is a banner of its
 *   intrinsic size across the bottom.
 * @property {number} width
 *   The intrinsic width of the asset in pixels, used without viewport.
 * @property {number} height
 *   The intrinsic height of the asset in pixels, used without viewport.
 * @property {number} zDepth
 *   The stacking order of the asset. Elements with a higher value are drawn
 *   on top.
 * @property {shaka.ads.LayoutRenderer.Fit} fit
 *   How the content of the asset is fitted into its viewport.
 * @property {?number} volume
 *   The initial volume of the asset, as a percentage, or null if it follows
 *   the volume of the primary content.
 * @property {?string} background
 *   For a CSS background, whose MIME type is <code>text/css</code>, the value
 *   of the CSS background property drawn in its viewport.
 */
shaka.ads.LayoutRenderer.Asset;


/**
 * @typedef {{
 *   linear: boolean,
 *   area: shaka.ads.LayoutRenderer.Area,
 *   primary: !shaka.ads.LayoutRenderer.Primary,
 *   assets: !Array<!shaka.ads.LayoutRenderer.Asset>,
 * }}
 *
 * @property {boolean} linear
 *   Whether the interstitial is presented in place of the primary content,
 *   which is paused, rather than with it.
 * @property {shaka.ads.LayoutRenderer.Area} area
 *   Where the viewports of the layout are placed.
 * @property {!shaka.ads.LayoutRenderer.Primary} primary
 *   The layout of the primary video.
 * @property {!Array<!shaka.ads.LayoutRenderer.Asset>} assets
 *   The layout of each asset presented.
 */
shaka.ads.LayoutRenderer.Layout;


/**
 * The whole area.
 *
 * @const {!shaka.ads.LayoutRenderer.Viewport}
 */
shaka.ads.LayoutRenderer.FULL_VIEWPORT = {
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
};


/**
 * The layout of an interstitial presented in place of the primary content,
 * over the whole container.
 *
 * @const {!shaka.ads.LayoutRenderer.Layout}
 */
shaka.ads.LayoutRenderer.LINEAR = {
  linear: true,
  area: shaka.ads.LayoutRenderer.Area.CONTAINER,
  primary: {
    viewport: null,
    zDepth: 0,
  },
  assets: [{
    uri: null,
    mimeType: null,
    viewport: shaka.ads.LayoutRenderer.FULL_VIEWPORT,
    width: 0,
    height: 0,
    zDepth: 1,
    fit: shaka.ads.LayoutRenderer.Fit.CONTAIN,
    volume: null,
    background: null,
  }],
};
