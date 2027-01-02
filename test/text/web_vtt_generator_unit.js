/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('WebVttGenerator', () => {
  it('supports no cues', () => {
    verifyHelper([], [], 'WEBVTT\n\n');
  });

  it('preserves adjacent millisecond boundaries', () => {
    verifyHelper(
        [new shaka.text.Cue(1, 1.001, 'A'),
          new shaka.text.Cue(1.001, 1.003, 'B')],
        [],
        'WEBVTT\n\n' +
        '00:00:01.000 --> 00:00:01.001 align:middle\nA\n\n' +
        '00:00:01.001 --> 00:00:01.003 align:middle\nB\n\n');
  });

  it('carries rounded times after an ad break', () => {
    verifyHelper(
        [new shaka.text.Cue(58.9999, 3598.9999, 'A')],
        [{start: 10, end: 11}],
        'WEBVTT\n\n00:01:00.000 --> 01:00:00.000 align:middle\nA\n\n');
  });

  it('convert cues to WebVTT', () => {
    const shakaCue1 = new shaka.text.Cue(20, 40, 'Test');
    shakaCue1.textAlign = shaka.text.Cue.textAlign.LEFT;
    shakaCue1.writingMode = shaka.text.Cue.writingMode.VERTICAL_LEFT_TO_RIGHT;
    shakaCue1.color = 'red';
    shakaCue1.backgroundColor = '#f0f';
    const shakaCue2 = new shaka.text.Cue(40, 50, 'Test2');
    shakaCue2.textAlign = shaka.text.Cue.textAlign.RIGHT;
    shakaCue2.writingMode = shaka.text.Cue.writingMode.VERTICAL_RIGHT_TO_LEFT;
    shakaCue2.color = '#00ff00ff';
    shakaCue2.backgroundColor = 'rgba(0,255,0,1)';
    const shakaCue3 = new shaka.text.Cue(50, 51, 'Test3');
    shakaCue3.textAlign = shaka.text.Cue.textAlign.CENTER;
    shakaCue3.color = 'rgb(255,255,0)';
    shakaCue3.backgroundColor = '#00ffff';
    const shakaCue4 = new shaka.text.Cue(52, 53, 'Test4');
    shakaCue4.textAlign = shaka.text.Cue.textAlign.START;
    const shakaCue5 = new shaka.text.Cue(53, 54, 'Test5');
    shakaCue5.textAlign = shaka.text.Cue.textAlign.END;

    const adCuePoints = [];

    verifyHelper(
        [
          shakaCue1,
          shakaCue2,
          shakaCue3,
          shakaCue4,
          shakaCue5,
        ],
        adCuePoints,
        'WEBVTT\n\n' +
        '00:00:20.000 --> 00:00:40.000 align:left vertical:lr\n' +
        '<c.red.bg_magenta>Test</c>\n\n' +
        '00:00:40.000 --> 00:00:50.000 align:right vertical:rl\n' +
        '<c.lime.bg_lime>Test2</c>\n\n' +
        '00:00:50.000 --> 00:00:51.000 align:middle\n' +
        '<c.yellow.bg_cyan>Test3</c>\n\n' +
        '00:00:52.000 --> 00:00:53.000 align:start\n' +
        'Test4\n\n' +
        '00:00:53.000 --> 00:00:54.000 align:end\n' +
        'Test5\n\n');
  });

  it('creates style tags for cues with underline/italics/bold', () => {
    const shakaCue = new shaka.text.Cue(10, 20, '');

    // First cue is underlined and italicized.
    const nestedCue1 = new shaka.text.Cue(10, 20, 'Test1');
    nestedCue1.fontStyle = shaka.text.Cue.fontStyle.ITALIC;
    nestedCue1.textDecoration.push(shaka.text.Cue.textDecoration.UNDERLINE);

    // Second cue is italicized and bolded.
    const nestedCue2 = new shaka.text.Cue(10, 20, 'Test2');
    nestedCue2.fontStyle = shaka.text.Cue.fontStyle.ITALIC;
    nestedCue2.fontWeight = shaka.text.Cue.fontWeight.BOLD;

    // Third cue has no bold, italics, or underline.
    const nestedCue3 = new shaka.text.Cue(10, 20, 'Test3');

    // Fourth cue is only underlined.
    const nestedCue4 = new shaka.text.Cue(10, 20, 'Test4');
    nestedCue4.textDecoration.push(shaka.text.Cue.textDecoration.UNDERLINE);

    shakaCue.nestedCues = [nestedCue1, nestedCue2, nestedCue3, nestedCue4];

    const adCuePoints = [];

    verifyHelper(
        [shakaCue],
        adCuePoints,
        'WEBVTT\n\n' +
        '00:00:10.000 --> 00:00:20.000 align:middle\n' +
        '<i><u>Test1</u></i><b><i>Test2</i></b>Test3<u>Test4</u>\n\n');
  });

  it('escapes a less-than sign that does not start a tag', () => {
    verifyHelper(
        [new shaka.text.Cue(20, 40, 'I <3 R&D')],
        [],
        'WEBVTT\n\n' +
        '00:00:20.000 --> 00:00:40.000 align:middle\n' +
        'I &lt;3 R&D\n\n');
  });

  it('computes the time with ad cue points', () => {
    const shakaCue1 = new shaka.text.Cue(20, 30, 'Test');
    shakaCue1.textAlign = shaka.text.Cue.textAlign.LEFT;
    shakaCue1.writingMode = shaka.text.Cue.writingMode.VERTICAL_LEFT_TO_RIGHT;
    const shakaCue2 = new shaka.text.Cue(40, 50, 'Test2');
    shakaCue2.textAlign = shaka.text.Cue.textAlign.RIGHT;
    shakaCue2.writingMode = shaka.text.Cue.writingMode.VERTICAL_RIGHT_TO_LEFT;
    const shakaCue3 = new shaka.text.Cue(50, 51, 'Test3');
    shakaCue3.textAlign = shaka.text.Cue.textAlign.CENTER;
    const shakaCue4 = new shaka.text.Cue(52, 53, 'Test4');
    shakaCue4.textAlign = shaka.text.Cue.textAlign.START;
    const shakaCue5 = new shaka.text.Cue(53, 54, 'Test5');
    shakaCue5.textAlign = shaka.text.Cue.textAlign.END;

    const adCuePoints = [
      {
        start: 0,
        end: 10,
      },
      {
        start: 35,
        end: 45,
      },
    ];

    verifyHelper(
        [
          shakaCue1,
          shakaCue2,
          shakaCue3,
          shakaCue4,
          shakaCue5,
        ],
        adCuePoints,
        'WEBVTT\n\n' +
        '00:00:30.000 --> 00:00:40.000 align:left vertical:lr\n' +
        'Test\n\n' +
        '00:01:00.000 --> 00:01:10.000 align:right vertical:rl\n' +
        'Test2\n\n' +
        '00:01:10.000 --> 00:01:11.000 align:middle\n' +
        'Test3\n\n' +
        '00:01:12.000 --> 00:01:13.000 align:start\n' +
        'Test4\n\n' +
        '00:01:13.000 --> 00:01:14.000 align:end\n' +
        'Test5\n\n');
  });

  /**
   * @param {!Array} cues
   * @param {!Array} adCuePoints
   * @param {string} text
   */
  function verifyHelper(cues, adCuePoints, text) {
    const result = shaka.text.WebVttGenerator.convert(cues, adCuePoints);
    expect(text).toBe(result);
  }
});
