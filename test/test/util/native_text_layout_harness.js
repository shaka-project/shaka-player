/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Displays text with NativeTextDisplayer, and measures where the browser drew
 * it.
 *
 * Browsers draw native cues inside the video element, where the page can't
 * measure them.  So this plays a video of a green frame, paints the cues black
 * and white with ::cue, and asks Karma to take a screenshot through WebDriver
 * and find the text in it.  Nothing is compared to reference images.  The
 * screenshots are saved with the extension .png-new in the screenshots folder,
 * for review.
 *
 * The video is 16:9, and as large as fits in the viewport, since screenshots
 * can only capture the viewport.  Measurements are fractions of its size.
 *
 * Only for browsers that can take screenshots.  See
 * shaka.test.LayoutTests.supported().  Call beforeAll(), beforeEach(),
 * afterEach(), and afterAll() from the corresponding Jasmine functions.
 */
shaka.test.NativeTextLayoutHarness = class {
  constructor() {
    /** @private {HTMLElement} */
    this.container_ = null;

    /** @private {HTMLVideoElement} */
    this.video_ = null;

    /** @private {HTMLStyleElement} */
    this.cueStyle_ = null;

    /** @private {shaka.util.EventManager} */
    this.eventManager_ = null;

    /** @private {shaka.test.Waiter} */
    this.waiter_ = null;

    /** @private {Object} */
    this.player_ = null;

    /** @private {shaka.text.NativeTextDisplayer} */
    this.textDisplayer_ = null;
  }

  /** @return {!Promise} */
  async beforeAll() {
    const NativeTextLayoutHarness = shaka.test.NativeTextLayoutHarness;

    // Turn phones sideways first, which makes room for a larger video.
    await shaka.test.LayoutTests.enterLandscape();

    const viewportWidth = document.documentElement.clientWidth;
    const viewportHeight = document.documentElement.clientHeight;
    const width = Math.floor(Math.min(viewportWidth, viewportHeight * 16 / 9));
    const height = Math.floor(width * 9 / 16);

    this.container_ =
      /** @type {!HTMLElement} */(document.createElement('div'));
    this.container_.id = NativeTextLayoutHarness.CONTAINER_ID_;
    this.container_.style.position = 'fixed';
    this.container_.style.top = '0';
    this.container_.style.left = '0';
    this.container_.style.width = width + 'px';
    this.container_.style.height = height + 'px';
    document.body.appendChild(this.container_);

    // Karma looks for these colors.  The classes are two of those that Shaka
    // passes named colors on as.
    this.cueStyle_ =
      /** @type {!HTMLStyleElement} */(document.createElement('style'));
    const cue = '#' + NativeTextLayoutHarness.CONTAINER_ID_ + ' video::cue';
    this.cueStyle_.textContent = [
      cue + ' { color: white; background-color: black; }',
      cue + '(.yellow) { color: yellow; }',
      cue + '(.bg_blue) { background-color: blue; }',
    ].join('\n');
    document.head.appendChild(this.cueStyle_);

    const video = shaka.test.UiUtils.createVideoElement();
    this.video_ = video;
    // On some platforms, such as Chrome on Android, a "cast" button is drawn
    // over the video if this isn't set.
    video.disableRemotePlayback = true;
    video.style.display = 'block';
    video.style.width = '100%';
    video.style.height = '100%';
    video.style.objectFit = 'fill';
    this.container_.appendChild(video);

    this.eventManager_ = new shaka.util.EventManager();
    this.waiter_ = new shaka.test.Waiter(this.eventManager_);

    // Native cues are only shown with video content.
    const canPlay = this.waiter_.timeoutAfter(10)
        .waitForEvent(video, 'canplay');
    video.src = '/base/test/test/assets/green-pixel.mp4';
    await canPlay;

    const textTracks = [{id: 0, active: true}];
    this.player_ = {
      addEventListener: () => {},
      removeEventListener: () => {},
      getMediaElement: () => video,
      getLoadMode: () => shaka.Player.LoadMode.MEDIA_SOURCE,
      getTextTracks: () => textTracks,
      selectTextTrack: () => {},
    };
  }

  beforeEach() {
    // This is only the parts of a Player that the displayer uses.
    const player = /** @type {?} */(this.player_);
    this.textDisplayer_ = new shaka.text.NativeTextDisplayer(player);
    this.textDisplayer_.setTextVisibility(true);
  }

  /** @return {!Promise} */
  async afterEach() {
    await this.textDisplayer_.destroy();
    this.textDisplayer_ = null;
  }

  /** @return {!Promise} */
  async afterAll() {
    // Release the decoder, which removing the video from the document doesn't.
    this.video_.pause();
    this.video_.removeAttribute('src');
    this.video_.load();
    this.video_ = null;

    this.eventManager_.release();
    this.eventManager_ = null;
    this.waiter_ = null;
    this.player_ = null;

    document.head.removeChild(this.cueStyle_);
    this.cueStyle_ = null;
    document.body.removeChild(this.container_);
    this.container_ = null;

    await shaka.test.LayoutTests.exitLandscape();
  }

  /**
   * Parses and displays WebVTT, and measures its text at 1 second.
   *
   * @param {!Array<string>} lines The lines after the WEBVTT header.
   * @return {!Promise<shaka.test.NativeTextLayoutHarness.Text>}
   */
  displayVtt(lines) {
    const text = ['WEBVTT', ''].concat(lines).join('\n') + '\n';
    return this.display_(text, new shaka.text.VttTextParser());
  }

  /**
   * Parses and displays TTML, and measures its text at 1 second.
   *
   * @param {!Array<string>} divLines The contents of the div in the body.
   * @return {!Promise<shaka.test.NativeTextLayoutHarness.Text>}
   */
  displayTtml(divLines) {
    const text = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<tt xml:lang="en" xmlns="http://www.w3.org/ns/ttml">',
      '<body><div>',
      ...divLines,
      '</div></body>',
      '</tt>',
    ].join('\n');
    return this.display_(text, new shaka.text.TtmlTextParser());
  }

  /**
   * @param {string} text
   * @param {shaka.extern.TextParser} parser
   * @return {!Promise<shaka.test.NativeTextLayoutHarness.Text>}
   * @private
   */
  async display_(text, parser) {
    const data =
        shaka.util.BufferUtils.toUint8(shaka.util.StringUtils.toUTF8(text));
    /** @type {shaka.extern.TextParser.TimeContext} */
    const time = {
      periodStart: 0,
      segmentStart: 0,
      segmentEnd: 100,
      vttOffset: 0,
      isMpegTs: false,
    };
    const cues =
        parser.parseMedia(data, time, /* uri= */ null, /* images= */ []);
    this.textDisplayer_.append(cues);

    const horizontal = shaka.text.Cue.writingMode.HORIZONTAL_TOP_TO_BOTTOM;
    const isVertical = cues.some((cue) => cue.writingMode != horizontal);
    return this.measureText_(await this.measureStableScreenshot_(), isVertical);
  }

  /**
   * Shows the cues at 1 second, then takes screenshots until two of them
   * measure the same, since the page can't tell when the cues have been drawn.
   *
   * @return {!Promise<shaka.test.NativeTextLayoutHarness.Measurement>}
   * @private
   */
  async measureStableScreenshot_() {
    const video = /** @type {!HTMLVideoElement} */(this.video_);

    // Firefox and Safari only show native cues consistently if the video plays
    // a little after they are appended.  Start from the beginning, so there is
    // something left to play.
    video.currentTime = 0;
    video.playbackRate = 1;
    await video.play();
    await this.waiter_.timeoutAfter(5).waitForMovement(video);
    video.pause();

    // Then hold still at 1 second, in a playing state.
    video.currentTime = 1;
    video.playbackRate = 0;
    await video.play();

    const deadline = Date.now() + 15 * 1000;
    let previous = '';
    while (Date.now() < deadline) {
      // eslint-disable-next-line no-await-in-loop
      const measurement = await this.measureScreenshot_();
      const snapshot = JSON.stringify(measurement.boxes);
      if (measurement.boxes.length && snapshot == previous) {
        return measurement;
      }
      previous = snapshot;
      // eslint-disable-next-line no-await-in-loop
      await shaka.test.Util.delay(0.2);
    }
    throw new Error('Timed out waiting for native cues to settle: ' + previous);
  }

  /**
   * Asks Karma to take a screenshot of the video, and to find the boxes and
   * the text painted in it.
   *
   * @return {!Promise<shaka.test.NativeTextLayoutHarness.Measurement>}
   * @private
   */
  async measureScreenshot_() {
    const NativeTextLayoutHarness = shaka.test.NativeTextLayoutHarness;

    const rect = this.container_.getBoundingClientRect();
    const params = {
      selector: '#' + NativeTextLayoutHarness.CONTAINER_ID_,
      x: rect.left,
      y: rect.top,
      width: rect.width,
      height: rect.height,
      // For cropping a screenshot of the viewport, if the driver can't take
      // one of an element.  This is the width that has best matched those
      // screenshots.
      viewportWidth: window.innerWidth,
      // Karma only accepts letters, digits, dashes, and underscores.
      name: NativeTextLayoutHarness.currentSpecName_
          .replace(/[^a-zA-Z0-9_-]+/g, '-').substr(0, 150),
    };

    // The id param of this page tells Karma which browser this is.
    let query = location.search;
    goog.asserts.assert(query.includes('id='), 'No ID in URL!');
    for (const key in params) {
      query += '&' + key + '=' + encodeURIComponent(String(params[key]));
    }

    const buffer = await shaka.test.Util.fetch('/screenshot/measure' + query);
    const json = shaka.util.StringUtils.fromUTF8(buffer);
    return /** @type {shaka.test.NativeTextLayoutHarness.Measurement} */(
      JSON.parse(json));
  }

  /**
   * Combines the text of all the boxes in a screenshot.
   *
   * @param {shaka.test.NativeTextLayoutHarness.Measurement} measurement
   * @param {boolean} isVertical
   * @return {shaka.test.NativeTextLayoutHarness.Text}
   * @private
   */
  measureText_(measurement, isVertical) {
    const {width, height} = this.container_.getBoundingClientRect();

    // Lines are told apart by the gaps in the text between them, which go all
    // the way across a box.
    const lines = [];
    for (const box of measurement.boxes) {
      lines.push(...(isVertical ? box.columns : box.rows));
    }
    if (!lines.length) {
      throw new Error('No text found: ' + JSON.stringify(measurement));
    }

    const left = Math.min(...lines.map((line) => line.left)) / width;
    const right = Math.max(...lines.map((line) => line.right)) / width;
    const top = Math.min(...lines.map((line) => line.top)) / height;
    const bottom = Math.max(...lines.map((line) => line.bottom)) / height;

    // Parts of the same line can be in separate boxes, if there is a gap
    // between their backgrounds.  So only count lines that don't overlap.
    const start = (line) => isVertical ? line.left : line.top;
    const end = (line) => isVertical ? line.right : line.bottom;
    lines.sort((a, b) => start(a) - start(b));
    let lineCount = 0;
    let lastEnd = -Infinity;
    for (const line of lines) {
      if (start(line) >= lastEnd) {
        lineCount++;
      }
      lastEnd = Math.max(lastEnd, end(line));
    }

    const {color, backgroundColor} =
        measurement.boxes.find((box) => box.rows.length);

    return {
      color,
      backgroundColor,
      left,
      right,
      top,
      bottom,
      centerX: (left + right) / 2,
      isTall: (bottom - top) * height > (right - left) * width,
      lineCount,
    };
  }
};

/**
 * @typedef {{
 *   left: number,
 *   right: number,
 *   top: number,
 *   bottom: number,
 *   centerX: number,
 *   isTall: boolean,
 *   lineCount: number,
 *   color: ?Array<number>,
 *   backgroundColor: ?Array<number>,
 * }}
 *
 * @property {number} left
 * @property {number} right
 * @property {number} top
 * @property {number} bottom
 *   The bounds of all of the text, as fractions of the size of the video.
 * @property {number} centerX
 *   The horizontal center of the text, as a fraction of the video's width.
 * @property {boolean} isTall
 *   True if the text is taller than it is wide, like a line of vertical text.
 * @property {number} lineCount
 * @property {?Array<number>} color
 * @property {?Array<number>} backgroundColor
 *   The red, green, and blue of the first box with text.  Karma only finds
 *   text that is brighter than its background.
 */
shaka.test.NativeTextLayoutHarness.Text;

/**
 * @typedef {{
 *   left: number,
 *   top: number,
 *   right: number,
 *   bottom: number,
 * }}
 *
 * @property {number} left
 * @property {number} top
 * @property {number} right
 * @property {number} bottom
 *   In CSS pixels, relative to the video.
 */
shaka.test.NativeTextLayoutHarness.Bounds;

/**
 * @typedef {{
 *   rows: !Array<shaka.test.NativeTextLayoutHarness.Bounds>,
 *   columns: !Array<shaka.test.NativeTextLayoutHarness.Bounds>,
 *   color: ?Array<number>,
 *   backgroundColor: ?Array<number>,
 * }}
 *
 * @property {!Array<shaka.test.NativeTextLayoutHarness.Bounds>} rows
 * @property {!Array<shaka.test.NativeTextLayoutHarness.Bounds>} columns
 *   The bounds of the text in each row and in each column of a background that
 *   was painted.  They are separated by gaps in the text that go all the way
 *   across it.
 * @property {?Array<number>} color
 * @property {?Array<number>} backgroundColor
 *   The most common color of the text, and of the background, or null.
 */
shaka.test.NativeTextLayoutHarness.Box;

/**
 * @typedef {{
 *   boxes: !Array<shaka.test.NativeTextLayoutHarness.Box>,
 * }}
 *
 * @property {!Array<shaka.test.NativeTextLayoutHarness.Box>} boxes
 *   The backgrounds that Karma found in a screenshot.  See findTextBoxes() in
 *   karma.conf.js, which returns more than is used here.
 */
shaka.test.NativeTextLayoutHarness.Measurement;

/**
 * The id of the element to take screenshots of, which Karma uses to find it.
 *
 * @private {string}
 * @const
 */
shaka.test.NativeTextLayoutHarness.CONTAINER_ID_ = 'shaka-native-text-layout';

/**
 * The full name of the spec that is running, for naming screenshots.
 *
 * @private {string}
 */
shaka.test.NativeTextLayoutHarness.currentSpecName_ = '';

// Jasmine has no API for the name of the spec that is running, so follow it
// with a reporter.
jasmine.getEnv().addReporter({
  'specStarted': (result) => {
    shaka.test.NativeTextLayoutHarness.currentSpecName_ = result['fullName'];
  },
});
