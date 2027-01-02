/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// cspell:words bien

// These tests parse real WebVTT and TTML text with Shaka's parsers, display
// the cues with UITextDisplayer, and measure where the text was laid out in
// the DOM.  Unlike screenshot tests, they work on any browser, and a failure
// says which edge of which box is in the wrong place.
//
// See shaka.test.TextLayoutHarness for the video container they use.
describe('UITextDisplayer positioning', () => {
  const TextLayoutHarness = shaka.test.TextLayoutHarness;
  const WIDTH = TextLayoutHarness.WIDTH;
  const HEIGHT = TextLayoutHarness.HEIGHT;
  const TOLERANCE = TextLayoutHarness.TOLERANCE;
  const onlyBox = (layout) => TextLayoutHarness.onlyBox(layout);
  const textRectOf = (box) => TextLayoutHarness.textRectOf(box);

  const harness = new TextLayoutHarness();

  beforeAll(() => harness.beforeAll());
  beforeEach(() => harness.beforeEach());
  afterEach(() => harness.afterEach());
  afterAll(() => harness.afterAll());

  describe('WebVTT', () => {
    describe('line number positioning', () => {
      it('places cues at the bottom center by default', async () => {
        const layout = await displayAsset('webvtt-1-1-default-placement.vtt');
        const box = onlyBox(layout);

        expect(box.text).toContain('Default placement');

        // For default placement (line -1), the bottom of the cue box should be
        // exactly at the bottom of the video.
        expectBottomAligned(box);
        expectCenteredX(box.rect, 'cue box');
      });

      it('places line 0 at the top', async () => {
        const layout = await displayAsset('webvtt-1-2-top-alignment.vtt');
        const box = onlyBox(layout);

        expect(box.text).toContain('Top of screen');
        expectTopAligned(box);

        // The cue sets only `line:0`, so alignment stays at its default of
        // center and size at its default of 100%.  That makes the cue box span
        // the whole width, so asserting on the box tells us nothing; it is the
        // text inside that should be centered.
        expectCenteredX(textRectOf(box), 'text');
      });

      it('counts negative lines up from the bottom', async () => {
        const layout =
            await displayAsset('webvtt-1-3-negative-line-offset.vtt');
        const box = onlyBox(layout);

        expect(box.text).toContain('Three lines up');

        // WebVTT counts a negative line back from the bottom of the video in
        // steps, where a step is the height of the first line box.  So the top
        // of the cue box lands at `full dimension - (3 * step)`.
        //
        // Assert on the top rather than the bottom.  The bottom additionally
        // depends on how many lines the cue wrapped onto, and this cue is long
        // enough to wrap at some viewport widths.
        expect(box.lineHeight).withContext('line height').toBeGreaterThan(0);
        expect(box.rect.top).withContext('top of cue box')
            .toBeNear(HEIGHT - (3 * box.lineHeight), TOLERANCE);
      });
    });

    describe('percentage positioning', () => {
      it('anchors the top of the box to line:50%', async () => {
        const layout = await displayAsset('webvtt-2-1-dead-center.vtt');
        const box = onlyBox(layout);

        expect(box.text).toContain('Dead center');

        // The cue sets `line:50%` without a line alignment, and WebVTT defaults
        // that to `start`, which anchors the top edge of the cue box to the
        // line.  So 50% puts the top of the box halfway down, not the middle of
        // the box.
        //
        // The file is named "dead center" because it was written expecting the
        // box to be centered.  It is horizontally centered, and its top edge is
        // at the vertical midpoint.
        expect(box.rect.top)
            .withContext('line:50% anchors the top of the cue box')
            .toBeNear(HEIGHT / 2, TOLERANCE);
        expectCenteredX(box.rect, 'cue box');
      });

      it('centers the box on line:50%,center', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 line:50%,center',
          'This is a test',
          'with two lines',
        ]);
        const box = onlyBox(layout);

        // Two lines, so that the middle of the box is well below its top.
        expect(box.rect.height).withContext('height of cue box')
            .toBeGreaterThan(box.lineHeight * 1.5);
        expect(box.rect.top + (box.rect.height / 2))
            .withContext('line:50%,center anchors the middle of the cue box')
            .toBeNear(HEIGHT / 2, TOLERANCE);
        expectCenteredX(box.rect, 'cue box');
      });

      it('places line:0% position:0% in the top-left corner', async () => {
        const layout = await displayAsset('webvtt-2-2-top-left-corner.vtt');
        const box = onlyBox(layout);

        expect(box.text).toContain('Top-left corner');
        expectTopAligned(box);
        expectLeftAligned(box);
      });

      it('places a half-width box in the bottom-right corner', async () => {
        const layout =
            await displayAsset('webvtt-2-3-bottom-right-corner.vtt');
        const box = onlyBox(layout);

        expect(box.text).toContain('Bottom-right box');

        // `line:100%,end` puts the bottom edge of the cue box on the bottom
        // edge of the video.  Without the `,end`, the line alignment would
        // default to `start`, putting the top of the box at 100%, and the cue
        // would only end up on screen at all because the spec then moves it
        // back inside the video.  That is not what this test is about.
        expectBottomAligned(box);

        // `position:100%,line-right` puts the right edge of the box at the
        // right edge of the video, and `size:50%` makes the box half as wide as
        // the video.  So the box spans from 50% to 100%.  A full-width box
        // would end at the right edge no matter how it was anchored, which is
        // why the size is set here.
        expectRightAligned(box);
        expect(box.rect.left)
            .withContext('size:50% anchored at line-right starts at 50%')
            .toBeNear(WIDTH * 0.5, TOLERANCE);

        // `align:end` puts the text against the right edge of the box.
        expect(textRectOf(box).right).withContext('right edge of text')
            .toBeNear(WIDTH, TOLERANCE);
      });

      it('aligns text to the right with align:end', async () => {
        const layout = await displayAsset('webvtt-2-4-bottom-right-text.vtt');
        const box = onlyBox(layout);

        expect(box.text).toContain('Bottom-right text');

        // `line:100%,end` puts the bottom edge of the cue box on the bottom
        // edge of the video.
        expectBottomAligned(box);

        // Unlike the corner test above, this cue does not set a position
        // alignment, so it is computed from the text alignment: `end` for
        // left-to-right text gives `line-right`.  The size defaults to 100%, so
        // the box spans the whole width, and only the text inside it shows the
        // alignment.  We do not assert on the left edge of the box: a player
        // may shrink the box to fit the text without any visible difference,
        // because the background is drawn behind the text rather than the box.
        expect(textRectOf(box).right).withContext('right edge of text')
            .toBeNear(WIDTH, TOLERANCE);
      });
    });

    describe('position, size, and alignment', () => {
      // size:50% position:25% align:start
      it('anchors the left edge of the box with align:start', async () => {
        const layout = await displayAsset('webvtt-3-1-start-anchor.vtt');
        const box = onlyBox(layout);

        expect(box.rect.left).withContext('left edge of cue box')
            .toBeNear(WIDTH * 0.25, TOLERANCE);
        expect(box.rect.right).withContext('right edge of cue box')
            .toBeNear(WIDTH * 0.75, TOLERANCE);
      });

      // size:50% position:25% align:center
      it('anchors the center of the box with align:center', async () => {
        const layout = await displayAsset('webvtt-3-2-center-anchor.vtt');
        const box = onlyBox(layout);

        // The middle of the cue box aligns with the 25% mark, so the box spans
        // from 0% to 50%.
        expectLeftAligned(box);
        expect(box.rect.right).withContext('right edge of cue box')
            .toBeNear(WIDTH * 0.5, TOLERANCE);
        expect(box.rect.left + (box.rect.width / 2))
            .withContext('center of cue box')
            .toBeNear(WIDTH * 0.25, TOLERANCE);
      });
    });

    // The WebVTT spec defines the lines of vertical text by the edge they are
    // offset from:
    //  - vertical:rl is "vertical growing left (a line extends vertically and
    //    is offset horizontally from the video viewport's right edge, with
    //    consecutive lines displayed to the left of each other)"
    //  - vertical:lr is "vertical growing right (a line extends vertically and
    //    is offset horizontally from the video viewport's left edge, with
    //    consecutive lines displayed to the right of each other)"
    // See https://www.w3.org/TR/webvtt1/#webvtt-cue-writing-direction
    //
    // The cue box is only as wide as its lines: "If the WebVTT cue writing
    // direction is horizontal, then let width be size vw and height be auto.
    // Otherwise, let width be auto and height be size vh."
    // See https://www.w3.org/TR/webvtt1/#apply-webvtt-cue-settings
    //
    // These check the text as well as the box, since a box that is too wide can
    // touch the correct edge with its text at the opposite one.
    describe('vertical text', () => {
      // vertical:rl, with an implicit line:-1
      it('anchors vertical:rl cues to the left by default', async () => {
        const layout =
            await displayAsset('webvtt-4-1-vertical-rl-default.vtt');
        const box = onlyBox(layout);

        // Text flows top-to-bottom, and lines stack right-to-left, so the last
        // line (line:-1) is against the left edge of the video.
        expectLeftAligned(box);
        expectTextAtLeft(box);
        expectTopAligned(box);
      });

      // vertical:rl line:0 position:10% align:start
      it('anchors vertical:rl line 0 to the right', async () => {
        const layout =
            await displayAsset('webvtt-4-2-vertical-rl-explicit.vtt');
        const box = onlyBox(layout);

        // For right-to-left lines, line 0 is against the right edge.
        expectRightAligned(box);
        expectTextAtRight(box);

        // For vertical text, position is measured down from the top.
        expect(box.rect.top)
            .withContext('vertical:rl position:10% is 10% down from the top')
            .toBeNear(HEIGHT * 0.1, TOLERANCE);
      });

      // vertical:lr, with an implicit line:-1
      it('anchors vertical:lr cues to the right by default', async () => {
        const layout =
            await displayAsset('webvtt-4-3-vertical-lr-default.vtt');
        const box = onlyBox(layout);

        // Lines stack left-to-right, so the last line (line:-1) is against the
        // right edge of the video.
        expectRightAligned(box);
        expectTextAtRight(box);
        expectTopAligned(box);
      });

      // vertical:lr line:0 position:10% align:start
      it('anchors vertical:lr line 0 to the left', async () => {
        const layout =
            await displayAsset('webvtt-4-4-vertical-lr-explicit.vtt');
        const box = onlyBox(layout);

        // For left-to-right lines, line 0 is against the left edge.
        expectLeftAligned(box);
        expectTextAtLeft(box);

        // For vertical text, position is measured down from the top.
        expect(box.rect.top)
            .withContext('vertical:lr position:10% is 10% down from the top')
            .toBeNear(HEIGHT * 0.1, TOLERANCE);
      });

      it('keeps end-aligned vertical cues on their line', async () => {
        const layout = await harness.displayVtt([
          '00:00:00.000 --> 00:00:05.000 vertical:rl line:0 align:end',
          'Vertical',
        ]);
        const box = onlyBox(layout);

        expectRightAligned(box);
        expectTextAtRight(box);

        // With no position, the computed position is 50, and align:end puts the
        // end of the text there.
        // See https://www.w3.org/TR/webvtt1/#webvtt-cue-position
        expect(textRectOf(box).bottom).withContext('end of the text')
            .toBeNear(HEIGHT * 0.5, TOLERANCE);
      });
    });

    // See https://www.w3.org/TR/css-writing-modes-4/#text-combine-upright
    it('combines characters of vertical text into one', async () => {
      await displayVtt([
        'STYLE',
        '::cue(.combined) {',
        '  text-combine-upright: all;',
        '}',
        '',
        '00:00:00.000 --> 00:00:05.000 vertical:rl',
        'Before<c.combined>1234</c>After',
      ]);
      // The UI's font size is 20px.
      expect(findText('After').top - findText('Before').bottom)
          .withContext('length of the combined characters')
          .toBeNear(20, TOLERANCE);
    });

    describe('size clamping', () => {
      // size:50% position:10% align:end
      it('clamps the size of an end-aligned cue', async () => {
        const layout =
            await displayAsset('webvtt-3-3-end-anchor-conflict.vtt');
        const box = onlyBox(layout);

        // align:end gives a position alignment of line-right, which limits the
        // size to the position, 10%.  So the box spans from 0% to 10%.
        expect(box.rect.right).withContext('right edge of cue box')
            .toBeNear(WIDTH * 0.1, TOLERANCE);
        expectLeftAligned(box);
        expect(box.rect.width).withContext('size clamped from 50% to 10%')
            .toBeNear(WIDTH * 0.1, TOLERANCE);
      });

      // position:90% size:50% align:center
      it('clamps the size of a centered cue near the edge', async () => {
        const layout = await displayAsset('webvtt-5-1-offscreen-push.vtt');
        const box = onlyBox(layout);

        // A box 50% wide can't be centered at 90%, so the size is limited to
        // twice the distance to the nearer edge, 20%.  The box spans from 80%
        // to 100%.
        expectRightAligned(box);
        expect(box.rect.left)
            .withContext('left edge keeps the box centered at 90%')
            .toBeNear(WIDTH * 0.8, TOLERANCE);
        expect(box.rect.width).withContext('size clamped from 50% to 20%')
            .toBeNear(WIDTH * 0.2, TOLERANCE);
      });

      // position:90% size:15% align:center
      it('does not clamp a centered cue that fits', async () => {
        const layout =
            await displayAsset('webvtt-5-2-offscreen-push-no-clamp.vtt');
        const box = onlyBox(layout);

        // A box 15% wide fits when centered at 90%, so it spans from 82.5% to
        // 97.5%.
        expect(box.rect.right).withContext('right edge of cue box')
            .toBeNear(WIDTH * 0.975, TOLERANCE);
        expect(box.rect.left).withContext('left edge of cue box')
            .toBeNear(WIDTH * 0.825, TOLERANCE);
        expect(box.rect.width).withContext('size stays at 15%')
            .toBeNear(WIDTH * 0.15, TOLERANCE);
      });
    });
    // These came from Shaka's screenshot tests, which came in turn from the
    // WebVTT rendering tests in WPT:
    // https://github.com/web-platform-tests/wpt/tree/master/webvtt/rendering/cues-with-video/processing-model
    // The expectations follow the steps for applying cue settings in
    // https://www.w3.org/TR/webvtt1/#apply-webvtt-cue-settings
    describe('text alignment without a position', () => {
      // Long enough to wrap in half the width of the video.
      const LONG_TEXT = 'This is a test subtitle that most likely will span ' +
          'over several rows since it is a pretty long cue with a lot of text.';

      // With no position, start and end alignment still give a computed
      // position of 50%.  The spec says: "When the text alignment is start or
      // end, the auto position is 50%."  Start alignment gives a position
      // alignment of line-left, which limits the size to the 50% to the right
      // of the position.  So the box spans from 50% to 100%, and the text
      // starts in the middle.  See align_start-ref.html in WPT.
      //
      // As elsewhere, these measure the text rather than the box, as the box
      // itself is not visible.
      it('starts align:start text in the middle', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 align:start',
          'This is a test',
        ]);
        const box = onlyBox(layout);

        expect(textRectOf(box).left).withContext('left edge of text')
            .toBeNear(WIDTH * 0.5, TOLERANCE);
      });

      it('wraps long align:start text in the right half', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 align:start',
          LONG_TEXT,
        ]);
        const box = onlyBox(layout);
        const text = textRectOf(box);

        expectWrapped(box);
        expect(text.left).withContext('left edge of text')
            .toBeNear(WIDTH * 0.5, TOLERANCE);
        expect(text.right).withContext('right edge of text')
            .not.toBeGreaterThan(WIDTH + TOLERANCE);
      });

      // End alignment gives a position alignment of line-right, which limits
      // the size to the 50% to the left of the position.  So the box spans
      // from 0% to 50%, and the text ends in the middle.  See
      // align_end-ref.html in WPT.
      it('ends align:end text in the middle', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 align:end',
          'This is a test',
        ]);
        const box = onlyBox(layout);

        expect(textRectOf(box).right).withContext('right edge of text')
            .toBeNear(WIDTH * 0.5, TOLERANCE);
      });

      it('wraps long align:end text in the left half', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 align:end',
          LONG_TEXT,
        ]);
        const box = onlyBox(layout);
        const text = textRectOf(box);

        expectWrapped(box);
        expect(text.right).withContext('right edge of text')
            .toBeNear(WIDTH * 0.5, TOLERANCE);
        expect(text.left).withContext('left edge of text')
            .not.toBeLessThan(-TOLERANCE);
      });

      // Center alignment gives a position of 50%, a position alignment of
      // center, and a size of 100%, so each line is centered in the video.
      // The text is twice as long as above, so it wraps at the full width.
      it('centers each line of long align:center text', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 align:center',
          LONG_TEXT + ' ' + LONG_TEXT,
        ]);
        const box = onlyBox(layout);

        expectBottomAligned(box);
        expectWrapped(box);
        expectCenteredX(textRectOf(box), 'text');
      });
    });

    describe('position without a size', () => {
      // The size defaults to 100%, which is limited to twice the distance to
      // the nearer edge for a centered box.  At 90%, that is 20%, so the box
      // spans from 80% to 100%, and the text is centered at 90%.  See
      // align_center_position_gt_50-ref.html in WPT.
      it('centers a cue near the right on its position', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 align:center position:90%',
          'This is a test',
        ]);
        const box = onlyBox(layout);

        expect(centerOf(textRectOf(box))).withContext('center of text')
            .toBeNear(WIDTH * 0.9, TOLERANCE);
      });

      // At 10%, the size is also limited to 20%, so the box spans from 0% to
      // 20%, and the text is centered at 10%.  See
      // align_center_position_lt_50-ref.html in WPT.
      it('centers a cue near the left on its position', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 align:center position:10%',
          'This is a test',
        ]);
        const box = onlyBox(layout);

        expect(centerOf(textRectOf(box))).withContext('center of text')
            .toBeNear(WIDTH * 0.1, TOLERANCE);
      });
    });

    describe('position and size', () => {
      // A size of 10% fits when centered at 10%, so the box spans from 5% to
      // 15%.
      it('centers a narrow cue on its position', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 align:center position:10% size:10%',
          'This is a test',
        ]);
        const box = onlyBox(layout);

        expect(box.rect.left).withContext('left edge of cue box')
            .toBeNear(WIDTH * 0.05, TOLERANCE);
        expect(box.rect.right).withContext('right edge of cue box')
            .toBeNear(WIDTH * 0.15, TOLERANCE);
        expect(centerOf(textRectOf(box))).withContext('center of text')
            .toBeNear(WIDTH * 0.1, TOLERANCE);
      });

      // With no position, a centered box of 50% spans from 25% to 75%.  See
      // size_50-ref.html in WPT.
      it('centers a cue with a size and no position', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 size:50%',
          'This is a test subtitle that should wrap no matter what',
        ]);
        const box = onlyBox(layout);

        expectBottomAligned(box);
        expect(box.rect.left).withContext('left edge of cue box')
            .toBeNear(WIDTH * 0.25, TOLERANCE);
        expect(box.rect.right).withContext('right edge of cue box')
            .toBeNear(WIDTH * 0.75, TOLERANCE);
        expectCenteredX(textRectOf(box), 'text');
      });

      // Regression test for http://b/259121343: the top of the box at 85%,
      // and a box of 63% centered at 50%, from 18.5% to 81.5%.
      it('places a restricted size cue by line and position', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 line:85% position:50% size:63%',
          'This is a test',
        ]);
        const box = onlyBox(layout);

        expect(box.rect.top).withContext('top edge of cue box')
            .toBeNear(HEIGHT * 0.85, TOLERANCE);
        expect(box.rect.left).withContext('left edge of cue box')
            .toBeNear(WIDTH * 0.185, TOLERANCE);
        expect(box.rect.right).withContext('right edge of cue box')
            .toBeNear(WIDTH * 0.815, TOLERANCE);
      });

      // position:50%,line-left puts the left edge of the box in the middle,
      // and line:50%,start puts its top in the middle.  So the top-left corner
      // of the box, and the text, start in the center.  We do not assert on
      // the right edge of the box, which is not visible: the background is
      // drawn behind the text rather than the box.
      it('anchors the corner of a cue by line and position', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 ' +
              'align:start position:50%,line-left line:50%,start',
          'This is a test',
        ]);
        const box = onlyBox(layout);

        expect(box.rect.top).withContext('top edge of cue box')
            .toBeNear(HEIGHT * 0.5, TOLERANCE);
        expect(box.rect.left).withContext('left edge of cue box')
            .toBeNear(WIDTH * 0.5, TOLERANCE);
        expect(textRectOf(box).left).withContext('left edge of text')
            .toBeNear(WIDTH * 0.5, TOLERANCE);
      });
    });

    describe('more line positions', () => {
      it('counts line 1 down from the top', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 line:1',
          'This is a test',
        ]);
        const box = onlyBox(layout);

        expect(box.lineHeight).withContext('line height').toBeGreaterThan(0);
        expect(box.rect.top).withContext('top of cue box')
            .toBeNear(box.lineHeight, TOLERANCE);
      });

      it('counts line -2 up from the bottom', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 line:-2',
          'This is a test',
        ]);
        const box = onlyBox(layout);

        // Line -1 is the last line, so line -2 is the one above it.
        expect(box.lineHeight).withContext('line height').toBeGreaterThan(0);
        expect(box.rect.top).withContext('top of cue box')
            .toBeNear(HEIGHT - (2 * box.lineHeight), TOLERANCE);
        expect(box.rect.bottom).withContext('bottom of cue box')
            .toBeNear(HEIGHT - box.lineHeight, TOLERANCE);
      });

      // Regression test for #3600.
      it('places the top of the box at line:10%', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 line:10%',
          'Text',
        ]);
        const box = onlyBox(layout);

        expect(box.rect.top).withContext('top of cue box')
            .toBeNear(HEIGHT * 0.1, TOLERANCE);
      });

      // Regression test for #4567, in which end line alignment was inverted.
      it('places the bottom of the box at line:70%,end', async () => {
        const layout = await displayVtt([
          '00:00:00.000 --> 00:00:05.000 line:70%,end',
          'Captain\'s log, stardate 41636.9',
        ]);
        const box = onlyBox(layout);

        expect(box.rect.bottom).withContext('bottom of cue box')
            .toBeNear(HEIGHT * 0.7, TOLERANCE);
      });
    });

    // A region is width vw wide, and its anchor point, given as a percentage
    // of the region, is placed at its viewport anchor, given as a percentage
    // of the video.  See the steps for obtaining CSS boxes in
    // https://www.w3.org/TR/webvtt1/#processing-model
    //
    // The spec makes a region lines * 6vh tall, which fits that many lines of
    // its default text, 5vh in size.  Shaka draws text at other sizes, which
    // the user can scale, so it makes a region as tall as that many lines of
    // the text it actually draws, and that much text always fits.  These
    // tests expect that rather than 6vh.
    describe('regions', () => {
      /**
       * @param {shaka.test.TextLayoutMeasurement.Box} box
       * @return {number} The height of a line of the text in a region.
       */
      function regionLine(box) {
        expect(box.lineHeight).withContext('line height').toBeGreaterThan(0);
        return box.lineHeight;
      }

      // The defaults are a width of 100%, 3 lines, and both anchors at 0%,100%,
      // which puts the region at the bottom left.
      it('places a region without anchors at the bottom', async () => {
        const layout = await displayVtt([
          'REGION',
          'id:1',
          '',
          '00:00:00.000 --> 00:00:05.000 region:1',
          'This is a test subtitle',
        ]);
        const box = onlyBox(layout);
        const line = regionLine(box);

        expectRegion(box, 0, HEIGHT - (3 * line), WIDTH, 3 * line);
      });

      it('places a region anchored at the top center', async () => {
        const layout = await displayVtt([
          'REGION',
          'id:1',
          'regionanchor:50%,0%',
          'viewportanchor:50%,0%',
          'width:100%',
          '',
          '00:00:00.000 --> 00:00:05.000 region:1',
          'This is a test subtitle',
        ]);
        const box = onlyBox(layout);

        expectRegion(box, 0, 0, WIDTH, 3 * regionLine(box));
      });

      it('places a region anchored at the top left', async () => {
        const layout = await displayVtt([
          'REGION',
          'id:1',
          'regionanchor:0%,0%',
          'viewportanchor:0%,0%',
          'width:100%',
          '',
          '00:00:00.000 --> 00:00:05.000 region:1',
          'This is a test subtitle',
        ]);
        const box = onlyBox(layout);

        expectRegion(box, 0, 0, WIDTH, 3 * regionLine(box));
      });

      // The bottom-left corner of a region 30% wide is in the center.
      it('places a region by different anchors', async () => {
        const layout = await displayVtt([
          'REGION',
          'id:1',
          'regionanchor:0%,100%',
          'viewportanchor:50%,50%',
          'width:30%',
          '',
          '00:00:00.000 --> 00:00:05.000 region:1',
          'This is a test subtitle',
        ]);
        const box = onlyBox(layout);
        const line = regionLine(box);

        expectRegion(box,
            WIDTH * 0.5, (HEIGHT * 0.5) - (3 * line), WIDTH * 0.3, 3 * line);
      });

      // Cues in a region that scrolls up are added at the bottom, and push
      // the earlier ones up.  Whichever ones no longer fit are hidden by the
      // region, which can't be measured, so this checks the order.
      it('stacks cues from the bottom of a region that scrolls up',
          async () => {
            const layout = await displayVtt([
              'REGION',
              'id:1',
              'regionanchor:50%,0%',
              'viewportanchor:50%,0%',
              'width:100%',
              'lines:2',
              'scroll:up',
              '',
              '00:00:00.000 --> 00:00:05.000 region:1',
              'This is a first test subtitle',
              '',
              '00:00:00.000 --> 00:00:05.000 region:1',
              'This is a second test subtitle',
              '',
              '00:00:00.000 --> 00:00:05.000 region:1',
              'This is a third test subtitle',
            ]);
            const box = onlyBox(layout);
            expectRegion(box, 0, 0, WIDTH, 2 * regionLine(box));

            const first = findText('first test');
            const second = findText('second test');
            const third = findText('third test');

            expect(first.bottom).withContext('first cue above the second')
                .not.toBeGreaterThan(second.top + TOLERANCE);
            expect(second.bottom).withContext('second cue above the third')
                .not.toBeGreaterThan(third.top + TOLERANCE);
            expect(third.bottom).withContext('third cue at the bottom')
                .toBeNear(box.rect.bottom, TOLERANCE);
          });
    });
  });

  describe('TTML', () => {
    describe('basics', () => {
      it('places cues without a region at the bottom center', async () => {
        const layout = await displayText([
          '<?xml version="1.0" encoding="UTF-8"?>',
          '<tt xml:lang="en" xmlns="http://www.w3.org/ns/ttml">',
          '  <body>',
          '    <div>',
          '      <p begin="00:00:00.000" end="00:00:05.000">No region</p>',
          '    </div>',
          '  </body>',
          '</tt>',
        ].join('\n'), new shaka.text.TtmlTextParser());
        const box = onlyBox(layout);

        expect(box.text).toContain('No region');
        expectBottomAligned(box);
        expectCenteredX(box.rect, 'cue box');
      });
    });

    describe('region placement', () => {
      // tts:origin="10% 80%" tts:extent="80% 10%"
      it('places a region by its origin and extent', async () => {
        const layout =
            await displayAsset('ttml-1-1-default-lower-third.ttml');
        const box = onlyBox(layout);

        expectRegion(box,
            WIDTH * 0.1, HEIGHT * 0.8, WIDTH * 0.8, HEIGHT * 0.1);
      });

      // tts:origin="0% 0%" tts:extent="100% 33%"
      it('places a region in the top third', async () => {
        const layout = await displayAsset('ttml-1-2-top-third.ttml');
        const box = onlyBox(layout);

        expectRegion(box, 0, 0, WIDTH, HEIGHT * 0.33);
      });

      // Region A: origin 5% 80%, extent 40% 10%
      // Region B: origin 55% 80%, extent 40% 10%
      it('places two regions side by side', async () => {
        const layout = await displayAsset('ttml-1-3-side-by-side.ttml');
        expect(layout.boxes.length).withContext('number of regions')
            .toBe(2);
        const [boxA, boxB] = layout.boxes;

        expect(boxA.text).toContain('LEFT BOX');
        expectRegion(boxA,
            WIDTH * 0.05, HEIGHT * 0.8, WIDTH * 0.4, HEIGHT * 0.1);

        expect(boxB.text).toContain('RIGHT BOX');
        expectRegion(boxB,
            WIDTH * 0.55, HEIGHT * 0.8, WIDTH * 0.4, HEIGHT * 0.1);
      });

      // Regression test for #2157 and #2584.
      it('places a region on the right', async () => {
        const layout = await displayTtml([
          '<layout>',
          '  <region xml:id="r1" tts:origin="70% 35%" tts:extent="30% 65%"/>',
          '</layout>',
        ], [
          '<p begin="00:00:00.000" end="00:00:05.000" region="r1">',
          'Captain\'s log, stardate 41636.9</p>',
        ]);
        const box = onlyBox(layout);

        expectRegion(box,
            WIDTH * 0.7, HEIGHT * 0.35, WIDTH * 0.3, HEIGHT * 0.65);
      });

      // Regression test for #3379, in which displayAlign was not respected,
      // placing text at the top of the region instead of the bottom.
      it('puts text at the bottom of a region with displayAlign after',
          async () => {
            const layout = await displayTtml([
              '<layout>',
              '  <region xml:id="r1" tts:origin="10% 10%" ' +
                  'tts:extent="80% 80%" tts:displayAlign="after" ' +
                  'tts:textAlign="center"/>',
              '</layout>',
            ], [
              '<p begin="00:00:00.000" end="00:00:05.000" region="r1">',
              '\xbfBien?</p>',
            ]);
            const box = onlyBox(layout);

            expectRegion(box,
                WIDTH * 0.1, HEIGHT * 0.1, WIDTH * 0.8, HEIGHT * 0.8);
            expect(textRectOf(box).bottom)
                .withContext('displayAlign="after" puts text at the bottom')
                .toBeNear(box.rect.bottom, TOLERANCE);
          });
    });

    describe('alignment within regions', () => {
      // tts:displayAlign before, center, and after, in three regions.
      it('aligns text vertically with displayAlign', async () => {
        const layout =
            await displayAsset('ttml-2-1-vertical-display-align.ttml');
        expect(layout.boxes.length).withContext('number of regions')
            .toBe(3);
        const [before, center, after] = layout.boxes;

        // The three regions are all declared at the same vertical origin, so
        // their boxes have identical tops.  displayAlign moves the text within
        // each box, so it is the text that has to be measured here.
        expect(textRectOf(before).top)
            .withContext('displayAlign="before" puts text at the top')
            .toBeNear(before.rect.top, TOLERANCE);

        const centerText = textRectOf(center);
        expect(centerText.top - center.rect.top)
            .withContext('displayAlign="center" centers text vertically')
            .toBeNear((center.rect.height - centerText.height) / 2, TOLERANCE);

        expect(textRectOf(after).bottom)
            .withContext('displayAlign="after" puts text at the bottom')
            .toBeNear(after.rect.bottom, TOLERANCE);
      });

      // tts:textAlign start, center, and end, in three regions.
      it('aligns text horizontally with textAlign', async () => {
        const layout =
            await displayAsset('ttml-2-2-horizontal-text-align.ttml');
        expect(layout.boxes.length).withContext('number of regions')
            .toBe(3);
        const [start, center, end] = layout.boxes;

        // The three regions sit at different horizontal origins by design, so
        // comparing their box positions to each other says nothing about
        // textAlign.  Measure where the text sits inside each box instead.
        expect(textRectOf(start).left)
            .withContext('textAlign="start" puts text at the left')
            .toBeNear(start.rect.left, TOLERANCE);

        const centerText = textRectOf(center);
        const leftGap = centerText.left - center.rect.left;
        const rightGap = center.rect.right - centerText.right;
        expect(leftGap)
            .withContext('textAlign="center" leaves equal space on both sides')
            .toBeNear(rightGap, TOLERANCE);

        expect(textRectOf(end).right)
            .withContext('textAlign="end" puts text at the right')
            .toBeNear(end.rect.right, TOLERANCE);
      });
    });

    describe('vertical text', () => {
      // tts:writingMode="tbrl" tts:displayAlign="after", in a region with
      // tts:origin="10% 10%" tts:extent="30% 80%".
      it('stacks tbrl columns against the left with displayAlign after',
          async () => {
            const layout =
                await displayAsset('ttml-3-1-gravity-shift-alignment.ttml');
            const box = onlyBox(layout);

            expect(box.rect.left).withContext('region origin x')
                .toBeNear(WIDTH * 0.1, TOLERANCE);
            expect(box.rect.top).withContext('region origin y')
                .toBeNear(HEIGHT * 0.1, TOLERANCE);

            // In tbrl, columns stack from right to left, so "after" is the left
            // side of the region.  The region box sits at its origin whatever
            // the alignment is, so the text is what shows it.
            expect(textRectOf(box).left)
                .withContext('displayAlign="after" puts tbrl text at the left')
                .toBeNear(box.rect.left, TOLERANCE);
          });

      // tts:writingMode="tbrl" tts:textAlign="start", in a region with
      // tts:origin="10% 10%" tts:extent="30% 80%".
      it('anchors tbrl text to the top with textAlign start', async () => {
        const layout =
            await displayAsset('ttml-3-2-gravity-shift-anchoring.ttml');
        const box = onlyBox(layout);

        expect(box.rect.top).withContext('region origin y')
            .toBeNear(HEIGHT * 0.1, TOLERANCE);

        // In tbrl, lines run from top to bottom, so "start" is the top of the
        // region.  As above, the text shows the alignment, not the region box.
        expect(textRectOf(box).top)
            .withContext('textAlign="start" puts tbrl text at the top')
            .toBeNear(box.rect.top, TOLERANCE);
      });
    });

    describe('ruby', () => {
      // "before" is the side that lines start stacking from, and "after" is the
      // other one.
      // See https://www.w3.org/TR/ttml2/#style-attribute-rubyPosition
      for (const [writingMode, beforeSide, afterSide] of [
        ['lrtb', 'above', 'below'],
        ['tbrl', 'right', 'left'],
        ['tblr', 'left', 'right'],
      ]) {
        for (const [position, side] of [
          ['before', beforeSide],
          ['after', afterSide],
        ]) {
          it(`puts annotations ${position} the base in ${writingMode}`,
              async () => {
                await displayInRegion(`tts:writingMode="${writingMode}"`,
                    ruby('BASE', 'xy', `tts:rubyPosition="${position}"`));
                const isVertical = writingMode != 'lrtb';
                expect(getSide(findText('xy'), findText('BASE'), isVertical))
                    .toBe(side);
              });
        }
      }

      // "outside" is before the first line, and after the others.
      it('puts outside annotations on the outside of two lines', async () => {
        const position = 'tts:rubyPosition="outside"';
        await displayInRegion('', ruby('FIRST', 'xy', position) + '<br/>' +
            ruby('SECOND', 'zw', position));
        expect(getSide(findText('xy'), findText('FIRST'), false))
            .toBe('above');
        expect(getSide(findText('zw'), findText('SECOND'), false))
            .toBe('below');
      });

      // See https://www.w3.org/TR/ttml2/#style-attribute-rubyAlign
      describe('alignment', () => {
        // The base is six characters long.  The annotation is four, at half of
        // the size, so there is space left over for eight more.
        const BASE = '\u65e5\u672c\u8a9e\u65e5\u672c\u8a9e';
        const ANNOTATION = '\u3042\u3044\u3046\u3048';
        // The default font size is a 15th of the height of the video.
        const SIZE = HEIGHT / 15 / 2;
        const LEFT_OVER = SIZE * 8;

        /**
         * Expects the two middle characters of the annotation to be at some
         * distance from each other.  Browsers count the space that they add as
         * part of the characters, either after them or on both sides, so the
         * distance is the same everywhere, but the edges are not.
         *
         * @param {string} attributes
         * @param {number} distance
         */
        async function expectDistance(attributes, distance) {
          await displayInRegion('', japanese(ruby(
              BASE, ANNOTATION, 'tts:rubyPosition="before" ' + attributes)));
          const [, second, third] = harness.findCharacters(ANNOTATION);
          expect(third.left - second.left)
              .withContext('distance between characters')
              .toBeNear(distance, TOLERANCE);
        }

        // Chrome only supports ruby-align since version 128.  Older devices,
        // like the Chromecast 3rd gen and Tizen 3, always put space around the
        // characters of Japanese annotations.
        const checkSupport = () => {
          if (!CSS.supports('ruby-align', 'start')) {
            pending('ruby-align is not supported.');
          }
        };

        it('centers annotations by default', async () => {
          checkSupport();
          await expectDistance('', SIZE);
          const [, second, third] = harness.findCharacters(ANNOTATION);
          expect((second.left + third.right) / 2)
              .withContext('center of the annotation')
              .toBeNear(centerOf(findText(BASE)), TOLERANCE);
        });

        it('puts annotations at the start of the base', async () => {
          checkSupport();
          await displayInRegion('', japanese(ruby(BASE, ANNOTATION,
              'tts:rubyPosition="before" tts:rubyAlign="start"')));
          const [first, second] = harness.findCharacters(ANNOTATION);
          const base = findText(BASE);
          expect(first.left).withContext('left edge of the first character')
              .toBeNear(base.left, TOLERANCE);
          expect(second.left).withContext('left edge of the second character')
              .toBeNear(base.left + SIZE, TOLERANCE);
        });

        it('puts space between the characters', async () => {
          checkSupport();
          await expectDistance(
              'tts:rubyAlign="spaceBetween"', SIZE + LEFT_OVER / 3);
        });

        it('puts space around the characters', async () => {
          checkSupport();
          await expectDistance(
              'tts:rubyAlign="spaceAround"', SIZE + LEFT_OVER / 4);
        });
      });

      // Japanese text can wrap between any two of these characters, so the
      // space has to stay with the line it is for.
      // See https://www.w3.org/TR/ttml2/#style-attribute-rubyReserve
      it('reserves space on lines of Japanese text that wrap', async () => {
        // Wide enough for three characters, but not for four.
        const width = HEIGHT / 15 * 3.5;
        const getDistance = async (attributes) => {
          await displayTtml([
            '<layout>',
            '<region xml:id="r1" tts:origin="10% 10%" ' +
                `tts:extent="${width / WIDTH * 100}% 80%"/>`,
            '</layout>',
          ], [
            `<p begin="0s" end="10s" region="r1" ${attributes}>` +
                japanese('\u65e5\u672c\u8a9e\u3042\u3044\u3046') + '</p>',
          ]);
          // These characters start the two lines.
          return findCharacter('\u3042').top - findCharacter('\u65e5').top;
        };

        const size = HEIGHT / 30;
        const reserved =
            await getDistance(`tts:rubyReserve="before ${size}px"`);
        harness.textDisplayer.remove(0, Infinity);
        const without = await getDistance('');
        expect(without).withContext('distance without space')
            .toBeGreaterThan(0);
        // The annotations need a little more than their font size.
        expect(reserved - without).withContext('space between the lines')
            .toBeNear(size * 1.2, TOLERANCE);
      });
    });

    // Short runs of characters in vertical text, like numbers, can be combined
    // into the space of one.
    // See https://www.w3.org/TR/ttml2/#style-attribute-textCombine
    describe('combined characters', () => {
      it('take the space of one character', async () => {
        await displayInRegion('tts:writingMode="tbrl"',
            'Before<span tts:textCombine="all">1234</span>After');
        // The default font size is a 15th of the height of the video.
        expect(findText('After').top - findText('Before').bottom)
            .withContext('length of the combined characters')
            .toBeNear(HEIGHT / 15, TOLERANCE);
      });

      it('take their own space without tts:textCombine', async () => {
        await displayInRegion('tts:writingMode="tbrl"',
            'Before<span>1234</span>After');
        expect(findText('After').top - findText('Before').bottom)
            .withContext('length of the separate characters')
            .toBeGreaterThan(HEIGHT / 15 * 1.5);
      });
    });

    // These use two Hebrew letters.
    // See https://www.w3.org/TR/ttml2/#style-attribute-unicodeBidi
    describe('bidirectional text', () => {
      // A number after right-to-left text is displayed as part of it, on its
      // left.
      it('puts a number on the left of right-to-left text', async () => {
        await displayInRegion('', '<span>\u05d0\u05d1</span> - 3');
        const number = harness.findCharacters(' - 3')[3];
        expect(number.right).toBeLessThan(findText('\u05d0\u05d1').left);
      });

      it('isolates text with unicodeBidi isolate', async () => {
        await displayInRegion('',
            '<span tts:unicodeBidi="isolate">\u05d0\u05d1</span> - 3');
        const number = harness.findCharacters(' - 3')[3];
        expect(number.left).toBeGreaterThan(findText('\u05d0\u05d1').right);
      });

      it('reverses text with unicodeBidi bidiOverride', async () => {
        await displayInRegion('', '<span tts:direction="rtl" ' +
            'tts:unicodeBidi="bidiOverride">abc</span>');
        const [a, b, c] = harness.findCharacters('abc').map(centerOf);
        expect(c).toBeLessThan(b);
        expect(b).toBeLessThan(a);
      });
    });

    describe('units', () => {
      // tts:cellResolution="20 10" tts:origin="2c 1c" tts:extent="16c 8c"
      it('maps cells to the cell grid', async () => {
        const layout = await displayAsset('ttml-4-1-cell-grid-mapping.ttml');
        const box = onlyBox(layout);

        // 2c of 20 columns is 10% of the width, and 1c of 10 rows is 10% of
        // the height.  16c is 80% of the width, and 8c is 80% of the height.
        expect(box.rect.left)
            .withContext('origin x (2c) resolves to 10% of the width')
            .toBeNear(WIDTH * 0.1, TOLERANCE);
        expect(box.rect.top)
            .withContext('origin y (1c) resolves to 10% of the height')
            .toBeNear(HEIGHT * 0.1, TOLERANCE);
        expect(box.rect.width)
            .withContext('extent width (16c) resolves to 80% of the width')
            .toBeNear(WIDTH * 0.8, TOLERANCE);
        expect(box.rect.height)
            .withContext('extent height (8c) resolves to 80% of the height')
            .toBeNear(HEIGHT * 0.8, TOLERANCE);
      });

      // tts:cellResolution="20 10" tts:origin="4c 2c" tts:extent="50% 50%"
      it('mixes cells and percentages', async () => {
        const layout =
            await displayAsset('ttml-4-2-mixed-relative-units.ttml');
        const box = onlyBox(layout);

        expect(box.rect.left)
            .withContext('origin x (4c) resolves to 20% of the width')
            .toBeNear(WIDTH * 0.2, TOLERANCE);
        expect(box.rect.top)
            .withContext('origin y (2c) resolves to 20% of the height')
            .toBeNear(HEIGHT * 0.2, TOLERANCE);
        expect(box.rect.width).withContext('extent width (50%)')
            .toBeNear(WIDTH * 0.5, TOLERANCE);
        expect(box.rect.height).withContext('extent height (50%)')
            .toBeNear(HEIGHT * 0.5, TOLERANCE);
      });
    });

    describe('overflow', () => {
      // tts:origin="45% 45%" tts:extent="10% 10%" tts:overflow="hidden", with
      // far more text than fits.
      it('keeps the region at its extent when text overflows', async () => {
        const layout = await displayAsset('ttml-5-1-text-overflow.ttml');
        const box = onlyBox(layout);

        // Note that this measures the region box, which is the extent by
        // definition, so it confirms the region is sized correctly but cannot
        // detect text painted outside of it.  Whether overflow is actually
        // clipped can only be seen, not measured.
        expectRegion(box,
            WIDTH * 0.45, HEIGHT * 0.45, WIDTH * 0.1, HEIGHT * 0.1);
      });
    });
  });

  /**
   * @param {string} name
   * @return {!Promise<shaka.test.TextLayoutMeasurement.Layout>}
   */
  function displayAsset(name) {
    return harness.displayAsset(name);
  }

  /**
   * @param {!Array<string>} lines
   * @return {!Promise<shaka.test.TextLayoutMeasurement.Layout>}
   */
  function displayVtt(lines) {
    return harness.displayVtt(lines);
  }

  /**
   * @param {!Array<string>} headLines
   * @param {!Array<string>} divLines
   * @return {!Promise<shaka.test.TextLayoutMeasurement.Layout>}
   */
  function displayTtml(headLines, divLines) {
    return harness.displayTtml(headLines, divLines);
  }

  /**
   * @param {string} text
   * @param {shaka.extern.TextParser} parser
   * @return {!Promise<shaka.test.TextLayoutMeasurement.Layout>}
   */
  function displayText(text, parser) {
    return harness.displayText(text, parser);
  }

  /**
   * @param {string} text
   * @return {shaka.test.TextLayoutMeasurement.Rect}
   */
  function findText(text) {
    return harness.findText(text);
  }

  /**
   * @param {shaka.test.TextLayoutMeasurement.Rect} rect
   * @return {number} The horizontal center of the rect.
   */
  function centerOf(rect) {
    return rect.left + (rect.width / 2);
  }

  /**
   * Displays a TTML paragraph in a region with space around it.
   *
   * @param {string} attributes The attributes of the region.
   * @param {string} content The content of the paragraph.
   * @return {!Promise<shaka.test.TextLayoutMeasurement.Layout>}
   */
  function displayInRegion(attributes, content) {
    return displayTtml([
      '<layout>',
      '<region xml:id="r1" tts:origin="10% 10%" tts:extent="80% 80%" ' +
          attributes + '/>',
      '</layout>',
    ], [
      '<p begin="0s" end="10s" region="r1">' + content + '</p>',
    ]);
  }

  /**
   * @param {string} base
   * @param {string} annotation
   * @param {string} attributes The attributes of the ruby.
   * @return {string} TTML for the base, annotated.
   */
  function ruby(base, annotation, attributes) {
    return `<span tts:ruby="container" ${attributes}>` +
        `<span tts:ruby="base">${base}</span>` +
        `<span tts:ruby="text" ${attributes}>${annotation}</span></span>`;
  }

  /**
   * @param {string} content
   * @return {string} TTML for the content, in the font for Japanese text.
   */
  function japanese(content) {
    return `<span tts:fontFamily="${TextLayoutHarness.JAPANESE_FONT}">` +
        content + '</span>';
  }

  /**
   * @param {string} character
   * @return {shaka.test.TextLayoutMeasurement.Rect}
   */
  function findCharacter(character) {
    return harness.findCharacters(character)[0];
  }

  /**
   * @param {shaka.test.TextLayoutMeasurement.Rect} rect
   * @param {shaka.test.TextLayoutMeasurement.Rect} reference
   * @param {boolean} isVertical
   * @return {string} The side of the reference that the rect is on.
   */
  function getSide(rect, reference, isVertical) {
    if (isVertical) {
      return centerOf(rect) < centerOf(reference) ? 'left' : 'right';
    }
    return rect.top + rect.bottom < reference.top + reference.bottom ?
        'above' : 'below';
  }

  /**
   * Expects the text in a box to have wrapped onto more than one line.
   *
   * @param {shaka.test.TextLayoutMeasurement.Box} box
   */
  function expectWrapped(box) {
    expect(box.lineHeight).withContext('line height').toBeGreaterThan(0);
    expect(textRectOf(box).height).withContext('height of wrapped text')
        .toBeGreaterThan(box.lineHeight * 1.5);
  }

  /** @param {shaka.test.TextLayoutMeasurement.Box} box */
  function expectLeftAligned(box) {
    expect(box.rect.left).withContext('left edge of box')
        .toBeNear(0, TOLERANCE);
  }

  /** @param {shaka.test.TextLayoutMeasurement.Box} box */
  function expectRightAligned(box) {
    expect(box.rect.right).withContext('right edge of box')
        .toBeNear(WIDTH, TOLERANCE);
  }

  /** @param {shaka.test.TextLayoutMeasurement.Box} box */
  function expectTopAligned(box) {
    expect(box.rect.top).withContext('top edge of box')
        .toBeNear(0, TOLERANCE);
  }

  /** @param {shaka.test.TextLayoutMeasurement.Box} box */
  function expectBottomAligned(box) {
    expect(box.rect.bottom).withContext('bottom edge of box')
        .toBeNear(HEIGHT, TOLERANCE);
  }

  /** @param {shaka.test.TextLayoutMeasurement.Box} box */
  function expectTextAtLeft(box) {
    expect(textRectOf(box).left).withContext('left edge of text')
        .toBeNear(0, TOLERANCE);
  }

  /** @param {shaka.test.TextLayoutMeasurement.Box} box */
  function expectTextAtRight(box) {
    expect(textRectOf(box).right).withContext('right edge of text')
        .toBeNear(WIDTH, TOLERANCE);
  }

  /**
   * @param {shaka.test.TextLayoutMeasurement.Rect} rect
   * @param {string} what
   */
  function expectCenteredX(rect, what) {
    expect(rect.left + (rect.width / 2))
        .withContext('horizontal center of ' + what)
        .toBeNear(WIDTH / 2, TOLERANCE);
  }

  /**
   * Expects a region box to have a given origin and extent.
   *
   * @param {shaka.test.TextLayoutMeasurement.Box} box
   * @param {number} x
   * @param {number} y
   * @param {number} width
   * @param {number} height
   */
  function expectRegion(box, x, y, width, height) {
    expect(box.rect.left).withContext('region origin x')
        .toBeNear(x, TOLERANCE);
    expect(box.rect.top).withContext('region origin y')
        .toBeNear(y, TOLERANCE);
    expect(box.rect.width).withContext('region extent width')
        .toBeNear(width, TOLERANCE);
    expect(box.rect.height).withContext('region extent height')
        .toBeNear(height, TOLERANCE);
  }
});
