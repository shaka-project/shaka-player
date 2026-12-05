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

  /**
   * Returns the time from a clock that only moves forward, for measuring how
   * long something takes.  Unlike Date.now(), it does not jump when the system
   * clock is set, so it must not be compared with a date.
   *
   * @return {number} The time, in milliseconds.
   */
  static monotonicNow() {
    // Some old devices, such as some smart TVs, lack performance.now().
    return window.performance && window.performance.now ?
        window.performance.now() : Date.now();
  }
};
