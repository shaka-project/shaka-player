/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// These tests display text with UITextDisplayer, and check how it is styled.
//
// They check that the styles of a cue reach the text, as the browser resolved
// them.  They trust the browser to draw simple styles, like bold or colors.
// For where the text goes, see ui_text_displayer_positioning_integration.js.
describe('UITextDisplayer styles', () => {
  const Cue = shaka.text.Cue;
  const TextLayoutHarness = shaka.test.TextLayoutHarness;
  const WIDTH = TextLayoutHarness.WIDTH;
  const HEIGHT = TextLayoutHarness.HEIGHT;
  const TOLERANCE = TextLayoutHarness.TOLERANCE;

  const WHITE = 'rgb(255, 255, 255)';
  const BLACK = 'rgb(0, 0, 0)';
  const RED = 'rgb(255, 0, 0)';
  const GREEN = 'rgb(0, 128, 0)';
  const BLUE = 'rgb(0, 0, 255)';
  const YELLOW = 'rgb(255, 255, 0)';
  const PURPLE = 'rgb(128, 0, 128)';

  const harness = new TextLayoutHarness();

  beforeAll(() => harness.beforeAll());
  beforeEach(() => harness.beforeEach());
  afterEach(() => harness.afterEach());
  afterAll(() => harness.afterAll());

  describe('font styles', () => {
    beforeEach(async () => {
      await showVtt([
        'Plain <b>bold</b> <i>italic</i> <u>underlined</u>',
      ]);
    });

    it('include bold', () => {
      // Older browsers return the keyword.
      expect(styleOf('bold').fontWeight).toMatch(/^(bold|700)$/);
      expect(styleOf('Plain').fontWeight).toMatch(/^(normal|400)$/);
    });

    it('include italic', () => {
      expect(styleOf('italic').fontStyle).toBe('italic');
      expect(styleOf('Plain').fontStyle).toBe('normal');
    });

    it('include underline', () => {
      expect(isUnderlined('underlined')).toBe(true);
      expect(isUnderlined('Plain')).toBe(false);
    });
  });

  describe('text', () => {
    it('has the characters of escaped entities', async () => {
      await showVtt(['Entities: &amp; &lt; &gt; &lrm; &rlm; &nbsp;.']);
      expect(harness.videoContainer.textContent)
          .toContain('Entities: & < > \u200e \u200f \xa0.');
    });

    it('keeps white space', async () => {
      const layout = await harness.displayVtt([
        '00:00:00.000 --> 00:00:05.000',
        'AA',
        '',
        '00:00:00.000 --> 00:00:05.000',
        'A A',
        '',
        '00:00:00.000 --> 00:00:05.000',
        'A    A',
        '',
        '00:00:00.000 --> 00:00:05.000',
        'A\t\tA',
      ]);
      const widths = layout.boxes
          .map((box) => TextLayoutHarness.textRectOf(box).width)
          .sort((a, b) => a - b);
      expect(widths.length).withContext('number of cues').toBe(4);
      const [none, oneSpace, fourSpaces, twoTabs] = widths;
      const space = oneSpace - none;
      expect(space).withContext('width of a space').toBeGreaterThan(1);
      expect(fourSpaces - none).withContext('width of four spaces')
          .toBeNear(space * 4, 2);
      // Tabs stop at every eight spaces.
      expect(twoTabs - none).withContext('width of two tabs')
          .toBeGreaterThan(space * 8);
    });
  });

  describe('WebVTT style blocks', () => {
    // The selectors have different forms of namespaces.
    it('apply to tags', async () => {
      await showVtt(['This <i>is</i> a <b>test</b>'], [
        '*|*::cue(b) {',
        '  background: blue;',
        '}',
        '|*::cue(i) {',
        '  color: blue;',
        '}',
        '::cue(i) {',
        '  background: white;',
        '}',
        '*::cue(b) {',
        '  color: white;',
        '}',
        '::cue {',
        '  font-size: 30px;',
        '}',
      ]);
      expectColors('is', BLUE, WHITE);
      expectColors('test', WHITE, BLUE);
      for (const text of ['This', 'is', 'test']) {
        expect(styleOf(text).fontSize).withContext(text).toBe('30px');
      }
    });

    it('apply to voices', async () => {
      await showVtt(['None, <v foo>first</v>, <v bar>second</v>'], [
        '::cue(v[voice=foo]) {',
        '  background: blue;',
        '}',
        '::cue(v[voice=bar]) {',
        '  background: red;',
        '}',
      ]);
      expect(renderedText()).toBe('None, first, second');
      expect(backgroundOf('first')).toBe(BLUE);
      expect(backgroundOf('second')).toBe(RED);
      expect(backgroundOf('None')).not.toMatch(/^rgb\(/);
    });

    it('apply to classes', async () => {
      await showVtt(['None, <c.foo>first</c>, <c.bar>second</c>'], [
        '::cue(.foo) {',
        '  background: blue;',
        '}',
        '::cue(.bar) {',
        '  background: red;',
        '}',
      ]);
      expect(renderedText()).toBe('None, first, second');
      expect(backgroundOf('first')).toBe(BLUE);
      expect(backgroundOf('second')).toBe(RED);
      expect(backgroundOf('None')).not.toMatch(/^rgb\(/);
    });

    it('are not needed for voices and classes', async () => {
      await showVtt(['None, <v foo>first</v>, <c.bar>second</c>']);
      expect(renderedText()).toBe('None, first, second');
      // All of it has the default background.
      expect(backgroundOf('first')).toBe(backgroundOf('None'));
      expect(backgroundOf('second')).toBe(backgroundOf('None'));
    });
  });

  describe('colors', () => {
    it('include the background of a cue', async () => {
      const cue = new Cue(0, 5, 'Text');
      cue.backgroundColor = 'purple';
      await showCue(cue);
      expect(backgroundOf('Text')).toBe(PURPLE);
    });

    it('include backgrounds at all levels', async () => {
      const cue = new Cue(0, 5, '');
      cue.backgroundColor = 'purple';
      cue.nestedCues = [
        makeCue('First ', '', 'blue'),
        makeCue('second ', '', 'transparent'),
        makeCue('third', '', 'yellow'),
      ];
      await showCue(cue);
      expect(backgroundOf('First')).toBe(BLUE);
      // The background of the parent shows through.
      expect(backgroundOf('second')).toBe(PURPLE);
      expect(backgroundOf('third')).toBe(YELLOW);
    });

    // Regression test for #2761.
    it('are inherited by deeply nested cues', async () => {
      await showCue(makeCue('', '', '', [
        makeCue('', '', 'black', [
          makeCue('First '),
          makeCue('second ', 'red'),
          makeCue('third ', 'green', 'blue', [
            makeCue('fourth', 'purple'),
          ]),
        ]),
      ]));
      // The default color is not always white here, because these tests use the
      // UI's styles without replacing their variables, which Tizen 3 doesn't
      // support.
      const defaultColor = window.getComputedStyle(
          harness.videoContainer.querySelector('.shaka-text-container')).color;
      expectColors('First', defaultColor, BLACK);
      expectColors('second', RED, BLACK);
      expectColors('third', GREEN, BLUE);
      expectColors('fourth', PURPLE, BLUE);
    });
  });

  // Regression test for #2188.
  it('show bitmaps in their region', async () => {
    const cue = new Cue(0, 5, '');
    cue.region.id = '1';
    cue.region.viewportAnchorX = 40;  // %
    cue.region.viewportAnchorY = 10;  // %
    cue.region.width = 60;  // %
    cue.region.height = 15;  // %
    // A 112x60 image.
    // eslint-disable-next-line @stylistic/max-len
    cue.backgroundImage = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAHAAAAA8BAMAAABMVCNvAAAAElBMVEX9/vtRldU+uUv6vAnvNjWzvsvH461AAAABvUlEQVRIx7WWwY6CMBRFYQb2Nhn22sS9o5m9icy+aPn/X5lS6r221gfTxLsC0pN7XovE6j1p9d6UcB/apYTUU/YlhT7bArCwUocUg9sCsMxVF7i2Pwd3+v93/Ty5uEbZtVVd+nacphw08oJzMUmhzxWgyYHDBHbRo9sMHmVX5bOJTENyrq0rMjB1EUG61ipMBtBEYM41qakVXLk3eVdyagMQrqNB47ProO4hGCbu+/4MMHUlp6J2F8c58pR3bRVj/B1cm94nB2IlatSDq53BW8Z1i4UEed3PueQqhxTkA781L10JBb2aNwAvGdddAj66NhKon0C6onHZtXKhKxolVx46XbtyUHLdRaaxqyXISoBxYfQOftFVBPnZuSfrSpCFcBXAYwp2HlrtSrBi1BrXlFt2RSEGXOn6DRCc6EpQgYMoXGWQIbLsSpCizAOIABQ4yZVgV2VAwfXlgPJvi6DJgnUGvMEUA0qgBTh6cOCAsmsD8LdDIQYUKiuA50FdBwy4DFqAtXCCDMAGYEtOCDYBrgYfFfn/G0ALsAInVgYruIaHnQSxcroKI1ZrU9/PuQmmq9OO43xhhUI5jR3lBX8x/RKsZNOu/wAAAABJRU5ErkJggg==';
    await showCue(cue);

    const elements = Array.from(harness.videoContainer.querySelectorAll('*'))
        .filter((element) => /^url/.test(
            window.getComputedStyle(element).backgroundImage));
    expect(elements.length).withContext('elements with an image').toBe(1);

    const rect = elements[0].getBoundingClientRect();
    expect(rect.left).withContext('left').toBeNear(WIDTH * 0.4, TOLERANCE);
    expect(rect.top).withContext('top').toBeNear(HEIGHT * 0.1, TOLERANCE);
    expect(rect.width).withContext('width').toBeNear(WIDTH * 0.6, TOLERANCE);
    expect(rect.height).withContext('height')
        .toBeNear(HEIGHT * 0.15, TOLERANCE);

    // The whole image is shown once, as large as fits.
    const style = window.getComputedStyle(elements[0]);
    expect(style.backgroundSize).toBe('contain');
    expect(style.backgroundRepeat).toBe('no-repeat');

    // The URL still works after the displayer sanitizes it.
    const image = new Image();
    await new Promise((resolve, reject) => {
      image.onload = resolve;
      image.onerror = () => reject(new Error('The image did not load.'));
      image.src = style.backgroundImage.replace(/^url\(["']?|["']?\)$/g, '');
    });
    expect(image.naturalWidth).toBe(112);
    expect(image.naturalHeight).toBe(60);
  });

  /**
   * Displays one WebVTT cue.
   *
   * @param {!Array<string>} lines
   * @param {!Array<string>=} styleLines The contents of a style block.
   * @return {!Promise}
   */
  async function showVtt(lines, styleLines = []) {
    const styleBlock = styleLines.length ? ['STYLE', ...styleLines, ''] : [];
    await harness.displayVtt([
      ...styleBlock,
      '00:00:00.000 --> 00:00:05.000',
      ...lines,
    ]);
  }

  /**
   * @param {!shaka.text.Cue} cue
   * @return {!Promise}
   */
  async function showCue(cue) {
    harness.textDisplayer.append([cue]);
    await harness.waitForStableLayout();
  }

  /**
   * @param {string} text
   * @param {string=} color
   * @param {string=} backgroundColor
   * @param {!Array<!shaka.text.Cue>=} nestedCues
   * @return {!shaka.text.Cue}
   */
  function makeCue(text, color = '', backgroundColor = '', nestedCues = []) {
    const cue = new Cue(0, 5, text);
    cue.color = color;
    cue.backgroundColor = backgroundColor;
    cue.nestedCues = nestedCues;
    return cue;
  }

  /**
   * @return {string} All of the text, with regular spaces.  The displayer makes
   *   the ones at the end of a nested cue non-breaking, to preserve them.
   */
  function renderedText() {
    return harness.videoContainer.querySelector('.shaka-text-container')
        .textContent.replace(/\xa0/g, ' ');
  }

  /**
   * @param {string} text
   * @return {!Array<!Element>} The element that directly contains the text, and
   *   its ancestors in the video container, from the inside out.
   */
  function elementsAround(text) {
    const container = /** @type {!HTMLElement} */(harness.videoContainer);
    const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      // Match whole words, since "This" includes "is".
      if (node.textContent.split(/[^a-zA-Z]+/).includes(text)) {
        const elements = [];
        for (let element = node.parentElement;
          element && element != container; element = element.parentElement) {
          elements.push(element);
        }
        return elements;
      }
    }
    throw new Error('Text not rendered: ' + text);
  }

  /**
   * @param {string} text
   * @return {!CSSStyleDeclaration}
   */
  function styleOf(text) {
    return /** @type {!CSSStyleDeclaration} */(
      window.getComputedStyle(elementsAround(text)[0]));
  }

  /**
   * Underlines aren't inherited.  The element that has one draws it under all
   * of the text in it.
   *
   * @param {string} text
   * @return {boolean}
   */
  function isUnderlined(text) {
    return elementsAround(text).some((element) =>
      window.getComputedStyle(element).textDecoration.includes('underline'));
  }

  /**
   * @param {string} text
   * @return {string} The color painted right behind the text, which is the
   *   innermost background that isn't transparent.
   */
  function backgroundOf(text) {
    for (const element of elementsAround(text)) {
      const color = window.getComputedStyle(element).backgroundColor;
      if (color != 'transparent' && color != 'rgba(0, 0, 0, 0)') {
        return color;
      }
    }
    return 'transparent';
  }

  /**
   * @param {string} text
   * @param {string} color
   * @param {string} backgroundColor
   */
  function expectColors(text, color, backgroundColor) {
    expect(styleOf(text).color).withContext('color of ' + text).toBe(color);
    expect(backgroundOf(text)).withContext('background of ' + text)
        .toBe(backgroundColor);
  }
});
