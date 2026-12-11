/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

goog.provide('shaka.util.TimeUtils');


shaka.util.TimeUtils = class {
  /**
   * Convert Ntp ntpTimeStamp to UTC Time
   *
   * @param {number} ntpTimeStamp
   * @return {number} utcTime
   */
  static convertNtp(ntpTimeStamp) {
    const start = Date.UTC(1900, 0, 1, 0, 0, 0, 0);
    return new Date(start + ntpTimeStamp).getTime();
  }
};


/**
 * Returns a monotonic time, in milliseconds, to measure intervals.  Unlike
 * Date.now(), it does not jump when the system clock changes, and it has a
 * sub-millisecond resolution.  It is not a wall-clock time: don't compare it
 * with dates, store it, or send it outside the page.
 *
 * The implementation is selected once, at load time, instead of checking for
 * API support on every call.  Some old devices, such as some smart TVs, lack
 * performance.now(), so we fall back to Date.now() there.
 *
 * @type {function(): number}
 */
shaka.util.TimeUtils.now = (window.performance && window.performance.now) ?
    () => window.performance.now() :
    () => Date.now();
