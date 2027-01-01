/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Sets up UITextDisplayer in a video container for layout tests that measure
 * the DOM, and parses and displays text in it.  The container is 1280x720,
 * like a fullscreen 720p player, with the UI's styles.  There is no video
 * playing in it.
 *
 * Call beforeAll(), beforeEach(), afterEach(), and afterAll() from the
 * corresponding Jasmine functions.
 */
shaka.test.TextLayoutHarness = class {
  constructor() {
    /** @private {HTMLLinkElement} */
    this.cssLink_ = null;

    /** @type {HTMLElement} */
    this.videoContainer = null;

    /** @type {shaka.test.FakeVideo} */
    this.video = null;

    /** @private {Object} */
    this.player_ = null;

    /** @type {shaka.text.UITextDisplayer} */
    this.textDisplayer = null;

    /** @private {FontFace} */
    this.japaneseFont_ = null;
  }

  /** @return {!Promise} */
  async beforeAll() {
    const TextLayoutHarness = shaka.test.TextLayoutHarness;

    this.cssLink_ =
      /** @type {!HTMLLinkElement} */(document.createElement('link'));
    await shaka.test.UiUtils.setupCSS(this.cssLink_);

    // There's no actual video inside this container, but subtitles will be
    // positioned within this space.
    const videoContainer =
      /** @type {!HTMLElement} */(document.createElement('div'));
    // Some of the styles in our CSS, such as the font, are only applied within
    // this class.
    videoContainer.classList.add('shaka-video-container');
    videoContainer.style.position = 'fixed';
    videoContainer.style.top = '0';
    videoContainer.style.left = '0';
    videoContainer.style.width = TextLayoutHarness.WIDTH + 'px';
    videoContainer.style.height = TextLayoutHarness.HEIGHT + 'px';
    videoContainer.style.margin = '0';
    videoContainer.style.padding = '0';
    document.body.appendChild(videoContainer);
    this.videoContainer = videoContainer;

    const video = new shaka.test.FakeVideo();
    this.video = video;
    this.player_ = {
      getMediaElement: () => video,
      getVideoContainer: () => videoContainer,
      getPlaybackRate: () => video.playbackRate,
      addEventListener: () => {},
      removeEventListener: () => {},
    };

    await shaka.test.LayoutTests.waitForFont('Roboto');

    // Not every system has a font with Japanese characters.  This one has some
    // of them, from Noto Sans JP, so they are the same size on every system.
    // To add characters, add them to noto-sans-jp-characters.txt, then run this
    // in the same folder, and download the URL in the output:
    //   curl -G "https://fonts.googleapis.com/css2?family=Noto+Sans+JP" \
    //       --data-urlencode "text@noto-sans-jp-characters.txt" \
    //       -A "Mozilla/5.0 (Windows NT 6.1; Trident/7.0; rv:11.0) like Gecko"
    // The user agent is of IE 11, to get a WOFF file, which Tizen 3 can read.
    this.japaneseFont_ = new FontFace(TextLayoutHarness.JAPANESE_FONT,
        'url(/base/test/test/assets/text-positioning/' +
        'noto-sans-jp-subset.woff)');
    await this.japaneseFont_.load();
    document.fonts.add(this.japaneseFont_);
  }

  /**
   * Creates a new text displayer, with the time at 1 second, when the cues in
   * most tests are showing.
   */
  beforeEach() {
    this.video.currentTime = 1;

    /** @suppress {checkTypes} */
    this.textDisplayer = new shaka.text.UITextDisplayer(this.player_);

    // Disable suspendRenderingWhenHidden so the tests don't depend on the
    // video container actually intersecting the viewport.  On some devices
    // (e.g. Chromecast) the IntersectionObserver reports the test container as
    // not visible and suspends rendering, which would intermittently prevent
    // cues from being rendered at all.
    const config = shaka.util.PlayerConfiguration.createDefault().textDisplayer;
    config.suspendRenderingWhenHidden = false;
    this.textDisplayer.configure(config);
    this.textDisplayer.setTextVisibility(true);
  }

  /** @return {!Promise} */
  async afterEach() {
    await this.textDisplayer.destroy();
    this.textDisplayer = null;
  }

  afterAll() {
    document.fonts.delete(/** @type {!FontFace} */(this.japaneseFont_));
    this.japaneseFont_ = null;
    document.body.removeChild(this.videoContainer);
    this.videoContainer = null;
    document.head.removeChild(this.cssLink_);
    this.cssLink_ = null;
  }

  /**
   * Fetches a test asset, then parses and displays it.
   *
   * @param {string} name The file name in text-positioning, ending in .vtt or
   *   .ttml.
   * @return {!Promise<shaka.test.TextLayoutMeasurement.Layout>}
   */
  async displayAsset(name) {
    const uri = '/base/test/test/assets/text-positioning/' + name;
    let parser;
    if (name.endsWith('.vtt')) {
      parser = new shaka.text.VttTextParser();
    } else if (name.endsWith('.ttml')) {
      parser = new shaka.text.TtmlTextParser();
    } else {
      throw new Error('Unknown text format: ' + name);
    }

    const data = await shaka.test.Util.fetch(uri);
    this.append(shaka.util.BufferUtils.toUint8(data), parser, uri);
    return this.waitForStableLayout();
  }

  /**
   * Parses and displays WebVTT.
   *
   * @param {!Array<string>} lines The lines after the WEBVTT header.
   * @return {!Promise<shaka.test.TextLayoutMeasurement.Layout>}
   */
  displayVtt(lines) {
    this.appendVtt(lines);
    return this.waitForStableLayout();
  }

  /**
   * Parses WebVTT and appends the cues to the displayer, without waiting for
   * them to be laid out.
   *
   * @param {!Array<string>} lines The lines after the WEBVTT header.
   */
  appendVtt(lines) {
    const text = ['WEBVTT', ''].concat(lines).join('\n') + '\n';
    this.appendText(text, new shaka.text.VttTextParser());
  }

  /**
   * Parses and displays TTML.
   *
   * @param {!Array<string>} headLines The contents of the head element.
   * @param {!Array<string>} divLines The contents of the div in the body.
   * @return {!Promise<shaka.test.TextLayoutMeasurement.Layout>}
   */
  displayTtml(headLines, divLines) {
    const text = [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<tt xml:lang="en" xmlns="http://www.w3.org/ns/ttml"',
      '    xmlns:tts="http://www.w3.org/ns/ttml#styling">',
      '<head>',
      ...headLines,
      '</head>',
      '<body><div>',
      ...divLines,
      '</div></body>',
      '</tt>',
    ].join('\n');
    return this.displayText(text, new shaka.text.TtmlTextParser());
  }

  /**
   * Parses and displays text.
   *
   * @param {string} text
   * @param {shaka.extern.TextParser} parser
   * @return {!Promise<shaka.test.TextLayoutMeasurement.Layout>}
   */
  displayText(text, parser) {
    this.appendText(text, parser);
    return this.waitForStableLayout();
  }

  /**
   * Parses text and appends the cues to the displayer, without waiting for
   * them to be laid out.
   *
   * @param {string} text
   * @param {shaka.extern.TextParser} parser
   */
  appendText(text, parser) {
    const data =
        shaka.util.BufferUtils.toUint8(shaka.util.StringUtils.toUTF8(text));
    this.append(data, parser, /* uri= */ null);
  }

  /**
   * Parses data and appends the cues to the displayer.
   *
   * @param {!Uint8Array} data
   * @param {shaka.extern.TextParser} parser
   * @param {?string} uri
   */
  append(data, parser, uri) {
    /** @type {shaka.extern.TextParser.TimeContext} */
    const time = {
      periodStart: 0,
      segmentStart: 0,
      segmentEnd: 100,
      vttOffset: 0,
      isMpegTs: false,
    };
    const cues = parser.parseMedia(data, time, uri, /* images= */ []);
    this.textDisplayer.append(cues);
  }

  /**
   * Waits for the text to be laid out, and for that layout to settle.
   *
   * @return {!Promise<shaka.test.TextLayoutMeasurement.Layout>}
   */
  waitForStableLayout() {
    return shaka.test.TextLayoutMeasurement.waitForStableLayout(
        /** @type {!HTMLElement} */(this.videoContainer));
  }

  /**
   * Returns the rect of a piece of rendered text, failing if there is none.
   *
   * @param {string} text
   * @return {shaka.test.TextLayoutMeasurement.Rect}
   */
  findText(text) {
    const rect = shaka.test.TextLayoutMeasurement.findText(
        /** @type {!HTMLElement} */(this.videoContainer), text);
    if (!rect) {
      throw new Error('Text not rendered: ' + text);
    }
    return rect;
  }

  /**
   * Returns the rect of each character of a piece of rendered text, failing if
   * there is none.
   *
   * @param {string} text
   * @return {!Array<shaka.test.TextLayoutMeasurement.Rect>}
   */
  findCharacters(text) {
    const rects = shaka.test.TextLayoutMeasurement.findCharacters(
        /** @type {!HTMLElement} */(this.videoContainer), text);
    if (!rects.length) {
      throw new Error('Text not rendered: ' + text);
    }
    return rects;
  }

  /**
   * Expects exactly one box, and returns it.
   *
   * @param {shaka.test.TextLayoutMeasurement.Layout} layout
   * @return {shaka.test.TextLayoutMeasurement.Box}
   */
  static onlyBox(layout) {
    expect(layout.boxes.length).withContext('number of boxes').toBe(1);
    return layout.boxes[0];
  }

  /**
   * Returns the rect of the text in a box, failing if there is no text.
   *
   * @param {shaka.test.TextLayoutMeasurement.Box} box
   * @return {shaka.test.TextLayoutMeasurement.Rect}
   */
  static textRectOf(box) {
    if (!box.textRect) {
      throw new Error('No rendered text in box: ' + JSON.stringify(box));
    }
    return box.textRect;
  }
};

/**
 * The name of a font for Japanese text.  It only has the characters in
 * noto-sans-jp-characters.txt: all of the kana, and some common kanji.
 * @const {string}
 */
shaka.test.TextLayoutHarness.JAPANESE_FONT = 'Shaka Test Japanese';

/**
 * The width of the video container, in pixels.
 * @const {number}
 */
shaka.test.TextLayoutHarness.WIDTH = 1280;

/**
 * The height of the video container, in pixels.
 * @const {number}
 */
shaka.test.TextLayoutHarness.HEIGHT = 720;

/**
 * How far a measured edge may be from where it is expected, in pixels, to
 * allow for rounding and font differences between platforms.
 * @const {number}
 */
shaka.test.TextLayoutHarness.TOLERANCE = 5;
