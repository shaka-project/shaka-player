/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Helpers for layout tests, including those that need the help of Karma to
 * control the browser through its WebDriver connection.
 */
shaka.test.LayoutTests = class {
  /**
   * Waits for a particular font to be loaded.  Useful in layout tests to make
   * sure we have consistent results with regard to the web fonts we load in
   * the UI.
   *
   * @param {string} name
   * @return {!Promise}
   */
  static async waitForFont(name) {
    await new Promise((resolve, reject) => {
      // https://github.com/zachleat/fontfaceonload
      // eslint-disable-next-line new-cap
      FontFaceOnload(name, {
        success: resolve,
        error: () => {
          reject(new Error('Timeout waiting for font ' + name + ' to load'));
        },
        timeout: 10 * 1000,  // ms
      });
    });

    // Wait one extra second to make sure the font rendering on the page has
    // been updated.  Without this, we saw some rare test flake in Firefox on
    // Mac.
    await shaka.test.Util.delay(1);
  }

  /**
   * Checks with Karma to see if this browser can take a screenshot.
   *
   * Only WebDriver-connected browsers can take a screenshot, and only Karma
   * knows if the browser is connected via WebDriver.  So this must be checked
   * in Karma via an HTTP request.
   *
   * @return {!Promise<boolean>}
   */
  static async supported() {
    // We need our own ID for Karma to look up the WebDriver connection.
    // For manually-connected browsers, this ID may not exist.  In those cases,
    // this method is expected to return false.
    const urlParams = location.search;

    const buffer = await shaka.test.Util.fetch(
        '/screenshot/isSupported' + urlParams);
    const json = shaka.util.StringUtils.fromUTF8(buffer);
    const ok = /** @type {boolean} */(JSON.parse(json));
    return ok;
  }

  /**
   * Asks Karma to enlarge this browser's window to the available size of the
   * screen, via the WebDriver connection, so that larger elements fit in
   * screenshots.  This is done once, before the tests start.
   *
   * @return {!Promise<shaka.test.LayoutTests.MaximizeResult>} Whether the
   *   window was resized, how, and why the other ways failed.  Only desktop
   *   browsers are resized.
   */
  static async maximizeWindow() {
    const size = '&width=' + window.screen.availWidth +
        '&height=' + window.screen.availHeight;
    const buffer = await shaka.test.Util.fetch(
        '/screenshot/maximize' + location.search + size);
    const json = shaka.util.StringUtils.fromUTF8(buffer);
    return /** @type {shaka.test.LayoutTests.MaximizeResult} */(
      JSON.parse(json));
  }

  /**
   * Asks Karma to turn the screen to landscape, via the WebDriver connection,
   * so that larger elements fit in screenshots.  Only Chrome on Android is
   * turned.  Other browsers are left as they are.
   *
   * @return {!Promise}
   */
  static async enterLandscape() {
    const buffer = await shaka.test.Util.fetch(
        '/screenshot/landscape' + location.search);
    const json = shaka.util.StringUtils.fromUTF8(buffer);
    const result =
    /** @type {shaka.test.LayoutTests.LandscapeResult} */(JSON.parse(json));
    if (result.error) {
      // The tests can still run in portrait, only smaller.
      console.warn('Failed to turn the screen to landscape: ' + result.error);
    }
    if (result.rotated) {
      // Wait for the viewport to turn, then a little longer for it to settle.
      for (let i = 0; i < 50 && window.innerWidth < window.innerHeight; i++) {
        // eslint-disable-next-line no-await-in-loop
        await shaka.test.Util.delay(0.1);
      }
      await shaka.test.Util.delay(1);
    }
  }

  /**
   * Undoes enterLandscape().  Leaving fullscreen also releases the lock on the
   * orientation of the screen.
   *
   * @return {!Promise}
   */
  static async exitLandscape() {
    if (document.fullscreenElement) {
      await document.exitFullscreen();
      // Give the viewport a moment to turn back, before other tests run.
      await shaka.test.Util.delay(1);
    }
  }
};

/**
 * @typedef {{
 *   resized: boolean,
 *   method: ?string,
 *   errors: !Array<string>,
 * }}
 *
 * @property {boolean} resized
 *   True if the window was resized.
 * @property {?string} method
 *   The WebDriver command that resized it, if any.
 * @property {!Array<string>} errors
 *   Why the commands tried before that one failed, or why none were tried.
 */
shaka.test.LayoutTests.MaximizeResult;

/**
 * @typedef {{
 *   rotated: boolean,
 *   error: ?string,
 * }}
 *
 * @property {boolean} rotated
 *   True if the screen was turned to landscape.
 * @property {?string} error
 *   Why it failed, if it was tried.
 */
shaka.test.LayoutTests.LandscapeResult;
