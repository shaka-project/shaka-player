/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('UI', () => {
  const UiUtils = shaka.test.UiUtils;
  const Util = shaka.test.Util;

  const fakeMimeType = 'application/test';

  /** @type {shaka.Player} */
  let player;
  /** @type {!HTMLLinkElement} */
  let cssLink;

  beforeAll(async () => {
    // Add css file
    cssLink = /** @type {!HTMLLinkElement} */(document.createElement('link'));
    await UiUtils.setupCSS(cssLink);
  });

  afterEach(async () => {
    shaka.media.ManifestParser.unregisterParserByMime(fakeMimeType);
    await UiUtils.cleanupUI();
  });

  afterAll(() => {
    document.head.removeChild(cssLink);
  });

  describe('constructed through API', () => {
    /** @type {!HTMLElement} */
    let videoContainer;
    /** @type {!HTMLVideoElement} */
    let video;

    beforeEach(async () => {
      videoContainer =
        /** @type {!HTMLElement} */ (document.createElement('div'));
      document.body.appendChild(videoContainer);

      video = shaka.test.UiUtils.createVideoElement();
      videoContainer.appendChild(video);
      await UiUtils.createUIThroughAPI(videoContainer, video);
    });

    it('has all the basic elements', () => {
      checkBasicUIElements(videoContainer);
    });
  });

  describe('constructed through DOM auto-setup', () => {
    describe('set up with one container', () => {
      /** @type {!HTMLElement} */
      let container;

      beforeEach(async () => {
        container =
          /** @type {!HTMLElement} */ (document.createElement('div'));
        document.body.appendChild(container);

        await UiUtils.createUIThroughDOMAutoSetup(
            [container], /* videos= */ []);
      });

      it('has all the basic elements', () => {
        checkBasicUIElements(container);
      });
    });

    describe('set up with one container and src=', () => {
      /** @type {!HTMLElement} */
      let container;
      /** @type {!HTMLVideoElement} */
      let video;

      beforeEach(async () => {
        container =
          /** @type {!HTMLElement} */ (document.createElement('div'));
        document.body.appendChild(container);

        video = shaka.test.UiUtils.createVideoElement();
        video.src = 'test:sintel_multi_lingual_multi_res';
        container.appendChild(video);

        await UiUtils.createUIThroughDOMAutoSetup(
            [container], [video]);
      });

      it('has loaded the video', () => {
        // The above promise for DOMAutoSetup() doesn't guarantee that load()
        // is complete, only that we started it.  So don't check duration or
        // other things that require load() to complete.
        const overlay = /** @type {!shaka.ui.Overlay} */(video['ui']);
        const player = overlay.getControls().getPlayer();
        expect(player.getAssetUri()).toBeTruthy();
      });
    });

    describe('set up with one container and source element', () => {
      /** @type {!HTMLElement} */
      let container;
      /** @type {!HTMLVideoElement} */
      let video;

      beforeEach(async () => {
        container =
          /** @type {!HTMLElement} */ (document.createElement('div'));
        document.body.appendChild(container);

        video = shaka.test.UiUtils.createVideoElement();
        container.appendChild(video);

        const sourceElement = shaka.util.Dom.createSourceElement(
            'test:sintel_multi_lingual_multi_res');
        video.appendChild(sourceElement);

        await UiUtils.createUIThroughDOMAutoSetup(
            [container], [video]);
      });

      it('has loaded the video', () => {
        // The above promise for DOMAutoSetup() doesn't guarantee that load()
        // is complete, only that we started it.  So don't check duration or
        // other things that require load() to complete.
        const overlay = /** @type {!shaka.ui.Overlay} */(video['ui']);
        const player = overlay.getControls().getPlayer();
        expect(player.getAssetUri()).toBeTruthy();
      });
    });

    describe('set up with several containers', () => {
      /** @type {!HTMLElement} */
      let container1;

      /** @type {!HTMLElement} */
      let container2;

      beforeEach(async () => {
        container1 =
          /** @type {!HTMLElement} */ (document.createElement('div'));
        document.body.appendChild(container1);

        container2 =
          /** @type {!HTMLElement} */ (document.createElement('div'));
        document.body.appendChild(container2);

        await UiUtils.createUIThroughDOMAutoSetup([container1, container2],
            /* videos= */ []);
      });

      it('has all the basic elements', () => {
        checkBasicUIElements(container1);
        checkBasicUIElements(container2);
      });
    });

    describe('set up with one video', () => {
      /** @type {!HTMLVideoElement} */
      let video;

      beforeEach(async () => {
        video = shaka.test.UiUtils.createVideoElement();
        document.body.appendChild(video);

        await UiUtils.createUIThroughDOMAutoSetup(
            /* containers= */ [], [video]);
      });

      it('has all the basic elements', () => {
        checkBasicUIElements(
            /** @type {!HTMLVideoElement} */ (video.parentElement));
      });
    });

    describe('set up with several videos', () => {
      /** @type {!Array<!HTMLVideoElement>} */
      const videos = [];

      beforeEach(async () => {
        // Four is just a random number I (ismena) came up with to test a
        // multi-video use case. It could be replaces with any other
        // (reasonable) number.
        for (let i = 0; i < 4; i++) {
          const video = shaka.test.UiUtils.createVideoElement();

          document.body.appendChild(video);
          videos.push(video);
        }

        await UiUtils.createUIThroughDOMAutoSetup(/* containers= */ [], videos);
      });

      it('has all the basic elements', () => {
        for (const video of videos) {
          checkBasicUIElements(
              /** @type {!HTMLVideoElement} */ (video.parentElement));
        }
      });
    });

    describe('set up with a video and a container', () => {
      /** @type {!HTMLElement} */
      let container;
      /** @type {!HTMLVideoElement} */
      let video;

      beforeEach(async () => {
        container =
          /** @type {!HTMLElement} */ (document.createElement('div'));
        document.body.appendChild(container);

        video = shaka.test.UiUtils.createVideoElement();
        container.appendChild(video);

        await UiUtils.createUIThroughDOMAutoSetup([container], [video]);
      });

      it('has all the basic elements', () => {
        checkBasicUIElements(container);
      });
    });
  });

  describe('controls', () => {
    /** @type {!HTMLElement} */
    let videoContainer;
    /** @type {!HTMLVideoElement} */
    let video;

    /** @type {boolean} */
    let activeElementIsForced = false;

    /**
     * Gives |element| the focus for a keyboard test.
     *
     * Not every platform lets a test move the focus: a Chromecast leaves the
     * seek bar unfocused, which would make these tests measure the platform
     * instead of the keyboard handling they are meant to cover.  Fall back on
     * overriding document.activeElement, which is all the code under test
     * reads, and restore it after the test.
     *
     * @param {!HTMLElement} element
     */
    function focusForKeyboardTest(element) {
      // A disabled input cannot take focus.  The seek bar is built disabled
      // and is only enabled when the controls go from hidden to visible,
      // which does not always happen before a test runs.
      const input = /** @type {!HTMLInputElement} */ (element);
      if (input.disabled) {
        input.disabled = false;
      }

      element.focus();

      if (document.activeElement != element) {
        Object.defineProperty(document, 'activeElement', {
          get: () => element,
          configurable: true,
        });
        activeElementIsForced = true;
      }
    }

    /**
     * Takes the focus away from |element| for a keyboard test.
     *
     * blur() only does something when the element really has the focus, which
     * is not the case when focusForKeyboardTest() had to fake it, and some
     * browsers put off focus events while their window is in the background.
     * Drop the override and deliver the event by hand when the platform does
     * not, so that the test measures the blur handling and not the platform.
     *
     * @param {!HTMLElement} element
     */
    function blurForKeyboardTest(element) {
      if (activeElementIsForced) {
        // Deleting the override restores the accessor from Document.prototype.
        delete document['activeElement'];
        activeElementIsForced = false;
      }

      let blurred = false;
      const listener = () => {
        blurred = true;
      };
      element.addEventListener('blur', listener);
      element.blur();
      element.removeEventListener('blur', listener);

      if (!blurred) {
        element.dispatchEvent(new Event('blur'));
      }
    }

    /**
     * Creates a keydown event for |key|.
     *
     * Not every platform honors the "key" member of the init dictionary: on
     * Tizen 3 the constructor accepts it but leaves event.key undefined, so
     * the code under test throws instead of running the shortcut.  Force the
     * property in that case, which is all the code under test reads.
     *
     * The same goes for the modifiers and the location in |init|.
     *
     * @param {string} key
     * @param {!Object<string, (boolean|number)>=} init
     * @return {!KeyboardEvent}
     */
    function createKeydownEvent(key, init = {}) {
      const event = new KeyboardEvent('keydown', Object.assign({
        key: key,
        bubbles: true,
        cancelable: true,
      }, init));

      const expected = Object.assign({key}, init);
      for (const name in expected) {
        if (event[name] != expected[name]) {
          Object.defineProperty(event, name, {
            get: () => expected[name],
            configurable: true,
          });
        }
      }

      return event;
    }

    /**
     * Creates a keydown event for a shortcut such as 'Ctrl+ArrowRight'.
     *
     * @param {string} shortcut
     * @return {!KeyboardEvent}
     */
    function createShortcutEvent(shortcut) {
      const parts = shortcut.split('+');
      const key = parts.pop();
      /** @type {!Object<string, boolean>} */
      const init = {};
      /** @type {!Object<string, string>} */
      const aliases = {option: 'alt', cmd: 'meta'};
      for (const modifier of parts) {
        const name = modifier.toLowerCase();
        init[(aliases[name] || name) + 'Key'] = true;
      }
      return createKeydownEvent(key, init);
    }

    afterEach(() => {
      if (activeElementIsForced) {
        // Deleting the override restores the accessor from Document.prototype.
        delete document['activeElement'];
        activeElementIsForced = false;
      }
      // Tests that don't create a UI on videoContainer won't have the
      // data-shaka-player-container attribute set, so cleanupUI() won't
      // remove it. Clean it up here in that case.
      if (!('shakaPlayerContainer' in videoContainer.dataset) &&
          videoContainer.parentElement) {
        videoContainer.remove();
      }
    });

    beforeEach(() => {
      videoContainer =
        /** @type {!HTMLElement} */ (document.createElement('div'));
      document.body.appendChild(videoContainer);

      video = shaka.test.UiUtils.createVideoElement();
      videoContainer.appendChild(video);
    });

    it('goes into fullscreen on double click', async () => {
      if (!document.fullscreenEnabled) {
        pending('This test requires fullscreen support, which is unavailable.');
      }

      const config = {
        controlPanelElements: [
          'overflow_menu',
        ],
        overflowMenuButtons: [
          'quality',
        ],
        doubleClickForFullscreen: false,
      };
      const ui = await UiUtils.createUIThroughAPI(
          videoContainer, video, config);
      const controls = ui.getControls();

      const spy = spyOn(controls, 'toggleFullScreen');

      const controlsContainer =
          videoContainer.querySelector('.shaka-controls-container');
      // When double-click for fullscreen is disabled, it shouldn't happen.
      UiUtils.simulateEvent(controlsContainer, 'dblclick');
      await Util.shortDelay();
      expect(spy).not.toHaveBeenCalled();
      // Change the configuration and try again.
      config.doubleClickForFullscreen = true;
      (/** @type {!shaka.ui.Overlay} */ (ui)).configure(config);
      UiUtils.simulateEvent(controlsContainer, 'dblclick');
      await Util.shortDelay();
      expect(spy).toHaveBeenCalledTimes(1);
    });

    describe('all the controls', () => {
      /** @type {!HTMLElement} */
      let controlsContainer;

      beforeEach(async () => {
        const ui = await UiUtils.createUIThroughAPI(videoContainer, video);
        player = ui.getControls().getLocalPlayer();
        const controlsContainers =
            videoContainer.getElementsByClassName('shaka-controls-container');
        expect(controlsContainers.length).toBe(1);
        controlsContainer = /** @type {!HTMLElement} */ (controlsContainers[0]);
      });

      it('stay visible if overflow menuButton is open', () => {
        const overflowMenus =
            videoContainer.getElementsByClassName('shaka-overflow-menu');
        if (!overflowMenus.length) {
          pending('There is no overflow menu button on this device.');
        }
        expect(overflowMenus.length).toBe(1);
        const overflowMenu = /** @type {!HTMLElement} */ (overflowMenus[0]);

        const overflowMenuButtons =
            videoContainer.getElementsByClassName('shaka-overflow-menu-button');
        expect(overflowMenuButtons.length).toBe(1);
        const overflowMenuButton = overflowMenuButtons[0];

        overflowMenuButton.click();
        expect(overflowMenu.style.display).not.toBe('none');
        expect(controlsContainer.style.display).not.toBe('none');
      });
    });

    describe('Document Picture-in-Picture keyboard navigation', () => {
      /** @type {HTMLIFrameElement} */
      let frame;
      /** @type {shaka.ui.Controls} */
      let controls;
      /** @type {!HTMLElement} */
      let pipButton;
      /** @type {!HTMLElement} */
      let rateButton;

      beforeEach(async () => {
        if (!window.documentPictureInPicture) {
          pending('Document Picture-in-Picture is unavailable.');
        }
        frame = /** @type {!HTMLIFrameElement} */ (
          document.createElement('iframe'));
        document.body.appendChild(frame);
        // Use a separate document to exercise adoption and keyboard events,
        // without requiring a user gesture to open a native PiP window.
        spyOn(window.documentPictureInPicture, 'requestWindow').and.returnValue(
            Promise.resolve(frame.contentWindow));
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, {
              controlPanelElements: ['overflow_menu'],
              overflowMenuButtons: ['picture_in_picture', 'playback_rate'],
              customContextMenu: false,
              documentPictureInPicture: {enabled: true},
            });
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        const overflowButton = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('.shaka-overflow-menu-button'));
        overflowButton.click();
        pipButton = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('.shaka-pip-button'));
        rateButton = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('.shaka-playbackrate-button'));
        pipButton.focus();
        if (document.activeElement != pipButton) {
          pending('This platform cannot focus the PiP button.');
        }
      });

      afterEach(() => {
        if (frame) {
          frame.contentWindow.dispatchEvent(new Event('pagehide'));
          frame.remove();
          frame = null;
        }
      });

      it('preserves focus when moving the player into PiP', async () => {
        await controls.togglePiP();
        expect(videoContainer.ownerDocument).toBe(frame.contentDocument);
        expect(frame.contentDocument.activeElement).toBe(pipButton);
      });

      it('preserves the current control when returning from PiP', async () => {
        await controls.togglePiP();
        rateButton.focus();
        frame.contentWindow.dispatchEvent(new Event('pagehide'));
        await Util.shortDelay();
        expect(videoContainer.ownerDocument).toBe(document);
        expect(document.activeElement).toBe(rateButton);
      });

      it('moves with the arrow keys and closes on Tab in the PiP menu',
          async () => {
            await controls.togglePiP();
            pipButton.focus();
            const down = createKeydownEvent('ArrowDown');
            pipButton.dispatchEvent(down);
            expect(down.defaultPrevented).toBe(true);
            expect(frame.contentDocument.activeElement).toBe(rateButton);

            const opener = /** @type {!HTMLElement} */ (
              videoContainer.querySelector('.shaka-overflow-menu-button'));
            const tab = createKeydownEvent('Tab');
            rateButton.dispatchEvent(tab);
            frame.contentWindow.dispatchEvent(
                new KeyboardEvent('keyup', {key: 'Tab'}));
            expect(tab.defaultPrevented).toBe(false);
            const menu = videoContainer.querySelector('.shaka-overflow-menu');
            expect(menu.classList.contains('shaka-hidden')).toBe(true);
            expect(frame.contentDocument.activeElement).toBe(opener);
          });

      it('does not trap keys from the original window while in PiP',
          async () => {
            await controls.togglePiP();
            rateButton.focus();
            const event = createKeydownEvent('Tab');
            window.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
            expect(frame.contentDocument.activeElement).toBe(rateButton);
          });

      it('handles Escape and removes PiP keyboard listeners on return',
          async () => {
            await controls.togglePiP();
            pipButton.dispatchEvent(createKeydownEvent('Escape'));
            const menu = videoContainer.querySelector('.shaka-overflow-menu');
            expect(menu.classList.contains('shaka-hidden')).toBe(true);
            frame.contentWindow.dispatchEvent(new Event('pagehide'));
            shaka.ui.Utils.setDisplay(/** @type {!HTMLElement} */ (menu), true);
            frame.contentWindow.dispatchEvent(createKeydownEvent('Escape'));
            expect(menu.classList.contains('shaka-hidden')).toBe(false);
          });
    });

    describe('menu keyboard navigation', () => {
      for (const inOverflow of [true, false]) {
        describe(inOverflow ? 'nested submenu' : 'control panel menu', () => {
          /** @type {!HTMLElement} */
          let menu;
          /** @type {shaka.ui.Controls} */
          let controls;

          beforeEach(async () => {
            const ui = await UiUtils.createUIThroughAPI(
                videoContainer, video, {
                  controlPanelElements: [
                    inOverflow ? 'overflow_menu' : 'playback_rate',
                  ],
                  overflowMenuButtons: ['playback_rate'],
                  customContextMenu: false,
                });
            controls = ui.getControls();
            player = controls.getLocalPlayer();
            if (inOverflow) {
              const button = /** @type {!HTMLElement} */ (
                videoContainer.querySelector('.shaka-overflow-menu-button'));
              button.click();
            }
            const button = /** @type {!HTMLElement} */ (
              videoContainer.querySelector('.shaka-playbackrate-button'));
            button.click();
            menu = /** @type {!HTMLElement} */ (
              videoContainer.querySelector('.shaka-playback-rates'));
          });

          it('returns focus to the root opening button on Escape', () => {
            const opener = /** @type {!HTMLElement} */ (
              videoContainer.querySelector(inOverflow ?
                '.shaka-overflow-menu-button' : '.shaka-playbackrate-button'));
            const focus = spyOn(opener, 'focus').and.callThrough();
            const chosen = /** @type {!HTMLElement} */ (
              menu.querySelector('button[aria-checked="true"]'));
            focusForKeyboardTest(chosen);
            chosen.dispatchEvent(createKeydownEvent('Escape'));
            expect(menu.classList.contains('shaka-hidden')).toBe(true);
            expect(opener.getAttribute('aria-expanded')).toBe('false');
            expect(focus).toHaveBeenCalledTimes(1);
          });

          if (inOverflow) {
            it('returns from the main menu to More settings on Escape', () => {
              const back = /** @type {!HTMLElement} */ (
                menu.querySelector('.shaka-back-to-overflow-button'));
              back.click();
              const opener = /** @type {!HTMLElement} */ (
                videoContainer.querySelector('.shaka-overflow-menu-button'));
              const button = /** @type {!HTMLElement} */ (
                videoContainer.querySelector('.shaka-playbackrate-button'));
              const focus = spyOn(opener, 'focus').and.callThrough();
              focusForKeyboardTest(button);
              button.dispatchEvent(createKeydownEvent('Escape'));
              expect(focus).toHaveBeenCalledTimes(1);
              expect(opener.getAttribute('aria-expanded')).toBe('false');
              const overflow =
                  videoContainer.querySelector('.shaka-overflow-menu');
              expect(overflow.classList.contains('shaka-hidden')).toBe(true);
            });
          }

          it('does not move outside focus on Escape', () => {
            const opener = /** @type {!HTMLElement} */ (
              videoContainer.querySelector(inOverflow ?
                '.shaka-overflow-menu-button' : '.shaka-playbackrate-button'));
            const focus = spyOn(opener, 'focus');
            focusForKeyboardTest(video);
            video.dispatchEvent(createKeydownEvent('Escape'));
            expect(focus).not.toHaveBeenCalled();
          });

          it('initially focuses the selected playback rate', () => {
            const initialFocus = document.activeElement;
            const chosen = /** @type {!HTMLElement} */ (
              menu.querySelector('button[aria-checked="true"]'));
            expect(chosen).not.toBe(null);
            chosen.focus();
            if (document.activeElement != chosen) {
              pending('This platform cannot focus the selected rate.');
            }
            expect(initialFocus).toBe(chosen);
          });

          it('focuses Back when the current rate has no preset', () => {
            const back = /** @type {!HTMLElement} */ (
              menu.querySelector('.shaka-back-to-overflow-button'));
            back.click();
            spyOn(player, 'getPlaybackRate').and.returnValue(1.1);
            player.dispatchEvent(new shaka.util.FakeEvent('ratechange'));
            const focus = spyOn(back, 'focus').and.callThrough();
            const button = /** @type {!HTMLElement} */ (
              videoContainer.querySelector('.shaka-playbackrate-button'));
            button.click();
            expect(menu.querySelector('button[aria-checked="true"]'))
                .toBe(null);
            expect(focus).toHaveBeenCalledTimes(1);
          });

          for (const backwards of [false, true]) {
            it(backwards ? 'closes on Shift+Tab' : 'closes on Tab', () => {
              const opener = /** @type {!HTMLElement} */ (
                videoContainer.querySelector(inOverflow ?
                  '.shaka-overflow-menu-button' :
                  '.shaka-playbackrate-button'));
              const focus = spyOn(opener, 'focus').and.callThrough();
              const chosen = /** @type {!HTMLElement} */ (
                menu.querySelector('button[aria-checked="true"]'));
              focusForKeyboardTest(chosen);
              if (backwards) {
                chosen.dispatchEvent(createKeydownEvent('Shift'));
              }
              const event = createKeydownEvent('Tab');
              chosen.dispatchEvent(event);
              window.dispatchEvent(new KeyboardEvent('keyup', {key: 'Tab'}));
              window.dispatchEvent(new KeyboardEvent('keyup', {key: 'Shift'}));
              // The browser moves the focus on from the opening button.
              expect(event.defaultPrevented).toBe(false);
              expect(menu.classList.contains('shaka-hidden')).toBe(true);
              expect(opener.getAttribute('aria-expanded')).toBe('false');
              expect(focus).toHaveBeenCalled();
            });
          }

          /**
           * @param {!HTMLElement} source
           * @param {string} key
           * @return {!KeyboardEvent}
           */
          function pressMenuKey(source, key) {
            focusForKeyboardTest(source);
            const event = createKeydownEvent(key);
            source.dispatchEvent(event);
            return event;
          }

          it('moves the focus with the arrow keys, Home and End', () => {
            const back = /** @type {!HTMLElement} */ (
              menu.querySelector('.shaka-back-to-overflow-button'));
            const presets = Array.from(menu.querySelectorAll(
                '.shaka-playback-rate-presets > button'));
            const first = /** @type {!HTMLElement} */ (presets[0]);
            const second = /** @type {!HTMLElement} */ (presets[1]);
            const beforeLast = /** @type {!HTMLElement} */ (
              presets[presets.length - 2]);
            const last = /** @type {!HTMLElement} */ (
              presets[presets.length - 1]);
            // Each target is different, so that each one is spied once.
            const expectFocus = (source, key, target) => {
              const focus = spyOn(target, 'focus').and.callThrough();
              const event = pressMenuKey(source, key);
              expect(event.defaultPrevented).toBe(true);
              expect(focus).toHaveBeenCalledTimes(1);
            };
            expectFocus(first, 'ArrowDown', second);
            expectFocus(last, 'ArrowUp', beforeLast);
            expectFocus(first, 'End', last);
            expectFocus(second, 'Home', back);
          });

          it('leaves the other keys to the playback rate slider', () => {
            const slider = /** @type {!HTMLElement} */ (
              menu.querySelector('.shaka-playback-rate-slider'));
            const [decrease, increase] = Array.from(menu.querySelectorAll(
                '.shaka-playback-rate-step-btn'));
            const toSlider = spyOn(slider, 'focus').and.callThrough();
            expect(pressMenuKey(/** @type {!HTMLElement} */ (decrease),
                'ArrowDown').defaultPrevented).toBe(true);
            expect(toSlider).toHaveBeenCalledTimes(1);

            for (const key of ['ArrowLeft', 'ArrowRight', 'Home', 'End']) {
              expect(pressMenuKey(slider, key).defaultPrevented).toBe(false);
            }
            expect(menu.classList.contains('shaka-hidden')).toBe(false);

            const toIncrease = spyOn(increase, 'focus').and.callThrough();
            expect(pressMenuKey(slider, 'ArrowDown').defaultPrevented)
                .toBe(true);
            expect(toIncrease).toHaveBeenCalledTimes(1);
          });

          it('wraps the arrow keys, skipping hidden and disabled items',
              () => {
                const presets =
                    menu.querySelector('.shaka-playback-rate-presets');
                const hidden = /** @type {!HTMLElement} */ (
                  presets.lastElementChild);
                hidden.classList.add('shaka-hidden');
                const disabled = /** @type {!HTMLButtonElement} */ (
                  hidden.previousElementSibling);
                disabled.disabled = true;
                const last = /** @type {!HTMLElement} */ (
                  disabled.previousElementSibling);
                const back = /** @type {!HTMLElement} */ (
                  menu.querySelector('.shaka-back-to-overflow-button'));

                const toBack = spyOn(back, 'focus').and.callThrough();
                expect(pressMenuKey(last, 'ArrowDown').defaultPrevented)
                    .toBe(true);
                expect(toBack).toHaveBeenCalledTimes(1);

                const toLast = spyOn(last, 'focus').and.callThrough();
                expect(pressMenuKey(back, 'ArrowUp').defaultPrevented)
                    .toBe(true);
                expect(toLast).toHaveBeenCalledTimes(1);
              });

          it('does not intercept the arrow keys outside the menu', () => {
            const event = pressMenuKey(video, 'ArrowDown');
            expect(event.defaultPrevented).toBe(false);
          });

          if (inOverflow) {
            it('returns to the parent menu on ArrowLeft', () => {
              const button = /** @type {!HTMLElement} */ (
                videoContainer.querySelector('.shaka-playbackrate-button'));
              const focus = spyOn(button, 'focus').and.callThrough();
              const chosen = /** @type {!HTMLElement} */ (
                menu.querySelector('button[aria-checked="true"]'));
              const event = pressMenuKey(chosen, 'ArrowLeft');
              expect(event.defaultPrevented).toBe(true);
              expect(menu.classList.contains('shaka-hidden')).toBe(true);
              expect(button.closest('.shaka-hidden')).toBe(null);
              expect(focus).toHaveBeenCalledTimes(1);
            });

            it('opens a submenu on ArrowRight', () => {
              const back = /** @type {!HTMLElement} */ (
                menu.querySelector('.shaka-back-to-overflow-button'));
              back.click();
              expect(menu.classList.contains('shaka-hidden')).toBe(true);
              const button = /** @type {!HTMLElement} */ (
                videoContainer.querySelector('.shaka-playbackrate-button'));
              const chosen = /** @type {!HTMLElement} */ (
                menu.querySelector('button[aria-checked="true"]'));
              const focus = spyOn(chosen, 'focus').and.callThrough();
              const event = pressMenuKey(button, 'ArrowRight');
              expect(event.defaultPrevented).toBe(true);
              expect(menu.classList.contains('shaka-hidden')).toBe(false);
              expect(button.getAttribute('aria-expanded')).toBe('true');
              expect(focus).toHaveBeenCalledTimes(1);
            });
          } else {
            it('does not close a standalone menu on ArrowLeft', () => {
              const chosen = /** @type {!HTMLElement} */ (
                menu.querySelector('button[aria-checked="true"]'));
              const event = pressMenuKey(chosen, 'ArrowLeft');
              expect(event.defaultPrevented).toBe(true);
              expect(menu.classList.contains('shaka-hidden')).toBe(false);
            });
          }

          it('returns focus to the opening button on back or close',
              async () => {
                const back = /** @type {!HTMLElement} */ (
                  menu.querySelector('.shaka-back-to-overflow-button'));
                const button = /** @type {!HTMLElement} */ (
                  videoContainer.querySelector('.shaka-playbackrate-button'));
                const focus = spyOn(button, 'focus').and.callThrough();
                back.focus();
                const canFocus = document.activeElement == back;
                // Click the label to cover clicks on descendants of Back.
                back.querySelector('span').click();
                await Util.shortDelay();
                expect(menu.classList.contains('shaka-hidden')).toBe(true);
                expect(button.closest('.shaka-hidden')).toBe(null);
                expect(button.getAttribute('aria-expanded')).toBe('false');
                expect(focus).toHaveBeenCalledTimes(1);
                if (canFocus) {
                  expect(document.activeElement).toBe(button);
                }
              });

          it('does not intercept Tab outside the menu', () => {
            focusForKeyboardTest(video);
            const event = createKeydownEvent('Tab');
            video.dispatchEvent(event);
            expect(event.defaultPrevented).toBe(false);
            window.dispatchEvent(new KeyboardEvent('keyup', {key: 'Tab'}));
          });

          it('focuses the player when the menus hide with the focus inside',
              () => {
                const focus = spyOn(videoContainer, 'focus').and.callThrough();
                const chosen = /** @type {!HTMLElement} */ (
                  menu.querySelector('button[aria-checked="true"]'));
                focusForKeyboardTest(chosen);
                controls.hideSettingsMenus();
                expect(menu.classList.contains('shaka-hidden')).toBe(true);
                expect(focus).toHaveBeenCalledTimes(1);
              });

          it('does not move outside focus when the menus hide', () => {
            const focus = spyOn(videoContainer, 'focus');
            focusForKeyboardTest(document.body);
            controls.hideSettingsMenus();
            expect(focus).not.toHaveBeenCalled();
          });

          if (inOverflow) {
            it('focuses the player when an item is picked with the mouse',
                () => {
                  const focus =
                      spyOn(videoContainer, 'focus').and.callThrough();
                  // Nothing is loaded, so picking a rate cannot apply it.
                  spyOn(player, 'trickPlay');
                  const item = /** @type {!HTMLElement} */ (
                    menu.querySelector('button[aria-checked="false"]'));
                  focusForKeyboardTest(item);
                  item.click();
                  expect(menu.classList.contains('shaka-hidden')).toBe(true);
                  expect(focus).toHaveBeenCalledTimes(1);
                });

            it('returns to the submenu button when an item is picked with ' +
                'the keyboard', () => {
              const controlsContainer =
                  videoContainer.querySelector('.shaka-controls-container');
              controlsContainer.classList.add('shaka-keyboard-navigation');
              const button = /** @type {!HTMLElement} */ (
                videoContainer.querySelector('.shaka-playbackrate-button'));
              const focus = spyOn(button, 'focus').and.callThrough();
              const containerFocus = spyOn(videoContainer, 'focus');
              spyOn(player, 'trickPlay');
              const item = /** @type {!HTMLElement} */ (
                menu.querySelector('button[aria-checked="false"]'));
              focusForKeyboardTest(item);
              item.click();
              expect(menu.classList.contains('shaka-hidden')).toBe(true);
              expect(focus).toHaveBeenCalledTimes(1);
              expect(containerFocus).not.toHaveBeenCalled();
            });
          }
        });
      }
    });

    describe('fullscreen keyboard navigation', () => {
      let originalFullscreenElement;
      /** @type {?Element} */
      let fullscreenElement;
      /** @type {!HTMLElement} */
      let first;
      /** @type {!HTMLElement} */
      let last;
      /** @type {!HTMLElement} */
      let menu;

      beforeEach(async () => {
        if (!document.fullscreenEnabled) {
          pending('This test requires document fullscreen support.');
        }
        originalFullscreenElement =
            Object.getOwnPropertyDescriptor(document, 'fullscreenElement');
        fullscreenElement = null;
        Object.defineProperty(document, 'fullscreenElement', {
          get: () => fullscreenElement,
          configurable: true,
        });
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, {
              controlPanelElements: ['play_pause', 'overflow_menu'],
              overflowMenuButtons: ['playback_rate'],
              addSeekBar: false,
              customContextMenu: false,
            });
        player = ui.getControls().getLocalPlayer();
        first = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('.shaka-play-button'));
        last = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('.shaka-overflow-menu-button'));
        menu = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('.shaka-playback-rates'));
        fullscreenElement = videoContainer;
        document.dispatchEvent(new Event('fullscreenchange'));
      });

      afterEach(() => {
        if (originalFullscreenElement) {
          Object.defineProperty(document, 'fullscreenElement',
              originalFullscreenElement);
        } else {
          delete document['fullscreenElement'];
        }
      });

      for (const backwards of [false, true]) {
        it(backwards ? 'wraps Shift+Tab inside fullscreen' :
          'wraps Tab inside fullscreen', () => {
          const source = backwards ? first : last;
          const target = backwards ? last : first;
          const focus = spyOn(target, 'focus').and.callThrough();
          focusForKeyboardTest(source);
          if (backwards) {
            source.dispatchEvent(createKeydownEvent('Shift'));
          }
          const event = createKeydownEvent('Tab');
          source.dispatchEvent(event);
          expect(event.defaultPrevented).toBe(true);
          expect(focus).toHaveBeenCalled();
        });
      }

      it('closes a submenu on Tab and moves on from its opener', () => {
        last.click();
        const rate = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('.shaka-playbackrate-button'));
        rate.click();
        const end = /** @type {!HTMLElement} */ (
          menu.querySelector('.shaka-playback-rate-presets').lastElementChild);
        focusForKeyboardTest(end);
        // The overflow menu button is the last control, so Tab wraps from it
        // to the first one.
        const focus = spyOn(first, 'focus').and.callThrough();
        const event = createKeydownEvent('Tab');
        end.dispatchEvent(event);
        expect(menu.classList.contains('shaka-hidden')).toBe(true);
        expect(event.defaultPrevented).toBe(true);
        expect(focus).toHaveBeenCalled();
      });

      it('does not trap Tab after leaving fullscreen', () => {
        fullscreenElement = null;
        document.dispatchEvent(new Event('fullscreenchange'));
        focusForKeyboardTest(last);
        const event = createKeydownEvent('Tab');
        last.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(false);
      });

      it('recovers focus from outside fullscreen', () => {
        focusForKeyboardTest(document.body);
        const focus = spyOn(first, 'focus').and.callThrough();
        const event = createKeydownEvent('Tab');
        window.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        expect(focus).toHaveBeenCalled();
      });

      for (const browserExit of [false, true]) {
        it(browserExit ? 'restores focus when the browser exits fullscreen' :
          'restores menu focus on Escape in fullscreen', () => {
          last.click();
          const rate = /** @type {!HTMLElement} */ (
            videoContainer.querySelector('.shaka-playbackrate-button'));
          rate.click();
          const chosen = /** @type {!HTMLElement} */ (
            menu.querySelector('button[aria-checked="true"]'));
          focusForKeyboardTest(chosen);
          const focus = spyOn(last, 'focus').and.callThrough();
          if (browserExit) {
            fullscreenElement = null;
            document.dispatchEvent(new Event('fullscreenchange'));
          } else {
            chosen.dispatchEvent(createKeydownEvent('Escape'));
          }
          expect(menu.classList.contains('shaka-hidden')).toBe(true);
          expect(last.getAttribute('aria-expanded')).toBe('false');
          expect(focus).toHaveBeenCalledTimes(1);
        });
      }
    });

    describe('overflow menu', () => {
      /** @type {!HTMLElement} */
      let overflowMenu;

      beforeEach(async () => {
        const config = {
          controlPanelElements: [
            'overflow_menu',
          ],
          customContextMenu: false,
          documentPictureInPicture: {
            enabled: false,
          },
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        player = ui.getControls().getLocalPlayer();

        const overflowMenus =
            videoContainer.getElementsByClassName('shaka-overflow-menu');
        expect(overflowMenus.length).toBe(1);
        overflowMenu = /** @type {!HTMLElement} */ (overflowMenus[0]);
      });

      it('has default buttons', () => {
        UiUtils.confirmElementFound(overflowMenu, 'shaka-caption-button');
        UiUtils.confirmElementFound(overflowMenu, 'shaka-resolution-button');
        UiUtils.confirmElementFound(overflowMenu, 'shaka-language-button');
        UiUtils.confirmElementFound(overflowMenu, 'shaka-pip-button');
      });

      it('becomes visible if overflowMenuButton was clicked', () => {
        let display = window.getComputedStyle(overflowMenu, null).display;
        expect(display).toBe('none');

        const overflowMenuButtons =
            videoContainer.getElementsByClassName('shaka-overflow-menu-button');
        expect(overflowMenuButtons.length).toBe(1);
        const overflowMenuButton = overflowMenuButtons[0];

        overflowMenuButton.click();
        display = overflowMenu.style.display;
        expect(display).not.toBe('none');
      });

      it('allows picture-in-picture only when the content has video',
          async () => {
            // Load fake content that contains only audio.
            const manifest =
                shaka.test.ManifestGenerator.generate((manifest) => {
                  manifest.addVariant(/* id= */ 0, (variant) => {
                    variant.addAudio(/* id= */ 1);
                  });
                });
            shaka.media.ManifestParser.registerParserByMime(
                fakeMimeType,
                () => new shaka.test.FakeManifestParser(manifest));

            await player.load(
                /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);
            const pipButtons =
            videoContainer.getElementsByClassName('shaka-pip-button');
            expect(pipButtons.length).toBe(1);
            const pipButton = pipButtons[0];

            // The picture-in-picture button should not be shown when the
            // content only has audio.
            expect(pipButton.classList.contains('shaka-hidden')).toBe(true);

            // The picture-in-picture window should not be open when the content
            // only has audio.
            expect(document.pictureInPictureElement).toBeFalsy();
          });

      it('is accessible', () => {
        for (const node of overflowMenu.childNodes) {
          const element = /** @type {!HTMLElement} */ (node);
          if (element.tagName.toLowerCase() == 'button') {
            expect(element.hasAttribute('aria-label')).toBe(true);
          }
        }
      });

      it('has correct ARIA roles', () => {
        expect(overflowMenu.getAttribute('role')).toBe('menu');
      });

      it('has aria-haspopup and aria-expanded on menu button', () => {
        const menuButton = videoContainer.getElementsByClassName(
            'shaka-overflow-menu-button')[0];
        expect(menuButton.getAttribute('aria-haspopup')).toBe('true');
        expect(menuButton.getAttribute('aria-expanded')).toBe('false');
      });
    });

    describe('controls-button-panel', () => {
      /** @type {!HTMLElement} */
      let controlsButtonPanel;

      it('has default elements', async () => {
        await UiUtils.createUIThroughAPI(videoContainer, video);
        const controlsButtonPanels = videoContainer.getElementsByClassName(
            'shaka-controls-button-panel');

        expect(controlsButtonPanels.length).toBe(1);

        controlsButtonPanel =
          /** @type {!HTMLElement} */ (controlsButtonPanels[0]);

        UiUtils.confirmElementFound(controlsButtonPanel, 'shaka-current-time');

        UiUtils.confirmElementFound(videoContainer, 'shaka-seek-bar');

        // The default settings vary in mobile/desktop context.
        const deviceType = deviceDetected.getDeviceType();
        if (deviceType == shaka.device.IDevice.DeviceType.MOBILE ||
            deviceType == shaka.device.IDevice.DeviceType.TV) {
          // Mute button
          UiUtils.confirmElementFound(controlsButtonPanel,
              'shaka-mute-button');
          // Fullscreen button
          UiUtils.confirmElementFound(controlsButtonPanel,
              'shaka-fullscreen-button');
          // Overflow button
          UiUtils.confirmElementFound(controlsButtonPanel,
              'shaka-overflow-menu-button');
          // Big buttons
          UiUtils.confirmElementFound(videoContainer,
              'shaka-big-buttons-container');
          // Small play button
          UiUtils.confirmElementFound(videoContainer,
              'shaka-play-button');
          // Volume bar
          UiUtils.confirmElementMissing(controlsButtonPanel,
              'shaka-volume-bar');
        } else if (deviceType == shaka.device.IDevice.DeviceType.CAST) {
          // Mute button
          UiUtils.confirmElementMissing(controlsButtonPanel,
              'shaka-mute-button');
          // Fullscreen button
          UiUtils.confirmElementMissing(controlsButtonPanel,
              'shaka-fullscreen-button');
          // Overflow button
          UiUtils.confirmElementMissing(controlsButtonPanel,
              'shaka-overflow-menu-button');
          // Big buttons
          UiUtils.confirmElementMissing(videoContainer,
              'shaka-big-buttons-container');
          // Small play button
          UiUtils.confirmElementFound(videoContainer,
              'shaka-play-button');
          // Volume bar
          UiUtils.confirmElementMissing(controlsButtonPanel,
              'shaka-volume-bar');
        } else {
          // Mute button
          UiUtils.confirmElementFound(controlsButtonPanel,
              'shaka-mute-button');
          // Fullscreen button
          UiUtils.confirmElementFound(controlsButtonPanel,
              'shaka-fullscreen-button');
          // Overflow button
          UiUtils.confirmElementFound(controlsButtonPanel,
              'shaka-overflow-menu-button');
          // Big buttons
          UiUtils.confirmElementMissing(videoContainer,
              'shaka-big-buttons-container');
          // Small play button
          UiUtils.confirmElementFound(videoContainer,
              'shaka-play-button');
          // Volume bar
          UiUtils.confirmElementFound(controlsButtonPanel,
              'shaka-volume-bar');
        }
      });

      it('is accessible', async () => {
        function confirmAriaLabel(className) {
          const elements =
              controlsButtonPanel.getElementsByClassName(className);
          expect(elements.length).toBe(1);
          expect(elements[0].hasAttribute('aria-label')).toBe(true);
        }

        const config = {
          controlPanelElements: [
            'mute',
            'volume',
            'fullscreen',
            'overflow_menu',
            'fast_forward',
            'rewind',
          ],
        };

        await UiUtils.createUIThroughAPI(videoContainer, video, config);
        const controlsButtonPanels = videoContainer.getElementsByClassName(
            'shaka-controls-button-panel');
        expect(controlsButtonPanels.length).toBe(1);

        controlsButtonPanel =
          /** @type {!HTMLElement} */ (controlsButtonPanels[0]);

        confirmAriaLabel('shaka-mute-button');
        confirmAriaLabel('shaka-volume-bar');
        confirmAriaLabel('shaka-fullscreen-button');
        confirmAriaLabel('shaka-overflow-menu-button');
        confirmAriaLabel('shaka-fast-forward-button');
        confirmAriaLabel('shaka-rewind-button');
      });

      it('has toolbar role', async () => {
        await UiUtils.createUIThroughAPI(videoContainer, video);
        const controlsButtonPanels = videoContainer.getElementsByClassName(
            'shaka-controls-button-panel');
        expect(controlsButtonPanels.length).toBe(1);
        expect(controlsButtonPanels[0].getAttribute('role')).toBe('toolbar');
      });

      it('has aria-pressed on toggle buttons', async () => {
        const config = {
          controlPanelElements: [
            'mute',
            'fullscreen',
          ],
        };

        await UiUtils.createUIThroughAPI(videoContainer, video, config);
        const muteButton = videoContainer.getElementsByClassName(
            'shaka-mute-button')[0];
        const fullscreenButton = videoContainer.getElementsByClassName(
            'shaka-fullscreen-button')[0];
        expect(muteButton.hasAttribute('aria-pressed')).toBe(true);
        expect(fullscreenButton.hasAttribute('aria-pressed')).toBe(true);
      });

      it('has menu item roles in the overflow menu', async () => {
        const config = {
          controlPanelElements: ['overflow_menu'],
          overflowMenuButtons: ['mute', 'playback_rate', 'captions'],
          customContextMenu: false,
        };

        await UiUtils.createUIThroughAPI(videoContainer, video, config);
        const overflowMenu = UiUtils.getElementByClassName(
            videoContainer, 'shaka-overflow-menu');
        const buttons = Array.from(overflowMenu.childNodes)
            .filter((child) => child.nodeName == 'BUTTON')
            .map((child) => /** @type {!HTMLElement} */ (child));
        expect(buttons.length).toBe(3);
        for (const button of buttons) {
          expect(button.getAttribute('role')).toMatch(/^menuitem/);
          // Only buttons outside menus can be pressed.
          expect(button.hasAttribute('aria-pressed')).toBe(false);
        }

        // Toggle buttons report their state as menu item checkboxes.
        const muteButton = UiUtils.getElementByClassName(
            videoContainer, 'shaka-mute-button');
        expect(muteButton.getAttribute('role')).toBe('menuitemcheckbox');
        video.muted = false;
        video.dispatchEvent(new Event('volumechange'));
        expect(muteButton.getAttribute('aria-checked')).toBe('false');
        video.muted = true;
        video.dispatchEvent(new Event('volumechange'));
        expect(muteButton.getAttribute('aria-checked')).toBe('true');
        expect(muteButton.hasAttribute('aria-pressed')).toBe(false);

        // Buttons that open a submenu are plain menu items.
        const captionsButton = UiUtils.getElementByClassName(
            videoContainer, 'shaka-caption-button');
        expect(captionsButton.getAttribute('role')).toBe('menuitem');

        for (const back of Array.from(videoContainer.querySelectorAll(
            '.shaka-back-to-overflow-button'))) {
          expect(back.getAttribute('role')).toBe('menuitem');
        }
      });

      it('has aria-hidden on SVG icons', async () => {
        await UiUtils.createUIThroughAPI(videoContainer, video);
        const icons = videoContainer.getElementsByClassName('shaka-ui-icon');
        for (const icon of icons) {
          expect(icon.getAttribute('aria-hidden')).toBe('true');
        }
      });
    });

    describe('autoplay button', () => {
      /** @type {!HTMLElement} */
      let autoPlayButton;
      /** @type {shaka.extern.IQueueManager} */
      let queueManager;

      /**
       * @param {string} manifestUri
       * @return {shaka.extern.QueueItem}
       */
      function queueItem(manifestUri) {
        return {
          manifestUri,
          preloadManager: null,
          startTime: null,
          mimeType: null,
          config: null,
          extraText: null,
          extraThumbnail: null,
          extraChapter: null,
          metadata: null,
        };
      }

      beforeEach(async () => {
        const config = {
          controlPanelElements: [
            'autoplay',
          ],
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        player = ui.getControls().getLocalPlayer();
        queueManager = player.getQueueManager();

        // The click handler ignores clicks while the controls are hidden.
        const container = UiUtils.getElementByClassName(
            videoContainer, 'shaka-controls-container');
        container.setAttribute('shown', 'true');

        autoPlayButton = UiUtils.getElementByClassName(
            videoContainer, 'shaka-autoplay-button');
      });

      it('is hidden until the queue has a next item', () => {
        expect(autoPlayButton.classList.contains('shaka-hidden')).toBe(true);

        queueManager.insertItems([queueItem('fake:0')]);
        expect(autoPlayButton.classList.contains('shaka-hidden')).toBe(true);

        queueManager.insertItems([queueItem('fake:1')]);
        expect(autoPlayButton.classList.contains('shaka-hidden')).toBe(false);
      });

      it('toggles the config on click', () => {
        queueManager.insertItems(
            [queueItem('fake:0'), queueItem('fake:1')]);

        expect(player.getConfiguration().queue.autoPlayNext).toBe(true);
        expect(autoPlayButton.getAttribute('aria-pressed')).toBe('true');

        autoPlayButton.click();

        expect(player.getConfiguration().queue.autoPlayNext).toBe(false);
        expect(autoPlayButton.getAttribute('aria-pressed')).toBe('false');

        autoPlayButton.click();

        expect(player.getConfiguration().queue.autoPlayNext).toBe(true);
        expect(autoPlayButton.getAttribute('aria-pressed')).toBe('true');
      });

      it('reflects a config change made elsewhere', () => {
        queueManager.insertItems(
            [queueItem('fake:0'), queueItem('fake:1')]);

        player.configure('queue.autoPlayNext', false);

        expect(autoPlayButton.getAttribute('aria-pressed')).toBe('false');
      });

      it('is accessible', () => {
        expect(autoPlayButton.hasAttribute('aria-label')).toBe(true);
      });
    });

    describe('up next', () => {
      /** @type {shaka.extern.IQueueManager} */
      let queueManager;
      /** @type {!HTMLElement} */
      let upNext;
      /** @type {!shaka.ui.Overlay} */
      let ui;

      /**
       * @param {?shaka.extern.QueueItemMetadata} metadata
       * @return {shaka.extern.QueueItem}
       */
      function queueItem(metadata) {
        return {
          manifestUri: 'fake:0',
          preloadManager: null,
          startTime: null,
          mimeType: null,
          config: null,
          extraText: null,
          extraThumbnail: null,
          extraChapter: null,
          metadata,
        };
      }

      /**
       * Fires what the queue fires when the current item ends.
       *
       * @param {number} itemIndex
       * @param {number} delay
       */
      function schedule(itemIndex, delay) {
        queueManager.dispatchEvent(new shaka.util.FakeEvent(
            'autoplaynextscheduled',
            new Map().set('itemIndex', itemIndex).set('delay', delay)));
      }

      /**
       * @param {string} className
       * @return {!HTMLElement}
       */
      function getPart(className) {
        return UiUtils.getElementByClassName(upNext, className);
      }

      /**
       * The heading in the language of the browser.
       *
       * @param {number} seconds
       * @return {string}
       */
      function upNextIn(seconds) {
        return ui.getControls().getLocalization()
            .resolve(shaka.ui.Locales.Ids.UP_NEXT)
            .replace('[SECONDS]', String(seconds));
      }

      /** @return {boolean} */
      function isShown() {
        return !upNext.classList.contains('shaka-hidden');
      }

      beforeEach(async () => {
        // Cast disables showUpNext by default.
        ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, {showUpNext: true});
        player = ui.getControls().getLocalPlayer();
        queueManager = player.getQueueManager();
        upNext = UiUtils.getElementByClassName(
            videoContainer, 'shaka-up-next');
      });

      afterEach(() => {
        jasmine.clock().uninstall();
      });

      it('is hidden until the queue schedules the next item', () => {
        expect(isShown()).toBe(false);

        queueManager.insertItems([
          queueItem(null),
          queueItem({title: 'Second', poster: 'fake.png'}),
        ]);
        schedule(1, 5);

        expect(isShown()).toBe(true);
        expect(getPart('shaka-up-next-heading').textContent)
            .toBe(upNextIn(5));
        expect(getPart('shaka-up-next-title').textContent).toBe('Second');
        expect(getPart('shaka-up-next-position').textContent).toBe('2 / 2');
        const poster = /** @type {!HTMLImageElement} */ (
          upNext.querySelector('img'));
        expect(poster.getAttribute('src')).toBe('fake.png');
        expect(upNext.classList.contains('shaka-up-next-no-thumb'))
            .toBe(false);
        expect(upNext.getAttribute('role')).toBe('dialog');
        expect(upNext.getAttribute('aria-labelledby'))
            .toBe(getPart('shaka-up-next-heading').id);
      });

      it('counts down', () => {
        jasmine.clock().install();
        jasmine.clock().mockDate(new Date(1000));
        queueManager.insertItems([queueItem(null), queueItem({title: 'A'})]);
        schedule(1, 5);

        jasmine.clock().tick(2000);
        expect(getPart('shaka-up-next-heading').textContent)
            .toBe(upNextIn(3));
        expect(getPart('shaka-up-next-progress').style.width).toBe('40%');
      });

      it('shows the title alone without a poster', () => {
        queueManager.insertItems([queueItem(null), queueItem({title: 'A'})]);
        schedule(1, 5);

        expect(upNext.classList.contains('shaka-up-next-no-thumb'))
            .toBe(true);
        expect(getPart('shaka-up-next-title').textContent).toBe('A');
      });

      it('shows the poster with a generic title without a title', () => {
        queueManager.insertItems(
            [queueItem(null), queueItem({poster: 'fake.png'})]);
        schedule(1, 5);

        expect(upNext.classList.contains('shaka-up-next-no-thumb'))
            .toBe(false);
        expect(getPart('shaka-up-next-title').textContent).toBe(
            ui.getControls().getLocalization()
                .resolve(shaka.ui.Locales.Ids.SKIP_NEXT));
      });

      it('shows the countdown without any metadata', () => {
        queueManager.insertItems([queueItem(null), queueItem(null)]);
        schedule(1, 5);

        expect(isShown()).toBe(true);
        expect(getPart('shaka-up-next-title').classList
            .contains('shaka-hidden')).toBe(true);
        expect(getPart('shaka-up-next-heading').textContent)
            .toBe(upNextIn(5));
        expect(getPart('shaka-up-next-position').textContent).toBe('2 / 2');
      });

      it('drops a poster that fails to load', () => {
        queueManager.insertItems([
          queueItem(null),
          queueItem({title: 'A', poster: 'fake.png'}),
        ]);
        schedule(1, 5);
        upNext.querySelector('img').dispatchEvent(new Event('error'));

        expect(upNext.classList.contains('shaka-up-next-no-thumb'))
            .toBe(true);
        expect(getPart('shaka-up-next-title').textContent).toBe('A');
      });

      it('cancels the next item', () => {
        const cancel = spyOn(queueManager, 'cancelAutoPlayNext');
        queueManager.insertItems([queueItem(null), queueItem(null)]);
        schedule(1, 5);

        getPart('shaka-up-next-cancel').click();
        expect(cancel).toHaveBeenCalledTimes(1);

        const event = new KeyboardEvent('keydown', {bubbles: true});
        // KeyboardEvent.key is undefined on some platforms, such as Tizen 3.
        Object.defineProperty(event, 'key', {value: 'Escape'});
        getPart('shaka-up-next-play').dispatchEvent(event);
        expect(cancel).toHaveBeenCalledTimes(2);
      });

      it('plays the next item right away', () => {
        const playItem = spyOn(queueManager, 'playItem')
            .and.returnValue(Promise.resolve());
        queueManager.insertItems([queueItem(null), queueItem(null)]);
        schedule(1, 5);

        getPart('shaka-up-next-play').click();
        expect(playItem).toHaveBeenCalledWith(1);
      });

      it('does not play or pause when clicked', () => {
        const playPause =
            spyOn(ui.getControls(), 'playPausePresentation');
        queueManager.insertItems([queueItem(null), queueItem(null)]);
        schedule(1, 5);

        upNext.click();
        expect(playPause).not.toHaveBeenCalled();
      });

      it('hides when the queue cancels or moves on', () => {
        queueManager.insertItems([queueItem(null), queueItem(null)]);
        schedule(1, 5);
        queueManager.dispatchEvent(
            new shaka.util.FakeEvent('autoplaynextcancelled'));
        expect(isShown()).toBe(false);

        schedule(1, 5);
        queueManager.dispatchEvent(
            new shaka.util.FakeEvent('currentitemchanged'));
        expect(isShown()).toBe(false);
      });

      it('hides the title and the big buttons while shown', () => {
        const controlsContainer = UiUtils.getElementByClassName(
            videoContainer, 'shaka-controls-container');
        queueManager.insertItems([queueItem(null), queueItem(null)]);
        schedule(1, 5);
        expect(controlsContainer.classList.contains('shaka-up-next-shown'))
            .toBe(true);

        queueManager.dispatchEvent(
            new shaka.util.FakeEvent('autoplaynextcancelled'));
        expect(controlsContainer.classList.contains('shaka-up-next-shown'))
            .toBe(false);
      });

      it('is removed with showUpNext set to false', () => {
        ui.configure('showUpNext', false);
        expect(videoContainer.getElementsByClassName('shaka-up-next').length)
            .toBe(0);
        // Unset again, so the queue advances immediately.
        expect(player.getConfiguration().queue.autoPlayNextDelay).toBeNaN();
      });

      it('gives 10 seconds to cancel', () => {
        expect(player.getConfiguration().queue.autoPlayNextDelay).toBe(10);

        // Also after the queue resets the configuration for an item.
        player.resetConfiguration();
        expect(player.getConfiguration().queue.autoPlayNextDelay).toBe(10);
      });

      it('keeps the delay set by the app', () => {
        player.configure('queue.autoPlayNextDelay', 3);
        expect(player.getConfiguration().queue.autoPlayNextDelay).toBe(3);

        ui.configure('showUpNext', false);
        expect(player.getConfiguration().queue.autoPlayNextDelay).toBe(3);
      });

      it('keeps a delay of 0 set by the app', () => {
        player.configure('queue.autoPlayNextDelay', 0);
        expect(player.getConfiguration().queue.autoPlayNextDelay).toBe(0);

        player.configure('queue.autoPlayNext', false);
        expect(player.getConfiguration().queue.autoPlayNextDelay).toBe(0);
      });
    });

    describe('control panel buttons with submenus', () => {
      /** @type {!HTMLElement} */
      let resolutionMenu;
      /** @type {!Element} */
      let resolutionMenuButton;
      /** @type {!HTMLElement} */
      let languageMenu;
      /** @type {!Element} */
      let languageMenuButton;

      beforeEach(async () => {
        const config = {
          controlPanelElements: [
            'quality',
            'language',
          ],
          customContextMenu: false,
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        player = ui.getControls().getLocalPlayer();

        const resolutionsMenus =
        videoContainer.getElementsByClassName('shaka-resolutions');
        expect(resolutionsMenus.length).toBe(1);
        resolutionMenu = /** @type {!HTMLElement} */ (resolutionsMenus[0]);

        const resolutionMenuButtons =
        videoContainer.getElementsByClassName('shaka-resolution-button');
        expect(resolutionMenuButtons.length).toBe(1);
        resolutionMenuButton = resolutionMenuButtons[0];

        const languageMenus =
        videoContainer.getElementsByClassName('shaka-audio-languages');
        expect(languageMenus.length).toBe(1);
        languageMenu = /** @type {!HTMLElement} */ (languageMenus[0]);

        const languageMenuButtons =
        videoContainer.getElementsByClassName('shaka-language-button');
        expect(languageMenuButtons.length).toBe(1);
        languageMenuButton = languageMenuButtons[0];
      });

      it('menus are initially hidden', () => {
        expect(resolutionMenu.classList.contains('shaka-hidden')).toBe(true);
        expect(languageMenu.classList.contains('shaka-hidden')).toBe(true);
      });

      it('a menu becomes visible if the button is clicked', () => {
        resolutionMenuButton.click();

        expect(resolutionMenu.classList.contains('shaka-hidden')).toBe(false);
      });

      it('a menu becomes hidden if the "close" button is clicked', () => {
        resolutionMenuButton.click();

        const backToOverflowButtons =
        videoContainer.getElementsByClassName('shaka-back-to-overflow-button');
        expect(backToOverflowButtons.length).toBe(2);
        const backToOverflowButton =
        /** @type {!HTMLElement} */ (backToOverflowButtons[0]);
        backToOverflowButton.click();

        expect(resolutionMenu.classList.contains('shaka-hidden')).toBe(true);
      });

      it('a menu becomes hidden if another one is opened', () => {
        resolutionMenuButton.click();
        languageMenuButton.click();

        expect(resolutionMenu.classList.contains('shaka-hidden')).toBe(true);
        expect(languageMenu.classList.contains('shaka-hidden')).toBe(true);

        languageMenuButton.click();

        expect(resolutionMenu.classList.contains('shaka-hidden')).toBe(true);
        expect(languageMenu.classList.contains('shaka-hidden')).toBe(false);
      });

      it('settings menus have ARIA roles', () => {
        expect(resolutionMenu.getAttribute('role')).toBe('menu');
        expect(languageMenu.getAttribute('role')).toBe('menu');
      });

      it('settings menu buttons have aria-haspopup and aria-expanded', () => {
        expect(resolutionMenuButton.getAttribute('aria-haspopup'))
            .toBe('true');
        expect(resolutionMenuButton.getAttribute('aria-expanded'))
            .toBe('false');

        expect(languageMenuButton.getAttribute('aria-haspopup'))
            .toBe('true');
        expect(languageMenuButton.getAttribute('aria-expanded'))
            .toBe('false');
      });

      it('aria-expanded updates when menu opens and closes', () => {
        resolutionMenuButton.click();
        expect(resolutionMenuButton.getAttribute('aria-expanded'))
            .toBe('true');

        resolutionMenuButton.click();
        expect(resolutionMenuButton.getAttribute('aria-expanded'))
            .toBe('false');
      });
    });

    describe('caption style preview', () => {
      /** @type {shaka.ui.Controls} */
      let controls;
      /** @type {!jasmine.Spy} */
      let setPreviewSpy;
      /** @type {!jasmine.Spy} */
      let clearPreviewSpy;

      /**
       * @param {!HTMLElement} menu
       * @param {string} label
       * @return {!HTMLElement}
       */
      function getStyleOption(menu, label) {
        const buttons = Array.from(
            menu.querySelectorAll('button[role="menuitemradio"]'));
        const button = buttons.find((button) => {
          const span = button.querySelector('span');
          return span && span.textContent == label;
        });
        expect(button).not.toBe(undefined);
        return /** @type {!HTMLElement} */(button);
      }

      /**
       * @return {!shaka.extern.TextDisplayerConfiguration}
       */
      function latestPreviewConfig() {
        const calls = setPreviewSpy.calls;
        expect(calls.count()).toBeGreaterThan(0);
        return /** @type {!shaka.extern.TextDisplayerConfiguration} */(
          calls.mostRecent().args[0]);
      }

      /**
       * @param {?shaka.Player} player
       */
      function usePreviewTextDisplayer(player) {
        expect(player).not.toBe(null);
        const localPlayer = /** @type {!shaka.Player} */(player);
        /** @type {?} */
        const textDisplayer = {};
        setPreviewSpy = textDisplayer.setTextStylePreview =
            jasmine.createSpy('setTextStylePreview');
        clearPreviewSpy = textDisplayer.clearTextStylePreview =
            jasmine.createSpy('clearTextStylePreview');
        spyOn(localPlayer, 'getTextDisplayer').and.returnValue(
            /** @type {!shaka.extern.TextDisplayer} */(textDisplayer));
      }

      it('does not require player or displayer preview methods', () => {
        const player = /** @type {?} */(new shaka.util.FakeEventTarget());
        player.getConfiguration = () => {
          return shaka.util.PlayerConfiguration.createDefault();
        };
        const localization = new shaka.ui.Localization('en');
        shaka.ui.Locales.addTo(localization);
        const preview = new shaka.ui.TextStylePreview(
            /** @type {!shaka.Player} */(player), localization);

        expect(() => {
          preview.show();
          preview.update({'fontScaleFactor': 2});
          preview.reset();
          preview.hide();
        }).not.toThrow();

        preview.release();
      });

      it('updates and reverts font size on hover', async () => {
        const config = {
          controlPanelElements: [
            'captions-size',
          ],
          customContextMenu: false,
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        usePreviewTextDisplayer(player);
        player.configure('textDisplayer.fontScaleFactor', 1.25);
        controls.showUI();

        const menu = UiUtils.getElementByClassName(
            videoContainer, 'shaka-text-positions');
        const button = UiUtils.getElementByClassName(
            videoContainer, 'shaka-caption-size-button');
        button.click();

        expect(latestPreviewConfig().fontScaleFactor).toBe(1.25);

        const largerOption = getStyleOption(menu, '200%');
        UiUtils.simulatePointerEvent(largerOption, 'pointerenter', 'mouse');
        expect(latestPreviewConfig().fontScaleFactor).toBe(2);

        UiUtils.simulatePointerEvent(largerOption, 'pointerleave', 'mouse');
        expect(latestPreviewConfig().fontScaleFactor).toBe(1.25);

        const selectedOption = getStyleOption(menu, '150%');
        selectedOption.click();
        expect(latestPreviewConfig().fontScaleFactor).toBe(1.5);

        UiUtils.simulatePointerEvent(selectedOption, 'pointerleave', 'mouse');
        expect(latestPreviewConfig().fontScaleFactor).toBe(1.5);

        // A finger does not hover.
        UiUtils.simulatePointerEvent(largerOption, 'pointerenter', 'touch');
        expect(latestPreviewConfig().fontScaleFactor).toBe(1.5);

        controls.hideSettingsMenus();
      });

      it('updates and reverts text position on focus', async () => {
        const config = {
          controlPanelElements: [
            'captions-position',
          ],
          customContextMenu: false,
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        usePreviewTextDisplayer(player);
        controls.showUI();

        const localization = controls.getLocalization();
        const menu = UiUtils.getElementByClassName(
            videoContainer, 'shaka-text-positions');
        const button = UiUtils.getElementByClassName(
            videoContainer, 'shaka-caption-position-button');
        button.click();

        expect(latestPreviewConfig().positionArea)
            .toBe(shaka.config.PositionArea.DEFAULT);

        const topLeftLabel =
            localization.resolve(shaka.ui.Locales.Ids.TOP_LEFT);
        const topLeftOption = getStyleOption(menu, topLeftLabel);
        topLeftOption.dispatchEvent(new Event('focus'));
        expect(latestPreviewConfig().positionArea)
            .toBe(shaka.config.PositionArea.TOP_LEFT);

        topLeftOption.dispatchEvent(new Event('blur'));
        expect(latestPreviewConfig().positionArea)
            .toBe(shaka.config.PositionArea.DEFAULT);
      });

      /**
       * @typedef {{
       *   element: string,
       *   buttonClass: string,
       *   configName: string,
       *   defaultValue: *,
       *   optionLabel: (string|undefined),
       *   optionLabelId: (string|undefined),
       *   value: *,
       *   hasSwatches: boolean,
       * }}
       */
      let StyleMenuInfo;

      /** @type {!Array<StyleMenuInfo>} */
      const styleMenus = [
        {
          element: 'captions-font-family',
          buttonClass: 'shaka-caption-font-family-button',
          configName: 'fontFamily',
          defaultValue: shaka.config.FontFamily.DEFAULT,
          optionLabelId: 'MONOSPACED_SERIF',
          value: shaka.config.FontFamily.MONOSPACED_SERIF,
          hasSwatches: false,
        },
        {
          element: 'captions-font-color',
          buttonClass: 'shaka-caption-font-color-button',
          configName: 'fontColor',
          defaultValue: '',
          optionLabelId: 'YELLOW',
          value: '#ff0',
          hasSwatches: true,
        },
        {
          element: 'captions-font-opacity',
          buttonClass: 'shaka-caption-font-opacity-button',
          configName: 'fontOpacity',
          defaultValue: NaN,
          optionLabel: '50%',
          value: 0.5,
          hasSwatches: false,
        },
        {
          element: 'captions-background-color',
          buttonClass: 'shaka-caption-background-color-button',
          configName: 'backgroundColor',
          defaultValue: '',
          optionLabelId: 'BLACK',
          value: '#080808',
          hasSwatches: true,
        },
        {
          element: 'captions-background-opacity',
          buttonClass: 'shaka-caption-background-opacity-button',
          configName: 'backgroundOpacity',
          defaultValue: NaN,
          optionLabel: '0%',
          value: 0,
          hasSwatches: false,
        },
        {
          element: 'captions-window-color',
          buttonClass: 'shaka-caption-window-color-button',
          configName: 'windowColor',
          defaultValue: '',
          optionLabelId: 'BLUE',
          value: '#00f',
          hasSwatches: true,
        },
        {
          element: 'captions-window-opacity',
          buttonClass: 'shaka-caption-window-opacity-button',
          configName: 'windowOpacity',
          defaultValue: NaN,
          optionLabel: '75%',
          value: 0.75,
          hasSwatches: false,
        },
        {
          element: 'captions-character-edge-style',
          buttonClass: 'shaka-caption-character-edge-style-button',
          configName: 'characterEdgeStyle',
          defaultValue: shaka.config.CharacterEdgeStyle.DEFAULT,
          optionLabelId: 'OUTLINE',
          value: shaka.config.CharacterEdgeStyle.OUTLINE,
          hasSwatches: false,
        },
      ];

      for (const styleMenu of styleMenus) {
        it(`previews and selects the ${styleMenu.element} options`,
            async () => {
              const config = {
                controlPanelElements: [
                  styleMenu.element,
                ],
                customContextMenu: false,
              };
              const ui = await UiUtils.createUIThroughAPI(
                  videoContainer, video, config);
              controls = ui.getControls();
              player = controls.getLocalPlayer();
              usePreviewTextDisplayer(player);
              controls.showUI();

              const localization = controls.getLocalization();
              const LocIds = /** @type {!Object<string, string>} */(
                shaka.ui.Locales.Ids);
              const button = UiUtils.getElementByClassName(
                  videoContainer, styleMenu.buttonClass);
              const menu = UiUtils.getElementByClassName(
                  videoContainer, 'shaka-settings-menu');
              button.click();

              // The values are compared as strings, so NaN equals NaN.
              /** @return {string} */
              const previewValue = () => {
                const previewConfig =
                /** @type {!Object} */(latestPreviewConfig());
                return String(previewConfig[styleMenu.configName]);
              };
              /** @return {string} */
              const configValue = () => {
                const textDisplayer = /** @type {!Object} */(
                  player.getConfiguration().textDisplayer);
                return String(textDisplayer[styleMenu.configName]);
              };
              const defaultValue = String(styleMenu.defaultValue);
              const value = String(styleMenu.value);

              // The first option keeps the style of the subtitle, and is the
              // chosen one by default.
              const defaultLabel = localization.resolve(LocIds['DEFAULT']);
              const options = menu.querySelectorAll(
                  'button[role="menuitemradio"]');
              expect(options[0].querySelector('span').textContent)
                  .toBe(defaultLabel);
              expect(options[0].getAttribute('aria-checked')).toBe('true');
              expect(previewValue()).toBe(defaultValue);

              // Only the color menus have swatches, and not for the default.
              expect(options[0].querySelector('.shaka-color-swatch'))
                  .toBe(null);
              expect(options[1].querySelector('.shaka-color-swatch') != null)
                  .toBe(styleMenu.hasSwatches);

              const optionLabel = styleMenu.optionLabel ||
                  localization.resolve(LocIds[styleMenu.optionLabelId || '']);
              const option = getStyleOption(menu, optionLabel);
              UiUtils.simulatePointerEvent(option, 'pointerenter', 'mouse');
              expect(previewValue()).toBe(value);

              UiUtils.simulatePointerEvent(option, 'pointerleave', 'mouse');
              expect(previewValue()).toBe(defaultValue);

              option.click();
              expect(configValue()).toBe(value);
              expect(option.getAttribute('aria-checked')).toBe('true');
              expect(options[0].getAttribute('aria-checked')).toBe('false');

              getStyleOption(menu, defaultLabel).click();
              expect(configValue()).toBe(defaultValue);
            });
      }

      it('shows font families given by the application', async () => {
        const config = {
          controlPanelElements: [
            'captions-font-family',
          ],
          customContextMenu: false,
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        player.configure('textDisplayer.fontFamily',
            '"Open Sans", Arial, sans-serif');

        const button = UiUtils.getElementByClassName(
            videoContainer, 'shaka-caption-font-family-button');
        const currentSelection = UiUtils.getElementByClassName(
            button, 'shaka-current-selection-span');
        expect(currentSelection.textContent).toBe('Open Sans');
      });

      it('selects small capitals with its font variant', async () => {
        const config = {
          controlPanelElements: [
            'captions-font-family',
          ],
          customContextMenu: false,
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        usePreviewTextDisplayer(player);
        controls.showUI();

        const LocIds = shaka.ui.Locales.Ids;
        const localization = controls.getLocalization();
        const button = UiUtils.getElementByClassName(
            videoContainer, 'shaka-caption-font-family-button');
        const menu = UiUtils.getElementByClassName(
            videoContainer, 'shaka-settings-menu');
        const currentSelection = UiUtils.getElementByClassName(
            button, 'shaka-current-selection-span');
        button.click();

        // The same font styles as YouTube, after the default one.
        const labels = Array.from(menu.querySelectorAll(
            'button[role="menuitemradio"] > span'))
            .map((span) => span.textContent);
        expect(labels).toEqual([
          LocIds.DEFAULT,
          LocIds.MONOSPACED_SERIF,
          LocIds.PROPORTIONAL_SERIF,
          LocIds.MONOSPACED_SANS_SERIF,
          LocIds.PROPORTIONAL_SANS_SERIF,
          LocIds.CASUAL,
          LocIds.CURSIVE,
          LocIds.SMALL_CAPITALS,
        ].map((id) => localization.resolve(id)));

        const smallCapitals = getStyleOption(
            menu, localization.resolve(LocIds.SMALL_CAPITALS));
        UiUtils.simulatePointerEvent(smallCapitals, 'pointerenter', 'mouse');
        expect(latestPreviewConfig().fontFamily)
            .toBe(shaka.config.FontFamily.SMALL_CAPITALS);
        expect(latestPreviewConfig().fontVariant).toBe('small-caps');

        smallCapitals.click();
        let textDisplayer = player.getConfiguration().textDisplayer;
        expect(textDisplayer.fontFamily)
            .toBe(shaka.config.FontFamily.SMALL_CAPITALS);
        expect(textDisplayer.fontVariant).toBe('small-caps');
        expect(smallCapitals.getAttribute('aria-checked')).toBe('true');
        expect(currentSelection.textContent)
            .toBe(localization.resolve(LocIds.SMALL_CAPITALS));

        // Any other font style clears the font variant.
        getStyleOption(menu, localization.resolve(LocIds.CASUAL)).click();
        textDisplayer = player.getConfiguration().textDisplayer;
        expect(textDisplayer.fontFamily).toBe(shaka.config.FontFamily.CASUAL);
        expect(textDisplayer.fontVariant).toBe('');
      });

      it('shows the font styles given by the application', async () => {
        const config = {
          controlPanelElements: [
            'captions-font-family',
          ],
          customContextMenu: false,
          captionsFontStyles: [
            {fontFamily: shaka.config.FontFamily.DEFAULT},
            {fontFamily: shaka.config.FontFamily.PROPORTIONAL_SANS_SERIF},
            {fontFamily: 'OpenDyslexic, sans-serif'},
            {
              fontFamily: '"Atkinson Hyperlegible", sans-serif',
              label: 'Atkinson',
            },
          ],
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        controls.showUI();

        const LocIds = shaka.ui.Locales.Ids;
        const localization = controls.getLocalization();
        const button = UiUtils.getElementByClassName(
            videoContainer, 'shaka-caption-font-family-button');
        const menu = UiUtils.getElementByClassName(
            videoContainer, 'shaka-settings-menu');
        const currentSelection = UiUtils.getElementByClassName(
            button, 'shaka-current-selection-span');
        button.click();

        const labels = Array.from(menu.querySelectorAll(
            'button[role="menuitemradio"] > span'))
            .map((span) => span.textContent);
        expect(labels).toEqual([
          localization.resolve(LocIds.DEFAULT),
          localization.resolve(LocIds.PROPORTIONAL_SANS_SERIF),
          'OpenDyslexic',
          'Atkinson',
        ]);

        getStyleOption(menu, 'Atkinson').click();
        expect(player.getConfiguration().textDisplayer.fontFamily)
            .toBe('"Atkinson Hyperlegible", sans-serif');
        expect(currentSelection.textContent).toBe('Atkinson');
      });

      it('keeps a committed text size as the preview baseline', async () => {
        const config = {
          controlPanelElements: [
            'captions-size',
          ],
          customContextMenu: false,
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        usePreviewTextDisplayer(player);
        player.configure('textDisplayer.fontScaleFactor', 1.25);
        controls.showUI();

        const menu = UiUtils.getElementByClassName(
            videoContainer, 'shaka-text-positions');
        const button = UiUtils.getElementByClassName(
            videoContainer, 'shaka-caption-size-button');
        button.click();

        const largerOption = getStyleOption(menu, '200%');
        UiUtils.simulatePointerEvent(largerOption, 'pointerenter', 'mouse');
        expect(latestPreviewConfig().fontScaleFactor).toBe(2);

        player.configure('textDisplayer.fontScaleFactor', 1.5);
        expect(latestPreviewConfig().fontScaleFactor).toBe(2);

        UiUtils.simulatePointerEvent(largerOption, 'pointerleave', 'mouse');
        expect(latestPreviewConfig().fontScaleFactor).toBe(1.5);
      });

      it('hides the preview when a context menu closes', async () => {
        const config = {
          controlPanelElements: [],
          contextMenuElements: [
            'captions-size',
          ],
          customContextMenu: true,
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        usePreviewTextDisplayer(player);
        controls.showUI();

        const controlsContainer = controls.getControlsContainer();
        UiUtils.simulateEvent(controlsContainer, 'contextmenu');

        const captionsSizeButton = UiUtils.getElementByClassName(
            videoContainer, 'shaka-caption-size-button');
        captionsSizeButton.click();

        UiUtils.simulateEvent(controlsContainer, 'click');
        expect(clearPreviewSpy).toHaveBeenCalledTimes(1);
      });

      it('places a newly added text container without a transition',
          async () => {
            const config = {
              controlPanelElements: [
                'captions-size',
              ],
              customContextMenu: false,
            };
            const ui = await UiUtils.createUIThroughAPI(
                videoContainer, video, config);
            controls = ui.getControls();
            controls.showUI();
            const bottomControls = UiUtils.getElementByClassName(
                videoContainer, 'shaka-bottom-controls');
            expect(bottomControls.clientHeight).toBeGreaterThan(0);

            // The text displayer adds its container when the preview is
            // shown while the text is disabled.
            const textContainer = /** @type {!HTMLElement} */ (
              document.createElement('div'));
            textContainer.classList.add('shaka-text-container');
            videoContainer.appendChild(textContainer);
            await Util.shortDelay();

            expect(textContainer.style.bottom)
                .toBe(bottomControls.clientHeight + 'px');
            expect(getComputedStyle(textContainer).bottom)
                .toBe(bottomControls.clientHeight + 'px');
            if (textContainer.getAnimations) {
              expect(textContainer.getAnimations().length).toBe(0);
            }
            textContainer.remove();
          });

      it('hides the preview when the UI is reconfigured', async () => {
        const config = {
          controlPanelElements: [
            'captions-size',
          ],
          customContextMenu: false,
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        usePreviewTextDisplayer(player);
        controls.showUI();

        const button = UiUtils.getElementByClassName(
            videoContainer, 'shaka-caption-size-button');
        button.click();

        ui.configure('showUIAlways', true);
        expect(clearPreviewSpy).toHaveBeenCalledTimes(1);
      });
    });

    describe('resolutions menu', () => {
      /** @type {!HTMLElement} */
      let resolutionsMenu;
      /** @type {shaka.ui.Controls} */
      let controls;

      beforeEach(async () => {
        const config = {
          controlPanelElements: [
            'overflow_menu',
          ],
          overflowMenuButtons: [
            'quality',
          ],
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        player = controls.getLocalPlayer();

        const resolutionsMenus =
            videoContainer.getElementsByClassName('shaka-resolutions');
        expect(resolutionsMenus.length).toBe(1);
        resolutionsMenu = /** @type {!HTMLElement} */ (resolutionsMenus[0]);
      });

      it('becomes visible if resolutionButton was clicked', () => {
        let display = window.getComputedStyle(resolutionsMenu, null).display;
        expect(display).toBe('none');

        const resolutionButtons =
            videoContainer.getElementsByClassName('shaka-resolution-button');
        expect(resolutionButtons.length).toBe(1);
        const resolutionButton = resolutionButtons[0];

        resolutionButton.click();
        display = resolutionsMenu.style.display;
        expect(display).not.toBe('none');
      });

      it('clears the buffer when changing resolutions', async () => {
        // Load fake content that has more than one quality level.
        const manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.addVideo(1, (stream) => {
              stream.size(320, 240);
            });
            variant.addVideo(2, (stream) => {
              stream.size(640, 480);
            });
          });
        });
        shaka.media.ManifestParser.registerParserByMime(
            fakeMimeType, () => new shaka.test.FakeManifestParser(manifest));

        await player.load(
            /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);

        const selectVideoTrack = spyOn(player, 'selectVideoTrack');

        // There should be at least one explicit quality button.
        const qualityButton =
            videoContainer.querySelectorAll('button.explicit-resolution')[0];
        expect(qualityButton).toBeDefined();

        // Clicking this should select a track and clear the buffer.
        expect(selectVideoTrack).not.toHaveBeenCalled();
        qualityButton.click();

        // The second argument is "clearBuffer", and should be true.
        expect(selectVideoTrack).toHaveBeenCalledWith(
            jasmine.any(Object), true);
      });

      it('displays resolutions based on current stream', async () => {
        // A manifest with different resolutions at different
        // languages/channel-counts to test the current resolution list is
        // filtered.
        const manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.primary = true;
            variant.language = 'en';
            variant.addVideo(1, (stream) => {
              stream.size(320, 240);
            });
            variant.addAudio(3, (stream) => {
              stream.channelsCount = 2;
            });
          });
          manifest.addVariant(4, (variant) => {
            variant.language = 'en';
            variant.addVideo(5, (stream) => {
              stream.size(640, 480);
            });
            variant.addAudio(6, (stream) => {
              stream.channelsCount = 2;
            });
          });
          manifest.addVariant(7, (variant) => {  // Duplicate with 4
            variant.language = 'en';
            variant.addVideo(8, (stream) => {
              stream.size(640, 480);
            });
            variant.addAudio(9, (stream) => {
              stream.channelsCount = 2;
            });
          });
          manifest.addVariant(10, (variant) => {
            variant.language = 'en';
            variant.addVideo(11, (stream) => {
              stream.size(1280, 720);
            });
            variant.addAudio(12, (stream) => {
              stream.channelsCount = 1;
            });
          });
          manifest.addVariant(13, (variant) => {
            variant.language = 'es';
            variant.addVideo(14, (stream) => {
              stream.size(960, 540);
            });
            variant.addAudio(15, (stream) => {
              stream.channelsCount = 2;
            });
          });
          manifest.addVariant(16, (variant) => {
            variant.language = 'fr';
            variant.addVideo(17, (stream) => {
              stream.size(256, 144);
            });
            variant.addAudio(18, (stream) => {
              stream.channelsCount = 2;
            });
          });
        });
        const getResolutions = () => {
          const resolutionButtons = videoContainer.querySelectorAll(
              'button.explicit-resolution > span');
          return Array.from(resolutionButtons)
              .map((btn) => btn.innerText)
              .sort();
        };
        shaka.media.ManifestParser.registerParserByMime(
            fakeMimeType, () => new shaka.test.FakeManifestParser(manifest));

        await player.load(
            /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);
        player.configure('abr.enabled', false);

        const tracks = player.getVariantTracks();
        const en1 =
            tracks.find((t) => t.language == 'en' && t.channelsCount == 1);
        const es = tracks.find((t) => t.language == 'es');

        // There is 1 variant with English 1-channel.
        goog.asserts.assert(en1, 'Unable to find tracks');
        player.selectVariantTrack(en1, true);
        await updateResolutionMenu();
        expect(getResolutions()).toEqual(['720p']);

        // There is 1 variant with Spanish 2-channel.
        goog.asserts.assert(es, 'Unable to find tracks');
        player.selectVariantTrack(es, true);
        await updateResolutionMenu();
        expect(getResolutions()).toEqual(['540p']);
      });

      for (const example of [
        {width: 720, height: 576, ratio: '16:15', label: '576p', mark: ''},
        {width: 1920, height: 800, ratio: null, label: '1080p', mark: 'HD'},
        {width: 1080, height: 1920, ratio: '1:1', label: '1080p', mark: 'HD'},
        {width: 720, height: 1080, ratio: '2:1', label: '1080p', mark: 'HD'},
      ]) {
        it('labels and marks ' + example.width + 'x' + example.height +
            ' consistently', () => {
          spyOn(player, 'getVideoTracks').and.returnValue([
            /** @type {shaka.extern.VideoTrack} */ ({
              active: true,
              width: example.width,
              height: example.height,
              pixelAspectRatio: example.ratio,
              roles: [],
            }),
          ]);
          player.dispatchEvent(new shaka.util.FakeEvent('trackschanged'));

          const button = resolutionsMenu.querySelector('.explicit-resolution');
          expect(button.querySelector('span').textContent).toBe(example.label);
          const mark = button.querySelector('sup');
          expect(mark ? mark.textContent : '').toBe(example.mark);
          expect(videoContainer.querySelector('.shaka-current-quality-mark')
              .textContent).toBe(example.mark);
        });
      }

      it('labels the resolutions of VR content as spherical', () => {
        spyOn(player, 'getVideoTracks').and.returnValue([
          /** @type {shaka.extern.VideoTrack} */ ({
            active: true,
            width: 3840,
            height: 1920,
            pixelAspectRatio: null,
            roles: [],
          }),
        ]);
        const isPlayingVR =
            spyOn(controls, 'isPlayingVR').and.returnValue(true);
        controls.dispatchEvent(new shaka.util.FakeEvent('vrstatuschanged'));

        /** @return {string} */
        const label = () => resolutionsMenu
            .querySelector('.explicit-resolution span').textContent;
        expect(label()).toBe('2160s');

        isPlayingVR.and.returnValue(false);
        controls.dispatchEvent(new shaka.util.FakeEvent('vrstatuschanged'));
        expect(label()).toBe('2160p');
      });

      it('uses customTrackLabel with "video" type to override resolution ' +
          'labels', async () => {
        const manifest = shaka.test.ManifestGenerator.generate(
            (manifest) => {
              manifest.addVariant(0, (variant) => {
                variant.addVideo(1, (stream) => {
                  stream.size(320, 240);
                });
              });
              manifest.addVariant(2, (variant) => {
                variant.addVideo(3, (stream) => {
                  stream.size(640, 480);
                });
              });
            });
        shaka.media.ManifestParser.registerParserByMime(
            fakeMimeType,
            () => new shaka.test.FakeManifestParser(manifest));

        const merged = Object.assign({}, controls.getConfig(), {
          customTrackLabel: (defaultLabel, track, type) => {
            if (type !== 'video') {
              return '';
            }
            if (track.height === 240) {
              return 'Low';
            }
            if (track.height === 480) {
              return 'High';
            }
            return '';
          },
        });
        controls.configure(
            /** @type {!shaka.extern.UIConfiguration} */ (merged));

        await player.load(
            /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);
        player.configure('abr.enabled', false);
        await updateResolutionMenu();

        const labels = Array.from(videoContainer.querySelectorAll(
            'button.explicit-resolution > span'))
            .map((s) => s.textContent).sort();
        expect(labels).toEqual(['High', 'Low']);
      });

      it('falls back to default label when customTrackLabel returns ' +
          'a falsy value for video tracks', async () => {
        const manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.addVideo(1, (stream) => {
              stream.size(320, 240);
            });
          });
          manifest.addVariant(2, (variant) => {
            variant.addVideo(3, (stream) => {
              stream.size(640, 480);
            });
          });
        });
        shaka.media.ManifestParser.registerParserByMime(
            fakeMimeType,
            () => new shaka.test.FakeManifestParser(manifest));

        const labelSpy =
            jasmine.createSpy('customTrackLabel').and.returnValue('');
        const merged = Object.assign({}, controls.getConfig(), {
          customTrackLabel: labelSpy,
        });
        controls.configure(
            /** @type {!shaka.extern.UIConfiguration} */ (merged));

        await player.load(
            /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);
        player.configure('abr.enabled', false);
        await updateResolutionMenu();

        expect(labelSpy).toHaveBeenCalledWith(
            jasmine.any(String), jasmine.any(Object), 'video');
        const labels = Array.from(videoContainer.querySelectorAll(
            'button.explicit-resolution > span'))
            .map((s) => s.textContent).sort();
        expect(labels).toEqual(['240p', '480p']);
      });

      it('displays audio quality based on current stream', async () => {
        const manifest =
          shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(0, (variant) => {
              variant.addAudio(0, (stream) => {
                stream.roles = ['main'];
              });
              variant.bandwidth = 100000;
            });
            manifest.addVariant(1, (variant) => {
              variant.addAudio(1);
              variant.bandwidth = 2500000;
            });
          });

        shaka.media.ManifestParser.registerParserByMime(
            fakeMimeType, () => new shaka.test.FakeManifestParser(manifest));

        await player.load(
            /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);

        const qualityButtons = videoContainer.querySelectorAll(
            'button.explicit-resolution > span');
        const qualityOptions =
            Array.from(qualityButtons).map((btn) => btn.innerText);

        expect(qualityOptions).toEqual(['2.5 Mbps', '100 Kbps']);
      });

      /**
       * Use internals to update the resolution menu.  Our fake manifest can
       * cause problems with startup where the Player will get stuck using
       * "deferred" switches, so we won't get events and the resolution menu
       * won't update.
       *
       * @suppress {accessControls}
       */
      async function updateResolutionMenu() {
        await Util.shortDelay();
        // TODO(#2089): We should be able to stop once we find one, but since
        // there are multiple ResolutionMenu objects, we need to update all of
        // them.
        let found = false;
        for (const elem of controls.elements_) {
          if (elem instanceof shaka.ui.OverflowMenu) {
            for (const child of elem.children_) {
              if (child instanceof shaka.ui.ResolutionSelection) {
                child.updateSelection_();
                found = true;
              }
            }
          }
        }
        goog.asserts.assert(found, 'Unable to find resolution menu');
      }

      it('does not collapse resolutions across video languages',
          async () => {
            // Regression test for
            // https://github.com/shaka-project/shaka-player/issues/10198
            // Two video-only variants can share a role (e.g. 'sign') and
            // resolution but differ in language (e.g. multiple
            // sign-language video tracks). They must not be collapsed into
            // a single entry, and only the language of the active track
            // should be listed.
            const manifest =
                shaka.test.ManifestGenerator.generate((manifest) => {
                  manifest.addVariant(0, (variant) => {
                    variant.addVideo(1, (stream) => {
                      stream.roles = ['sign'];
                      stream.language = 'sgn-US';
                      stream.size(640, 480);
                    });
                  });
                  manifest.addVariant(2, (variant) => {
                    variant.addVideo(3, (stream) => {
                      stream.roles = ['sign'];
                      stream.language = 'sgn-NL';
                      stream.size(640, 480);
                    });
                  });
                  manifest.addVariant(4, (variant) => {
                    variant.addVideo(5, (stream) => {
                      stream.roles = ['sign'];
                      stream.language = 'sgn-NL';
                      stream.size(1280, 720);
                    });
                  });
                });
            shaka.media.ManifestParser.registerParserByMime(
                fakeMimeType,
                () => new shaka.test.FakeManifestParser(manifest));

            await player.load(
                /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);
            player.configure('abr.enabled', false);

            const videoTracks = player.getVideoTracks();
            const dutch480 = videoTracks.find(
                (t) => t.language == 'sgn-NL' && t.height == 480);
            goog.asserts.assert(dutch480, 'Unable to find video track');
            player.selectVideoTrack(dutch480, true);
            await updateResolutionMenu();

            const resolutionButtons = videoContainer.querySelectorAll(
                'button.explicit-resolution > span');
            const resolutions = Array.from(resolutionButtons)
                .map((btn) => btn.innerText)
                .sort();

            // Only the Dutch sign-language resolutions should be listed;
            // the American one at the same 480p must not be silently
            // collapsed into it.
            expect(resolutions).toEqual(['480p', '720p']);
          });
    });

    describe('takeScreenshot', () => {
      /** @type {shaka.ui.Overlay} */
      let ui;
      /** @type {shaka.ui.Controls} */
      let controls;
      /** @type {!Array<!Array<?>>} */
      let dataUrlArgs;
      /** @type {!Array<string>} */
      let downloadedNames;
      /** @type {!HTMLCanvasElement} */
      let canvas;
      /** @type {!HTMLAnchorElement} */
      let link;

      beforeEach(async () => {
        ui = await UiUtils.createUIThroughAPI(videoContainer, video, {});
        controls = ui.getControls();
        spyOn(controls, 'canTakeScreenshot').and.returnValue(true);
        dataUrlArgs = [];
        downloadedNames = [];
        canvas = /** @type {!HTMLCanvasElement} */ (
          document.createElement('canvas'));
        spyOn(canvas, 'toDataURL').and.callFake((type, quality) => {
          dataUrlArgs.push([type, quality]);
          return 'data:,';
        });
        link = /** @type {!HTMLAnchorElement} */ (
          document.createElement('a'));
        // Avoid a real download and capture the name of the file.
        spyOn(link, 'click').and.callFake(() => {
          downloadedNames.push(link.download);
        });
      });

      /**
       * @param {string=} format
       * @param {number=} imageQuality
       */
      function takeScreenshot(format, imageQuality) {
        // Only while taking the screenshot, as configure() creates elements.
        const createElement = spyOn(document, 'createElement')
            .and.callFake((tagName) => tagName == 'canvas' ? canvas : link);
        controls.takeScreenshot(format, imageQuality);
        createElement.and.callThrough();
      }

      it('uses PNG at full quality by default', () => {
        takeScreenshot();
        expect(dataUrlArgs).toEqual([['image/png', 1]]);
        expect(downloadedNames).toEqual(['videoframe_0.000.png']);
      });

      it('uses the UI configuration when no arguments are given', () => {
        ui.configure({
          saveScreenshotFormat: 'jpg',
          saveScreenshotQuality: 0.5,
          saveScreenshotName: (video, format) => 'frame.' + format,
        });
        takeScreenshot();
        expect(dataUrlArgs).toEqual([['image/jpeg', 0.5]]);
        expect(downloadedNames).toEqual(['frame.jpg']);
      });

      it('prefers the given arguments over the UI configuration', () => {
        ui.configure({
          saveScreenshotFormat: 'jpg',
          saveScreenshotQuality: 0.5,
        });
        takeScreenshot('webp', 0);
        expect(dataUrlArgs).toEqual([['image/webp', 0]]);
        expect(downloadedNames).toEqual(['videoframe_0.000.webp']);
      });
    });

    describe('playing only the audio or the video', () => {
      /** @type {shaka.ui.Controls} */
      let controls;
      /** @type {!jasmine.Spy} */
      let getVariantTracks;
      /** @type {!jasmine.Spy} */
      let isPlayingAudioOnly;
      /** @type {!jasmine.Spy} */
      let isPlayingVideoOnly;

      beforeEach(async () => {
        const config = {
          controlPanelElements: [
            'mute',
            'volume',
            'picture_in_picture',
            'overflow_menu',
          ],
          overflowMenuButtons: [
            'quality',
            'language',
          ],
          // Document Picture-in-Picture shows the controls, so it is also
          // useful without video.
          documentPictureInPicture: {
            enabled: false,
          },
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        player = controls.getLocalPlayer();

        const manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.language = 'en';
            variant.bandwidth = 1e6;
            variant.addVideo(1, (stream) => {
              stream.size(640, 480);
            });
            variant.addAudio(2);
          });
          manifest.addVariant(3, (variant) => {
            variant.language = 'en';
            variant.bandwidth = 1e5;
            variant.addAudio(4);
          });
          manifest.addVariant(5, (variant) => {
            variant.language = 'en';
            variant.bandwidth = 9e5;
            variant.addVideo(6, (stream) => {
              stream.size(640, 480);
            });
          });
        });
        shaka.media.ManifestParser.registerParserByMime(
            fakeMimeType, () => new shaka.test.FakeManifestParser(manifest));
        await player.load(
            /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);

        getVariantTracks = spyOn(player, 'getVariantTracks').and.callThrough();
        isPlayingAudioOnly =
            spyOn(player, 'isPlayingAudioOnly').and.returnValue(false);
        isPlayingVideoOnly =
            spyOn(player, 'isPlayingVideoOnly').and.returnValue(false);
      });

      /**
       * Pretends that the variant with |id| is playing, without waiting for
       * the fake content to be streamed.
       *
       * @param {number} id
       * @return {!Promise}
       */
      async function playVariant(id) {
        const tracks = player.getVariantTracks();
        getVariantTracks.and.returnValue(tracks.map((t) => {
          return Object.assign({}, t, {active: t.id == id});
        }));
        isPlayingAudioOnly.and.returnValue(id == 3);
        isPlayingVideoOnly.and.returnValue(id == 5);
        player.dispatchEvent(new shaka.util.FakeEvent('variantchanged'));
        // The UI gets the events of the player through the cast proxy.
        await Util.shortDelay();
      }

      /** @return {!HTMLElement} */
      function getPoster() {
        const poster = videoContainer.querySelector('.shaka-audio-only-poster');
        goog.asserts.assert(poster, 'Missing audio-only poster');
        return /** @type {!HTMLElement} */ (poster);
      }

      /** @return {string} The label of Auto, or '' if hidden. */
      function getAutoQuality() {
        const autoQuality = /** @type {HTMLElement} */ (
          videoContainer.querySelector('.shaka-current-auto-quality'));
        goog.asserts.assert(autoQuality, 'Missing auto quality');
        return autoQuality.style.display == 'none' ?
            '' : autoQuality.textContent;
      }

      /**
       * @param {string} className
       * @return {boolean}
       */
      function isHidden(className) {
        const element = videoContainer.getElementsByClassName(className)[0];
        goog.asserts.assert(element, 'Missing ' + className);
        return element.classList.contains('shaka-hidden');
      }

      it('offers the audio-only variant after the resolutions', async () => {
        await playVariant(0);
        const resolutions = Array.from(videoContainer.querySelectorAll(
            'button.explicit-resolution > span')).map((s) => s.textContent);
        expect(resolutions).toEqual(['480p', 'Audio only']);

        const selectVariantTrack = spyOn(player, 'selectVariantTrack');
        const button = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('button.shaka-audio-only-button'));
        button.click();
        expect(player.getConfiguration().abr.enabled).toBe(false);
        expect(selectVariantTrack).toHaveBeenCalledWith(
            jasmine.objectContaining({id: 3}), jasmine.any(Boolean));
      });

      it('offers turning the audio off', async () => {
        await playVariant(0);
        const selector = '.shaka-audio-languages ' +
            'button:not(.shaka-back-to-overflow-button)';
        const languages = Array.from(videoContainer.querySelectorAll(selector))
            .map((b) => b.querySelector('span').textContent);
        expect(languages.length).toBe(2);
        expect(languages[1]).toBe(getOffLabel());

        player.configure('abr.enabled', true);
        const selectVariantTrack = spyOn(player, 'selectVariantTrack');
        getOffButton().click();
        expect(player.getConfiguration().abr.enabled).toBe(false);
        expect(selectVariantTrack).toHaveBeenCalledWith(
            jasmine.objectContaining({id: 5}), true);
      });

      it('turns the audio and adaptation back on', async () => {
        await playVariant(0);
        player.configure('abr.enabled', true);
        spyOn(player, 'selectVariantTrack');
        getOffButton().click();
        await playVariant(5);
        expect(getOffButton().getAttribute('aria-checked')).toBe('true');
        const currentSelection = videoContainer.querySelector(
            '.shaka-language-button .shaka-current-selection-span');
        goog.asserts.assert(currentSelection, 'Missing current selection');
        expect(currentSelection.textContent).toBe(getOffLabel());

        const selectAudioTrack = spyOn(player, 'selectAudioTrack');
        getLanguageButton().click();
        expect(selectAudioTrack).toHaveBeenCalledWith(
            jasmine.objectContaining({language: 'en'}));
        expect(player.getConfiguration().abr.enabled).toBe(true);
      });

      it('keeps adaptation disabled if it was before turning the audio off',
          async () => {
            await playVariant(0);
            player.configure('abr.enabled', false);
            spyOn(player, 'selectVariantTrack');
            getOffButton().click();
            await playVariant(5);

            spyOn(player, 'selectAudioTrack');
            getLanguageButton().click();
            expect(player.getConfiguration().abr.enabled).toBe(false);
          });

      /** @return {string} */
      function getOffLabel() {
        return controls.getLocalization().resolve(shaka.ui.Locales.Ids.OFF);
      }

      /** @return {!HTMLElement} */
      function getOffButton() {
        const button =
            videoContainer.querySelector('button.shaka-audio-off-button');
        goog.asserts.assert(button, 'Missing Off button');
        return /** @type {!HTMLElement} */ (button);
      }

      /** @return {!HTMLElement} */
      function getLanguageButton() {
        const button = videoContainer.querySelector(
            '.shaka-audio-languages button:not(.shaka-audio-off-button)' +
            ':not(.shaka-back-to-overflow-button)');
        goog.asserts.assert(button, 'Missing language button');
        return /** @type {!HTMLElement} */ (button);
      }

      it('shows when only the audio is played', async () => {
        await playVariant(0);
        expect(getPoster().classList).toContain('shaka-hidden');
        expect(getAutoQuality()).toBe('480p');

        await playVariant(3);
        expect(getPoster().classList).not.toContain('shaka-hidden');
        // There is no resolution to show.
        expect(getAutoQuality()).toBe('');
        expect(isHidden('shaka-mute-button')).toBe(false);

        await playVariant(0);
        expect(getPoster().classList).toContain('shaka-hidden');
        expect(getAutoQuality()).toBe('480p');
      });

      it('covers the video with its poster when only the audio is played',
          async () => {
            await playVariant(3);
            const poster = getPoster();
            expect(poster.style.backgroundImage).toBe('');

            // It follows changes of the poster.  It has to be a real image:
            // older Chromium and WebKit (Chromecast, Tizen) fire an error on
            // the video element when the poster cannot be loaded.
            video.poster = 'data:image/gif;base64,' +
                // cspell: disable-next-line
                'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
            await Util.shortDelay();
            expect(poster.style.backgroundImage).toContain(video.poster);

            video.removeAttribute('poster');
            await Util.shortDelay();
            expect(poster.style.backgroundImage).toBe('');
          });

      it('hides the volume controls when only the video is played',
          async () => {
            await playVariant(0);
            expect(isHidden('shaka-mute-button')).toBe(false);
            expect(isHidden('shaka-volume-bar-container')).toBe(false);

            await playVariant(5);
            expect(isHidden('shaka-mute-button')).toBe(true);
            expect(isHidden('shaka-volume-bar-container')).toBe(true);
            expect(getPoster().classList).toContain('shaka-hidden');

            await playVariant(0);
            expect(isHidden('shaka-mute-button')).toBe(false);
            expect(isHidden('shaka-volume-bar-container')).toBe(false);
          });

      it('hides Picture-in-Picture when only the audio is played',
          async () => {
            if (!controls.isPiPAllowed()) {
              pending('Picture-in-Picture is not available.');
            }
            await playVariant(0);
            expect(isHidden('shaka-pip-button')).toBe(false);

            await playVariant(3);
            expect(isHidden('shaka-pip-button')).toBe(true);

            await playVariant(0);
            expect(isHidden('shaka-pip-button')).toBe(false);
          });

      it('takes no screenshot when only the audio is played', async () => {
        // Clear content is needed to take a screenshot.
        spyOn(player, 'drmInfo').and.returnValue(null);
        await playVariant(0);
        expect(controls.canTakeScreenshot()).toBe(true);

        await playVariant(3);
        expect(controls.canTakeScreenshot()).toBe(false);
      });

      /** @suppress {accessControls} */
      it('does not step frames when only the audio is played', async () => {
        const seek = spyOn(controls, 'seek_');
        spyOn(player, 'getVideoTracks').and.returnValue([
          /** @type {shaka.extern.VideoTrack} */ ({
            active: true,
            frameRate: 25,
          }),
        ]);
        spyOn(player, 'seekRange').and.returnValue({start: 0, end: 60});

        await playVariant(3);
        controls.frameByFrame_(1);
        expect(seek).not.toHaveBeenCalled();

        await playVariant(0);
        controls.frameByFrame_(1);
        expect(seek).toHaveBeenCalled();
      });
    });
    describe('video type menu', () => {
      /** @type {!HTMLElement} */
      let videoTypeMenu;
      /** @type {shaka.ui.Controls} */
      let controls;

      beforeEach(async () => {
        const config = {
          controlPanelElements: [
            'overflow_menu',
          ],
          overflowMenuButtons: [
            'video_type',
          ],
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        // Force a known locale so the label assertions below are not at the
        // mercy of the test environment's navigator.languages.
        controls.getLocalization().changeLocale(['en']);

        const videoTypeMenus =
            videoContainer.getElementsByClassName('shaka-video-type');
        expect(videoTypeMenus.length).toBe(1);
        videoTypeMenu = /** @type {!HTMLElement} */ (videoTypeMenus[0]);
      });

      it('does not show a language when all video roles share it',
          async () => {
            const manifest =
                shaka.test.ManifestGenerator.generate((manifest) => {
                  manifest.addVariant(0, (variant) => {
                    variant.addVideo(1, (stream) => {
                      stream.roles = ['main'];
                      stream.language = 'en';
                    });
                  });
                  manifest.addVariant(2, (variant) => {
                    variant.addVideo(3, (stream) => {
                      stream.roles = ['sign'];
                      stream.language = 'en';
                    });
                  });
                });
            shaka.media.ManifestParser.registerParserByMime(
                fakeMimeType,
                () => new shaka.test.FakeManifestParser(manifest));

            await player.load(
                /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);
            await updateVideoTypeMenu();

            expect(getVideoTypeLabels().sort()).toEqual(
                ['Main', 'Sign language']);
          });

      it('shows only the language when every option shares the same role',
          async () => {
            // Regression test for
            // https://github.com/shaka-project/shaka-player/issues/10198
            // When every option has the same role (e.g. two sign-language
            // video tracks), repeating that role on every button is
            // redundant; the language alone is what disambiguates them.
            const manifest =
                shaka.test.ManifestGenerator.generate((manifest) => {
                  manifest.addVariant(0, (variant) => {
                    variant.addVideo(1, (stream) => {
                      stream.roles = ['sign'];
                      stream.language = 'sgn-US';
                    });
                  });
                  manifest.addVariant(2, (variant) => {
                    variant.addVideo(3, (stream) => {
                      stream.roles = ['sign'];
                      stream.language = 'sgn-NL';
                    });
                  });
                });
            shaka.media.ManifestParser.registerParserByMime(
                fakeMimeType,
                () => new shaka.test.FakeManifestParser(manifest));

            await player.load(
                /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);
            await updateVideoTypeMenu();

            const labels = getVideoTypeLabels();
            expect(labels.length).toBe(2);
            expect(labels.some((l) => l.startsWith('Sign language'))).toBe(
                false);
            // The two languages must not be conflated into an identical
            // label.
            expect(new Set(labels).size).toBe(2);
          });

      it('keeps the sign language role when tracks use spoken language tags',
          async () => {
            const manifest =
                shaka.test.ManifestGenerator.generate((manifest) => {
                  manifest.addVariant(0, (variant) => {
                    variant.addVideo(1, (stream) => {
                      stream.roles = ['main'];
                      stream.language = 'en';
                    });
                  });
                  manifest.addVariant(2, (variant) => {
                    variant.addVideo(3, (stream) => {
                      stream.roles = ['sign'];
                      stream.language = 'fr';
                    });
                  });
                  manifest.addVariant(4, (variant) => {
                    variant.addVideo(5, (stream) => {
                      stream.roles = ['sign'];
                      stream.language = 'de';
                    });
                  });
                });
            shaka.media.ManifestParser.registerParserByMime(
                fakeMimeType,
                () => new shaka.test.FakeManifestParser(manifest));

            await player.load(
                /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);
            await updateVideoTypeMenu();

            const labels = getVideoTypeLabels();
            expect(labels.length).toBe(3);
            expect(labels.filter((l) => l.startsWith('Main (')).length)
                .toBe(1);
            expect(
                labels.filter((l) => l.startsWith('Sign language (')).length)
                .toBe(2);
            expect(new Set(labels).size).toBe(3);
          });

      const signRoles = [
        ['DASH', 'sign'],
        ['HLS', 'public.accessibility.sign-language-interpretation'],
      ];
      for (const [format, signRole] of signRoles) {
        it(`names and selects ${format} sign language tracks`, async () => {
          const manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(0, (variant) => {
              variant.addVideo(1, (stream) => {
                stream.label = 'Regular';
              });
            });
            manifest.addVariant(2, (variant) => {
              variant.addVideo(3, (stream) => {
                stream.roles = [signRole];
                stream.language = 'ase';
              });
            });
            manifest.addVariant(4, (variant) => {
              variant.addVideo(5, (stream) => {
                stream.roles = [signRole];
                stream.language = 'bfi';
                stream.label = 'BSL';
              });
            });
            manifest.addVariant(6, (variant) => {
              variant.addVideo(7, (stream) => {
                stream.roles = [signRole];
                stream.label = 'Interpreter';
              });
            });
            manifest.addVariant(8, (variant) => {
              variant.bandwidth = 1000000;
              variant.addVideo(9, (stream) => {
                stream.roles = [signRole];
                stream.language = 'ase';
              });
            });
            manifest.addVariant(10, (variant) => {
              variant.addVideo(11, (stream) => {
                stream.roles = [signRole];
                stream.language = 'qxy';
              });
            });
          });
          shaka.media.ManifestParser.registerParserByMime(
              fakeMimeType,
              () => new shaka.test.FakeManifestParser(manifest));

          await player.load(
              /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);
          await updateVideoTypeMenu();

          expect(getVideoTypeLabels().sort()).toEqual([
            'American Sign Language', 'British Sign Language', 'Regular',
            'Sign language (Interpreter)', 'Sign language (Unrecognized (qxy))',
          ]);
          const buttons = Array.from(
              videoTypeMenu.querySelectorAll('button[role="menuitemradio"]'));
          const british = buttons.find(
              (button) => button.textContent == 'British Sign Language');
          british.click();

          expect(player.getConfiguration().preferredVideo[0]).toEqual(
              jasmine.objectContaining({
                role: signRole,
                language: 'bfi',
                label: 'BSL',
              }));
          await updateVideoTypeMenu();
          const selected = '[aria-checked="true"]';
          expect(videoTypeMenu.querySelector(selected).textContent)
              .toBe('British Sign Language');

          const interpreterLabel = 'Sign language (Interpreter)';
          const interpreter = Array.from(
              videoTypeMenu.querySelectorAll('button[role="menuitemradio"]'))
              .find((button) => button.textContent == interpreterLabel);
          interpreter.click();
          await updateVideoTypeMenu();
          expect(videoTypeMenu.querySelector(selected).textContent)
              .toBe(interpreterLabel);

          const regular = Array.from(
              videoTypeMenu.querySelectorAll('button[role="menuitemradio"]'))
              .find((button) => button.textContent == 'Regular');
          regular.click();
          await updateVideoTypeMenu();
          expect(videoTypeMenu.querySelector(selected).textContent)
              .toBe('Regular');
        });

        it(`keeps ${format} sign tracks without language tags distinct`,
            async () => {
              const manifest =
                  shaka.test.ManifestGenerator.generate((manifest) => {
                    manifest.addVariant(0, (variant) => {
                      variant.addVideo(1, (stream) => {
                        stream.roles = [signRole];
                        stream.label = 'Interpreter A';
                      });
                    });
                    manifest.addVariant(2, (variant) => {
                      variant.addVideo(3, (stream) => {
                        stream.roles = [signRole];
                        stream.label = 'Interpreter B';
                      });
                    });
                    manifest.addVariant(4, (variant) => {
                      variant.addVideo(5, (stream) => {
                        stream.roles = [signRole];
                      });
                    });
                  });
              shaka.media.ManifestParser.registerParserByMime(
                  fakeMimeType,
                  () => new shaka.test.FakeManifestParser(manifest));

              await player.load(
                  /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);
              await updateVideoTypeMenu();

              expect(getVideoTypeLabels().sort()).toEqual([
                'Interpreter A', 'Interpreter B', 'Sign language',
              ]);
            });
      }

      function getVideoTypeLabels() {
        return Array.from(videoTypeMenu.querySelectorAll(
            'button:not(.shaka-back-to-overflow-button) > span'))
            .map((s) => s.textContent);
      }

      /**
       * @suppress {accessControls}
       */
      async function updateVideoTypeMenu() {
        await Util.shortDelay();
        let found = false;
        for (const elem of controls.elements_) {
          if (elem instanceof shaka.ui.OverflowMenu) {
            for (const child of elem.children_) {
              if (child instanceof shaka.ui.VideoTypeSelection) {
                child.updateVideoRoles_();
                found = true;
              }
            }
          }
        }
        goog.asserts.assert(found, 'Unable to find video type menu');
      }
    });

    describe('custom context menu', () => {
      /** @type {!HTMLElement} */
      let controlsContainer;
      /** @type {!HTMLElement} */
      let contextMenu;

      beforeEach(async () => {
        const config = {
          customContextMenu: true,
          contextMenuElements: [
            'fakeElement',
            'statistics',
            'fakeElement',
          ],
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);

        controlsContainer = ui.getControls().getControlsContainer();

        const contextMenus =
        videoContainer.getElementsByClassName('shaka-context-menu');
        expect(contextMenus.length).toBe(1);
        contextMenu = /** @type {!HTMLElement} */
            (contextMenus[0]);
      });

      it('responds to contextmenu event', () => {
        expect(contextMenu.classList.contains('shaka-hidden')).toBe(true);
        UiUtils.simulateEvent(controlsContainer, 'contextmenu');
        expect(contextMenu.classList.contains('shaka-hidden')).toBe(false);
      });

      it('hides on click event', () => {
        UiUtils.simulateEvent(controlsContainer, 'contextmenu');
        UiUtils.simulateEvent(controlsContainer, 'click');
        expect(contextMenu.classList.contains('shaka-hidden')).toBe(true);
        UiUtils.simulateEvent(controlsContainer, 'contextmenu');
        UiUtils.simulateEvent(controlsContainer, 'click');
        expect(contextMenu.classList.contains('shaka-hidden')).toBe(true);
      });

      it('builds internal elements', () => {
        expect(contextMenu.childNodes.length).toBe(1);

        const element = /** @type {!HTMLElement} */ (contextMenu.childNodes[0]);
        expect(element.classList.contains('shaka-statistics-button'))
            .toBe(true);
      });
    });

    describe('custom context menu on touch devices', () => {
      /** @type {!HTMLElement} */
      let controlsContainer;
      /** @type {!HTMLElement} */
      let contextMenu;

      beforeEach(async () => {
        const config = {
          customContextMenu: true,
          contextMenuElements: [
            'statistics',
          ],
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);

        const controls = ui.getControls();
        controlsContainer = controls.getControlsContainer();
        // A tap does nothing special until the media has a duration, and
        // only acts on the controls while they are showing (opaque).
        Object.defineProperty(video, 'duration',
            {value: 100, configurable: true});
        controlsContainer.setAttribute('shown', 'true');

        const contextMenus =
            videoContainer.getElementsByClassName('shaka-context-menu');
        expect(contextMenus.length).toBe(1);
        contextMenu = /** @type {!HTMLElement} */ (contextMenus[0]);
      });

      it('stays open when the long-press is released', () => {
        // A long-press fires 'contextmenu' while the finger is down.  The
        // menu must survive the release, and its click if the browser sends
        // one.
        UiUtils.pressFinger(controlsContainer);
        UiUtils.simulateEvent(controlsContainer, 'contextmenu');
        expect(contextMenu.classList.contains('shaka-hidden')).toBe(false);

        UiUtils.simulateEvent(controlsContainer, 'click');
        expect(contextMenu.classList.contains('shaka-hidden')).toBe(false);
      });

      it('closes on a subsequent tap', () => {
        UiUtils.pressFinger(controlsContainer);
        UiUtils.simulateEvent(controlsContainer, 'contextmenu');
        UiUtils.simulateEvent(controlsContainer, 'click');
        expect(contextMenu.classList.contains('shaka-hidden')).toBe(false);

        // A separate tap closes the menu.
        UiUtils.pressFinger(controlsContainer);
        UiUtils.simulateEvent(controlsContainer, 'click');
        expect(contextMenu.classList.contains('shaka-hidden')).toBe(true);
      });
    });

    describe('taps', () => {
      /** @type {!shaka.ui.Controls} */
      let controls;
      /** @type {!HTMLElement} */
      let controlsContainer;
      /** @type {!jasmine.Spy} */
      let playPauseSpy;
      /** @type {!jasmine.Spy} */
      let fullscreenSpy;

      beforeEach(async () => {
        // Cast leaves the fullscreen button out by default.
        const ui = await UiUtils.createUIThroughAPI(videoContainer, video, {
          controlPanelElements: ['fullscreen'],
          singleClickForPlayAndPause: false,
          doubleClickForFullscreen: true,
        });
        controls = /** @type {!shaka.ui.Controls} */ (ui.getControls());
        controlsContainer = controls.getControlsContainer();
        Object.defineProperty(video, 'duration',
            {value: 100, configurable: true});
        playPauseSpy = spyOn(controls, 'playPausePresentation');
        fullscreenSpy = spyOn(controls, 'toggleFullScreen');
        spyOn(controls, 'isFullScreenSupported').and.returnValue(true);
      });

      /** @param {!HTMLElement} target */
      function tap(target) {
        UiUtils.pressFinger(target);
        UiUtils.simulateEvent(target, 'click');
      }

      it('only show the hidden controls', () => {
        controlsContainer.removeAttribute('shown');
        const button = UiUtils.getElementByClassName(
            videoContainer, 'shaka-fullscreen-button');
        const onClick = jasmine.createSpy('click');
        button.addEventListener('click', Util.spyFunc(onClick));

        UiUtils.pressFinger(button);
        // The press shows the controls before the click.
        controlsContainer.setAttribute('shown', 'true');
        UiUtils.simulateEvent(button, 'click');

        expect(onClick).not.toHaveBeenCalled();
        expect(fullscreenSpy).not.toHaveBeenCalled();
        expect(playPauseSpy).not.toHaveBeenCalled();
      });

      it('press the controls while they are shown', () => {
        controlsContainer.setAttribute('shown', 'true');
        const button = UiUtils.getElementByClassName(
            videoContainer, 'shaka-fullscreen-button');
        const onClick = jasmine.createSpy('click');
        button.addEventListener('click', Util.spyFunc(onClick));

        tap(button);

        expect(onClick).toHaveBeenCalledTimes(1);
      });

      it('toggle fullscreen once with a double tap', () => {
        controlsContainer.setAttribute('shown', 'true');
        tap(controlsContainer);
        tap(controlsContainer);
        // Browsers also send a double click.
        UiUtils.simulateEvent(controlsContainer, 'dblclick');

        expect(fullscreenSpy).toHaveBeenCalledTimes(1);
      });

      it('are clicks once a key is pressed', () => {
        controlsContainer.setAttribute('shown', 'true');
        UiUtils.pressFinger(controlsContainer);
        window.dispatchEvent(createKeydownEvent('ArrowDown'));
        UiUtils.simulateEvent(controlsContainer, 'dblclick');

        expect(fullscreenSpy).toHaveBeenCalledTimes(1);
      });
    });

    describe('hidden seek buttons', () => {
      /** @type {!shaka.ui.Controls} */
      let controls;
      /** @type {!HTMLElement} */
      let controlsContainer;
      /** @type {!HTMLElement} */
      let fastForward;
      /** @type {!jasmine.Spy} */
      let playPauseSpy;
      /** @type {!jasmine.Spy} */
      let seekSpy;

      beforeEach(async () => {
        jasmine.clock().install();
        // A single tap only plays or pauses with singleClickForPlayAndPause,
        // which mobile and Cast turn off by default.
        const ui = await UiUtils.createUIThroughAPI(videoContainer, video, {
          seekOnTaps: true,
          tapSeekDistance: 10,
          singleClickForPlayAndPause: true,
        });
        controls = /** @type {!shaka.ui.Controls} */ (ui.getControls());
        controlsContainer = controls.getControlsContainer();
        controlsContainer.setAttribute('shown', 'true');
        Object.defineProperty(video, 'duration',
            {value: 100, configurable: true});
        seekSpy = jasmine.createSpy('seek');
        Object.defineProperty(video, 'currentTime', {
          get: () => 50,
          set: Util.spyFunc(seekSpy),
          configurable: true,
        });
        spyOn(controls, 'getDisplayTime').and.returnValue(50);
        playPauseSpy = spyOn(controls, 'playPausePresentation');
        fastForward = UiUtils.getElementByClassName(
            videoContainer, 'shaka-fast-forward-container');
      });

      afterEach(() => {
        jasmine.clock().uninstall();
      });

      /** @return {string} */
      function seekText() {
        return fastForward.querySelector('span').textContent;
      }

      /** @param {!HTMLElement} target */
      function tap(target) {
        UiUtils.pressFinger(target);
        UiUtils.simulatePointerEvent(target, 'pointerup', 'touch');
        UiUtils.simulateEvent(target, 'click');
      }

      it('seek on a double tap', () => {
        tap(fastForward);
        tap(fastForward);
        expect(seekText()).toBe('10s');

        jasmine.clock().tick(1000);
        expect(seekSpy).toHaveBeenCalledOnceWith(60);
        expect(playPauseSpy).not.toHaveBeenCalled();
      });

      it('play or pause on a single tap', () => {
        tap(fastForward);
        expect(playPauseSpy).not.toHaveBeenCalled();

        jasmine.clock().tick(1000);
        expect(playPauseSpy).toHaveBeenCalledTimes(1);
        expect(seekSpy).not.toHaveBeenCalled();
      });

      it('ignore the mouse', () => {
        UiUtils.simulatePointerEvent(fastForward, 'pointerdown', 'mouse');
        UiUtils.simulatePointerEvent(fastForward, 'pointerup', 'mouse');
        UiUtils.simulateEvent(fastForward, 'click');
        expect(seekText()).toBe('0s');
        // The click reaches the controls.
        expect(playPauseSpy).toHaveBeenCalledTimes(1);

        jasmine.clock().tick(1000);
        expect(playPauseSpy).toHaveBeenCalledTimes(1);
      });

      it('are not tapped while the controls are hidden', () => {
        controlsContainer.removeAttribute('shown');
        UiUtils.pressFinger(fastForward);
        // The press shows the controls before the click.
        controlsContainer.setAttribute('shown', 'true');
        UiUtils.simulatePointerEvent(fastForward, 'pointerup', 'touch');
        UiUtils.simulateEvent(fastForward, 'click');
        expect(seekText()).toBe('0s');

        jasmine.clock().tick(1000);
        expect(playPauseSpy).not.toHaveBeenCalled();
        expect(seekSpy).not.toHaveBeenCalled();
      });

      it('close the settings menus', () => {
        spyOn(controls, 'anySettingsMenusAreOpen').and.returnValue(true);
        const hideMenus = spyOn(controls, 'hideSettingsMenus');
        tap(fastForward);
        expect(hideMenus).toHaveBeenCalledTimes(1);

        jasmine.clock().tick(1000);
        expect(seekSpy).not.toHaveBeenCalled();
      });
    });

    describe('touch drag that starts on a control panel', () => {
      /** @type {!HTMLElement} */
      let controlsContainer;
      /** @type {!HTMLElement} */
      let panel;

      beforeEach(async () => {
        jasmine.clock().install();

        // Keep the controls from staying up just because the video is paused.
        // Cast defaults fadeDelay to 3 seconds, which would push the hide
        // past the 5 seconds the test waits, so pin it.
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, {showUIOnPaused: false, fadeDelay: 0});
        controlsContainer = ui.getControls().getControlsContainer();

        // The top panel is where the swipe that shows the Android status bar
        // starts in fullscreen.
        const panels =
            videoContainer.getElementsByClassName('shaka-top-controls');
        expect(panels.length).toBe(1);
        panel = /** @type {!HTMLElement} */ (panels[0]);
        expect(panel.classList.contains('shaka-no-propagation')).toBe(true);
      });

      afterEach(() => {
        jasmine.clock().uninstall();
      });

      it('hides the controls again after the drag ends', () => {
        // Start from hidden controls, as when the video has been playing.
        jasmine.clock().tick(5000);
        expect(controlsContainer.getAttribute('shown')).toBe(null);

        // The drag shows the controls, then ends on the panel while they are
        // showing, where the panel stops the pointerup.
        UiUtils.simulatePointerEvent(panel, 'pointerdown', 'touch');
        UiUtils.simulatePointerEvent(panel, 'pointermove', 'touch');
        expect(controlsContainer.getAttribute('shown')).not.toBe(null);
        UiUtils.simulatePointerEvent(panel, 'pointerup', 'touch');

        jasmine.clock().tick(5000);
        expect(controlsContainer.getAttribute('shown')).toBe(null);
      });
    });

    describe('holding a pointer on the video', () => {
      /** @type {!shaka.ui.Controls} */
      let controls;
      /** @type {!HTMLElement} */
      let controlsContainer;
      let paused = false;
      let rate = 1;
      /** @type {!jasmine.Spy} */
      let playSpy;
      /** @type {!jasmine.Spy} */
      let pauseSpy;
      /** @type {!jasmine.Spy} */
      let trickPlaySpy;
      /** @type {!jasmine.Spy} */
      let fullscreenSpy;
      /** @type {!shaka.ui.Overlay} */
      let ui;

      beforeEach(async () => {
        jasmine.clock().install();
        // Mobile and Cast defaults change what a click does, and Cast delays
        // hiding the controls.
        ui = await UiUtils.createUIThroughAPI(videoContainer, video, {
          singleClickForPlayAndPause: true,
          doubleClickForFullscreen: true,
          customContextMenu: false,
          showUIOnPaused: false,
          fadeDelay: 0,
          holdToSpeedUpRate: 2,
        });
        controls = /** @type {!shaka.ui.Controls} */ (ui.getControls());
        controlsContainer = controls.getControlsContainer();
        const player = controls.getPlayer();

        paused = false;
        rate = 1;
        Object.defineProperty(video, 'duration',
            {value: 100, configurable: true});
        Object.defineProperty(video, 'paused', {
          get: () => paused,
          configurable: true,
        });
        playSpy = spyOn(video, 'play').and.callFake(() => {
          paused = false;
          return Promise.resolve();
        });
        pauseSpy = spyOn(video, 'pause').and.callFake(() => {
          paused = true;
        });
        spyOn(player, 'isEnded').and.returnValue(false);
        spyOn(player, 'getPlaybackRate').and.callFake(() => rate);
        trickPlaySpy = spyOn(player, 'trickPlay').and.callFake((r) => {
          rate = r;
        });
        spyOn(player, 'cancelTrickPlay').and.callFake(() => {
          rate = 1;
        });
        fullscreenSpy = spyOn(controls, 'toggleFullScreen');
        spyOn(controls, 'isFullScreenSupported').and.returnValue(true);
      });

      afterEach(() => {
        jasmine.clock().uninstall();
      });

      /**
       * @param {!EventTarget} target
       * @param {string} name
       * @param {string} pointerType
       * @param {{x: (number|undefined), button: (number|undefined),
       *          buttons: (number|undefined), id: (number|undefined),
       *          isPrimary: (boolean|undefined)}=} options
       */
      function pointer(target, name, pointerType,
          {x = 0, button = 0, buttons = 1, id = 0, isPrimary = true} = {}) {
        target.dispatchEvent(new PointerEvent(name, {
          'pointerId': id || (pointerType == 'touch' ? 2 : 1),
          'pointerType': pointerType,
          'isPrimary': isPrimary,
          'button': button,
          'buttons': buttons,
          'clientX': x,
          'clientY': 0,
          'bubbles': true,
          'cancelable': true,
        }));
      }

      /**
       * Presses a pointer on the video, waits, and releases it.
       *
       * @param {string} pointerType
       * @param {number} ms
       * @param {number=} clickCount The click count of the click, which is 2
       *   for the second click of a double click.
       */
      function hold(pointerType, ms, clickCount = 1) {
        pointer(controlsContainer, 'pointerdown', pointerType);
        jasmine.clock().tick(ms);
        pointer(controlsContainer, 'pointerup', pointerType, {buttons: 0});
        controlsContainer.dispatchEvent(new MouseEvent('click', {
          'bubbles': true,
          'cancelable': true,
          'detail': clickCount,
        }));
      }

      /** @return {Element} */
      function getIndicator() {
        return videoContainer.querySelector('.shaka-speed-up-indicator');
      }

      it('pauses with a short click of the mouse', () => {
        hold('mouse', 100);
        expect(pauseSpy).toHaveBeenCalledTimes(1);
        expect(trickPlaySpy).not.toHaveBeenCalled();
      });

      it('speeds up while the mouse is held', () => {
        pointer(controlsContainer, 'pointerdown', 'mouse');
        jasmine.clock().tick(600);
        expect(rate).toBe(2);
        expect(getIndicator()).not.toBe(null);

        // The click of the release does not pause.
        pointer(controlsContainer, 'pointerup', 'mouse', {buttons: 0});
        UiUtils.simulateEvent(controlsContainer, 'click');
        expect(rate).toBe(1);
        expect(getIndicator()).toBe(null);
        expect(pauseSpy).not.toHaveBeenCalled();
        expect(playSpy).not.toHaveBeenCalled();
      });

      it('plays at the speed when paused, and pauses again', () => {
        paused = true;
        pointer(controlsContainer, 'pointerdown', 'mouse');
        jasmine.clock().tick(100);
        expect(playSpy).not.toHaveBeenCalled();

        jasmine.clock().tick(500);
        expect(playSpy).toHaveBeenCalledTimes(1);
        expect(rate).toBe(2);

        pointer(controlsContainer, 'pointerup', 'mouse', {buttons: 0});
        UiUtils.simulateEvent(controlsContainer, 'click');
        expect(rate).toBe(1);
        expect(pauseSpy).toHaveBeenCalledTimes(1);
        expect(playSpy).toHaveBeenCalledTimes(1);
        expect(paused).toBe(true);
      });

      it('does not make a double click with the click after it', () => {
        hold('mouse', 600);
        hold('mouse', 100, /* clickCount= */ 2);
        UiUtils.simulateEvent(controlsContainer, 'dblclick');
        expect(fullscreenSpy).not.toHaveBeenCalled();

        // A real double click still works.
        hold('mouse', 100);
        hold('mouse', 100, /* clickCount= */ 2);
        UiUtils.simulateEvent(controlsContainer, 'dblclick');
        expect(fullscreenSpy).toHaveBeenCalledTimes(1);
      });

      it('does not speed up after a drag', () => {
        pointer(controlsContainer, 'pointerdown', 'mouse');
        pointer(controlsContainer, 'pointermove', 'mouse', {x: 20});
        jasmine.clock().tick(600);
        expect(trickPlaySpy).not.toHaveBeenCalled();
      });

      it('keeps the speed when the pointer moves after it', () => {
        pointer(controlsContainer, 'pointerdown', 'mouse');
        jasmine.clock().tick(600);
        pointer(controlsContainer, 'pointermove', 'mouse', {x: 200});
        expect(rate).toBe(2);
      });

      it('ends when the mouse button was released out of sight', () => {
        pointer(controlsContainer, 'pointerdown', 'mouse');
        jasmine.clock().tick(600);
        pointer(document.body, 'pointermove', 'mouse', {buttons: 0});
        expect(rate).toBe(1);
      });

      it('ends when the mouse button is released outside the video', () => {
        pointer(controlsContainer, 'pointerdown', 'mouse');
        jasmine.clock().tick(600);
        pointer(document.body, 'pointerup', 'mouse', {buttons: 0});
        expect(rate).toBe(1);
      });

      it('ignores the other mouse buttons', () => {
        pointer(controlsContainer, 'pointerdown', 'mouse', {button: 2});
        jasmine.clock().tick(600);
        expect(trickPlaySpy).not.toHaveBeenCalled();
      });

      it('ignores the controls', () => {
        const panel = UiUtils.getElementByClassName(
            videoContainer, 'shaka-controls-button-panel');
        pointer(panel, 'pointerdown', 'mouse');
        jasmine.clock().tick(600);
        expect(trickPlaySpy).not.toHaveBeenCalled();
      });

      it('does nothing when disabled', () => {
        ui.configure({holdToSpeedUpRate: 0});
        hold('mouse', 600);
        expect(trickPlaySpy).not.toHaveBeenCalled();
        expect(pauseSpy).toHaveBeenCalledTimes(1);
      });

      it('speeds up while a finger is held, without showing the controls',
          () => {
            // Start from hidden controls, as when the video has been playing.
            jasmine.clock().tick(5000);
            expect(controlsContainer.getAttribute('shown')).toBe(null);

            UiUtils.pressFinger(controlsContainer);
            // A finger held still shakes a little.
            pointer(controlsContainer, 'pointermove', 'touch', {x: 3});
            jasmine.clock().tick(600);
            expect(rate).toBe(2);

            pointer(controlsContainer, 'pointerup', 'touch', {buttons: 0});
            UiUtils.simulateEvent(controlsContainer, 'click');
            expect(rate).toBe(1);
            expect(controlsContainer.getAttribute('shown')).toBe(null);
            expect(pauseSpy).not.toHaveBeenCalled();
          });

      it('ends when a second finger touches the video', () => {
        UiUtils.pressFinger(controlsContainer);
        jasmine.clock().tick(600);
        expect(rate).toBe(2);

        pointer(controlsContainer, 'pointerdown', 'touch',
            {id: 3, isPrimary: false});
        expect(rate).toBe(1);
      });

      it('ends when the browser cancels the finger', () => {
        UiUtils.pressFinger(controlsContainer);
        jasmine.clock().tick(600);
        pointer(controlsContainer, 'pointercancel', 'touch', {buttons: 0});
        expect(rate).toBe(1);
      });

      it('opens no menu when the finger of a hold is lifted', async () => {
        // Windows fires the 'contextmenu' of a long-press on release.
        await ui.configure({customContextMenu: true});
        const contextMenu = UiUtils.getElementByClassName(
            videoContainer, 'shaka-context-menu');
        UiUtils.pressFinger(controlsContainer);
        jasmine.clock().tick(600);
        pointer(controlsContainer, 'pointerup', 'touch', {buttons: 0});
        const event = new MouseEvent('contextmenu',
            {'bubbles': true, 'cancelable': true});
        controlsContainer.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        expect(contextMenu.classList.contains('shaka-hidden')).toBe(true);
      });

      it('keeps the long-press of a finger from opening a menu', () => {
        UiUtils.pressFinger(controlsContainer);
        const event = new MouseEvent('contextmenu',
            {'bubbles': true, 'cancelable': true});
        controlsContainer.dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
      });
    });

    describe('focus indicator', () => {
      /** @type {!shaka.ui.Controls} */
      let controls;
      /** @type {!HTMLElement} */
      let controlsContainer;
      /** @type {!HTMLElement} */
      let button;

      beforeEach(async () => {
        jasmine.clock().install();

        // Keep the controls from staying up just because the video is paused.
        // Cast defaults fadeDelay to 3 seconds, so pin it.
        const ui = await UiUtils.createUIThroughAPI(videoContainer, video, {
          controlPanelElements: ['play_pause'],
          showUIOnPaused: false,
          fadeDelay: 0,
        });
        controls = /** @type {!shaka.ui.Controls} */ (ui.getControls());
        controlsContainer = controls.getControlsContainer();
        button = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('.shaka-play-button'));
      });

      afterEach(() => {
        jasmine.clock().uninstall();
      });

      /**
       * Focuses |button| after the given user input.
       *
       * @param {string} input 'keydown' or 'pointerdown'.
       */
      function focusButtonAfter(input) {
        if (input == 'keydown') {
          // An arrow key, as TV remotes and spatial navigation use to move
          // the focus, and not Tab, which enables the focus ring by itself.
          window.dispatchEvent(createKeydownEvent('ArrowDown'));
        } else {
          UiUtils.simulatePointerEvent(button, input, 'mouse');
        }
        focusForKeyboardTest(button);
        // Not every platform fires focusin when focusForKeyboardTest() had to
        // fake the focus.
        button.dispatchEvent(new FocusEvent('focusin', {bubbles: true}));
      }

      function isKeyboardNavigation() {
        return controlsContainer.classList.contains(
            'shaka-keyboard-navigation');
      }

      it('keeps the controls shown when a key moves the focus', () => {
        focusButtonAfter('keydown');

        expect(isKeyboardNavigation()).toBe(true);
        jasmine.clock().tick(5000);
        expect(controlsContainer.getAttribute('shown')).toBe('true');
      });

      it('lets the controls hide once a key moves the focus out', () => {
        focusButtonAfter('keydown');
        const outside = document.createElement('button');
        document.body.appendChild(outside);
        try {
          button.dispatchEvent(new FocusEvent('focusout', {
            bubbles: true,
            relatedTarget: outside,
          }));

          expect(isKeyboardNavigation()).toBe(false);
          jasmine.clock().tick(5000);
          expect(controlsContainer.getAttribute('shown')).toBe(null);
        } finally {
          document.body.removeChild(outside);
        }
      });

      it('lets the controls hide once the focus goes to the page', () => {
        focusButtonAfter('keydown');
        // For example, a click on the page outside the player.
        blurForKeyboardTest(button);
        button.dispatchEvent(new FocusEvent('focusout', {bubbles: true}));
        jasmine.clock().tick(1);

        expect(isKeyboardNavigation()).toBe(false);
        jasmine.clock().tick(5000);
        expect(controlsContainer.getAttribute('shown')).toBe(null);
      });

      it('ignores a Tab that leaves the focus outside the player', () => {
        const outside = /** @type {!HTMLElement} */ (
          document.createElement('button'));
        document.body.appendChild(outside);
        try {
          focusForKeyboardTest(outside);
          window.dispatchEvent(createKeydownEvent('Tab', {shiftKey: true}));

          expect(isKeyboardNavigation()).toBe(false);
          jasmine.clock().tick(5000);
          expect(controlsContainer.getAttribute('shown')).toBe(null);
        } finally {
          blurForKeyboardTest(outside);
          document.body.removeChild(outside);
        }
      });

      it('keeps the focus indicator when the app shows the controls', () => {
        focusButtonAfter('keydown');
        controls.showUI();

        expect(isKeyboardNavigation()).toBe(true);
      });

      it('ignores a focus that follows a click', () => {
        window.dispatchEvent(createKeydownEvent('ArrowDown'));
        focusButtonAfter('pointerdown');

        expect(isKeyboardNavigation()).toBe(false);
      });

      it('gives the focus back to the player when the controls hide', () => {
        focusButtonAfter('pointerdown');
        const focus = spyOn(videoContainer, 'focus').and.callThrough();

        UiUtils.simulatePointerEvent(videoContainer, 'pointermove', 'mouse');
        expect(controlsContainer.getAttribute('shown')).toBe('true');
        expect(focus).not.toHaveBeenCalled();

        jasmine.clock().tick(5000);
        expect(controlsContainer.getAttribute('shown')).toBe(null);
        expect(focus).toHaveBeenCalledTimes(1);
      });

      it('leaves the focus alone when it is outside the controls', () => {
        const focus = spyOn(videoContainer, 'focus');

        UiUtils.simulatePointerEvent(videoContainer, 'pointermove', 'mouse');
        jasmine.clock().tick(5000);

        expect(controlsContainer.getAttribute('shown')).toBe(null);
        expect(focus).not.toHaveBeenCalled();
      });
    });

    describe('statistics context menu', () => {
      /** @type {!HTMLElement} */
      let statisticsButton;
      /** @type {!HTMLElement} */
      let statisticsContainer;

      beforeEach(async () => {
        const config = {
          customContextMenu: true,
          contextMenuElements: [
            'statistics',
          ],
          statisticsList: Object.keys(new shaka.util.Stats().getBlob()),
        };
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        player = ui.getControls().getLocalPlayer();

        const statisticsButtons =
        videoContainer.getElementsByClassName('shaka-statistics-button');
        expect(statisticsButtons.length).toBe(1);
        statisticsButton = /** @type {!HTMLElement} */
            (statisticsButtons[0]);

        const statisticsContainers =
        videoContainer.getElementsByClassName('shaka-statistics-container');
        expect(statisticsContainers.length).toBe(1);
        statisticsContainer = /** @type {!HTMLElement} */
            (statisticsContainers[0]);
      });

      it('appears and disappears on toggle', () => {
        expect(statisticsContainer.classList.contains('shaka-hidden'))
            .toBe(true);

        statisticsButton.click();
        expect(statisticsContainer.classList.contains('shaka-hidden'))
            .toBe(false);

        statisticsButton.click();
        expect(statisticsContainer.classList.contains('shaka-hidden'))
            .toBe(true);
      });

      it('displays all the available statistics', () => {
        const skippedStats = ['stateHistory', 'switchHistory'];

        /**
         * Returns the stat node by label name.
         * @param {string} name
         * @return {?Node}
         */
        function getStatsElementByName(name) {
          const nodes = statisticsContainer.childNodes;

          for (const node of nodes) {
            if (node.hasChildNodes() &&
                node.childNodes.length >= 2 &&
                node.childNodes[0].textContent.replace(':', '') == name) {
              return node;
            }
          }

          return null;
        }

        for (const statistic in new shaka.util.Stats().getBlob()) {
          if (skippedStats.includes(statistic)) {
            continue;
          }

          const node = getStatsElementByName(statistic);

          expect(node).not.toBe(null);

          const label = node.childNodes[0].textContent;
          expect(label.replace(':', '')).toBe(statistic);

          const value = node.childNodes[1].textContent;
          expect(value).not.toBe('NaN');
        }
      });

      it('is updated periodically', async () => {
        // There is no guaranteed ordering, so fetch by the stat name.
        function getStatsElementByName(name) {
          const nodes = statisticsContainer.childNodes;
          for (const node of nodes) {
            if (node.hasChildNodes() &&
                node.childNodes[0].textContent.includes(name)) {
              return node;
            }
          }
          return null;
        }

        function getStatsFromContainer() {
          width = getStatsElementByName(
              'width').childNodes[1].textContent.replace(' (px)', '');
          height = getStatsElementByName(
              'height').childNodes[1].textContent.replace(' (px)', '');
          bufferingTime = getStatsElementByName(
              'bufferingTime').childNodes[1].textContent.replace(' (s)', '');
        }

        /** @type {!string} */
        let width;
        /** @type {!string} */
        let height;
        /** @type {!string} */
        let bufferingTime;
        /** @type {!string} */
        let lastBufferingTime;

        const manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(/* id= */ 0, (variant) => {
            variant.addVideo(1, (stream) => {
              // Keep this at 720p to pass max-height checks on Chromecast Hub.
              stream.size(1280, 720);
            });
          });
        });

        shaka.media.ManifestParser.registerParserByMime(
            fakeMimeType, () => new shaka.test.FakeManifestParser(manifest));

        player.configure('streaming.segmentPrefetchLimit', 0);

        await player.load(
            /* uri= */ 'fake', /* startTime= */ 0, fakeMimeType);

        // Placeholder statistics are available before toggle
        getStatsFromContainer();
        expect(width).toBe('NaN');
        expect(height).toBe('NaN');
        expect(bufferingTime).toBe('NaN');

        // Statistics are displayed on toggle
        statisticsButton.click();
        await Util.delay(0.2);

        getStatsFromContainer();
        expect(width).toBe('1280');
        expect(height).toBe('720');
        expect(bufferingTime).toBeGreaterThanOrEqual(0.1);

        // Statistics are updated over time
        lastBufferingTime = bufferingTime;
        await Util.delay(0.2);

        getStatsFromContainer();
        expect(bufferingTime).toBeGreaterThan(lastBufferingTime);

        // Statistics stop updating when the container is hidden
        statisticsButton.click();
        lastBufferingTime = bufferingTime;
        await Util.delay(0.2);

        getStatsFromContainer();
        expect(bufferingTime).toBe(lastBufferingTime);
      });
    });

    describe('keyboard shortcuts and multi-player isolation', () => {
      /** @type {!HTMLElement} */
      let container1;
      /** @type {!HTMLVideoElement} */
      let video1;
      /** @type {shaka.ui.Overlay} */
      let ui1;
      /** @type {shaka.ui.Controls} */
      let controls1;
      /** @type {shaka.Player} */
      let player1;

      /** @type {!HTMLElement} */
      let container2;
      /** @type {!HTMLVideoElement} */
      let video2;
      /** @type {shaka.ui.Overlay} */
      let ui2;
      /** @type {shaka.ui.Controls} */
      let controls2;
      /** @type {shaka.Player} */
      let player2;

      beforeEach(async () => {
        container1 =
          /** @type {!HTMLElement} */ (document.createElement('div'));
        document.body.appendChild(container1);
        video1 = shaka.test.UiUtils.createVideoElement();
        container1.appendChild(video1);

        container2 =
          /** @type {!HTMLElement} */ (document.createElement('div'));
        document.body.appendChild(container2);
        video2 = shaka.test.UiUtils.createVideoElement();
        container2.appendChild(video2);

        Object.defineProperty(video1, 'duration', {
          value: 100,
          configurable: true,
          writable: true,
        });
        Object.defineProperty(video2, 'duration', {
          value: 100,
          configurable: true,
          writable: true,
        });

        let currentTime1 = 0;
        Object.defineProperty(video1, 'currentTime', {
          get: () => currentTime1,
          set: (val) => {
            currentTime1 = val;
          },
          configurable: true,
        });

        let currentTime2 = 0;
        Object.defineProperty(video2, 'currentTime', {
          get: () => currentTime2,
          set: (val) => {
            currentTime2 = val;
          },
          configurable: true,
        });

        ui1 = await UiUtils.createUIThroughAPI(container1, video1);
        controls1 = ui1.getControls();
        player1 = controls1.getLocalPlayer();
        spyOn(player1, 'getAssetUri').and.returnValue('fake-uri-1');
        spyOn(player1, 'seekRange').and.returnValue({start: 0, end: 100});
        controls1.seekTo(50, false);

        ui2 = await UiUtils.createUIThroughAPI(container2, video2);
        controls2 = ui2.getControls();
        player2 = controls2.getLocalPlayer();
        spyOn(player2, 'getAssetUri').and.returnValue('fake-uri-2');
        spyOn(player2, 'seekRange').and.returnValue({start: 0, end: 100});
        controls2.seekTo(50, false);
      });

      it('handles seekbar Space and Arrow keys with preventDefault', () => {
        const playSpy =
            spyOn(video1, 'play').and.returnValue(Promise.resolve());
        const seekBar = container1.querySelector('.shaka-seek-bar');
        expect(seekBar).toBeTruthy();

        focusForKeyboardTest(/** @type {!HTMLElement} */ (seekBar));

        const spaceEvent = createKeydownEvent(' ');
        const spacePreventDefaultSpy =
            spyOn(spaceEvent, 'preventDefault').and.callThrough();
        seekBar.dispatchEvent(spaceEvent);

        expect(playSpy).toHaveBeenCalledTimes(1);
        expect(spacePreventDefaultSpy).toHaveBeenCalled();

        controls1.seekTo(50, false);
        const arrowLeftEvent = createKeydownEvent('ArrowLeft');
        const arrowLeftPreventDefaultSpy =
            spyOn(arrowLeftEvent, 'preventDefault').and.callThrough();
        seekBar.dispatchEvent(arrowLeftEvent);

        expect(video1.currentTime).toBe(45);
        expect(arrowLeftPreventDefaultSpy).toHaveBeenCalled();

        controls1.seekTo(50, false);
        const arrowRightEvent = createKeydownEvent('ArrowRight');
        seekBar.dispatchEvent(arrowRightEvent);

        expect(video1.currentTime).toBe(55);
      });

      it('isolates fullscreen status and keys between players', () => {
        // isFullScreenEnabled() only reads document.fullscreenElement when
        // document fullscreen is available; without it the controls fall back
        // to the video element and this test would measure the platform
        // instead.  Tizen 3 also refuses to redefine the property at all.
        if (!document.fullscreenEnabled) {
          pending('This test requires fullscreen support, which is ' +
              'unavailable.');
        }

        const originalFullscreenElement =
            Object.getOwnPropertyDescriptor(document, 'fullscreenElement');

        try {
          Object.defineProperty(document, 'fullscreenElement', {
            get: () => container1,
            configurable: true,
          });

          expect(controls1.isFullScreenEnabled()).toBe(true);
          expect(controls2.isFullScreenEnabled()).toBe(false);

          const play1Spy =
              spyOn(video1, 'play').and.returnValue(Promise.resolve());
          const play2Spy =
              spyOn(video2, 'play').and.returnValue(Promise.resolve());
          const pause1Spy = spyOn(video1, 'pause');
          const pause2Spy = spyOn(video2, 'pause');

          controls1.seekTo(50, false);
          controls2.seekTo(50, false);

          const initialTime1 = video1.currentTime;
          const initialTime2 = video2.currentTime;

          const arrowLeftEvent = createKeydownEvent('ArrowLeft');
          window.dispatchEvent(arrowLeftEvent);

          expect(video1.currentTime).toBe(45);
          expect(video1.currentTime).not.toBe(initialTime1);
          expect(video2.currentTime).toBe(initialTime2);

          const spaceEvent = createKeydownEvent(' ');
          window.dispatchEvent(spaceEvent);

          expect(play1Spy).toHaveBeenCalledTimes(1);
          expect(play2Spy).not.toHaveBeenCalled();
          expect(pause1Spy).not.toHaveBeenCalled();
          expect(pause2Spy).not.toHaveBeenCalled();
          expect(video2.currentTime).toBe(initialTime2);
        } finally {
          if (originalFullscreenElement) {
            Object.defineProperty(
                document, 'fullscreenElement', originalFullscreenElement);
          } else {
            // @ts-ignore
            delete document['fullscreenElement'];
          }
        }
      });

      it('does not leak seekbar focus events to other players', () => {
        ui2.configure({enableKeyboardPlaybackControlsInWindow: true});

        controls1.seekTo(50, false);
        controls2.seekTo(50, false);

        const initialTime1 = video1.currentTime;
        const initialTime2 = video2.currentTime;

        const seekBar1 = container1.querySelector('.shaka-seek-bar');
        expect(seekBar1).toBeTruthy();
        focusForKeyboardTest(/** @type {!HTMLElement} */ (seekBar1));

        const arrowRightEvent = createKeydownEvent('ArrowRight');
        seekBar1.dispatchEvent(arrowRightEvent);

        expect(video1.currentTime).toBe(55);
        expect(video1.currentTime).not.toBe(initialTime1);
        expect(video2.currentTime).toBe(initialTime2);
      });

      it('lets the player take the focus without adding a tab stop', () => {
        expect(container1.tabIndex).toBe(-1);
        expect(container1.getAttribute('tabindex')).toBe('-1');
      });

      it('keeps a tabindex set by the app', async () => {
        const container =
          /** @type {!HTMLElement} */ (document.createElement('div'));
        container.tabIndex = 0;
        document.body.appendChild(container);
        const video = shaka.test.UiUtils.createVideoElement();
        container.appendChild(video);
        const ui = await UiUtils.createUIThroughAPI(container, video);
        expect(container.tabIndex).toBe(0);
        await ui.destroy();
        document.body.removeChild(container);
      });

      it('handles shortcuts while the player itself has the focus', () => {
        const playSpy =
            spyOn(video1, 'play').and.returnValue(Promise.resolve());
        focusForKeyboardTest(container1);

        container1.dispatchEvent(createKeydownEvent('ArrowRight'));
        expect(video1.currentTime).toBe(55);
        expect(video2.currentTime).toBe(50);

        const spaceEvent = createKeydownEvent(' ');
        container1.dispatchEvent(spaceEvent);
        expect(playSpy).toHaveBeenCalledTimes(1);
        expect(spaceEvent.defaultPrevented).toBe(true);
      });

      it('turns and zooms the VR view with the keyboard', () => {
        focusForKeyboardTest(container1);
        const isPlayingVR =
            spyOn(controls1, 'isPlayingVR').and.returnValue(true);
        // eslint-disable-next-line no-restricted-syntax
        const lookSpy = spyOn(shaka.ui.VRManager.prototype, 'startLooking');
        // eslint-disable-next-line no-restricted-syntax
        const zoomSpy = spyOn(shaka.ui.VRManager.prototype, 'zoomStep');

        const lookEvent = createKeydownEvent('d');
        container1.dispatchEvent(lookEvent);
        expect(lookSpy).toHaveBeenCalledOnceWith('d', 1, 0);
        expect(lookEvent.defaultPrevented).toBe(true);

        // The view keeps turning while the key is held.
        const repeatEvent = createKeydownEvent('d');
        Object.defineProperty(repeatEvent, 'repeat', {value: true});
        container1.dispatchEvent(repeatEvent);
        expect(lookSpy).toHaveBeenCalledTimes(1);

        container1.dispatchEvent(createKeydownEvent(']'));
        expect(zoomSpy).toHaveBeenCalledOnceWith(1);

        // The numeric keypad zooms as well.
        const numpad = KeyboardEvent.DOM_KEY_LOCATION_NUMPAD;
        container1.dispatchEvent(createKeydownEvent('-', {location: numpad}));
        expect(zoomSpy).toHaveBeenCalledWith(-1);

        // Some layouts type '[' with Alt, such as Spanish on a Mac.
        container1.dispatchEvent(createKeydownEvent('[', {altKey: true}));
        expect(zoomSpy).toHaveBeenCalledTimes(3);
        expect(zoomSpy).toHaveBeenCalledWith(-1);

        // The other minus key is left to the subtitles.
        container1.dispatchEvent(createKeydownEvent('-'));
        expect(zoomSpy).toHaveBeenCalledTimes(3);

        // Other shortcuts still work.
        container1.dispatchEvent(createKeydownEvent('ArrowRight'));
        expect(video1.currentTime).toBe(55);

        // Outside of VR, the keys are not used.
        isPlayingVR.and.returnValue(false);
        const flatEvent = createKeydownEvent('w');
        container1.dispatchEvent(flatEvent);
        expect(lookSpy).toHaveBeenCalledTimes(1);
        expect(flatEvent.defaultPrevented).toBe(false);
      });

      it('seeks by the seek button distance with j and l', () => {
        focusForKeyboardTest(container1);

        container1.dispatchEvent(createKeydownEvent('j'));
        expect(video1.currentTime).toBe(40);

        controls1.seekTo(50, false);
        ui1.configure({seekButtonDistance: 15});
        const event = createKeydownEvent('l');
        container1.dispatchEvent(event);
        expect(video1.currentTime).toBe(65);
        expect(event.defaultPrevented).toBe(true);
      });

      it('plays the previous and next items with Shift+P and Shift+N', () => {
        focusForKeyboardTest(container1);
        const queueManager = controls1.getQueueManager();
        spyOn(queueManager, 'getItems').and.returnValue(
            /** @type {!Array<shaka.extern.QueueItem>} */ ([{}, {}, {}]));
        const index = spyOn(queueManager, 'getCurrentItemIndex')
            .and.returnValue(1);
        const playItem = spyOn(queueManager, 'playItem')
            .and.returnValue(Promise.resolve());
        const pip = spyOn(controls1, 'togglePiP')
            .and.returnValue(Promise.resolve());
        spyOn(controls1, 'isPiPAllowed').and.returnValue(true);

        container1.dispatchEvent(createKeydownEvent('N', {shiftKey: true}));
        expect(playItem).toHaveBeenCalledOnceWith(2);

        container1.dispatchEvent(createKeydownEvent('P', {shiftKey: true}));
        expect(playItem).toHaveBeenCalledWith(0);
        expect(pip).not.toHaveBeenCalled();

        // Without Shift, the keys keep their own shortcuts.
        container1.dispatchEvent(createKeydownEvent('n'));
        container1.dispatchEvent(createKeydownEvent('p'));
        expect(playItem).toHaveBeenCalledTimes(2);
        expect(pip).toHaveBeenCalledTimes(1);

        // There is nothing after the last item.
        index.and.returnValue(2);
        container1.dispatchEvent(createKeydownEvent('N', {shiftKey: true}));
        expect(playItem).toHaveBeenCalledTimes(2);
      });

      it('goes to the previous and next chapters', () => {
        focusForKeyboardTest(container1);
        /** @type {!Array<shaka.extern.Chapter>} */
        const chapters = [0, 30, 60].map((startTime) => ({
          id: String(startTime),
          title: String(startTime),
          startTime,
          endTime: startTime + 30,
          images: [],
        }));
        spyOn(controls1, 'getChapters').and.returnValue(chapters);
        const shortcuts = controls1.getConfig().shortcuts;

        const next = createShortcutEvent(shortcuts.next_chapter);
        container1.dispatchEvent(next);
        expect(video1.currentTime).toBe(60);
        expect(next.defaultPrevented).toBe(true);

        // The last chapter has none after it.
        container1.dispatchEvent(createShortcutEvent(shortcuts.next_chapter));
        expect(video1.currentTime).toBe(60);

        container1.dispatchEvent(
            createShortcutEvent(shortcuts.previous_chapter));
        expect(video1.currentTime).toBe(30);
        container1.dispatchEvent(
            createShortcutEvent(shortcuts.previous_chapter));
        expect(video1.currentTime).toBe(0);
        container1.dispatchEvent(
            createShortcutEvent(shortcuts.previous_chapter));
        expect(video1.currentTime).toBe(0);

        // The arrow keys alone still make small seeks.
        container1.dispatchEvent(createKeydownEvent('ArrowRight'));
        expect(video1.currentTime).toBe(5);

        // Both the Apple and the generic names of the modifiers work.
        ui1.configure('shortcuts.next_chapter', 'Option+ArrowRight');
        ui1.configure('shortcuts.previous_chapter', 'Ctrl+ArrowLeft');
        container1.dispatchEvent(
            createKeydownEvent('ArrowRight', {altKey: true}));
        expect(video1.currentTime).toBe(30);
        container1.dispatchEvent(
            createKeydownEvent('ArrowLeft', {ctrlKey: true}));
        expect(video1.currentTime).toBe(0);

        ui1.configure('shortcuts.next_chapter', 'Cmd+ArrowRight');
        container1.dispatchEvent(
            createKeydownEvent('ArrowRight', {metaKey: true}));
        expect(video1.currentTime).toBe(30);
      });

      it('leaves other modified keys to the browser', () => {
        focusForKeyboardTest(container1);
        const event = createKeydownEvent('ArrowRight', {metaKey: true});
        container1.dispatchEvent(event);
        expect(video1.currentTime).toBe(50);
        expect(event.defaultPrevented).toBe(false);
      });

      it('changes the size of the subtitles with + and -', () => {
        focusForKeyboardTest(container1);
        const textTrack = /** @type {shaka.extern.TextTrack} */ ({});
        const getTextTracks =
            spyOn(player1, 'getTextTracks').and.returnValue([textTrack]);
        const getSize = () =>
          player1.getConfiguration().textDisplayer.fontScaleFactor;
        expect(getSize()).toBe(1);

        // Shift is needed to type '+' on some layouts.
        container1.dispatchEvent(createKeydownEvent('+', {shiftKey: true}));
        expect(getSize()).toBe(1.25);

        container1.dispatchEvent(createKeydownEvent('-'));
        container1.dispatchEvent(createKeydownEvent('-'));
        expect(getSize()).toBe(0.75);

        // A size out of the list goes to the nearest one.
        player1.configure('textDisplayer.fontScaleFactor', 1.1);
        container1.dispatchEvent(createKeydownEvent('+'));
        expect(getSize()).toBe(1.25);

        // There is nothing beyond the largest size.
        player1.configure('textDisplayer.fontScaleFactor', 2);
        const event = createKeydownEvent('+');
        container1.dispatchEvent(event);
        expect(getSize()).toBe(2);
        expect(event.defaultPrevented).toBe(false);

        // Without the subtitle styles, the keys do nothing.  The menus that
        // the configuration rebuilds cannot list the fake track.
        getTextTracks.and.returnValue([]);
        ui1.configure({captionsStyles: false});
        getTextTracks.and.returnValue([textTrack]);
        container1.dispatchEvent(createKeydownEvent('-'));
        expect(getSize()).toBe(2);
      });

      it('handles shortcuts while a button has the focus', () => {
        // Cast, mobile and smart TV defaults leave some controls out.
        ui1.configure({controlPanelElements: ['play_pause']});
        const playSpy =
            spyOn(video1, 'play').and.returnValue(Promise.resolve());
        const button = /** @type {!HTMLElement} */ (
          container1.querySelector('.shaka-play-button'));
        focusForKeyboardTest(button);

        button.dispatchEvent(createKeydownEvent('ArrowLeft'));
        expect(video1.currentTime).toBe(45);

        // The button handles the space key itself.
        const spaceEvent = createKeydownEvent(' ');
        button.dispatchEvent(spaceEvent);
        expect(playSpy).not.toHaveBeenCalled();
        expect(spaceEvent.defaultPrevented).toBe(false);

        button.dispatchEvent(createKeydownEvent('k'));
        expect(playSpy).toHaveBeenCalledTimes(1);
      });

      it('leaves the arrow keys to other sliders', () => {
        // Cast, mobile and smart TV defaults leave the volume bar out.
        ui1.configure({controlPanelElements: ['mute_volume']});
        const volumeBar = /** @type {!HTMLElement} */ (
          container1.querySelector('.shaka-volume-bar'));
        focusForKeyboardTest(volumeBar);

        const event = createKeydownEvent('ArrowRight');
        volumeBar.dispatchEvent(event);
        expect(video1.currentTime).toBe(50);
        expect(event.defaultPrevented).toBe(false);
      });

      describe('when the focused element is lost', () => {
        /** @type {!HTMLElement} */
        let button;

        beforeEach(() => {
          ui1.configure({controlPanelElements: ['play_pause']});
          button = /** @type {!HTMLElement} */ (
            container1.querySelector('.shaka-play-button'));
        });

        /**
         * Loses the focus the way the browser does when the focused element
         * can no longer have it: the focus moves to the body, with no other
         * element taking it.
         *
         * Force document.activeElement, since not every platform moves the
         * real focus (see focusForKeyboardTest()).
         */
        function loseFocus() {
          button.blur();
          Object.defineProperty(document, 'activeElement', {
            get: () => document.body,
            configurable: true,
          });
          activeElementIsForced = true;
          button.dispatchEvent(new FocusEvent('focusout', {bubbles: true}));
        }

        it('gives the focus back to the player when hidden', async () => {
          const focus = spyOn(container1, 'focus').and.callThrough();
          focusForKeyboardTest(button);
          button.style.display = 'none';
          loseFocus();
          await Util.shortDelay();
          expect(focus).toHaveBeenCalledTimes(1);
        });

        it('gives the focus back to the player when removed', async () => {
          const focus = spyOn(container1, 'focus').and.callThrough();
          focusForKeyboardTest(button);
          loseFocus();
          button.remove();
          await Util.shortDelay();
          expect(focus).toHaveBeenCalledTimes(1);
        });

        it('lets the focus go when the user moves it elsewhere', async () => {
          const focus = spyOn(container1, 'focus');
          focusForKeyboardTest(button);
          loseFocus();
          await Util.shortDelay();
          expect(focus).not.toHaveBeenCalled();
        });
      });

      it('does not trigger shortcuts when typing in a form input', () => {
        ui1.configure({enableKeyboardPlaybackControlsInWindow: true});

        const playSpy =
            spyOn(video1, 'play').and.returnValue(Promise.resolve());
        const pauseSpy = spyOn(video1, 'pause');

        controls1.seekTo(50, false);
        const initialTime1 = video1.currentTime;

        const input =
        /** @type {!HTMLInputElement} */ (document.createElement('input'));
        input.type = 'text';
        document.body.appendChild(input);
        focusForKeyboardTest(input);

        const spaceEvent = createKeydownEvent(' ');
        window.dispatchEvent(spaceEvent);

        const arrowLeftEvent = createKeydownEvent('ArrowLeft');
        window.dispatchEvent(arrowLeftEvent);

        expect(playSpy).not.toHaveBeenCalled();
        expect(pauseSpy).not.toHaveBeenCalled();
        expect(video1.currentTime).toBe(initialTime1);

        document.body.removeChild(input);
      });

      describe('holding the space key', () => {
        let paused = false;
        let rate = 1;
        /** @type {!jasmine.Spy} */
        let playSpy;
        /** @type {!jasmine.Spy} */
        let pauseSpy;
        /** @type {!jasmine.Spy} */
        let trickPlaySpy;
        /** @type {!jasmine.Spy} */
        let cancelTrickPlaySpy;

        beforeEach(() => {
          jasmine.clock().install();
          paused = false;
          rate = 1;
          Object.defineProperty(video1, 'paused', {
            get: () => paused,
            configurable: true,
          });
          playSpy = spyOn(video1, 'play').and.callFake(() => {
            paused = false;
            return Promise.resolve();
          });
          pauseSpy = spyOn(video1, 'pause').and.callFake(() => {
            paused = true;
          });
          spyOn(player1, 'isEnded').and.returnValue(false);
          spyOn(player1, 'getPlaybackRate').and.callFake(() => rate);
          trickPlaySpy = spyOn(player1, 'trickPlay').and.callFake((r) => {
            rate = r;
          });
          cancelTrickPlaySpy =
              spyOn(player1, 'cancelTrickPlay').and.callFake(() => {
                rate = 1;
              });
          focusForKeyboardTest(container1);
        });

        afterEach(() => {
          jasmine.clock().uninstall();
        });

        /**
         * @param {boolean=} repeat
         * @return {!KeyboardEvent}
         */
        function pressSpace(repeat = false) {
          const event = createKeydownEvent(' ');
          if (repeat) {
            Object.defineProperty(event, 'repeat', {value: true});
          }
          container1.dispatchEvent(event);
          return event;
        }

        /** @return {!KeyboardEvent} */
        function releaseSpace() {
          const event = new KeyboardEvent('keyup', {
            key: ' ',
            bubbles: true,
            cancelable: true,
          });
          if (event.key != ' ') {
            // Tizen 3 ignores the key of the init dictionary.
            Object.defineProperty(event, 'key', {value: ' '});
          }
          container1.dispatchEvent(event);
          return event;
        }

        /** @return {Element} */
        function getIndicator() {
          return container1.querySelector('.shaka-speed-up-indicator');
        }

        it('pauses on release after a short press', () => {
          expect(pressSpace().defaultPrevented).toBe(true);
          expect(pauseSpy).not.toHaveBeenCalled();

          jasmine.clock().tick(100);
          expect(releaseSpace().defaultPrevented).toBe(true);
          expect(pauseSpy).toHaveBeenCalledTimes(1);
          expect(trickPlaySpy).not.toHaveBeenCalled();
          expect(getIndicator()).toBe(null);
        });

        it('speeds up while held and restores the rate on release', () => {
          pressSpace();
          // A held key repeats, which must not toggle the playback.
          pressSpace(/* repeat= */ true);
          jasmine.clock().tick(600);
          pressSpace(/* repeat= */ true);

          expect(trickPlaySpy).toHaveBeenCalledOnceWith(
              2, /* useTrickPlayTrack= */ false);
          expect(getIndicator()).not.toBe(null);
          expect(getIndicator().textContent).toContain('2x');

          releaseSpace();
          expect(cancelTrickPlaySpy).toHaveBeenCalledTimes(1);
          expect(rate).toBe(1);
          expect(getIndicator()).toBe(null);
          expect(pauseSpy).not.toHaveBeenCalled();
          expect(playSpy).not.toHaveBeenCalled();
        });

        it('restores a rate that the user had chosen', () => {
          rate = 1.5;
          pressSpace();
          jasmine.clock().tick(600);
          expect(rate).toBe(2);

          releaseSpace();
          expect(trickPlaySpy).toHaveBeenCalledWith(
              1.5, /* useTrickPlayTrack= */ false);
          expect(cancelTrickPlaySpy).not.toHaveBeenCalled();
          expect(rate).toBe(1.5);
        });

        it('uses the configured rate', () => {
          ui1.configure({holdToSpeedUpRate: 3});
          focusForKeyboardTest(container1);
          pressSpace();
          jasmine.clock().tick(600);
          expect(rate).toBe(3);
          releaseSpace();
        });

        it('plays when paused, and pauses again after a hold', () => {
          paused = true;
          pressSpace();
          expect(playSpy).toHaveBeenCalledTimes(1);

          jasmine.clock().tick(600);
          expect(rate).toBe(2);

          releaseSpace();
          expect(rate).toBe(1);
          expect(pauseSpy).toHaveBeenCalledTimes(1);
          expect(getIndicator()).toBe(null);
        });

        it('keeps playing after a short press while paused', () => {
          paused = true;
          pressSpace();
          expect(playSpy).toHaveBeenCalledTimes(1);

          jasmine.clock().tick(100);
          releaseSpace();
          expect(trickPlaySpy).not.toHaveBeenCalled();
          expect(pauseSpy).not.toHaveBeenCalled();
          expect(paused).toBe(false);
        });

        it('does not pause again when unloading during a hold', () => {
          paused = true;
          pressSpace();
          jasmine.clock().tick(600);
          expect(rate).toBe(2);

          player1.dispatchEvent(new shaka.util.FakeEvent('unloading'));
          expect(rate).toBe(1);
          expect(pauseSpy).not.toHaveBeenCalled();

          releaseSpace();
          expect(pauseSpy).not.toHaveBeenCalled();
        });

        it('does not pause on release when paused meanwhile', () => {
          pressSpace();
          paused = true;
          video1.dispatchEvent(new Event('pause'));
          releaseSpace();
          expect(pauseSpy).not.toHaveBeenCalled();
          expect(playSpy).not.toHaveBeenCalled();
        });

        it('restores the rate when the window loses the focus', () => {
          pressSpace();
          jasmine.clock().tick(600);
          expect(rate).toBe(2);

          window.dispatchEvent(new Event('blur'));
          expect(rate).toBe(1);
          expect(getIndicator()).toBe(null);

          // The release that the window missed does nothing.
          releaseSpace();
          expect(pauseSpy).not.toHaveBeenCalled();
        });

        it('toggles on press when disabled', () => {
          ui1.configure({holdToSpeedUpRate: 0});
          focusForKeyboardTest(container1);
          pressSpace();
          expect(pauseSpy).toHaveBeenCalledTimes(1);

          jasmine.clock().tick(600);
          releaseSpace();
          expect(trickPlaySpy).not.toHaveBeenCalled();
          expect(pauseSpy).toHaveBeenCalledTimes(1);
        });
      });
    });

    describe('tooltips', () => {
      /** @type {!HTMLElement} */
      let controlsContainer;
      /** @type {!HTMLElement} */
      let playButton;
      /** @type {!HTMLElement} */
      let muteButton;

      beforeEach(async () => {
        await UiUtils.createUIThroughAPI(videoContainer, video, {
          controlPanelElements: ['play_pause', 'mute_volume', 'overflow_menu'],
          overflowMenuButtons: ['loop'],
          customContextMenu: false,
          enableTooltips: true,
        });
        controlsContainer = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('.shaka-controls-container'));
        playButton = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('.shaka-play-button'));
        muteButton = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('.shaka-mute-button'));
      });

      /** @return {boolean} */
      function tooltipsDismissed() {
        return controlsContainer.classList.contains(
            'shaka-tooltips-dismissed');
      }

      it('are dismissed on Escape until the pointer moves', () => {
        playButton.dispatchEvent(createKeydownEvent('Escape'));
        expect(tooltipsDismissed()).toBe(true);

        UiUtils.simulatePointerEvent(muteButton, 'pointerover', 'mouse');
        expect(tooltipsDismissed()).toBe(false);
      });

      it('show again when the focus moves', () => {
        playButton.dispatchEvent(createKeydownEvent('Escape'));
        expect(tooltipsDismissed()).toBe(true);

        muteButton.dispatchEvent(new Event('focusin', {bubbles: true}));
        expect(tooltipsDismissed()).toBe(false);
      });

      it('show on the mute button of the mute and volume control', () => {
        const tooltip = window.getComputedStyle(muteButton, '::after');
        expect(tooltip.content).not.toBe('none');
      });

      it('are not dismissed by other keys', () => {
        playButton.dispatchEvent(createKeydownEvent('Shift'));
        expect(tooltipsDismissed()).toBe(false);
      });

      it('stay dismissed when Escape returns the focus to a menu button',
          () => {
            const overflowButton = /** @type {!HTMLElement} */ (
              videoContainer.querySelector('.shaka-overflow-menu-button'));
            overflowButton.click();
            const loop = /** @type {!HTMLElement} */ (
              videoContainer.querySelector('.shaka-loop-button'));
            focusForKeyboardTest(loop);
            const focus = spyOn(overflowButton, 'focus').and.callFake(() => {
              // Moving the focus shows the tooltips again, so Escape has to
              // dismiss them after the focus is back on the opening button.
              overflowButton.dispatchEvent(
                  new Event('focusin', {bubbles: true}));
            });
            loop.dispatchEvent(createKeydownEvent('Escape'));
            expect(focus).toHaveBeenCalledTimes(1);
            expect(tooltipsDismissed()).toBe(true);
          });
    });

    describe('volume bar', () => {
      /** @type {!HTMLInputElement} */
      let volumeBar;
      /** @type {!HTMLElement} */
      let muteButton;

      beforeEach(async () => {
        await UiUtils.createUIThroughAPI(videoContainer, video, {
          controlPanelElements: ['mute_volume'],
        });
        video.muted = false;
        video.volume = 0.25;
        volumeBar = /** @type {!HTMLInputElement} */ (
          videoContainer.querySelector('.shaka-volume-bar'));
        muteButton = /** @type {!HTMLElement} */ (
          videoContainer.querySelector('.shaka-mute-button'));
      });

      /**
       * Sends a mouse 'pointer' + |type| event to the volume bar.
       *
       * @param {string} type 'down', 'move' or 'up'
       * @param {number} fraction Where on the bar, from 0 to 1.
       */
      function pointerEvent(type, fraction) {
        const rect = volumeBar.getBoundingClientRect();
        volumeBar.dispatchEvent(new PointerEvent('pointer' + type, {
          // Past the ends of the bar for 0 and 1, to reach its min and max.
          clientX: rect.left - 50 + (rect.width + 100) * fraction,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
          button: type == 'move' ? -1 : 0,
          bubbles: true,
          cancelable: true,
        }));
      }

      /** @param {number} deltaY */
      function scroll(deltaY) {
        volumeBar.dispatchEvent(new WheelEvent('wheel', {
          deltaY,
          bubbles: true,
          cancelable: true,
        }));
      }

      it('keeps the volume to restore on unmute when moved to zero', () => {
        volumeBar.value = '0';
        volumeBar.dispatchEvent(new Event('input'));
        volumeBar.dispatchEvent(new Event('blur'));
        expect(video.muted).toBe(true);

        muteButton.click();
        expect(video.muted).toBe(false);
        expect(video.volume).toBe(0.25);
      });

      it('keeps the volume to restore on unmute when dragged to zero', () => {
        pointerEvent('down', 0.5);
        pointerEvent('move', 0);
        pointerEvent('up', 0);
        expect(video.muted).toBe(true);

        muteButton.click();
        expect(video.muted).toBe(false);
        expect(video.volume).toBe(0.25);
      });

      it('keeps the volume to restore on unmute when scrolled to zero',
          async () => {
            video.volume = 0.02;
            // volumechange fires asynchronously, so sync the bar before the
            // wheel reads its value.
            video.dispatchEvent(new Event('volumechange'));
            expect(volumeBar.value).toBe('2');

            scroll(100);
            scroll(100);
            expect(volumeBar.value).toBe('0');
            // The wheel ends its change like the keyboard, after a delay.
            await Util.delay(0.6);
            expect(video.muted).toBe(true);

            muteButton.click();
            expect(video.muted).toBe(false);
            expect(video.volume).toBe(0.02);
          });

      it('stays muted and keeps the volume when already muted', () => {
        video.muted = true;
        pointerEvent('down', 0);
        pointerEvent('up', 0);
        expect(video.muted).toBe(true);
        expect(video.volume).toBe(0.25);
      });
    });

    describe('in forced colors mode', () => {
      /** @type {boolean} */
      let forcedColorsActive;
      /** @type {!shaka.util.FakeEventTarget} */
      let forcedColorsQuery;

      /** @param {boolean} active */
      function setForcedColors(active) {
        forcedColorsActive = active;
        forcedColorsQuery.dispatchEvent(new shaka.util.FakeEvent('change'));
      }

      /**
       * @param {string} className
       * @return {string}
       */
      function getBackground(className) {
        const element = /** @type {!HTMLElement} */ (
          videoContainer.getElementsByClassName(className)[0]);
        return element.style.background.toLowerCase();
      }

      beforeEach(() => {
        // Forced colors mode is faked here, but browsers that really have it
        // also support the CSS Color 4 system colors.  Older ones (e.g.
        // Tizen) reject the whole gradient because of the unknown color.
        if (!window.CSS || !CSS.supports('color', 'CanvasText')) {
          pending('This platform does not support CSS system colors.');
        }
        forcedColorsActive = false;
        forcedColorsQuery = new shaka.util.FakeEventTarget();
        Object.defineProperty(forcedColorsQuery, 'matches', {
          get: () => forcedColorsActive,
        });
        spyOn(window, 'matchMedia').and.callThrough()
            .withArgs('(forced-colors: active)')
            .and.returnValue(forcedColorsQuery);
      });

      it('paints the volume bar with system colors', async () => {
        forcedColorsActive = true;
        await UiUtils.createUIThroughAPI(videoContainer, video, {
          controlPanelElements: ['volume'],
        });
        video.dispatchEvent(new Event('volumechange'));

        const background = getBackground('shaka-volume-bar-container');
        expect(background).toContain('highlight');
        expect(background).toContain('canvastext');
      });

      it('repaints the volume bar when the mode changes', async () => {
        await UiUtils.createUIThroughAPI(videoContainer, video, {
          controlPanelElements: ['volume'],
        });
        video.dispatchEvent(new Event('volumechange'));
        expect(getBackground('shaka-volume-bar-container'))
            .not.toContain('highlight');

        setForcedColors(true);
        expect(getBackground('shaka-volume-bar-container'))
            .toContain('highlight');

        setForcedColors(false);
        expect(getBackground('shaka-volume-bar-container'))
            .not.toContain('highlight');
      });

      it('paints the playback rate slider with system colors', async () => {
        forcedColorsActive = true;
        await UiUtils.createUIThroughAPI(videoContainer, video, {
          controlPanelElements: ['overflow_menu'],
          overflowMenuButtons: ['playback_rate'],
        });

        const background =
            getBackground('shaka-playback-rate-slider-container');
        expect(background).toContain('highlight');
        expect(background).toContain('canvastext');
      });
    });

    // A missing space between a color and its stop made any named color an
    // invalid gradient, which the browser ignored.
    it('accepts named colors for the volume bar', async () => {
      await UiUtils.createUIThroughAPI(videoContainer, video, {
        controlPanelElements: ['volume'],
        volumeBarColors: {base: 'gray', level: 'red'},
      });
      video.dispatchEvent(new Event('volumechange'));

      const container = /** @type {!HTMLElement} */ (
        videoContainer.getElementsByClassName(
            'shaka-volume-bar-container')[0]);
      expect(container.style.background).toContain('red');
      expect(container.style.background).toContain('gray');
    });

    // Regression tests for
    // https://github.com/shaka-project/shaka-player/issues/11167
    describe('media session actions', () => {
      /** @type {!shaka.ui.Controls} */
      let controls;
      /** @type {boolean} */
      let paused;
      /** @type {!jasmine.Spy} */
      let playSpy;
      /** @type {!jasmine.Spy} */
      let pauseSpy;

      beforeEach(async () => {
        const ui = await UiUtils.createUIThroughAPI(videoContainer, video);
        controls = /** @type {!shaka.ui.Controls} */ (ui.getControls());
        Object.defineProperty(video, 'duration',
            {value: 100, configurable: true});
        Object.defineProperty(video, 'paused',
            {get: () => paused, configurable: true});
        playSpy = spyOn(video, 'play').and.returnValue(Promise.resolve());
        pauseSpy = spyOn(video, 'pause');
      });

      /** @param {string} action */
      function sendAction(action) {
        controls.getMediaSession().commonActionHandler(
            /** @type {!MediaSessionActionDetails} */ ({action}));
      }

      it('pause does not play a paused video', () => {
        paused = true;
        sendAction('pause');
        expect(playSpy).not.toHaveBeenCalled();
        expect(pauseSpy).not.toHaveBeenCalled();
      });

      it('play does not pause a playing video', () => {
        paused = false;
        sendAction('play');
        expect(playSpy).not.toHaveBeenCalled();
        expect(pauseSpy).not.toHaveBeenCalled();
      });

      it('pause pauses a playing video', () => {
        paused = false;
        sendAction('pause');
        expect(pauseSpy).toHaveBeenCalledTimes(1);
        expect(playSpy).not.toHaveBeenCalled();
      });

      it('play plays a paused video', () => {
        paused = true;
        sendAction('play');
        expect(playSpy).toHaveBeenCalledTimes(1);
        expect(pauseSpy).not.toHaveBeenCalled();
      });

      it('use the state of a linear ad', () => {
        // The content is paused while a linear ad plays.
        paused = true;
        let adPaused = false;
        const ad = jasmine.createSpyObj('ad',
            ['isLinear', 'isPaused', 'play', 'pause']);
        ad.isLinear.and.returnValue(true);
        ad.isPaused.and.callFake(() => adPaused);
        spyOn(controls, 'getAd').and.returnValue(ad);
        const playPauseSpy = spyOn(controls, 'playPausePresentation');

        sendAction('play');
        expect(playPauseSpy).not.toHaveBeenCalled();
        sendAction('pause');
        expect(playPauseSpy).toHaveBeenCalledTimes(1);

        adPaused = true;
        sendAction('pause');
        expect(playPauseSpy).toHaveBeenCalledTimes(1);
        sendAction('play');
        expect(playPauseSpy).toHaveBeenCalledTimes(2);
      });
    });

    describe('clicks on VR content', () => {
      /** @type {shaka.ui.Controls} */
      let controls;
      /** @type {!HTMLElement} */
      let controlsContainer;
      /** @type {!jasmine.Spy} */
      let playPauseSpy;
      /** @type {!jasmine.Spy} */
      let fullscreenSpy;
      /** @type {!jasmine.Spy} */
      let clickFromGesture;
      /** @type {!jasmine.Spy} */
      let doubleClickFromGesture;

      beforeEach(async () => {
        // Mobile, smart TV and Cast defaults change what a click does.
        const ui = await UiUtils.createUIThroughAPI(videoContainer, video, {
          singleClickForPlayAndPause: true,
          doubleClickForFullscreen: true,
        });
        controls = ui.getControls();
        controlsContainer = UiUtils.getElementByClassName(
            videoContainer, 'shaka-controls-container');
        spyOn(controls, 'isPlayingVR').and.returnValue(true);
        const vr = controls.getVR();
        clickFromGesture =
            spyOn(vr, 'isClickFromGesture').and.returnValue(false);
        doubleClickFromGesture =
            spyOn(vr, 'isDoubleClickFromGesture').and.returnValue(false);
        playPauseSpy = spyOn(controls, 'playPausePresentation');
        fullscreenSpy = spyOn(controls, 'toggleFullScreen');
        spyOn(controls, 'isFullScreenSupported').and.returnValue(true);
      });

      it('play and pause the video', () => {
        UiUtils.simulateEvent(controlsContainer, 'click');
        expect(playPauseSpy).toHaveBeenCalledTimes(1);
      });

      it('do nothing at the end of a drag of the view', () => {
        clickFromGesture.and.returnValue(true);
        UiUtils.simulateEvent(controlsContainer, 'click');
        expect(playPauseSpy).not.toHaveBeenCalled();
      });

      it('close the menus', () => {
        spyOn(controls, 'anyContextMenusAreOpen').and.returnValue(true);
        const hideSpy = spyOn(controls, 'hideContextMenus');
        UiUtils.simulateEvent(controlsContainer, 'click');
        expect(hideSpy).toHaveBeenCalled();
        expect(playPauseSpy).not.toHaveBeenCalled();
      });

      it('do nothing when a tap stops the view', () => {
        Object.defineProperty(video, 'duration', {
          value: 100,
          configurable: true,
        });
        controlsContainer.setAttribute('shown', 'true');
        clickFromGesture.and.returnValue(true);
        UiUtils.pressFinger(controlsContainer);
        UiUtils.simulateEvent(controlsContainer, 'click');
        expect(playPauseSpy).not.toHaveBeenCalled();
        expect(fullscreenSpy).not.toHaveBeenCalled();
      });

      it('toggle fullscreen with a double click', () => {
        UiUtils.simulateEvent(controlsContainer, 'dblclick');
        expect(fullscreenSpy).toHaveBeenCalledTimes(1);

        // Not right after a drag of the view.
        doubleClickFromGesture.and.returnValue(true);
        UiUtils.simulateEvent(controlsContainer, 'dblclick');
        expect(fullscreenSpy).toHaveBeenCalledTimes(1);
      });
    });

    describe('seek bar thumbnail preview', () => {
      /** @type {shaka.ui.Controls} */
      let controls;
      /** @type {shaka.Player} */
      let player;
      /** @type {!HTMLElement} */
      let seekBar;
      /** @type {!HTMLElement} */
      let thumbnailContainer;
      /** @type {!jasmine.Spy} */
      let seekRangeSpy;

      beforeEach(async () => {
        Object.defineProperty(video, 'duration', {
          value: 100,
          configurable: true,
          writable: true,
        });

        let currentTime = 0;
        Object.defineProperty(video, 'currentTime', {
          get: () => currentTime,
          set: (val) => {
            currentTime = val;
          },
          configurable: true,
        });

        const ui = await UiUtils.createUIThroughAPI(videoContainer, video);
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        spyOn(player, 'getAssetUri').and.returnValue('fake-uri');
        seekRangeSpy = spyOn(player, 'seekRange')
            .and.returnValue({start: 0, end: 100});

        seekBar = UiUtils.getElementByClassName(
            videoContainer, 'shaka-seek-bar');
        thumbnailContainer = UiUtils.getElementByClassName(
            videoContainer, 'shaka-player-ui-thumbnail-container');

        // The bar picks up the seek range on its first update, so seek once to
        // get it out of the range it is built with.
        controls.seekTo(50, false);

        focusForKeyboardTest(seekBar);
      });

      /** @param {string} key */
      function pressKey(key) {
        seekBar.dispatchEvent(createKeydownEvent(key));
      }

      /**
       * Pins the bar to a known box and returns the clientX of its middle,
       * where the thumb would be centered.  Older browsers (e.g. Tizen 3)
       * truncate MouseEvent.clientX to an integer, which on a narrow bar is
       * off by more than a second, so the middle has to be a whole pixel.
       *
       * @return {number}
       */
      function middleOfBar() {
        const rect = seekBar.getBoundingClientRect();
        const left = Math.round(rect.left);
        // The thumb travels (width - 12) pixels: make that 200.
        const width = 212;
        spyOn(seekBar, 'getBoundingClientRect').and.returnValue(
            /** @type {!DOMRect} */ ({
              left,
              right: left + width,
              width,
              top: rect.top,
              bottom: rect.bottom,
              height: rect.height,
            }));
        return left + width / 2;
      }

      it('stays up while a seek key is held down', async () => {
        expect(thumbnailContainer.style.visibility).not.toBe('visible');

        pressKey('ArrowRight');
        await Util.delay(0.1);
        expect(thumbnailContainer.style.visibility).toBe('visible');

        // Holding the key down makes it repeat, which keeps the preview up
        // past the timeout a single press would have hidden it at.
        await Util.delay(0.6);
        pressKey('ArrowRight');
        await Util.delay(0.6);
        expect(thumbnailContainer.style.visibility).toBe('visible');

        // Once the key is released it stops repeating and the preview goes
        // away on its own.
        await Util.delay(1.2);
        expect(thumbnailContainer.style.visibility).toBe('hidden');
      });

      it('follows a live seek range under a still pointer', () => {
        spyOn(player, 'isDynamic').and.returnValue(true);
        const thumbnailTime = UiUtils.getElementByClassName(
            thumbnailContainer, 'shaka-player-ui-thumbnail-time');

        seekBar.dispatchEvent(new PointerEvent('pointermove', {
          clientX: middleOfBar(),
          pointerType: 'mouse',
          bubbles: true,
        }));
        expect(thumbnailContainer.style.visibility).toBe('visible');
        expect(thumbnailTime.textContent).toBe('-0:50');

        // The live edge moves on while the pointer stays where it was, so
        // the pointer is now over a different time.
        seekRangeSpy.and.returnValue({start: 0, end: 200});
        controls.seekTo(50, false);
        expect(thumbnailTime.textContent).toBe('-1:40');
      });

      it('reuses the thumbnail while it covers a live pointer', async () => {
        spyOn(player, 'isDynamic').and.returnValue(true);
        spyOn(player, 'getImageTracks').and.returnValue([
          /** @type {shaka.extern.Track} */ ({}),
        ]);
        /** @type {shaka.extern.Thumbnail} */
        const thumbnail = {
          segment: null,
          imageHeight: 0,
          imageWidth: 0,
          height: 90,
          positionX: 0,
          positionY: 0,
          startTime: 40,
          duration: 20,
          uris: ['data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg"/>'],
          startByte: 0,
          endByte: null,
          width: 160,
          sprite: false,
          mimeType: null,
          codecs: null,
        };
        const getThumbnails = spyOn(player, 'getThumbnails')
            .and.returnValue(Promise.resolve(thumbnail));
        const thumbnailTime = UiUtils.getElementByClassName(
            thumbnailContainer, 'shaka-player-ui-thumbnail-time');

        seekBar.dispatchEvent(new PointerEvent('pointermove', {
          clientX: middleOfBar(),
          pointerType: 'mouse',
          bubbles: true,
        }));
        expect(getThumbnails).toHaveBeenCalledTimes(1);
        // Let the thumbnail be shown.
        await shaka.test.Util.shortDelay();

        // The window slides by a second: the pointer is over a later time,
        // but at the same distance from the live edge and in the same
        // thumbnail, so there is nothing to do.
        seekRangeSpy.and.returnValue({start: 1, end: 101});
        controls.seekTo(50, false);
        expect(thumbnailTime.textContent).toBe('-0:50');
        expect(getThumbnails).toHaveBeenCalledTimes(1);

        // The window grows: the time changes, the thumbnail does not.
        seekRangeSpy.and.returnValue({start: 0, end: 104});
        controls.seekTo(50, false);
        expect(thumbnailTime.textContent).toBe('-0:52');
        expect(getThumbnails).toHaveBeenCalledTimes(1);

        // Now the pointer is past the end of that thumbnail.
        seekRangeSpy.and.returnValue({start: 0, end: 140});
        controls.seekTo(50, false);
        expect(thumbnailTime.textContent).toBe('-1:10');
        expect(getThumbnails).toHaveBeenCalledTimes(2);
      });

      it('is not shown for keys that do not seek', async () => {
        // 'x' is not bound to anything, so the playhead does not move.
        pressKey('x');
        await Util.delay(0.1);
        expect(video.currentTime).toBe(50);
        expect(thumbnailContainer.style.visibility).not.toBe('visible');
      });
    });

    describe('VR pad', () => {
      /** @type {shaka.ui.Controls} */
      let controls;
      /** @type {shaka.ui.VRManager} */
      let vr;
      /** @type {!jasmine.Spy} */
      let isPlayingVR;
      /** @type {!jasmine.Spy} */
      let startSpy;
      /** @type {!jasmine.Spy} */
      let stopSpy;

      /**
       * @param {!Object=} extraConfig
       * @return {!Promise}
       */
      async function createUI(extraConfig = {}) {
        // Mobile, smart TV and Cast defaults leave the pad out, and Cast
        // also leaves the overflow menu out.
        const config = Object.assign({
          enableVrPad: true,
          controlPanelElements: ['overflow_menu'],
          overflowMenuButtons: ['recenter_vr'],
        }, extraConfig);
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        vr = controls.getVR();
        startSpy = spyOn(vr, 'startLooking');
        stopSpy = spyOn(vr, 'stopLooking');
        isPlayingVR = spyOn(controls, 'isPlayingVR').and.returnValue(true);
        vr.dispatchEvent(new shaka.util.FakeEvent('vrstatuschanged'));
        // The pad ignores the pointer while the controls are hidden.
        UiUtils.getElementByClassName(
            videoContainer, 'shaka-controls-container')
            .setAttribute('shown', 'true');
      }

      /**
       * @param {string} name
       * @return {!HTMLElement}
       */
      function getPadButton(name) {
        return UiUtils.getElementByClassName(
            videoContainer, 'shaka-vr-pad-' + name);
      }

      /**
       * @param {!HTMLElement} element
       * @param {string} type
       * @param {number} button
       */
      function dispatchPointer(element, type, button) {
        element.dispatchEvent(new PointerEvent(type, {
          pointerId: 1,
          button,
          bubbles: true,
          cancelable: true,
        }));
      }

      /**
       * @param {!HTMLElement} element
       * @param {string} type
       * @param {string} key
       * @return {!KeyboardEvent}
       */
      function dispatchKey(element, type, key) {
        const event = new KeyboardEvent(type, {
          key,
          bubbles: true,
          cancelable: true,
        });
        if (event.key != key) {
          // Tizen 3 ignores the key of the init dictionary.
          Object.defineProperty(event, 'key', {value: key});
        }
        element.dispatchEvent(event);
        return event;
      }

      it('is shown only while VR content is playing', async () => {
        await createUI();
        const pad = UiUtils.getElementByClassName(
            videoContainer, 'shaka-vr-pad');
        expect(pad.classList.contains('shaka-hidden')).toBe(false);

        isPlayingVR.and.returnValue(false);
        vr.dispatchEvent(new shaka.util.FakeEvent('vrstatuschanged'));
        expect(pad.classList.contains('shaka-hidden')).toBe(true);
      });

      it('is not built when it is disabled', async () => {
        await createUI({enableVrPad: false});
        expect(videoContainer.querySelector('.shaka-vr-pad')).toBe(null);
      });

      it('labels its buttons', async () => {
        await createUI();
        const LocIds = shaka.ui.Locales.Ids;
        // The browser may prefer another language.
        const resolve = (id) => controls.getLocalization().resolve(id);
        expect(getPadButton('left').ariaLabel)
            .toBe(resolve(LocIds.VR_LOOK_LEFT));
        expect(getPadButton('right').ariaLabel)
            .toBe(resolve(LocIds.VR_LOOK_RIGHT));
        expect(getPadButton('up').ariaLabel).toBe(resolve(LocIds.VR_LOOK_UP));
        expect(getPadButton('down').ariaLabel)
            .toBe(resolve(LocIds.VR_LOOK_DOWN));
        expect(getPadButton('recenter').ariaLabel)
            .toBe(resolve(LocIds.RECENTER_VR));
        expect(resolve(LocIds.VR_LOOK_LEFT)).not.toBe('');
      });

      it('turns the view while an arrow is held', async () => {
        await createUI();
        const up = getPadButton('up');
        dispatchPointer(up, 'pointerdown', 0);
        expect(startSpy).toHaveBeenCalledOnceWith('vr-pad-up', 0, 1);
        expect(stopSpy).not.toHaveBeenCalled();
        dispatchPointer(up, 'pointerup', 0);
        expect(stopSpy).toHaveBeenCalledWith('vr-pad-up');

        // Other buttons of the mouse do nothing.
        startSpy.calls.reset();
        dispatchPointer(getPadButton('left'), 'pointerdown', 2);
        expect(startSpy).not.toHaveBeenCalled();
      });

      it('does not turn the view while the controls are hidden', async () => {
        await createUI();
        UiUtils.getElementByClassName(
            videoContainer, 'shaka-controls-container')
            .removeAttribute('shown');
        dispatchPointer(getPadButton('right'), 'pointerdown', 0);
        expect(startSpy).not.toHaveBeenCalled();
      });

      it('turns the view while Enter or Space is held', async () => {
        await createUI();
        const right = getPadButton('right');
        const keydown = dispatchKey(right, 'keydown', 'Enter');
        expect(keydown.defaultPrevented).toBe(true);
        expect(startSpy).toHaveBeenCalledOnceWith('vr-pad-right', 1, 0);

        // The view keeps turning while the key is held.
        const repeat = new KeyboardEvent('keydown', {key: 'Enter'});
        Object.defineProperty(repeat, 'key', {value: 'Enter'});
        Object.defineProperty(repeat, 'repeat', {value: true});
        right.dispatchEvent(repeat);
        expect(startSpy).toHaveBeenCalledTimes(1);

        dispatchKey(right, 'keyup', 'Enter');
        expect(stopSpy).toHaveBeenCalledWith('vr-pad-right');

        dispatchKey(right, 'keydown', ' ');
        expect(startSpy).toHaveBeenCalledTimes(2);
      });

      it('resets the view', async () => {
        await createUI();
        const resetSpy = spyOn(vr, 'reset');
        getPadButton('recenter').click();
        expect(resetSpy).toHaveBeenCalled();
      });

      it('replaces the recenter button of the menus', async () => {
        await createUI();
        const menuButton = UiUtils.getElementByClassName(
            videoContainer, 'shaka-recenter-vr-button');
        expect(menuButton.classList.contains('shaka-hidden')).toBe(true);
      });

      it('leaves the recenter button of the menus when disabled', async () => {
        await createUI({enableVrPad: false});
        const menuButton = UiUtils.getElementByClassName(
            videoContainer, 'shaka-recenter-vr-button');
        expect(menuButton.classList.contains('shaka-hidden')).toBe(false);
      });
    });

    describe('seek buttons', () => {
      /** @type {shaka.ui.Controls} */
      let controls;
      /** @type {shaka.Player} */
      let player;
      /** @type {!HTMLElement} */
      let controlsContainer;
      /** @type {!jasmine.Spy} */
      let seekRangeSpy;

      beforeEach(() => {
        Object.defineProperty(video, 'duration', {
          value: 100,
          configurable: true,
          writable: true,
        });

        let currentTime = 50;
        Object.defineProperty(video, 'currentTime', {
          get: () => currentTime,
          set: (val) => {
            currentTime = val;
          },
          configurable: true,
        });
      });

      /**
       * @param {!Object=} extraConfig
       * @return {!Promise}
       */
      async function createUI(extraConfig = {}) {
        const config = Object.assign({
          controlPanelElements: ['seek_backward', 'seek_forward'],
          bigButtons: ['seek_backward', 'seek_forward'],
        }, extraConfig);
        const ui = await UiUtils.createUIThroughAPI(
            videoContainer, video, config);
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        seekRangeSpy = spyOn(player, 'seekRange')
            .and.returnValue({start: 0, end: 100});
        // The bar picks up the seek range on its first update, so seek once to
        // get it out of the range it is built with.  This update is also what
        // shows the big buttons, which are built before the seek bar.
        if (controls.getConfig().addSeekBar) {
          controls.seekTo(50, false);
        }

        // The click handler ignores clicks while the controls are hidden.
        controlsContainer = UiUtils.getElementByClassName(
            videoContainer, 'shaka-controls-container');
        controlsContainer.setAttribute('shown', 'true');
      }

      /**
       * @param {string} containerClassName
       * @param {string} buttonClassName
       * @return {!HTMLElement}
       */
      function getButton(containerClassName, buttonClassName) {
        const container = UiUtils.getElementByClassName(
            videoContainer, containerClassName);
        return UiUtils.getElementByClassName(container, buttonClassName);
      }

      for (const containerClassName of [
        'shaka-controls-button-panel',
        'shaka-big-buttons-container',
      ]) {
        describe('in ' + containerClassName, () => {
          it('seek by seekButtonDistance', async () => {
            await createUI({seekButtonDistance: 15});

            getButton(containerClassName, 'shaka-seek-forward-button')
                .click();
            expect(video.currentTime).toBe(65);

            getButton(containerClassName, 'shaka-seek-backward-button')
                .click();
            getButton(containerClassName, 'shaka-seek-backward-button')
                .click();
            expect(video.currentTime).toBe(35);
          });

          it('ignore clicks while the controls are hidden', async () => {
            await createUI();
            controlsContainer.removeAttribute('shown');

            getButton(containerClassName, 'shaka-seek-forward-button')
                .click();
            getButton(containerClassName, 'shaka-seek-backward-button')
                .click();
            expect(video.currentTime).toBe(50);
          });

          it('show the distance in the icon and the label', async () => {
            await createUI({seekButtonDistance: 30});

            for (const className of [
              'shaka-seek-backward-button',
              'shaka-seek-forward-button',
            ]) {
              const button = getButton(containerClassName, className);
              const distance = UiUtils.getElementByClassName(
                  button, 'shaka-seek-button-distance');
              expect(distance.textContent).toBe('30');
              expect(button.getAttribute('aria-label')).toContain('30');
            }
          });
        });
      }

      it('are hidden without a seek bar', async () => {
        await createUI({addSeekBar: false});

        const buttons = videoContainer.querySelectorAll(
            '.shaka-seek-backward-button, .shaka-seek-forward-button');
        expect(buttons.length).toBe(4);
        for (const button of buttons) {
          expect(button.classList.contains('shaka-hidden')).toBe(true);
        }
      });

      it('are hidden when seekButtonDistance is not positive', async () => {
        await createUI({seekButtonDistance: 0});

        const buttons = videoContainer.querySelectorAll(
            '.shaka-seek-backward-button, .shaka-seek-forward-button');
        expect(buttons.length).toBe(4);
        for (const button of buttons) {
          expect(button.classList.contains('shaka-hidden')).toBe(true);
        }
      });

      it('follow the seek bar visibility', async () => {
        await createUI();

        const buttons = videoContainer.querySelectorAll(
            '.shaka-seek-backward-button, .shaka-seek-forward-button');
        expect(buttons.length).toBe(4);
        for (const button of buttons) {
          expect(button.classList.contains('shaka-hidden')).toBe(false);
        }

        // Live content without a DVR window hides the seek bar.
        spyOn(player, 'isDynamic').and.returnValue(true);
        seekRangeSpy.and.returnValue({start: 50, end: 50});
        controls.seekTo(50, false);

        expect(controls.isSeekBarShowing()).toBe(false);
        for (const button of buttons) {
          expect(button.classList.contains('shaka-hidden')).toBe(true);
        }

        // It comes back once there is a seek window again.
        seekRangeSpy.and.returnValue({start: 0, end: 100});
        controls.seekTo(50, false);

        for (const button of buttons) {
          expect(button.classList.contains('shaka-hidden')).toBe(false);
        }
      });
    });

    describe('aria-valuetext', () => {
      /** @type {shaka.ui.Controls} */
      let controls;
      /** @type {shaka.Player} */
      let player;
      /** @type {!jasmine.Spy} */
      let seekRangeSpy;
      /** @type {!Array<string>} */
      let locales;
      /** @type {*} */
      let originalDurationFormat;

      const supportsDurationFormat = () =>
        !!window.Intl && 'DurationFormat' in Intl;

      /**
       * @param {!Object<string, number>} duration
       * @return {string}
       */
      function spoken(duration) {
        return new Intl.DurationFormat(locales, {style: 'long'})
            .format(duration);
      }

      /**
       * @param {string} id
       * @return {string}
       */
      function resolve(id) {
        return controls.getLocalization().resolve(id);
      }

      async function createUI() {
        Object.defineProperty(video, 'duration', {
          value: 100,
          configurable: true,
          writable: true,
        });

        let currentTime = 0;
        Object.defineProperty(video, 'currentTime', {
          get: () => currentTime,
          set: (val) => {
            currentTime = val;
          },
          configurable: true,
        });

        const ui = await UiUtils.createUIThroughAPI(videoContainer, video, {
          controlPanelElements: ['volume'],
        });
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        spyOn(player, 'getAssetUri').and.returnValue('fake-uri');
        seekRangeSpy = spyOn(player, 'seekRange')
            .and.returnValue({start: 0, end: 100});
        locales = Array.from(controls.getLocalization().getCurrentLocales());

        // The bar picks up the seek range on its first update, so seek once to
        // get it out of the range it is built with.
        controls.seekTo(0, false);
      }

      /** @return {!HTMLElement} */
      function getSeekBar() {
        return UiUtils.getElementByClassName(videoContainer, 'shaka-seek-bar');
      }

      afterEach(() => {
        if (originalDurationFormat) {
          Intl['DurationFormat'] = originalDurationFormat;
          originalDurationFormat = undefined;
        }
      });

      it('describes the seek bar position in words', async () => {
        if (!supportsDurationFormat()) {
          pending('Intl.DurationFormat is not supported.');
        }
        await createUI();
        controls.seekTo(50, false);

        expect(getSeekBar().getAttribute('aria-valuetext')).toBe(
            resolve(shaka.ui.Locales.Ids.SEEK_BAR_VALUE_TEXT)
                .replace('[CURRENT_TIME]', spoken({seconds: 50}))
                .replace('[DURATION]', spoken({minutes: 1, seconds: 40})));
      });

      it('counts from the start of the seek range', async () => {
        if (!supportsDurationFormat()) {
          pending('Intl.DurationFormat is not supported.');
        }
        await createUI();
        seekRangeSpy.and.returnValue({start: 20, end: 80});
        controls.seekTo(50, false);

        expect(getSeekBar().getAttribute('aria-valuetext')).toBe(
            resolve(shaka.ui.Locales.Ids.SEEK_BAR_VALUE_TEXT)
                .replace('[CURRENT_TIME]', spoken({seconds: 30}))
                .replace('[DURATION]', spoken({minutes: 1})));
      });

      it('counts down from the live edge', async () => {
        if (!supportsDurationFormat()) {
          pending('Intl.DurationFormat is not supported.');
        }
        await createUI();
        spyOn(player, 'isDynamic').and.returnValue(true);
        const seekBar = getSeekBar();

        controls.seekTo(70, false);
        expect(seekBar.getAttribute('aria-valuetext')).toBe(
            resolve(shaka.ui.Locales.Ids.BEHIND_LIVE)
                .replace('[TIME]', spoken({seconds: 30})));

        controls.seekTo(99.5, false);
        expect(seekBar.getAttribute('aria-valuetext'))
            .toBe(resolve(shaka.ui.Locales.Ids.LIVE));
      });

      it('is left out without Intl.DurationFormat', async () => {
        if (supportsDurationFormat()) {
          originalDurationFormat = Intl.DurationFormat;
          delete Intl['DurationFormat'];
        }
        await createUI();
        controls.seekTo(50, false);

        expect(getSeekBar().hasAttribute('aria-valuetext')).toBe(false);
      });

      it('gives the volume as a percentage', async () => {
        await createUI();
        video.muted = false;
        video.volume = 0.333333;
        video.dispatchEvent(new Event('volumechange'));

        const volumeBar = UiUtils.getElementByClassName(
            videoContainer, 'shaka-volume-bar');
        expect(volumeBar.getAttribute('aria-valuetext')).toBe(
            new Intl.NumberFormat(locales,
                {style: 'percent', maximumFractionDigits: 0}).format(0.333333));
      });
    });

    describe('seek bar interactions', () => {
      /** @type {shaka.ui.Overlay} */
      let ui;
      /** @type {shaka.ui.Controls} */
      let controls;
      /** @type {shaka.Player} */
      let player;
      /** @type {!HTMLInputElement} */
      let seekBar;
      /** @type {boolean} */
      let paused;

      beforeEach(async () => {
        Object.defineProperty(video, 'duration', {
          value: 100,
          configurable: true,
          writable: true,
        });

        let currentTime = 0;
        Object.defineProperty(video, 'currentTime', {
          get: () => currentTime,
          set: (val) => {
            currentTime = val;
          },
          configurable: true,
        });

        // The element has no source, so drive its playback state by hand.
        paused = true;
        Object.defineProperty(video, 'paused', {
          get: () => paused,
          configurable: true,
        });
        spyOn(video, 'play').and.callFake(() => {
          paused = false;
        });
        spyOn(video, 'pause').and.callFake(() => {
          paused = true;
        });

        ui = await UiUtils.createUIThroughAPI(videoContainer, video);
        controls = ui.getControls();
        player = controls.getLocalPlayer();
        spyOn(player, 'getAssetUri').and.returnValue('fake-uri');
        spyOn(player, 'seekRange').and.returnValue({start: 0, end: 100});

        seekBar = /** @type {!HTMLInputElement} */ (
          UiUtils.getElementByClassName(videoContainer, 'shaka-seek-bar'));

        // The bar picks up the seek range on its first update, so seek once to
        // get it out of the range it is built with.
        controls.seekTo(50, false);

        focusForKeyboardTest(seekBar);
      });

      /** @param {boolean} enabled */
      function configureSeekBarWheel(enabled) {
        ui.configure({enableSeekBarWheel: enabled});
        seekBar = /** @type {!HTMLInputElement} */ (
          UiUtils.getElementByClassName(videoContainer, 'shaka-seek-bar'));
        focusForKeyboardTest(seekBar);
      }

      /**
       * @param {number} fraction
       * @return {number} the clientX for that point of the bar
       */
      function positionOfBar(fraction) {
        const rect = seekBar.getBoundingClientRect();
        return rect.left + (rect.width * fraction);
      }

      /**
       * Sends a mouse 'pointer' + |type| event to the seek bar.
       *
       * @param {string} type 'down', 'move' or 'up'
       * @param {number} clientX
       */
      function pointerEvent(type, clientX) {
        seekBar.dispatchEvent(new PointerEvent('pointer' + type, {
          clientX,
          pointerId: 1,
          pointerType: 'mouse',
          isPrimary: true,
          button: type == 'move' ? -1 : 0,
          bubbles: true,
          cancelable: true,
        }));
      }

      /** @param {string} key */
      function pressKey(key) {
        seekBar.dispatchEvent(createKeydownEvent(key));
      }

      /**
       * @param {number} deltaY
       * @param {!WheelEventInit=} options
       * @return {!WheelEvent}
       */
      function scroll(deltaY, options = {}) {
        const event = new WheelEvent('wheel', Object.assign({
          deltaY,
          bubbles: true,
          cancelable: true,
        }, options));
        seekBar.dispatchEvent(event);
        return event;
      }

      it('ignores the wheel by default', () => {
        expect(scroll(-100).defaultPrevented).toBe(false);
        expect(video.currentTime).toBe(50);
      });

      it('can turn wheel seeking on and off through configuration', () => {
        configureSeekBarWheel(true);
        expect(scroll(-100).defaultPrevented).toBe(true);
        expect(video.currentTime).toBe(51);

        configureSeekBarWheel(false);
        expect(scroll(-100).defaultPrevented).toBe(false);
        expect(video.currentTime).toBe(51);
      });

      for (const deltaY of [-100, 100]) {
        for (const playing of [false, true]) {
          it(`seeks with wheel delta ${deltaY} while playing=${playing}`,
              async () => {
                configureSeekBarWheel(true);
                if (playing) {
                  video.play();
                }
                const time = video.currentTime;
                const expected = time + (deltaY > 0 ? -1 : 1);
                const event = scroll(deltaY);

                expect(video.currentTime).toBe(expected);
                expect(parseFloat(seekBar.value)).toBe(expected);
                expect(video.paused).toBe(!playing);
                expect(controls.isSeeking()).toBe(false);
                expect(event.defaultPrevented).toBe(true);

                // No delayed seek may overwrite a subsequent playback update.
                video.currentTime = 70;
                await Util.delay(0.6);

                expect(video.currentTime).toBe(70);
                expect(video.paused).toBe(!playing);
              });
        }
      }

      it('accumulates wheel events from the current playback time', () => {
        configureSeekBarWheel(true);
        video.currentTime = 60;
        scroll(-100);
        scroll(-100);
        scroll(-100);
        expect(video.currentTime).toBe(63);
        scroll(100);
        expect(video.currentTime).toBe(62);
      });

      it('clamps wheel seeks to the live seek range', () => {
        configureSeekBarWheel(true);
        Util.funcSpy(player.seekRange).and.returnValue({start: 20, end: 80});
        video.currentTime = 20.5;
        scroll(100);
        expect(video.currentTime).toBe(20);
        video.currentTime = 79.5;
        scroll(-100);
        expect(video.currentTime).toBe(80);
      });

      it('ignores zoom gestures and horizontal scrolling', () => {
        configureSeekBarWheel(true);
        expect(scroll(-100, {ctrlKey: true}).defaultPrevented).toBe(false);
        expect(scroll(-100, {metaKey: true}).defaultPrevented).toBe(false);
        expect(scroll(0, {deltaX: 100}).defaultPrevented).toBe(false);
        expect(video.currentTime).toBe(50);
      });

      it('ignores the wheel while disabled or hidden', () => {
        configureSeekBarWheel(true);
        seekBar.disabled = true;
        expect(scroll(-100).defaultPrevented).toBe(false);
        seekBar.disabled = false;
        spyOn(controls, 'isOpaque').and.returnValue(false);
        expect(scroll(-100).defaultPrevented).toBe(false);
        expect(video.currentTime).toBe(50);
      });

      /**
       * Changes the bar the way the browser does for a key that no shortcut
       * uses, such as the up and down arrows.
       * @param {number} value
       */
      function changeNatively(value) {
        seekBar.value = String(value);
        seekBar.dispatchEvent(new Event('input', {bubbles: true}));
      }

      it('seeks when the browser changes the value from the keyboard',
          async () => {
            video.play();
            changeNatively(60);
            // Like a drag, the video waits for the keys to stop.
            expect(controls.isSeeking()).toBe(true);
            expect(video.paused).toBe(true);

            // The periodic time update does not undo the change.
            await Util.delay(0.3);
            expect(parseFloat(seekBar.value)).toBe(60);
            expect(video.currentTime).toBe(60);

            await Util.delay(0.4);
            expect(controls.isSeeking()).toBe(false);
            expect(video.paused).toBe(false);
            expect(video.currentTime).toBe(60);
          });

      it('seeks from where the browser left the bar', async () => {
        changeNatively(60);
        pressKey('ArrowRight');

        const keyboardSeekDistance =
            controls.getConfig().keyboardSeekDistance;
        expect(video.currentTime).toBe(60 + keyboardSeekDistance);
        expect(controls.isSeeking()).toBe(false);

        // The end of the native change does not undo the shortcut.
        await Util.delay(0.7);
        expect(video.currentTime).toBe(60 + keyboardSeekDistance);
      });

      it('lets the wheel take over a drag', async () => {
        configureSeekBarWheel(true);
        pointerEvent('down', positionOfBar(0.25));
        const dragTime = parseFloat(seekBar.value);
        scroll(-100);
        expect(video.currentTime).toBe(dragTime + 1);
        expect(controls.isSeeking()).toBe(false);

        pointerEvent('move', positionOfBar(0.75));
        pointerEvent('up', positionOfBar(0.75));
        await Util.delay(0.3);
        expect(video.currentTime).toBe(dragTime + 1);
      });

      it('seeks from where the drag left the bar', () => {
        pointerEvent('down', positionOfBar(0.25));
        const dragTime = parseFloat(seekBar.value);
        expect(controls.isSeeking()).toBe(true);

        pressKey('ArrowRight');

        const keyboardSeekDistance =
            controls.getConfig().keyboardSeekDistance;
        expect(video.currentTime).toBe(dragTime + keyboardSeekDistance);
        // The keyboard took the interaction over from the pointer.
        expect(controls.isSeeking()).toBe(false);
      });

      it('is not undone when the drag ends', async () => {
        pointerEvent('down', positionOfBar(0.25));

        pressKey('ArrowRight');
        const timeAfterKey = video.currentTime;

        // Moving and releasing the mouse somewhere else no longer drives the
        // bar, so the keyboard seek stands.
        pointerEvent('move', positionOfBar(0.75));
        pointerEvent('up', positionOfBar(0.75));
        await Util.delay(0.3);

        expect(video.currentTime).toBe(timeAfterKey);
      });

      it('pauses when play/pause is pressed during a drag', async () => {
        video.play();
        expect(video.paused).toBe(false);

        // Scrubbing pauses the video until the drag is over.
        pointerEvent('down', positionOfBar(0.25));
        expect(video.paused).toBe(true);

        pressKey(' ');

        // The toggle is not swallowed by the resume at the end of the drag.
        expect(controls.isSeeking()).toBe(false);
        expect(video.paused).toBe(true);

        pointerEvent('up', positionOfBar(0.25));
        await Util.delay(0.3);
        expect(video.paused).toBe(true);
      });

      it('does not end the drag for unrelated shortcuts', () => {
        pointerEvent('down', positionOfBar(0.25));
        const dragTime = parseFloat(seekBar.value);

        // The test video element is not created muted on every platform.
        const wasMuted = video.muted;
        pressKey(controls.getConfig().shortcuts.mute);

        expect(video.muted).toBe(!wasMuted);
        // Muting does not interrupt the drag.
        expect(controls.isSeeking()).toBe(true);
        expect(parseFloat(seekBar.value)).toBe(dragTime);
      });

      describe('when the controls hide', () => {
        /** @param {boolean} opaque */
        function hideControls(opaque) {
          spyOn(controls, 'isOpaque').and.returnValue(opaque);
          controls.dispatchEvent(new shaka.util.FakeEvent('hidingui'));
        }

        it('keeps the focused seek bar usable', () => {
          expect(document.activeElement).toBe(seekBar);

          hideControls(/* opaque= */ false);

          // Disabling the bar here would move the focus to the body, and the
          // keyboard controls only act while the player has the focus.
          expect(seekBar.disabled).toBe(false);
          expect(document.activeElement).toBe(seekBar);

          const before = video.currentTime;
          pressKey('ArrowRight');
          expect(video.currentTime)
              .toBe(before + controls.getConfig().keyboardSeekDistance);
        });

        it('disables the seek bar once it loses the focus', () => {
          hideControls(/* opaque= */ false);
          expect(seekBar.disabled).toBe(false);

          blurForKeyboardTest(seekBar);

          expect(seekBar.disabled).toBe(true);
        });

        it('disables a seek bar that is not focused', () => {
          blurForKeyboardTest(seekBar);

          hideControls(/* opaque= */ false);

          expect(seekBar.disabled).toBe(true);
        });

        it('ignores a drag started while the controls are hidden', () => {
          blurForKeyboardTest(seekBar);
          hideControls(/* opaque= */ false);
          seekBar.disabled = false;

          pointerEvent('down', positionOfBar(0.25));

          expect(controls.isSeeking()).toBe(false);
        });
      });
    });
  });


  /**
   * @param {!HTMLElement} container
   * @suppress {visibility}
   */
  function checkBasicUIElements(container) {
    const videos = container.getElementsByTagName('video');
    expect(videos.length).not.toBe(0);

    const overlay = /** @type {!shaka.ui.Overlay} */(videos[0]['ui']);
    const config = overlay.getConfiguration();
    if (config.showBufferingSpinner) {
      UiUtils.confirmElementFound(container, 'shaka-spinner');
    } else {
      UiUtils.confirmElementMissing(container, 'shaka-spinner');
    }

    const deviceType = deviceDetected.getDeviceType();
    if (deviceType == shaka.device.IDevice.DeviceType.CAST) {
      UiUtils.confirmElementMissing(container, 'shaka-overflow-menu');
    } else {
      UiUtils.confirmElementFound(container, 'shaka-overflow-menu');
    }
    UiUtils.confirmElementFound(container, 'shaka-controls-button-panel');
  }
});
