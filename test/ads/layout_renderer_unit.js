/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('LayoutRenderer', () => {
  const LayoutRenderer = shaka.ads.LayoutRenderer;

  /**
   * @param {number} x
   * @param {number} y
   * @param {number} width
   * @param {number} height
   * @param {number=} viewportWidth
   * @param {number=} viewportHeight
   * @return {shaka.extern.AdPositionInfo}
   */
  function position(x, y, width, height, viewportWidth = 1920,
      viewportHeight = 1080) {
    return {
      viewport: {x: viewportWidth, y: viewportHeight},
      topLeft: {x, y},
      size: {x: width, y: height},
    };
  }

  /**
   * @param {number} left
   * @param {number} top
   * @param {number} width
   * @param {number} height
   * @return {{left: number, top: number, width: number, height: number}}
   */
  function rect(left, top, width, height) {
    return {
      left,
      top,
      width,
      height,
    };
  }

  /**
   * @param {number} top
   * @param {number} right
   * @param {number} bottom
   * @param {number} left
   * @return {!shaka.ads.LayoutRenderer.Viewport}
   */
  function insets(top, right, bottom, left) {
    return {
      top,
      right,
      bottom,
      left,
    };
  }

  /**
   * @param {!HTMLElement} element
   * @return {!Object<string, string>}
   */
  function box(element) {
    const style = element.style;
    return {
      left: style.left,
      top: style.top,
      right: style.right,
      bottom: style.bottom,
      width: style.width,
      height: style.height,
    };
  }

  /**
   * @param {!HTMLElement} element
   * @param {!Object<string, number>} values
   */
  function stub(element, values) {
    for (const name in values) {
      Object.defineProperty(element, name, {
        get: () => values[name],
        configurable: true,
      });
    }
  }

  /**
   * @param {!Object} fields
   * @return {!shaka.ads.LayoutRenderer.Layout}
   */
  function layoutOf(fields) {
    return LayoutRenderer.getLayout(shaka.ads.PublicInterstitial.toInternal(
        /** @type {shaka.extern.AdInterstitial} */ (fields)));
  }

  describe('place', () => {
    /** @type {!HTMLElement} */
    let element;
    /** @type {!HTMLElement} */
    let video;
    /** @type {!shaka.ads.LayoutRenderer} */
    let renderer;

    beforeEach(() => {
      element = /** @type {!HTMLElement} */ (document.createElement('img'));
      video = /** @type {!HTMLElement} */ (document.createElement('video'));
      stub(video, {clientWidth: 1000, clientHeight: 500});
      renderer = new LayoutRenderer(video, null);
      renderer.render(layoutOf({}));
    });

    afterEach(() => {
      renderer.release();
    });

    it('places an asset at its viewport', () => {
      renderer.place(element, {
        uri: null,
        mimeType: null,
        viewport: {top: 25, right: 0, bottom: 25, left: 50},
        width: 0,
        height: 0,
        zDepth: 1,
        fit: LayoutRenderer.Fit.CONTAIN,
        volume: null,
        background: null,
      });

      expect(box(element)).toEqual({
        left: '500px',
        top: '125px',
        right: '',
        bottom: '',
        width: '500px',
        height: '250px',
      });
    });

    it('places an asset without viewport as a banner', () => {
      renderer.place(element, {
        uri: null,
        mimeType: null,
        viewport: null,
        width: 300,
        height: 50,
        zDepth: 1,
        fit: LayoutRenderer.Fit.CONTAIN,
        volume: null,
        background: null,
      });

      expect(element.getAttribute('width')).toBe('300');
      expect(element.getAttribute('height')).toBe('50');
      expect(box(element)).toEqual({
        left: '0px',
        top: '',
        right: '0px',
        bottom: '10%',
        width: '100%',
        height: '',
      });
    });

    it('sizes a banner without height to its content', () => {
      renderer.place(element, {
        uri: null,
        mimeType: null,
        viewport: null,
        width: 300,
        height: 0,
        zDepth: 1,
        fit: LayoutRenderer.Fit.CONTAIN,
        volume: null,
        background: null,
      });

      expect(element.style.height).toBe('auto');
    });

    it('clears the banner edges when placed at a viewport', () => {
      const banner = {
        uri: null,
        mimeType: null,
        viewport: null,
        width: 300,
        height: 50,
        zDepth: 1,
        fit: LayoutRenderer.Fit.CONTAIN,
        volume: null,
        background: null,
      };
      renderer.place(element, banner);
      renderer.place(element, {
        uri: null,
        mimeType: null,
        viewport: LayoutRenderer.FULL_VIEWPORT,
        width: 0,
        height: 0,
        zDepth: 1,
        fit: LayoutRenderer.Fit.CONTAIN,
        volume: null,
        background: null,
      });

      expect(box(element)).toEqual({
        left: '0px',
        top: '0px',
        right: '',
        bottom: '',
        width: '1000px',
        height: '500px',
      });
    });
  });

  describe('render', () => {
    /** @type {!HTMLElement} */
    let video;
    /** @type {!HTMLElement} */
    let container;
    /** @type {!shaka.ads.LayoutRenderer} */
    let renderer;

    beforeEach(() => {
      video = /** @type {!HTMLElement} */ (document.createElement('video'));
      container = /** @type {!HTMLElement} */ (document.createElement('div'));
      stub(video, {clientWidth: 1920, clientHeight: 1080});
      renderer = new LayoutRenderer(video, container);
    });

    afterEach(() => {
      renderer.release();
    });

    it('scales the primary video with a transition', () => {
      renderer.render(layoutOf({
        currentVideo: position(0, 0, 960, 540),
      }));

      // Firefox serializes the default z offset too ('left top 0px').
      expect(video.style.transformOrigin).toMatch(/^left top( 0px)?$/);
      expect(video.style.transform).toBe(
          'matrix(0.5, 0, 0, 0.5, 0, 0)');
      // Check the longhands: older Chromium (e.g. Chromecast) serializes the
      // shorthand with its defaults ('transform 250ms ease 0s').
      expect(video.style.transitionProperty).toBe('transform');
      expect(video.style.transitionDuration).toBe('250ms');
    });

    it('moves the primary video without a transition', () => {
      renderer.render(layoutOf({
        currentVideo: position(480, 270, 960, 540),
      }));

      expect(video.style.transform).toBe(
          'matrix(0.5, 0, 0, 0.5, 480, 270)');
      expect(video.style.transition).toBe('');
    });

    it('scales the primary video on each axis independently', () => {
      renderer.render(layoutOf({
        currentVideo: position(0, 0, 1920, 540),
      }));

      expect(video.style.transform).toBe('matrix(1, 0, 0, 0.5, 0, 0)');

      renderer.render(layoutOf({
        currentVideo: position(0, 0, 960, 1080),
      }));

      expect(video.style.transform).toBe('matrix(0.5, 0, 0, 1, 0, 0)');
    });

    it('draws the primary video on top of the asset', () => {
      renderer.render(layoutOf({
        overlay: position(0, 0, 1920, 1080),
        displayOnBackground: true,
      }));

      expect(video.style.zIndex).toBe('1');
    });

    it('leaves the primary video alone for a plain overlay', () => {
      renderer.render(layoutOf({
        overlay: position(0, 0, 960, 540),
      }));

      expect(video.style.zIndex).toBe('');
      expect(video.style.transform).toBe('');
    });

    it('draws the background below the asset', () => {
      const layout = layoutOf({
        uri: 'data:image/png;base64,',
        mimeType: 'image/png',
        overlay: position(0, 0, 960, 540),
        background: 'red',
      });
      renderer.render(layout);
      const drawn = renderer.draw(layout, () => {});

      expect(drawn.map((e) => e.tagName)).toEqual(['IMG', 'DIV']);
      const children = Array.from(container.childNodes);
      expect(children).toEqual([drawn[1], drawn[0]]);
      expect(drawn[1].style.background).toContain('red');
      expect(drawn[1].style.left).toBe('0px');
      expect(drawn[1].style.width).toBe('1920px');
      // A layout is drawn once.
      expect(renderer.draw(layout, () => {})).toEqual([]);
    });

    it('removes what it drew once cleared', () => {
      const layout = layoutOf({background: 'red'});
      renderer.render(layout);
      renderer.draw(layout, () => {});
      expect(container.childNodes.length).toBe(1);

      renderer.clear(layout);

      expect(container.childNodes.length).toBe(0);
    });

    it('resets only what the layout applied', () => {
      renderer.render(layoutOf({
        currentVideo: position(0, 0, 960, 540),
        displayOnBackground: true,
        background: 'red',
      }));
      renderer.clear(layoutOf({}));

      expect(video.style.zIndex).toBe('1');
      expect(video.style.transform).not.toBe('');

      renderer.clear();

      expect(video.style.zIndex).toBe('');
      expect(video.style.transform).toBe('');
      expect(video.style.transition).toBe('');
    });
  });

  describe('stacking', () => {
    /** @type {!HTMLElement} */
    let parent;
    /** @type {!HTMLElement} */
    let video;
    /** @type {!HTMLElement} */
    let controls;
    /** @type {!HTMLElement} */
    let container;
    /** @type {!shaka.ads.LayoutRenderer} */
    let renderer;

    /**
     * Lays the elements out as the UI does: the primary video in the flow of
     * a positioned parent, with the controls and then the container of the
     * assets over it.
     *
     * @param {string} cssText
     * @return {!HTMLElement}
     */
    function div(cssText) {
      const element = /** @type {!HTMLElement} */ (
        document.createElement('div'));
      element.style.cssText = cssText;
      return element;
    }

    beforeEach(() => {
      parent = div('position: relative; display: flex; width: 400px; ' +
          'height: 200px; background: black;');
      video = div('width: 400px; height: 200px; background: blue;');
      controls = div('position: absolute; left: 0; right: 0; bottom: 0; ' +
          'height: 20px; z-index: 1;');
      // As the manager does without a click-through, so that only what it
      // draws is hit.
      container = div('position: absolute; left: 0; top: 0; right: 0; ' +
          'bottom: 0; pointer-events: none;');
      parent.appendChild(video);
      parent.appendChild(controls);
      parent.appendChild(container);
      document.body.appendChild(parent);
      renderer = new LayoutRenderer(video, container);
    });

    afterEach(() => {
      renderer.release();
      parent.remove();
    });

    /**
     * @param {number} zDepth
     * @param {!shaka.ads.LayoutRenderer.Viewport} viewport
     * @return {!shaka.ads.LayoutRenderer.Asset}
     */
    function asset(zDepth, viewport) {
      return {
        uri: null,
        mimeType: null,
        viewport,
        width: 0,
        height: 0,
        zDepth,
        fit: LayoutRenderer.Fit.CONTAIN,
        volume: null,
        background: null,
      };
    }

    /**
     * @param {number} zDepth
     * @param {!Array<!shaka.ads.LayoutRenderer.Asset>} assets
     * @return {!shaka.ads.LayoutRenderer.Layout}
     */
    function layout(zDepth, assets) {
      return {
        linear: false,
        area: LayoutRenderer.Area.CONTAINER,
        primary: {
          viewport: null,
          zDepth,
        },
        assets,
        background: null,
      };
    }

    /**
     * The element of the parent drawn at a point of it.  Elements drawn over
     * the parent from outside of it are hidden while looking, such as the
     * <touch-controls> that the browser of Chromecast with Android draws over
     * the page.  (elementsFromPoint() would avoid this, but it needs
     * Chrome 43.)
     *
     * @param {number} x
     * @param {number} y
     * @return {Element}
     */
    function drawnAt(x, y) {
      const rect = parent.getBoundingClientRect();
      /** @type {!Array<{element: !HTMLElement, visibility: string}>} */
      const hidden = [];
      let element = document.elementFromPoint(rect.left + x, rect.top + y);
      while (element && !parent.contains(element) &&
          !element.contains(parent)) {
        const over = /** @type {!HTMLElement} */ (element);
        hidden.push({element: over, visibility: over.style.visibility});
        over.style.visibility = 'hidden';
        element = document.elementFromPoint(rect.left + x, rect.top + y);
      }
      for (const entry of hidden) {
        entry.element.style.visibility = entry.visibility;
      }
      return element;
    }

    it('draws the primary video between the assets', () => {
      const background = asset(0, LayoutRenderer.FULL_VIEWPORT);
      const box = asset(2, insets(25, 0, 25, 50));
      const doubleBox = layout(1, [background, box]);
      const backgroundElement = div('position: absolute; ' +
          'pointer-events: auto;');
      const boxElement = div('position: absolute; pointer-events: auto;');
      renderer.render(doubleBox);
      renderer.add(boxElement, box);
      renderer.add(backgroundElement, background);

      // The video covers the background, and the box covers the video.
      expect(drawnAt(100, 100)).toBe(video);
      expect(drawnAt(300, 100)).toBe(boxElement);
      // The controls stay over everything.
      expect(drawnAt(300, 195)).toBe(controls);
      // Only the background is drawn below the video.
      expect(backgroundElement.style.zIndex).toBe('-1');
      expect(boxElement.style.zIndex).toBe('');
      expect(video.style.zIndex).toBe('');

      // Without the video, the background is drawn over the parent.
      video.style.visibility = 'hidden';
      expect(drawnAt(100, 100)).toBe(backgroundElement);

      renderer.clear(doubleBox);
      expect(parent.style.zIndex).toBe('');
      expect(backgroundElement.style.zIndex).toBe('');
    });

    it('keeps the z-index of a parent that is already stacked', () => {
      parent.style.zIndex = '3';
      renderer.render(layout(1, [
        asset(0, LayoutRenderer.FULL_VIEWPORT),
        asset(2, LayoutRenderer.FULL_VIEWPORT),
      ]));
      renderer.clear();

      expect(parent.style.zIndex).toBe('3');
    });

    it('adds assets in their stacking order, without moving the others',
        () => {
          const media = /** @type {!HTMLElement} */ (
            document.createElement('video'));
          container.appendChild(media);
          renderer.render(layout(1, []));
          renderer.place(media, asset(2, LayoutRenderer.FULL_VIEWPORT));
          const below = div('');
          const above = div('');
          renderer.add(above, asset(3, LayoutRenderer.FULL_VIEWPORT));
          renderer.add(below, asset(0, LayoutRenderer.FULL_VIEWPORT));

          expect(Array.from(container.childNodes)).toEqual(
              [below, media, above]);
        });
  });

  describe('geometry', () => {
    it('fits the picture in the element, centered', () => {
      // A 4:3 picture in a 16:9 element has bars at its sides.
      expect(LayoutRenderer.getArea(1920, 1080, 640, 480)).toEqual(
          rect(240, 0, 1440, 1080));
      // A 21:9 picture has bars above and below.
      expect(LayoutRenderer.getArea(1920, 1080, 2560, 1080)).toEqual(
          rect(0, 135, 1920, 810));
    });

    it('uses the whole element without the size of the picture', () => {
      expect(LayoutRenderer.getArea(1280, 720, 0, 0)).toEqual(
          rect(0, 0, 1280, 720));
    });

    it('converts a viewport to a box of whole pixels', () => {
      const area = rect(240, 0, 1440, 1080);

      // The top-left quarter of the area, not of the element.
      expect(LayoutRenderer.getBox(area, insets(0, 75, 75, 0)))
          .toEqual(rect(240, 0, 360, 270));
      expect(LayoutRenderer.getBox(rect(0, 0, 1001, 1001),
          insets(0, 0, 66.6, 33.3))).toEqual(rect(333, 0, 668, 334));
    });

    it('contains content in its box, centered', () => {
      const area = rect(0, 0, 1920, 1080);
      const box = rect(0, 0, 960, 1080);

      expect(LayoutRenderer.fit(box, 1920, 1080, LayoutRenderer.Fit.CONTAIN,
          area)).toEqual(rect(0, 270, 960, 540));
      // Small content is scaled up.
      expect(LayoutRenderer.fit(box, 192, 108, LayoutRenderer.Fit.CONTAIN,
          area)).toEqual(rect(0, 270, 960, 540));
    });

    it('scales content down only, relative to a 1920x1080 area', () => {
      const box = rect(0, 756, 1920, 324);
      const fullHd = rect(0, 0, 1920, 1080);
      const hd = rect(0, 0, 1280, 720);

      // A lower third authored for 1920x1080 keeps its intrinsic size.
      expect(LayoutRenderer.fit(box, 960, 162, LayoutRenderer.Fit.SCALE_DOWN,
          fullHd)).toEqual(rect(480, 837, 960, 162));
      // It is scaled down too when it is larger than the box.
      expect(LayoutRenderer.fit(box, 3840, 648,
          LayoutRenderer.Fit.SCALE_DOWN, fullHd))
          .toEqual(rect(0, 756, 1920, 324));
      // On a smaller area, it keeps the same proportion of the area.
      expect(LayoutRenderer.fit(rect(0, 504, 1280, 216), 960, 162,
          LayoutRenderer.Fit.SCALE_DOWN, hd))
          .toEqual(rect(320, 558, 640, 108));
    });

    it('keeps the box for content of unknown size', () => {
      const box = rect(10, 20, 30, 40);

      expect(LayoutRenderer.fit(box, 0, 0, LayoutRenderer.Fit.CONTAIN, box))
          .toBe(box);
    });
  });

  describe('within the picture', () => {
    /** @type {!HTMLVideoElement} */
    let video;
    /** @type {!HTMLElement} */
    let container;
    /** @type {!shaka.ads.LayoutRenderer} */
    let renderer;

    /**
     * @param {?shaka.ads.LayoutRenderer.Viewport} viewport
     * @param {!Array<!shaka.ads.LayoutRenderer.Asset>=} assets
     * @return {!shaka.ads.LayoutRenderer.Layout}
     */
    function layout(viewport, assets = []) {
      return {
        linear: false,
        area: LayoutRenderer.Area.PICTURE,
        primary: {
          viewport,
          zDepth: 0,
        },
        assets,
        background: null,
      };
    }

    /**
     * @param {!shaka.ads.LayoutRenderer.Viewport} viewport
     * @param {shaka.ads.LayoutRenderer.Fit=} fit
     * @return {!shaka.ads.LayoutRenderer.Asset}
     */
    function asset(viewport, fit = LayoutRenderer.Fit.CONTAIN) {
      return {
        uri: null,
        mimeType: null,
        viewport,
        width: 0,
        height: 0,
        zDepth: 1,
        fit,
        volume: null,
        background: null,
      };
    }

    beforeEach(() => {
      video = /** @type {!HTMLVideoElement} */ (
        document.createElement('video'));
      container = /** @type {!HTMLElement} */ (document.createElement('div'));
      // A 4:3 picture, with bars at its sides, in a 16:9 video element.
      stub(video, {
        clientWidth: 1920,
        clientHeight: 1080,
        videoWidth: 640,
        videoHeight: 480,
      });
      renderer = new LayoutRenderer(video, container);
    });

    afterEach(() => {
      renderer.release();
    });

    it('scales the primary video uniformly into its viewport', () => {
      // The picture is 1440x1080 at x=240. Its viewport is the left half of
      // the picture (720x1080), where it is contained as 720x540, centered.
      renderer.render(layout(insets(0, 50, 0, 0)));

      expect(video.style.transform).toBe(
          'matrix(0.5, 0, 0, 0.5, 120, 270)');
    });

    it('places assets relative to the picture, in pixels', () => {
      const element = /** @type {!HTMLElement} */ (
        document.createElement('img'));
      renderer.render(layout(null));
      renderer.place(element, asset(insets(0, 0, 0, 50)));

      expect(element.style.left).toBe('960px');
      expect(element.style.top).toBe('0px');
      expect(element.style.width).toBe('720px');
      expect(element.style.height).toBe('1080px');
    });

    it('sizes a scaled down asset to its content', () => {
      const element = /** @type {!HTMLElement} */ (
        document.createElement('img'));
      stub(element, {
        naturalWidth: 480,
        naturalHeight: 90,
      });
      renderer.render(layout(null));
      renderer.place(element, asset(insets(70, 0, 0, 0),
          LayoutRenderer.Fit.SCALE_DOWN));

      // The bottom 30% of the picture is 1440x324 at (240, 756). The image,
      // relative to 1920x1080, is drawn at 0.75 of its size, centered.
      expect(element.style.left).toBe('780px');
      expect(element.style.top).toBe('884px');
      expect(element.style.width).toBe('360px');
      expect(element.style.height).toBe('68px');
    });

    it('places the layout again when the picture changes', () => {
      const element = /** @type {!HTMLElement} */ (
        document.createElement('img'));
      renderer.render(layout(null));
      renderer.place(element, asset(insets(0, 0, 0, 50)));

      // The content switches to 16:9.
      stub(video, {
        videoWidth: 1920,
        videoHeight: 1080,
      });
      video.dispatchEvent(new Event('resize'));

      expect(element.style.left).toBe('960px');
      expect(element.style.width).toBe('960px');
    });

    it('stops placing the layout once cleared', () => {
      const element = /** @type {!HTMLElement} */ (
        document.createElement('img'));
      renderer.render(layout(null));
      renderer.place(element, asset(insets(0, 0, 0, 50)));
      renderer.clear();

      stub(video, {
        videoWidth: 1920,
        videoHeight: 1080,
      });
      video.dispatchEvent(new Event('resize'));

      expect(element.style.width).toBe('720px');
    });

    it('places in percentages while the size is unknown', () => {
      stub(video, {
        clientWidth: 0,
        clientHeight: 0,
      });
      const element = /** @type {!HTMLElement} */ (
        document.createElement('img'));
      renderer.render(layout(insets(0, 50, 0, 0)));
      renderer.place(element, asset(insets(0, 0, 0, 50)));

      expect(video.style.transform).toBe('');
      expect(element.style.left).toBe('50%');
    });
  });

  describe('SVTA layouts', () => {
    it('parses a viewport', () => {
      expect(LayoutRenderer.parseViewport('0 75 75 0')).toEqual(
          insets(0, 75, 75, 0));
      expect(LayoutRenderer.parseViewport(' 11.25  11.25 11.25 11.25 '))
          .toEqual(insets(11.25, 11.25, 11.25, 11.25));
    });

    it('rejects a viewport that is not four percentages', () => {
      for (const value of ['0 0 0', '0 0 0 0 0', '0 0 0 x', '-1 0 0 0',
        '0 0 101 0', '0 60 0 60', '0x1 0 0 0', '']) {
        expect(LayoutRenderer.parseViewport(value)).withContext(value)
            .toBeNull();
      }
    });
  });
});
