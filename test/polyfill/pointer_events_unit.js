/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('PointerEvents polyfill', () => {
  const PointerEvents = shaka.polyfill.PointerEvents;

  /** @type {!HTMLElement} */
  let container;
  /** @type {!HTMLElement} */
  let target;
  /** @type {!HTMLElement} */
  let other;
  /** @type {!Array<string>} */
  let types;
  /** @type {!Array<!PointerEvent>} */
  let pointerEvents;

  const allTypes = [
    'pointerdown', 'pointermove', 'pointerup', 'pointerover', 'pointerout',
    'pointerenter', 'pointerleave', 'gotpointercapture', 'lostpointercapture',
    'mousedown', 'mousemove', 'mouseup', 'click',
  ];

  /** @param {!Event} event */
  const record = (event) => {
    types.push(event.type);
    // Also lostpointercapture.
    if (event.type.includes('pointer')) {
      pointerEvents.push(/** @type {!PointerEvent} */ (event));
    }
  };

  beforeEach(() => {
    // Use the polyfill on every browser.  Where the browser has no Pointer
    // Events, it is already installed.
    PointerEvents.uninstall();
    PointerEvents.installPolyfill();

    container = shaka.util.Dom.createHTMLElement('div');
    target = shaka.util.Dom.createHTMLElement('div');
    other = shaka.util.Dom.createHTMLElement('div');
    container.appendChild(target);
    container.appendChild(other);
    document.body.appendChild(container);

    types = [];
    pointerEvents = [];
    for (const type of allTypes) {
      target.addEventListener(type, record);
    }
  });

  afterEach(() => {
    document.body.removeChild(container);
    PointerEvents.uninstall();
    // Leave it installed where the browser needs it.
    PointerEvents.install();
  });

  /**
   * @param {string} type
   * @param {!EventTarget} eventTarget
   * @param {number=} button
   * @return {boolean} False if the event was cancelled.
   */
  function dispatchMouse(type, eventTarget, button = 0) {
    return eventTarget.dispatchEvent(new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      clientX: 10,
      clientY: 20,
      button,
    }));
  }

  /**
   * @param {string} type
   * @return {!PointerEvent}
   */
  function getPointerEvent(type) {
    const event = pointerEvents.find((e) => e.type == type);
    expect(event).toBeDefined();
    return /** @type {!PointerEvent} */ (event);
  }

  it('creates pointer events', () => {
    const event = new PointerEvent('pointerdown', {
      pointerId: 3,
      pointerType: 'pen',
      clientX: 10,
      button: 0,
      buttons: 1,
      bubbles: true,
    });
    expect(event instanceof PointerEvent).toBe(true);
    expect(event instanceof MouseEvent).toBe(true);
    expect(event.type).toBe('pointerdown');
    expect(event.pointerId).toBe(3);
    expect(event.pointerType).toBe('pen');
    expect(event.clientX).toBe(10);
    expect(event.buttons).toBe(1);
    expect(event.bubbles).toBe(true);
    // The defaults.
    expect(event.width).toBe(1);
    expect(event.height).toBe(1);
    expect(event.pressure).toBe(0);
    expect(event.isPrimary).toBe(false);

    expect(new PointerEvent('pointermove').pointerType).toBe('');
  });

  it('dispatches pointer events before the mouse events', () => {
    dispatchMouse('mousedown', target);
    dispatchMouse('mouseup', target);
    dispatchMouse('click', target);
    expect(types).toEqual(
        ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']);

    const down = getPointerEvent('pointerdown');
    expect(down.pointerId).toBe(1);
    expect(down.pointerType).toBe('mouse');
    expect(down.isPrimary).toBe(true);
    expect(down.button).toBe(0);
    expect(down.buttons).toBe(1);
    expect(down.pressure).toBe(0.5);
    expect(down.clientX).toBe(10);
    expect(down.clientY).toBe(20);
    expect(down.bubbles).toBe(true);
    expect(down.cancelable).toBe(true);

    const up = getPointerEvent('pointerup');
    expect(up.button).toBe(0);
    expect(up.buttons).toBe(0);
    expect(up.pressure).toBe(0);
  });

  it('reports moves with no button', () => {
    dispatchMouse('mousemove', target);
    dispatchMouse('mousedown', target);
    dispatchMouse('mousemove', target);
    const moves = pointerEvents.filter((e) => e.type == 'pointermove');
    expect(moves.length).toBe(2);
    expect(moves[0].button).toBe(-1);
    expect(moves[0].buttons).toBe(0);
    expect(moves[1].button).toBe(-1);
    expect(moves[1].buttons).toBe(1);
  });

  it('reports another button pressed or released as a move', () => {
    dispatchMouse('mousedown', target, /* button= */ 0);
    dispatchMouse('mousedown', target, /* button= */ 2);
    dispatchMouse('mouseup', target, /* button= */ 2);
    dispatchMouse('mouseup', target, /* button= */ 0);
    expect(pointerEvents.map((e) => e.type)).toEqual(
        ['pointerdown', 'pointermove', 'pointermove', 'pointerup']);
    expect(pointerEvents.map((e) => e.button)).toEqual([0, 2, 2, 0]);
    expect(pointerEvents.map((e) => e.buttons)).toEqual([1, 3, 1, 0]);
  });

  it('ignores the release of a button pressed outside of the page', () => {
    dispatchMouse('mouseup', target);
    expect(types).toEqual(['mouseup']);
  });

  it('cancels the mouse events when pointerdown is cancelled', () => {
    target.addEventListener('pointerdown', (e) => e.preventDefault());
    dispatchMouse('mousedown', target);
    dispatchMouse('mousemove', target);
    dispatchMouse('mouseup', target);
    dispatchMouse('click', target);
    expect(types).toEqual(
        ['pointerdown', 'pointermove', 'pointerup', 'click']);

    // The next press is not cancelled by this one.
    types = [];
    dispatchMouse('mousemove', target);
    expect(types).toEqual(['pointermove', 'mousemove']);
  });

  it('cancels the default actions of the mouse events', () => {
    // A press that is not cancelled keeps them.
    expect(dispatchMouse('mousedown', target)).toBe(true);
    expect(dispatchMouse('mouseup', target)).toBe(true);

    // The range inputs do not follow the pointer, and the focus does not
    // move, as in browsers.
    target.addEventListener('pointerdown', (e) => e.preventDefault());
    expect(dispatchMouse('mousedown', target)).toBe(false);
    expect(dispatchMouse('mousemove', target)).toBe(false);
    expect(dispatchMouse('mouseup', target)).toBe(false);
    // The click is not cancelled.
    expect(dispatchMouse('click', target)).toBe(true);
  });

  it('translates the boundary events', () => {
    for (const type of ['pointerover', 'pointerenter']) {
      container.addEventListener(type, record);
    }
    dispatchMouse('mouseover', target);
    // mouseenter does not bubble, like pointerenter.
    target.dispatchEvent(new MouseEvent('mouseenter', {bubbles: false}));

    const over = pointerEvents.filter((e) => e.type == 'pointerover');
    // On the target, and then on the container.
    expect(over.length).toBe(2);
    expect(over[0].bubbles).toBe(true);

    const enter = pointerEvents.filter((e) => e.type == 'pointerenter');
    expect(enter.length).toBe(1);
    expect(enter[0].bubbles).toBe(false);
    expect(enter[0].cancelable).toBe(false);
  });

  describe('pointer capture', () => {
    beforeEach(() => {
      other.addEventListener('pointermove', record);
      other.addEventListener('pointerup', record);
    });

    it('sends the events to the element that captured the pointer', () => {
      target.addEventListener('pointerdown', (e) => {
        const event = /** @type {!PointerEvent} */ (e);
        target.setPointerCapture(event.pointerId);
        expect(target.hasPointerCapture(event.pointerId)).toBe(true);
      });
      dispatchMouse('mousedown', target);
      dispatchMouse('mousemove', other);
      dispatchMouse('mouseup', other);
      expect(types).toEqual([
        'pointerdown', 'mousedown', 'pointermove', 'pointerup',
        'lostpointercapture',
      ]);
      for (const event of pointerEvents) {
        expect(event.target).toBe(target);
      }
      expect(target.hasPointerCapture(1)).toBe(false);

      // The pointer is no longer captured.
      types = [];
      dispatchMouse('mousemove', other);
      expect(types).toEqual(['pointermove']);
      expect(pointerEvents[pointerEvents.length - 1].target).toBe(other);
    });

    it('releases the capture with the next event', () => {
      dispatchMouse('mousedown', target);
      target.setPointerCapture(1);
      dispatchMouse('mousemove', other);
      target.releasePointerCapture(1);
      expect(target.hasPointerCapture(1)).toBe(false);
      dispatchMouse('mousemove', other);
      expect(types).toEqual([
        'pointerdown', 'mousedown', 'pointermove', 'lostpointercapture',
        'pointermove',
      ]);
      expect(pointerEvents[pointerEvents.length - 1].target).toBe(other);
    });

    it('does not capture a pointer with no button pressed', () => {
      target.setPointerCapture(1);
      expect(target.hasPointerCapture(1)).toBe(false);
    });

    it('fails for an unknown pointer', () => {
      expect(() => target.setPointerCapture(5)).toThrow(
          jasmine.objectContaining({name: 'NotFoundError'}));
      expect(() => target.releasePointerCapture(5)).toThrow(
          jasmine.objectContaining({name: 'NotFoundError'}));
    });

    it('fails for an element out of the page', () => {
      dispatchMouse('mousedown', target);
      const detached = shaka.util.Dom.createHTMLElement('div');
      expect(() => detached.setPointerCapture(1)).toThrow(
          jasmine.objectContaining({name: 'InvalidStateError'}));
    });

    it('is lost when the element leaves the page', () => {
      const onLost = jasmine.createSpy('lostpointercapture');
      const listener = shaka.test.Util.spyFunc(onLost);
      document.addEventListener('lostpointercapture', listener);
      try {
        dispatchMouse('mousedown', target);
        target.setPointerCapture(1);
        dispatchMouse('mousemove', target);
        container.removeChild(target);
        dispatchMouse('mousemove', other);
        expect(onLost).toHaveBeenCalledTimes(1);
        expect(onLost.calls.argsFor(0)[0].target).toBe(document);
        expect(pointerEvents[pointerEvents.length - 1].type)
            .toBe('pointermove');
        // The last move went to the other element.
        expect(types.filter((type) => type == 'pointermove').length).toBe(2);
      } finally {
        document.removeEventListener('lostpointercapture', listener);
        container.appendChild(target);
      }
    });
  });

  describe('after a touch', () => {
    beforeEach(() => {
      jasmine.clock().install();
      jasmine.clock().mockDate(new Date(1000000));
    });

    afterEach(() => {
      jasmine.clock().uninstall();
    });

    it('reports the mouse events as a touch pointer', () => {
      target.dispatchEvent(new Event('touchstart', {bubbles: true}));
      target.dispatchEvent(new Event('touchend', {bubbles: true}));
      dispatchMouse('mousedown', target);
      dispatchMouse('mouseup', target);
      const down = getPointerEvent('pointerdown');
      expect(down.pointerType).toBe('touch');
      expect(down.pointerId).toBe(2);
      expect(getPointerEvent('pointerup').pointerType).toBe('touch');

      // A real mouse, a while later.
      jasmine.clock().tick(2000);
      pointerEvents = [];
      dispatchMouse('mousedown', target);
      expect(getPointerEvent('pointerdown').pointerType).toBe('mouse');
      expect(getPointerEvent('pointerdown').pointerId).toBe(1);
    });

    it('keeps the type until the buttons are released', () => {
      dispatchMouse('mousedown', target);
      target.dispatchEvent(new Event('touchstart', {bubbles: true}));
      dispatchMouse('mouseup', target);
      expect(getPointerEvent('pointerup').pointerType).toBe('mouse');
    });
  });
});
