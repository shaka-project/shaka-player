/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('ImagePreloadTask', () => {
  // A 1x1 PNG image.
  const imageUri = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAAB' +
      'CAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  const brokenUri = 'data:image/png;base64,AAAA';

  /** @type {?shaka.ads.ImagePreloadTask} */
  let task;

  beforeEach(() => {
    task = null;
  });

  afterEach(() => {
    task?.release();
  });

  it('loads the image into an element that can be taken', async () => {
    task = new shaka.ads.ImagePreloadTask(imageUri);

    expect(task.getUri()).toBe(imageUri);
    expect(await task.isLoaded()).toBe(true);
    expect(task.hasFailed()).toBe(false);
    const image = task.takeElement();
    expect(image).not.toBeNull();
    expect(image.src).toBe(imageUri);
    expect(image.complete).toBe(true);
    expect(image.naturalWidth).toBe(1);
    // The element is taken only once.
    expect(task.takeElement()).toBeNull();
  });

  it('reports an image that fails to load', async () => {
    task = new shaka.ads.ImagePreloadTask(brokenUri);

    expect(await task.isLoaded()).toBe(false);
    expect(task.hasFailed()).toBe(true);
  });

  it('stops loading when released', async () => {
    task = new shaka.ads.ImagePreloadTask(imageUri);
    task.release();

    expect(await task.isLoaded()).toBe(false);
    expect(task.takeElement()).toBeNull();
  });

  it('keeps a taken element when released', () => {
    task = new shaka.ads.ImagePreloadTask(imageUri);
    const image = task.takeElement();
    task.release();

    expect(image.getAttribute('src')).toBe(imageUri);
  });
});
