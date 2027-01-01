/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// These tests parse real WebVTT and TTML text with Shaka's parsers, display it
// with NativeTextDisplayer, and measure screenshots of it.
//
// They check that Shaka passes the settings of a cue on to the browser, not
// that the browser follows the WebVTT spec.  Browsers choose their own font
// and margins, and differ from the spec and from each other, so the text is
// only expected in the correct part of the video.  The same settings are
// measured precisely in the UI, where Shaka does the layout.
//
// These are not tested, because the result isn't up to Shaka:
//  - Regions, in WebVTT or in TTML.  NativeTextDisplayer doesn't pass them to
//    the browser, since VTTCue only supports them in some browsers.
//  - align:start and align:end without a position.  By the spec, their computed
//    position is 50, so the text starts or ends in the middle of the video.
//    See https://www.w3.org/TR/webvtt1/#webvtt-cue-position
//    Firefox and Safari do that, but Chromium puts the text at the edge.
//  - Line alignment, such as line:70%,end.  Chromium doesn't support it.
//    See https://bugs.chromium.org/p/chromium/issues/detail?id=633690
//  - The edges of cue boxes that are larger than their text.  Only the
//    background of the text is painted.
filterDescribe('Native text layout', shaka.test.LayoutTests.supported, () => {
  const harness = new shaka.test.NativeTextLayoutHarness();

  beforeAll(() => harness.beforeAll());
  beforeEach(() => harness.beforeEach());
  afterEach(() => harness.afterEach());
  afterAll(() => harness.afterAll());

  describe('line', () => {
    it('is at the bottom center by default', async () => {
      const text = await showCue('', ['Text']);
      expectBetween(text.centerX, 0.45, 0.55, 'horizontal center');
      expectBetween(text.bottom, 0.85, 1, 'bottom');
    });

    it('is at the top for line:0', async () => {
      const text = await showCue('line:0', ['Text']);
      expectBetween(text.centerX, 0.45, 0.55, 'horizontal center');
      expectBetween(text.top, 0, 0.1, 'top');
    });

    it('counts down from the top', async () => {
      const text = await showCue('line:3', ['Text']);
      expectBetween(text.top, 0.1, 0.35, 'top');
    });

    it('counts up from the bottom', async () => {
      const text = await showCue('line:-4', ['Text']);
      expectBetween(text.bottom, 0.65, 0.9, 'bottom');
    });

    it('is a percentage of the height', async () => {
      const text = await showCue('line:50%', ['Text']);
      expectBetween(text.top, 0.48, 0.6, 'top');
    });
  });

  describe('position', () => {
    it('is the left edge of start-aligned text', async () => {
      const text = await showCue('position:25% align:start', ['Text']);
      expectBetween(text.left, 0.23, 0.3, 'left');
    });

    it('is the center of center-aligned text', async () => {
      const text = await showCue('position:25% size:40%', ['Text']);
      expectBetween(text.centerX, 0.2, 0.3, 'horizontal center');
    });

    it('is the right edge of end-aligned text', async () => {
      const text = await showCue('position:75% align:end', ['Text']);
      expectBetween(text.right, 0.7, 0.77, 'right');
    });

    it('reaches the top left corner', async () => {
      const text = await showCue('line:0 position:0% align:start', ['Text']);
      expectBetween(text.left, 0, 0.05, 'left');
      expectBetween(text.top, 0, 0.1, 'top');
    });

    it('reaches the bottom right corner', async () => {
      const text = await showCue('position:100% align:end', ['Text']);
      expectBetween(text.right, 0.95, 1, 'right');
      expectBetween(text.bottom, 0.85, 1, 'bottom');
    });
  });

  describe('size', () => {
    it('wraps text', async () => {
      const text = await showCue('size:30%', [
        'This text is too long for one line',
      ]);
      expect(text.lineCount).withContext('number of lines').toBeGreaterThan(1);
      expectBetween(text.right - text.left, 0.1, 0.32, 'width');
      expectBetween(text.centerX, 0.45, 0.55, 'horizontal center');
    });
  });

  // The lines of vertical:rl are offset from the right edge, and stack to the
  // left.  Those of vertical:lr are offset from the left edge, and stack to the
  // right.  A cue with no line is on the last one.
  // See https://www.w3.org/TR/webvtt1/#webvtt-cue-writing-direction
  describe('vertical', () => {
    it('puts line 0 on the right for vertical:rl', async () => {
      const text = await showCue('vertical:rl line:0', ['Vertical text']);
      expectVertical(text);
      expectBetween(text.right, 0.9, 1, 'right');
    });

    it('puts the last line on the left for vertical:rl', async () => {
      const text = await showCue('vertical:rl', ['Vertical text']);
      expectVertical(text);
      expectBetween(text.left, 0, 0.1, 'left');
    });

    it('puts line 0 on the left for vertical:lr', async () => {
      const text = await showCue('vertical:lr line:0', ['Vertical text']);
      expectVertical(text);
      expectBetween(text.left, 0, 0.1, 'left');
    });

    it('puts the last line on the right for vertical:lr', async () => {
      const text = await showCue('vertical:lr', ['Vertical text']);
      expectVertical(text);
      expectBetween(text.right, 0.9, 1, 'right');
    });
  });

  describe('lines of text', () => {
    it('break at a newline', async () => {
      const text = await showCue('', ['Line one', 'Line two']);
      expect(text.lineCount).withContext('number of lines').toBe(2);
    });

    it('do not break at styled text', async () => {
      const text = await showCue('', ['One <b>two</b> <i>three</i>']);
      expect(text.lineCount).withContext('number of lines').toBe(1);
    });

    it('stack when two cues show at the same time', async () => {
      const text = await harness.displayVtt([
        '00:00:00.000 --> 00:00:05.000',
        'First',
        '',
        '00:00:00.000 --> 00:00:05.000',
        'Second',
      ]);
      expect(text.lineCount).withContext('number of lines').toBe(2);
      expectBetween(text.centerX, 0.45, 0.55, 'horizontal center');
      expectBetween(text.bottom, 0.85, 1, 'bottom');
    });
  });

  // Shaka passes named colors on as the default classes of WebVTT.  The harness
  // has styles for these two, as an application could.
  // See https://www.w3.org/TR/webvtt1/#default-text-color
  it('has the color and the background of the cue', async () => {
    if (deviceDetected.getBrowserEngine() !==
        shaka.device.IDevice.BrowserEngine.CHROMIUM) {
      pending('Firefox and Safari do not apply the styles of these classes.');
    }
    const text = await showCue('', ['<c.yellow.bg_blue>Text</c>']);
    const [red, green, blue] = text.color || [];
    expectBetween(red, 180, 255, 'red of the text');
    expectBetween(green, 180, 255, 'green of the text');
    expectBetween(blue, 0, 100, 'blue of the text');
    const [backgroundRed, backgroundGreen, backgroundBlue] =
        text.backgroundColor || [];
    expectBetween(backgroundRed, 0, 80, 'red of the background');
    expectBetween(backgroundGreen, 0, 80, 'green of the background');
    expectBetween(backgroundBlue, 150, 255, 'blue of the background');
  });

  describe('TTML', () => {
    it('is at the bottom center without a region', async () => {
      const text = await showTtml('Text');
      expectBetween(text.centerX, 0.45, 0.55, 'horizontal center');
      expectBetween(text.bottom, 0.85, 1, 'bottom');
    });

    it('breaks lines at <br>', async () => {
      const text = await showTtml('Line one<br/>Line two');
      expect(text.lineCount).withContext('number of lines').toBe(2);
    });
  });

  /**
   * Displays one WebVTT cue, and measures its text.
   *
   * @param {string} settings
   * @param {!Array<string>} lines
   * @return {!Promise<shaka.test.NativeTextLayoutHarness.Text>}
   */
  function showCue(settings, lines) {
    return harness.displayVtt([
      '00:00:00.000 --> 00:00:05.000 ' + settings,
      ...lines,
    ]);
  }

  /**
   * Displays one TTML paragraph, and measures its text.
   *
   * @param {string} content
   * @return {!Promise<shaka.test.NativeTextLayoutHarness.Text>}
   */
  function showTtml(content) {
    return harness.displayTtml([
      '<p begin="00:00:00.000" end="00:00:05.000">' + content + '</p>',
    ]);
  }

  /**
   * @param {number} value
   * @param {number} min
   * @param {number} max
   * @param {string} what
   */
  function expectBetween(value, min, max, what) {
    expect(value).withContext(what).not.toBeLessThan(min);
    expect(value).withContext(what).not.toBeGreaterThan(max);
  }

  /** @param {shaka.test.NativeTextLayoutHarness.Text} text */
  function expectVertical(text) {
    expect(text.isTall).withContext('taller than it is wide').toBe(true);
  }
});
