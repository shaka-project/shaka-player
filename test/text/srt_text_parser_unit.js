/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('SrtTextParser', () => {
  const Cue = shaka.text.Cue;

  it('supports no cues', () => {
    verifyHelper([],
        '',
        {
          periodStart: 0,
          segmentStart: 0,
          segmentEnd: 0,
          vttOffset: 0,
          isMpegTs: false,
        });
  });

  it('preserves lines and cues with mixed CR, CRLF and LF endings', () => {
    verifyHelper(
        [
          {startTime: 1, endTime: 2, payload: 'One\nTwo'},
          {startTime: 3, endTime: 4, payload: 'Three'},
        ],
        '1\r00:00:01,000 --> 00:00:02,000\rOne\rTwo\r\r\n' +
        '2\r\n00:00:03,000 --> 00:00:04,000\nThree\r\n',
        {
          periodStart: 0,
          segmentStart: 0,
          segmentEnd: 0,
          vttOffset: 0,
          isMpegTs: false,
        });
  });

  it('still accepts Windows files with a doubled CR before LF', () => {
    verifyHelper(
        [{startTime: 1, endTime: 2, payload: 'One'}],
        '1\r\r\n00:00:01,000 --> 00:00:02,000\r\r\nOne\r\r\n',
        {
          periodStart: 0,
          segmentStart: 0,
          segmentEnd: 0,
          vttOffset: 0,
          isMpegTs: false,
        });
  });

  it('handles a blank line at the end of the file', () => {
    verifyHelper(
        [
          {startTime: 20, endTime: 40, payload: 'Test'},
        ],
        '1\n' +
        '00:00:20,000 --> 00:00:40,000\n' +
        'Test\n\n',
        {
          periodStart: 0,
          segmentStart: 0,
          segmentEnd: 0,
          vttOffset: 0,
          isMpegTs: false,
        });
  });

  it('handles no blank line at the end of the file', () => {
    verifyHelper(
        [
          {startTime: 20, endTime: 40, payload: 'Test'},
        ],
        '1\n' +
        '00:00:20,000 --> 00:00:40,000\n' +
        'Test\n',
        {
          periodStart: 0,
          segmentStart: 0,
          segmentEnd: 0,
          vttOffset: 0,
          isMpegTs: false,
        });
  });

  it('handles no newline after the final text payload', () => {
    verifyHelper(
        [
          {startTime: 20, endTime: 40, payload: 'Test'},
        ],
        '1\n' +
        '00:00:20,000 --> 00:00:40,000\n' +
        'Test',
        {
          periodStart: 0,
          segmentStart: 0,
          segmentEnd: 0,
          vttOffset: 0,
          isMpegTs: false,
        });
  });

  it('supports whitespace on the lines between cues', () => {
    verifyHelper(
        [
          {startTime: 20, endTime: 40, payload: 'Test'},
          {startTime: 40, endTime: 50, payload: 'Test2'},
          {startTime: 50, endTime: 60, payload: 'Test3'},
        ],
        '1\n' +
        '00:00:20,000 --> 00:00:40,000\n' +
        'Test\n' +
        ' \n' +
        '2\n' +
        '00:00:40,000 --> 00:00:50,000\n' +
        'Test2\n' +
        '\t\n' +
        '3\n' +
        '00:00:50,000 --> 00:01:00,000\n' +
        'Test3',
        {
          periodStart: 0,
          segmentStart: 0,
          segmentEnd: 0,
          vttOffset: 0,
          isMpegTs: false,
        });
  });

  it('supports multiple cues', () => {
    verifyHelper(
        [
          {startTime: 20, endTime: 40, payload: 'Test'},
          {startTime: 40, endTime: 50, payload: 'Test2'},
        ],
        '1\n' +
        '00:00:20,000 --> 00:00:40,000\n' +
        'Test\n\n' +
        '2\n' +
        '00:00:40,000 --> 00:00:50,000\n' +
        'Test2',
        {
          periodStart: 0,
          segmentStart: 0,
          segmentEnd: 0,
          vttOffset: 0,
          isMpegTs: false,
        });
  });

  it('supports a dot as the milliseconds separator', () => {
    verifyHelper(
        [
          {startTime: 20.5, endTime: 40.25, payload: 'Test'},
          {startTime: 41, endTime: 50, payload: 'Test2'},
        ],
        '1\n' +
        '00:00:20.500 --> 00:00:40.250\n' +
        'Test\n\n' +
        '2\n' +
        '00:41.000 --> 00:50.000\n' +
        'Test2',
        {
          periodStart: 0,
          segmentStart: 0,
          segmentEnd: 0,
          vttOffset: 0,
          isMpegTs: false,
        });
  });

  it('supports payload stylized', () => {
    verifyHelper(
        [
          {
            startTime: 10,
            endTime: 20,
            payload: '',
            nestedCues: [
              {
                startTime: 10,
                endTime: 20,
                payload: 'Test',
                fontWeight: Cue.fontWeight.BOLD,
              },
              {
                startTime: 10,
                endTime: 20,
                payload: ' Unstyled',
              },
            ],
          },
          {
            startTime: 20,
            endTime: 30,
            payload: '',
            nestedCues: [
              {
                startTime: 20,
                endTime: 30,
                payload: 'Test2',
                fontStyle: Cue.fontStyle.ITALIC,
              },
            ],
          },
          {
            startTime: 30,
            endTime: 40,
            payload: '',
            nestedCues: [
              {
                startTime: 30,
                endTime: 40,
                payload: 'Test3',
                textDecoration: [Cue.textDecoration.UNDERLINE],
              },
            ],
          },
          {
            startTime: 40,
            endTime: 50,
            payload: '',
            nestedCues: [
              {
                startTime: 40,
                endTime: 50,
                payload: 'Test4',
                color: 'red',
              },
            ],
          },
          {
            startTime: 50,
            endTime: 60,
            payload: '',
            nestedCues: [
              {
                startTime: 50,
                endTime: 60,
                payload: 'Hex color',
                color: 'yellow',
              },
            ],
          },
          {
            startTime: 60,
            endTime: 70,
            payload: 'Unknown color',
          },
          {
            startTime: 70,
            endTime: 80,
            payload: 'Aligned bottom-left',
            line: -1,
            lineInterpretation: Cue.lineInterpretation.LINE_NUMBER,
            textAlign: 'left',
          },
          {
            startTime: 80,
            endTime: 90,
            payload: 'Positioned cue',
            line: 50,
            position: 50,
          },
        ],
        '1\n' +
        '00:00:10,000 --> 00:00:20,000\n' +
        '{b}Test{/b} Unstyled\n\n' +
        '2\n' +
        '00:00:20,000 --> 00:00:30,000\n' +
        '{i}Test2{/i}\n\n' +
        '3\n' +
        '00:00:30,000 --> 00:00:40,000\n' +
        '{u}Test3{/u}\n\n' +
        '4\n' +
        '00:00:40,000 --> 00:00:50,000\n' +
        '<font color="red">Test4</font>\n\n' +
        '5\n' +
        '00:00:50,000 --> 00:01:00,000\n' +
        '<font color="#FFFF00">Hex color</font>\n\n' +
        '6\n' +
        '00:01:00,000 --> 00:01:10,000\n' +
        '<font color="unknown">Unknown color</font>\n\n' +
        '7\n' +
        '00:01:10,000 --> 00:01:20,000\n' +
        '{\\an1}Aligned bottom-left\n\n' +
        '8\n' +
        '00:01:20,000 --> 00:01:30,000\n' +
        '{\\pos(960,540)}Positioned cue',
        {
          periodStart: 0,
          segmentStart: 0,
          segmentEnd: 0,
          vttOffset: 0,
          isMpegTs: false,
        });
  });

  it('keeps colors when nested font tags have no known color', () => {
    verifyHelper(
        [
          {
            startTime: 10,
            endTime: 20,
            payload: '',
            nestedCues: [
              {
                startTime: 10,
                endTime: 20,
                payload: 'Red unknown face still red',
                color: 'red',
              },
            ],
          },
        ],
        '1\n' +
        '00:00:10,000 --> 00:00:20,000\n' +
        '<font color="red">Red <font color="unknown">unknown</font>' +
        '<font face="Arial"> face</font> still red</font>',
        {
          periodStart: 0,
          segmentStart: 0,
          segmentEnd: 0,
          vttOffset: 0,
          isMpegTs: false,
        });
  });

  /**
   * @param {!Array} cues
   * @param {string} text
   * @param {shaka.extern.TextParser.TimeContext} time
   */
  function verifyHelper(cues, text, time) {
    const BufferUtils = shaka.util.BufferUtils;
    const StringUtils = shaka.util.StringUtils;

    const data = BufferUtils.toUint8(StringUtils.toUTF8(text));

    const parser = new shaka.text.SrtTextParser();
    const result = parser.parseMedia(data, time, null, []);

    const expected = cues.map((cue) => {
      if (cue.nestedCues) {
        cue.nestedCues = cue.nestedCues.map(
            (nestedCue) => jasmine.objectContaining(nestedCue));
      }
      return jasmine.objectContaining(cue);
    });
    expect(result).toEqual(expected);
  }
});
