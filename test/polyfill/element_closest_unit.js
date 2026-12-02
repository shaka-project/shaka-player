/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('ElementClosest polyfill', () => {
  /* eslint-disable no-restricted-syntax */
  const proto = /** @type {!Object} */ (Element.prototype);
  /* eslint-enable no-restricted-syntax */
  const originalClosest = proto['closest'];

  /** @type {!HTMLElement} */
  let outer;
  /** @type {!HTMLElement} */
  let inner;
  /** @type {!HTMLElement} */
  let leaf;

  beforeEach(() => {
    // Use the polyfill on every browser.
    delete proto['closest'];
    shaka.polyfill.ElementClosest.install();

    outer = shaka.util.Dom.createHTMLElement('div');
    outer.classList.add('outer');
    inner = shaka.util.Dom.createHTMLElement('span');
    inner.classList.add('inner');
    leaf = shaka.util.Dom.createHTMLElement('b');
    outer.appendChild(inner);
    inner.appendChild(leaf);
  });

  afterEach(() => {
    proto['closest'] = originalClosest;
  });

  it('finds the element itself', () => {
    expect(inner.closest('.inner')).toBe(inner);
  });

  it('finds the closest ancestor', () => {
    expect(leaf.closest('.inner')).toBe(inner);
    expect(leaf.closest('div')).toBe(outer);
    // A list of selectors.
    expect(leaf.closest('div, span')).toBe(inner);
  });

  it('returns null when nothing matches', () => {
    expect(leaf.closest('.missing')).toBe(null);
  });

  it('works out of the page', () => {
    expect(document.contains(outer)).toBe(false);
    expect(leaf.closest('.outer')).toBe(outer);
  });

  it('does not replace the native method', () => {
    proto['closest'] = originalClosest;
    shaka.polyfill.ElementClosest.install();
    expect(proto['closest']).toBe(originalClosest);
  });
});
