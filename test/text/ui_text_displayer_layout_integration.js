/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// These tests parse real WebVTT and TTML text with Shaka's parsers, display
// the cues with UITextDisplayer, and measure the DOM to check which cues are
// shown, and how their text is broken into lines.  Where cues are placed is
// covered by ui_text_displayer_positioning_integration.js.
//
// See shaka.test.TextLayoutHarness for the video container they use.
describe('UITextDisplayer layout', () => {
  const TextLayoutHarness = shaka.test.TextLayoutHarness;
  const HEIGHT = TextLayoutHarness.HEIGHT;
  const WIDTH = TextLayoutHarness.WIDTH;
  const TOLERANCE = TextLayoutHarness.TOLERANCE;
  const onlyBox = (layout) => TextLayoutHarness.onlyBox(layout);

  const harness = new TextLayoutHarness();

  beforeAll(() => harness.beforeAll());
  beforeEach(() => harness.beforeEach());
  afterEach(() => harness.afterEach());
  afterAll(() => harness.afterAll());

  describe('timing', () => {
    // Regression test for #2497.  This happens when a WebVTT cue crosses a
    // segment boundary, so it appears in both segments.
    it('shows a cue once when it is appended twice', async () => {
      const cue = [
        '00:00:00.000 --> 00:00:05.000',
        'Captain\'s log, stardate 41636.9',
      ];
      harness.appendVtt(cue);
      const layout = await harness.displayVtt(cue);
      const box = onlyBox(layout);

      expect(box.text).toContain('Captain\'s log');
      expect(box.lineCount).withContext('number of lines').toBe(1);
    });

    // Regression test for #3151.  A cue is shown from its start time up to,
    // but not including, its end time.
    it('shows only the cue starting at the current time', async () => {
      harness.video.currentTime = 1;
      const layout = await harness.displayVtt([
        '00:00:00.000 --> 00:00:01.000',
        'This cue is over and gone.',
        '',
        '00:00:01.000 --> 00:00:02.000',
        'This cue is just starting.',
      ]);
      const box = onlyBox(layout);

      expect(box.text).toContain('just starting');
      expect(box.text).not.toContain('over and gone');
    });
  });

  describe('line breaks', () => {
    it('breaks a line at a newline in WebVTT', async () => {
      const layout = await harness.displayVtt([
        '00:00:00.000 --> 00:00:05.000',
        'Captain\'s log,',
        'stardate 41636.9',
      ]);
      const box = onlyBox(layout);

      expect(box.lineCount).withContext('number of lines').toBe(2);
    });

    // A <br> in TTML is a line break cue nested in the paragraph, rather than
    // a newline in its text.
    it('breaks a line at a <br> in TTML', async () => {
      const layout = await harness.displayTtml([], [
        '<p begin="00:00:00.000" end="00:00:05.000">',
        'Captain\'s log,<br/>stardate 41636.9</p>',
      ]);
      const box = onlyBox(layout);

      expect(box.lineCount).withContext('number of lines').toBe(2);
      expect(harness.findText('Captain').top)
          .withContext('first line above the second')
          .toBeLessThan(harness.findText('stardate').top);
    });

    // Regression test for #2524, in which nested cues were laid out on lines
    // of their own.  Markup in WebVTT is parsed into nested cues.
    it('keeps nested cues on one line', async () => {
      const layout = await harness.displayVtt([
        '00:00:00.000 --> 00:00:05.000',
        '<b>Captain\'s log,</b> <i>stardate 41636.9</i>',
      ]);
      const box = onlyBox(layout);

      expect(box.text).toContain('stardate');
      expect(box.lineCount).withContext('number of lines').toBe(1);
    });

    // Cues without a line setting are stacked at the bottom, in the order
    // they start.
    it('stacks two cues showing at the same time', async () => {
      const layout = await harness.displayVtt([
        '00:00:00.000 --> 00:00:05.000',
        'Captain\'s log,',
        '',
        '00:00:00.000 --> 00:00:05.000',
        'stardate 41636.9',
      ]);
      expect(layout.boxes.length).withContext('number of boxes').toBe(2);
      const [first, second] = layout.boxes;

      expect(first.text).toContain('Captain');
      expect(second.text).toContain('stardate');
      expect(first.rect.bottom).withContext('first cue above the second')
          .toBeNear(second.rect.top, TOLERANCE);
      expect(second.rect.bottom).withContext('second cue at the bottom')
          .toBeNear(HEIGHT, TOLERANCE);
      for (const box of layout.boxes) {
        const text = TextLayoutHarness.textRectOf(box);
        expect(text.left + (text.width / 2))
            .withContext('horizontal center of ' + box.text)
            .toBeNear(WIDTH / 2, TOLERANCE);
      }
    });
  });
});
