/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('InterstitialConcurrentPresentation', () => {
  const Utils = shaka.ads.Utils;

  /** @type {!HTMLElement} */
  let container;
  /** @type {!HTMLVideoElement} */
  let video;
  /** @type {number} */
  let currentTime;
  /** @type {!jasmine.Spy} */
  let onEvent;
  /** @type {!jasmine.Spy} */
  let onClick;
  /** @type {!jasmine.Spy} */
  let onEnd;
  /** @type {?shaka.ads.InterstitialConcurrentPresentation} */
  let presentation;
  /** @type {?shaka.ads.LayoutRenderer} */
  let renderer;

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate();
    container = /** @type {!HTMLElement} */ (document.createElement('div'));
    video = shaka.test.UiUtils.createVideoElement();
    currentTime = 0;
    Object.defineProperty(video, 'currentTime', {
      get: () => currentTime,
      configurable: true,
    });
    onEvent = jasmine.createSpy('onEvent');
    onClick = jasmine.createSpy('onClick');
    // As the manager does, the layout is cleared once the presentation ends,
    // which removes its assets.
    onEnd = jasmine.createSpy('onEnd').and.callFake(() => renderer?.clear());
    presentation = null;
    renderer = null;
  });

  afterEach(() => {
    presentation?.release();
    renderer?.release();
    jasmine.clock().uninstall();
  });

  /**
   * @param {!Object} fields The fields of the interstitial, as the
   *   application adds it.
   * @param {!Array<!shaka.ads.LayoutRenderer.Layout>=} layouts The layouts
   *   that replace those of its positions.
   * @return {!shaka.ads.InterstitialConcurrentPresentation}
   */
  function start(fields, layouts) {
    const interstitial = shaka.ads.PublicInterstitial.toInternal(
        /** @type {shaka.extern.AdInterstitial} */ (Object.assign({
          uri: 'data:image/png;base64,',
          mimeType: 'image/png',
          overlay: {
            viewport: {x: 1920, y: 1080},
            topLeft: {x: 960, y: 540},
            size: {x: 960, y: 540},
          },
        }, fields)));
    if (layouts) {
      interstitial.layouts = layouts;
    }
    presentation = new shaka.ads.InterstitialConcurrentPresentation(
        interstitial, video);
    // As the manager does, the layout is rendered before its assets are
    // drawn.
    renderer?.release();
    renderer = new shaka.ads.LayoutRenderer(video, container);
    renderer.render(shaka.ads.LayoutRenderer.getLayout(interstitial));
    presentation.presentAsset(renderer,
        shaka.test.Util.spyFunc(onEvent),
        shaka.test.Util.spyFunc(onClick), shaka.test.Util.spyFunc(onEnd));
    return presentation;
  }

  it('draws an image at the position of the overlay', () => {
    start({});

    const element = container.querySelector('img');
    expect(element).not.toBeNull();
    expect(element.style.left).toBe('50%');
    expect(element.style.top).toBe('50%');
    expect(element.style.width).toBe('50%');
    expect(element.style.height).toBe('50%');
  });

  it('draws an HTML document in an iframe', () => {
    start({uri: 'about:blank', mimeType: 'text/html'});

    expect(container.querySelector('iframe')).not.toBeNull();
    expect(container.querySelector('img')).toBeNull();
  });

  it('completes when the playout limit is over', () => {
    start({playoutLimit: 2});

    jasmine.clock().tick(1000);
    expect(onEnd).not.toHaveBeenCalled();

    jasmine.clock().tick(1500);
    expect(onEvent).toHaveBeenCalledWith(Utils.AD_COMPLETE, undefined);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(container.childNodes.length).toBe(0);
  });

  it('completes when the primary content leaves the window', () => {
    start({startTime: 10, endTime: 20});
    currentTime = 15;
    jasmine.clock().tick(100);
    expect(onEnd).not.toHaveBeenCalled();

    currentTime = 21;
    jasmine.clock().tick(100);
    expect(onEvent).toHaveBeenCalledWith(Utils.AD_COMPLETE, undefined);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('is skipped when seeking out of the window', () => {
    start({startTime: 10, endTime: 20});
    currentTime = 5;
    video.dispatchEvent(new Event('seeked'));

    expect(onEvent).toHaveBeenCalledWith(Utils.AD_SKIPPED, undefined);
    expect(onEnd).toHaveBeenCalledTimes(1);
    expect(container.childNodes.length).toBe(0);
  });

  it('reports an error when the image fails to load', () => {
    start({});
    container.querySelector('img').dispatchEvent(new Event('error'));

    expect(onEvent).toHaveBeenCalledWith(
        Utils.AD_ERROR, jasmine.any(Map));
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('ends only once', () => {
    start({startTime: 10, endTime: 20});
    currentTime = 5;
    video.dispatchEvent(new Event('seeked'));
    jasmine.clock().tick(100);
    video.dispatchEvent(new Event('seeked'));

    expect(onEvent).toHaveBeenCalledTimes(1);
    expect(onEnd).toHaveBeenCalledTimes(1);
  });

  it('notifies clicks only with a click-through', () => {
    start({});
    container.querySelector('img').dispatchEvent(new Event('click'));
    expect(onClick).not.toHaveBeenCalled();
    presentation.release();

    start({clickThroughUrl: 'https://example.com'});
    container.querySelector('img').dispatchEvent(new Event('click'));
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('stops silently when released', () => {
    start({startTime: 10, endTime: 20});
    presentation.release();

    currentTime = 5;
    video.dispatchEvent(new Event('seeked'));
    jasmine.clock().tick(100);
    expect(onEvent).not.toHaveBeenCalled();
    expect(onEnd).not.toHaveBeenCalled();
  });

  it('draws each image of a layout in the order they are stacked', () => {
    const LayoutRenderer = shaka.ads.LayoutRenderer;
    start({
      uri: null,
      mimeType: null,
    }, [{
      linear: false,
      area: LayoutRenderer.Area.PICTURE,
      primary: {
        viewport: LayoutRenderer.parseViewport('25 50 25 0'),
        zDepth: 1,
      },
      assets: [
        {
          uri: 'data:image/png;base64,box',
          mimeType: 'image/png',
          viewport: LayoutRenderer.parseViewport('25 0 25 50'),
          width: 0,
          height: 0,
          zDepth: 2,
          fit: LayoutRenderer.Fit.CONTAIN,
          volume: 0,
          background: null,
        },
        {
          uri: 'about:blank',
          mimeType: 'text/html',
          viewport: LayoutRenderer.FULL_VIEWPORT,
          width: 0,
          height: 0,
          zDepth: 0,
          fit: LayoutRenderer.Fit.CONTAIN,
          volume: 0,
          background: null,
        },
      ],
    }]);

    const elements = /** @type {!Array<!HTMLElement>} */ (
      Array.from(container.childNodes));
    expect(elements.map((e) => e.tagName)).toEqual(['IFRAME', 'IMG']);
    // The background is drawn below the primary video, which is between the
    // assets.
    expect(elements[0].style.zIndex).toBe('-1');
    expect(elements[1].style.zIndex).toBe('');
  });

  describe('with media', () => {
    /** @type {!HTMLVideoElement} */
    let element;
    /** @type {!jasmine.Spy} */
    let skip;

    beforeEach(() => {
      element = shaka.test.UiUtils.createVideoElement();
      skip = jasmine.createSpy('skip');
    });

    const inWindow = {
      startTime: 10,
      endTime: 20,
    };
    const preRoll = {
      startTime: 0,
      pre: true,
    };

    /**
     * @param {!Object} fields
     * @param {boolean=} live
     * @param {?function()=} complete
     */
    function present(fields, live = false, complete = null) {
      const interstitial = shaka.ads.PublicInterstitial.toInternal(
          /** @type {shaka.extern.AdInterstitial} */ (Object.assign({
            uri: 'test:overlay',
            overlay: {
              viewport: {
                x: 1920,
                y: 1080,
              },
              topLeft: {
                x: 960,
                y: 0,
              },
              size: {
                x: 960,
                y: 1080,
              },
            },
          }, fields)));
      presentation = new shaka.ads.InterstitialConcurrentPresentation(
          interstitial, video);
      presentation.presentMedia(element, live, shaka.test.Util.spyFunc(skip),
          complete);
    }

    it('follows the position of the primary content', () => {
      present(inWindow);
      currentTime = 14;
      element.dispatchEvent(new Event('playing'));
      expect(element.currentTime).toBe(4);

      currentTime = 17;
      video.dispatchEvent(new Event('seeking'));
      expect(element.currentTime).toBe(7);
      expect(skip).not.toHaveBeenCalled();
    });

    it('does not follow the primary content in a pre-roll', () => {
      present(preRoll);
      currentTime = 3;
      element.dispatchEvent(new Event('playing'));
      video.dispatchEvent(new Event('seeking'));
      expect(element.currentTime).toBe(0);
    });

    it('completes at the end of the window when asked to', () => {
      const complete = jasmine.createSpy('complete');
      present(inWindow, /* live= */ false, shaka.test.Util.spyFunc(complete));
      currentTime = 19;
      video.dispatchEvent(new Event('timeupdate'));
      expect(complete).not.toHaveBeenCalled();

      currentTime = 20;
      video.dispatchEvent(new Event('timeupdate'));
      video.dispatchEvent(new Event('timeupdate'));
      expect(complete).toHaveBeenCalledTimes(1);
      expect(skip).not.toHaveBeenCalled();
    });

    it('is skipped when seeking out of the window', () => {
      present(inWindow);
      currentTime = 25;
      video.dispatchEvent(new Event('seeked'));
      expect(skip).toHaveBeenCalledTimes(1);
    });

    it('stops following the primary content when released', () => {
      present(inWindow);
      presentation.release();
      currentTime = 25;
      video.dispatchEvent(new Event('seeking'));
      video.dispatchEvent(new Event('seeked'));
      expect(element.currentTime).toBe(0);
      expect(skip).not.toHaveBeenCalled();
    });
  });
});
