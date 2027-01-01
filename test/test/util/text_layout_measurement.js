/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Measures where the text displayer actually laid out its text, in the DOM,
 * so that layout tests can make assertions about positions and sizes instead
 * of comparing screenshots.
 *
 * Measurements are relative to the top-left corner of the video container,
 * which is the space the text displayer positions cues in.
 */
shaka.test.TextLayoutMeasurement = class {
  /**
   * Measures the text laid out inside a video container.
   *
   * @param {!HTMLElement} videoContainer
   * @return {shaka.test.TextLayoutMeasurement.Layout}
   */
  static measure(videoContainer) {
    const TextLayoutMeasurement = shaka.test.TextLayoutMeasurement;

    const origin = videoContainer.getBoundingClientRect();

    /** @type {shaka.test.TextLayoutMeasurement.Layout} */
    const layout = {
      width: videoContainer.clientWidth,
      height: videoContainer.clientHeight,
      boxes: [],
    };

    const textContainer =
        videoContainer.querySelector('.shaka-text-container');
    if (!textContainer) {
      return layout;
    }

    /** @type {!Array<!HTMLElement>} */
    const elements = [];
    TextLayoutMeasurement.collectLayoutBoxes_(textContainer, elements);

    for (const element of elements) {
      const textRect = TextLayoutMeasurement.getTextRect_(element);
      layout.boxes.push({
        text: element.innerText,
        rect: TextLayoutMeasurement.relativeTo_(
            element.getBoundingClientRect(), origin),
        textRect: textRect ?
            TextLayoutMeasurement.relativeTo_(textRect, origin) : null,
        lineHeight: TextLayoutMeasurement.getLineHeight_(element),
        lineCount: TextLayoutMeasurement.countLines_(element),
      });
    }

    return layout;
  }

  /**
   * Measures where a particular piece of text was laid out, which is useful
   * inside a box that holds several cues, like a WebVTT region.
   *
   * @param {!HTMLElement} videoContainer
   * @param {string} text Text to look for.  The rect is of the whole element
   *   that directly contains it.
   * @return {?shaka.test.TextLayoutMeasurement.Rect} The rect, relative to the
   *   video container, or null if the text is not rendered.
   */
  static findText(videoContainer, text) {
    const TextLayoutMeasurement = shaka.test.TextLayoutMeasurement;

    const walker =
        document.createTreeWalker(videoContainer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (node.textContent.includes(text) && node.parentElement) {
        const textRect = TextLayoutMeasurement.getTextRect_(node.parentElement);
        if (!textRect) {
          return null;
        }
        return TextLayoutMeasurement.relativeTo_(
            textRect, videoContainer.getBoundingClientRect());
      }
    }
    return null;
  }

  /**
   * Measures where each character of a particular piece of text was laid out.
   * This shows the order and the spacing of the characters, which the rect of
   * the whole text doesn't.
   *
   * @param {!HTMLElement} videoContainer
   * @param {string} text Text to look for, which must all be in one text node.
   * @return {!Array<shaka.test.TextLayoutMeasurement.Rect>} The rect of each
   *   character, in the order of the text, relative to the video container, or
   *   an empty array if the text is not rendered.
   */
  static findCharacters(videoContainer, text) {
    const TextLayoutMeasurement = shaka.test.TextLayoutMeasurement;

    const origin = videoContainer.getBoundingClientRect();
    const walker =
        document.createTreeWalker(videoContainer, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const start = node.textContent.indexOf(text);
      if (start < 0) {
        continue;
      }
      const rects = [];
      for (let i = start; i < start + text.length; i++) {
        const range = document.createRange();
        range.setStart(node, i);
        range.setEnd(node, i + 1);
        rects.push(TextLayoutMeasurement.relativeTo_(
            range.getBoundingClientRect(), origin));
      }
      return rects;
    }
    return [];
  }

  /**
   * Waits for text to be laid out in a video container, and for that layout to
   * settle, then returns it.
   *
   * Rather than measuring as soon as the first box appears, this waits until
   * two measurements taken some time apart are identical.  That avoids
   * measuring before fonts load, or before later layout passes finish.
   *
   * @param {!HTMLElement} videoContainer
   * @param {number=} timeoutSeconds
   * @return {!Promise<shaka.test.TextLayoutMeasurement.Layout>}
   */
  static async waitForStableLayout(videoContainer, timeoutSeconds = 10) {
    const TextLayoutMeasurement = shaka.test.TextLayoutMeasurement;

    const deadline = Date.now() + (timeoutSeconds * 1000);
    /** @type {?string} */
    let previousSnapshot = null;

    while (Date.now() < deadline) {
      const layout = TextLayoutMeasurement.measure(videoContainer);
      if (layout.boxes.length) {
        const snapshot = JSON.stringify(layout);
        if (snapshot == previousSnapshot) {
          return layout;
        }
        previousSnapshot = snapshot;
      } else {
        previousSnapshot = null;
      }

      // eslint-disable-next-line no-await-in-loop
      await shaka.test.Util.delay(
          TextLayoutMeasurement.SETTLE_INTERVAL_SECONDS_);
    }

    throw new Error(previousSnapshot === null ?
        'Timed out waiting for text to be laid out' :
        'Timed out waiting for the text layout to settle');
  }

  /**
   * Finds the boxes the text displayer actually laid out, starting from the
   * text container.
   *
   * The displayer does not put these at a fixed depth.  A WebVTT cue box is a
   * direct child of the text container, but a TTML region box sits several
   * levels down, below wrapper elements that have no size of their own.  Those
   * wrappers all collapse to zero area, so rather than depending on the
   * displayer's class names or nesting, we descend through anything with no
   * area and take the first elements that actually occupy space.  Multiple
   * TTML regions show up as siblings at that level, which is how each one
   * becomes its own entry.
   *
   * @param {!Element} element
   * @param {!Array<!HTMLElement>} found
   * @private
   */
  static collectLayoutBoxes_(element, found) {
    for (const node of Array.from(element.childNodes)) {
      if (node.nodeType != Node.ELEMENT_NODE) {
        continue;
      }
      const child = /** @type {!HTMLElement} */(node);
      const rect = child.getBoundingClientRect();
      if (rect.width > 0 && rect.height > 0) {
        found.push(child);
      } else {
        shaka.test.TextLayoutMeasurement.collectLayoutBoxes_(child, found);
      }
    }
  }

  /**
   * Measures the rendered text inside an element, rather than the element's
   * own box.  This reports where the glyphs landed even when the box around
   * them is much wider, which is what a viewer actually sees.
   *
   * Rather than measuring a single Range across all text (which in Chromium's
   * LayoutNG includes trailing whitespace at soft line wraps, skewing the
   * bounding box of multi-line centered text by the width of a space), we
   * measure each non-whitespace word individually and take the union of their
   * bounding boxes.
   *
   * Returns null if there is no rendered text.
   *
   * @param {!Element} element
   * @return {?shaka.test.TextLayoutMeasurement.Rect} In viewport coordinates.
   * @private
   */
  static getTextRect_(element) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const wordRegex = /\S+/g;

    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;

    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent || '';
      wordRegex.lastIndex = 0;
      let match;
      while ((match = wordRegex.exec(text)) !== null) {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const rect = range.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          left = Math.min(left, rect.left);
          top = Math.min(top, rect.top);
          right = Math.max(right, rect.right);
          bottom = Math.max(bottom, rect.bottom);
        }
      }
    }

    if (left === Infinity) {
      return null;
    }

    return {
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top,
    };
  }

  /**
   * Counts the lines of horizontal text in an element, by grouping the
   * rendered words whose vertical centers are within half a word's height of
   * each other.
   *
   * @param {!Element} element
   * @return {number}
   * @private
   */
  static countLines_(element) {
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    const range = document.createRange();
    const wordRegex = /\S+/g;

    /** @type {!Array<{center: number, height: number}>} */
    const words = [];
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const text = node.textContent || '';
      wordRegex.lastIndex = 0;
      let match;
      while ((match = wordRegex.exec(text)) !== null) {
        range.setStart(node, match.index);
        range.setEnd(node, match.index + match[0].length);
        const rect = range.getBoundingClientRect();
        if (rect.width > 0 && rect.height > 0) {
          words.push({
            center: rect.top + (rect.height / 2),
            height: rect.height,
          });
        }
      }
    }

    words.sort((a, b) => a.center - b.center);
    let lines = 0;
    let lastCenter = -Infinity;
    for (const word of words) {
      if (word.center - lastCenter > word.height / 2) {
        lines++;
      }
      lastCenter = word.center;
    }
    return lines;
  }

  /**
   * Measures the size of the first line box of the text in an element, in the
   * direction lines stack: its height for horizontal text, or its width for
   * vertical text.  WebVTT positions cues by line number in units of exactly
   * this, which it calls the "step".
   *
   * Note that this is not the size of the text itself.  A Range over text
   * reports the boxes of the glyphs, which span the font's ascent and descent
   * but leave out the extra space that line-height adds above and below them.
   * The line box includes that space, and it is what the spec steps by.  For a
   * cue on a 720p Cast receiver, for example, the glyphs measured 37px tall
   * while the line box was 44px.
   *
   * There is no API that reports line boxes directly.  Instead, we briefly put
   * two empty probes at the start of the first line, one aligned to the top of
   * the line box and one to the bottom, and measure the distance between them.
   * The probes have no size, so they do not change the layout being measured,
   * and they are removed again before anything is painted.
   *
   * Returns zero if there is no text, or if the text cannot be probed.
   *
   * @param {!Element} element
   * @return {number}
   * @private
   */
  static getLineHeight_(element) {
    const TextLayoutMeasurement = shaka.test.TextLayoutMeasurement;

    // Find the first text node that will actually render something.
    const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT);
    let first = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      if (/\S/.test(node.textContent || '')) {
        first = node;
        break;
      }
    }

    const parent = first ? first.parentElement : null;
    if (!first || !parent) {
      return 0;
    }

    // A probe inserted directly into a flex or grid container would become an
    // item of its own, rather than sitting on the line next to the text.
    if (/flex|grid/.test(window.getComputedStyle(parent).display)) {
      return 0;
    }

    const top = TextLayoutMeasurement.makeLineProbe_('top');
    const bottom = TextLayoutMeasurement.makeLineProbe_('bottom');
    parent.insertBefore(top, first);
    parent.insertBefore(bottom, first);

    try {
      const topRect = top.getBoundingClientRect();
      const bottomRect = bottom.getBoundingClientRect();
      // For horizontal text the probes are stacked vertically, and for
      // vertical text they are side by side.  The other axis is zero either
      // way.
      return Math.max(
          Math.abs(bottomRect.top - topRect.top),
          Math.abs(bottomRect.left - topRect.left));
    } finally {
      parent.removeChild(top);
      parent.removeChild(bottom);
    }
  }

  /**
   * Makes an empty inline element, aligned to the top or bottom of whatever
   * line box it is placed in.  See getLineHeight_().
   *
   * The styles are marked important so that nothing in the player's style
   * sheets can give the probe a size, which would change the line it measures.
   *
   * @param {string} verticalAlign Either 'top' or 'bottom'.
   * @return {!HTMLElement}
   * @private
   */
  static makeLineProbe_(verticalAlign) {
    const probe = shaka.util.Dom.createHTMLElement('span');
    const styles = {
      'display': 'inline-block',
      'width': '0',
      'height': '0',
      'margin': '0',
      'padding': '0',
      'border': '0',
      'vertical-align': verticalAlign,
    };
    for (const name in styles) {
      probe.style.setProperty(name, styles[name], 'important');
    }
    return probe;
  }

  /**
   * Converts a rect in viewport coordinates to one relative to the top-left
   * corner of another rect.
   *
   * @param {(!DOMRect|!ClientRect|shaka.test.TextLayoutMeasurement.Rect)} rect
   * @param {(!DOMRect|!ClientRect)} origin
   * @return {shaka.test.TextLayoutMeasurement.Rect}
   * @private
   */
  static relativeTo_(rect, origin) {
    const left = rect.left - origin.left;
    const top = rect.top - origin.top;
    const right = rect.right - origin.left;
    const bottom = rect.bottom - origin.top;
    return {
      left,
      top,
      right,
      bottom,
      width: right - left,
      height: bottom - top,
    };
  }
};

/**
 * @typedef {{
 *   left: number,
 *   top: number,
 *   right: number,
 *   bottom: number,
 *   width: number,
 *   height: number,
 * }}
 */
shaka.test.TextLayoutMeasurement.Rect;

/**
 * @typedef {{
 *   text: string,
 *   rect: shaka.test.TextLayoutMeasurement.Rect,
 *   textRect: ?shaka.test.TextLayoutMeasurement.Rect,
 *   lineHeight: number,
 *   lineCount: number,
 * }}
 *
 * @property {string} text
 *   The rendered text in the box.
 * @property {shaka.test.TextLayoutMeasurement.Rect} rect
 *   The box itself: a WebVTT cue box, or a TTML region.
 * @property {?shaka.test.TextLayoutMeasurement.Rect} textRect
 *   The union of the rendered words inside the box, or null if there are
 *   none.
 * @property {number} lineHeight
 *   The size of the first line box in the direction lines stack, or zero if
 *   it could not be measured.  See getLineHeight_().
 * @property {number} lineCount
 *   The number of lines of horizontal text in the box.
 */
shaka.test.TextLayoutMeasurement.Box;

/**
 * @typedef {{
 *   width: number,
 *   height: number,
 *   boxes: !Array<shaka.test.TextLayoutMeasurement.Box>,
 * }}
 *
 * @property {number} width
 *   The width of the video container.
 * @property {number} height
 *   The height of the video container.
 * @property {!Array<shaka.test.TextLayoutMeasurement.Box>} boxes
 *   The boxes laid out in the video container, in document order.
 */
shaka.test.TextLayoutMeasurement.Layout;

/**
 * The time between the measurements compared by waitForStableLayout().
 *
 * @private {number}
 * @const
 */
shaka.test.TextLayoutMeasurement.SETTLE_INTERVAL_SECONDS_ = 0.5;
