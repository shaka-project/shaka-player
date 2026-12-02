/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

shaka.test.UiUtils = class {
  /**
   * @param {!HTMLElement} videoContainer
   * @param {!HTMLMediaElement} video
   * @param {!Object=} config
   * @param {?HTMLCanvasElement=} canvas
   * @return {!Promise<!shaka.ui.Overlay>}
   */
  static async createUIThroughAPI(videoContainer, video, config, canvas) {
    const player = new shaka.Player();
    await player.attach(video);
    // Create UI
    config = config || {};
    const ui = new shaka.ui.Overlay(player, videoContainer, video, canvas);
    // TODO: generate externs automatically from @event types
    // This event should be a shaka.Player.ErrorEvent
    ui.getControls().addEventListener('error', (e) => fail(e['detail']));
    ui.configure(config);
    return ui;
  }


  /**
   * @param {!Array<!Element>} containers
   * @param {!Array<!Element>} videos
   * @suppress {visibility}
   */
  static async createUIThroughDOMAutoSetup(containers, videos) {
    const eventManager = new shaka.util.EventManager();
    const waiter = new shaka.test.Waiter(eventManager);
    for (const container of containers) {
      container.setAttribute('data-shaka-player-container', '');
    }

    for (const video of videos) {
      video.setAttribute('data-shaka-player', '');
    }

    // Create the waiter first so we can catch a synchronous event.
    const p =
        waiter.failOnTimeout(false).waitForEvent(document, 'shaka-ui-loaded');

    // Call UI's private method to scan the page for shaka
    // elements and create the UI.
    shaka.ui.Overlay.scanPageForShakaElements_();
    await p;
  }

  /**
   * @param {!HTMLElement} parent
   * @param {string} className
   */
  static confirmElementFound(parent, className) {
    const elements = parent.getElementsByClassName(className);
    expect(elements.length).toBe(1);
  }

  /**
   * @param {!HTMLElement} parent
   * @param {string} className
   */
  static confirmElementMissing(parent, className) {
    const elements = parent.getElementsByClassName(className);
    expect(elements.length).toBe(0);
  }

  /**
   * @param {!HTMLElement} parent
   * @param {string} className
   * @return {!HTMLElement}
   */
  static getElementByClassName(parent, className) {
    const elements = parent.getElementsByClassName(className);
    expect(elements.length).toBe(1);
    return /** @type {!HTMLElement} */ (elements[0]);
  }

  /**
   * @param {!HTMLElement} element
   */
  static confirmElementHidden(element) {
    expect(element.classList.contains('shaka-hidden')).toBe(true);
  }


  /**
   * @param {!HTMLElement} element
   */
  static confirmElementDisplayed(element) {
    expect(element.classList.contains('shaka-hidden')).toBe(false);
  }

  /**
   * Thoroughly clean up after UI-related tests.
   *
   * The UI tests can create lots of DOM elements (including videos) that are
   * easy to lose track of.  This is a universal cleanup system to avoid leaving
   * anything behind.
   */
  static async cleanupUI() {
    // If we don't clean up the UI, these tests could pollute the environment
    // for other tests that run later, causing failures in unrelated tests.
    // This is causing particular issues on Tizen.
    const containers =
        document.querySelectorAll('[data-shaka-player-container]');

    const destroys = [];
    for (const container of containers) {
      const ui = /** @type {?shaka.ui.Overlay} */(container['ui']);

      // Destroying the UI destroys the controls and player inside.  A test
      // that failed before the UI was set up leaves a container without one.
      if (ui) {
        destroys.push(ui.destroy());
      }
    }

    try {
      const allDestroyed = Promise.all(destroys);
      // 10 seconds should be more than enough to tear down the UI.
      // Adding this silent timeout fixes several tests that inconsistently
      // hang during teardown and cause failures in afterEach() clauses.
      await Promise.race([allDestroyed, shaka.test.Util.delay(10)]);
    } finally {
      // Now remove all the containers from the DOM, even if the teardown
      // failed.  Otherwise their videos would linger for every later test.
      for (const container of containers) {
        if (container.parentElement) {
          container.parentElement.removeChild(container);
        }
      }
    }
  }


  /**
   * @param {!HTMLLinkElement} cssLink
   */
  static async setupCSS(cssLink) {
    const head = document.head;
    cssLink.type = 'text/css';
    cssLink.rel = 'stylesheet/less';
    cssLink.href ='/base/ui/controls.less';
    head.appendChild(cssLink);

    // LESS script has been added at the beginning of the test pass
    // (in test/test/boot.js). This tells it that we've added a new
    // stylesheet, so LESS can process it.
    less.registerStylesheetsImmediately();
    await less.refresh(/* reload= */ true,
        /* modifyVars= */ false, /* clearFileCache= */ false);
  }

  /**
   * Simulates a native event (e.g. 'click') on the given element.
   *
   * @param {EventTarget} target
   * @param {string} name
   */
  static simulateEvent(target, name) {
    const event = new MouseEvent(name, {'bubbles': true, 'cancelable': true});
    target.dispatchEvent(event);
  }

  /**
   * Simulates a pointer event (e.g. 'pointerdown') on the given element.
   *
   * @param {EventTarget} target
   * @param {string} name
   * @param {string} pointerType 'mouse', 'pen' or 'touch'
   */
  static simulatePointerEvent(target, name, pointerType) {
    // Like the browser, pointerenter and pointerleave do not bubble.
    const bubbles = !name.endsWith('enter') && !name.endsWith('leave');
    target.dispatchEvent(new PointerEvent(name, {
      'pointerId': pointerType == 'touch' ? 2 : 1,
      'pointerType': pointerType,
      'isPrimary': true,
      'bubbles': bubbles,
      'cancelable': bubbles,
    }));
  }

  /**
   * Simulates a finger touching the given element: a touch 'pointerdown',
   * followed by a 'touchstart' where the platform has touch events.
   *
   * @param {EventTarget} target
   */
  static pressFinger(target) {
    shaka.test.UiUtils.simulatePointerEvent(target, 'pointerdown', 'touch');
    if ('ontouchstart' in window) {
      target.dispatchEvent(new Event('touchstart', {'bubbles': true}));
    }
  }

  /**
   * Creates a muted, fixed size video element for testing.
   *
   * @return {!HTMLVideoElement}
   */
  static createVideoElement() {
    const video = /** @type {!HTMLVideoElement} */(document.createElement(
        'video'));

    // Some platforms have issues with audio-only playbacks on muted video
    // elements. Don't mute them.
    if (deviceDetected.getDeviceName() !== 'Tizen') {
      video.muted = true;
    }
    video.width = 600;
    video.height = 400;

    return video;
  }

  /**
   * Creates a fake WebGL context for headless browsers, which have no WebGL.
   * It has every constant and method of WebGLRenderingContext.  It does not
   * use a Proxy, since some platforms (e.g. Tizen 3) do not support it.
   *
   * @param {function(string):!Function} createMethod Creates the method of
   *   the given name.
   * @param {!Object<string, *>=} values Values of the attributes of the
   *   context.
   * @return {?}
   */
  static createFakeWebGl(createMethod, values = {}) {
    const gl = {};
    // The fake context copies the members of the native class.
    // eslint-disable-next-line no-restricted-syntax
    const prototype = window.WebGLRenderingContext.prototype;
    for (const name of Object.getOwnPropertyNames(prototype)) {
      if (name == 'constructor') {
        continue;
      }
      // Reading an attribute of the prototype throws, so read descriptors.
      const descriptor = Object.getOwnPropertyDescriptor(prototype, name);
      if (typeof descriptor.value == 'function') {
        gl[name] = createMethod(name);
      } else if ('value' in descriptor) {
        gl[name] = descriptor.value;
      }
    }
    return Object.assign(gl, values);
  }

  /**
   * Creates a canvas element for testing.
   *
   * @return {!HTMLCanvasElement}
   */
  static createCanvasElement() {
    const canvas = /** @type {!HTMLCanvasElement} */(document.createElement(
        'canvas'));

    return canvas;
  }
};
