/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

/**
 * Add a set of http plugin tests, for the given scheme plugin.
 *
 * @param {boolean} usingFetch True if this should use fetch, false otherwise.
 */
function httpPluginTests(usingFetch) {
  // Neither plugin uses the request type, so this is arbitrary.
  const requestType = shaka.net.NetworkingEngine.RequestType.MANIFEST;
  const Util = shaka.test.Util;

  // A dummy progress callback.
  const progressUpdated = (elapsedMs, bytes, bytesRemaining) => {};

  // A dummy headers callback.
  const headersReceived = (headers) => {};

  /** @type {shaka.extern.RetryParameters} */
  let retryParameters;

  /** @type {shaka.extern.SchemePlugin} */
  let plugin;

  beforeAll(() => {
    plugin = usingFetch ? shaka.net.HttpFetchPlugin.parse :
                          shaka.net.HttpXHRPlugin.parse;

    if (usingFetch) {
      // Install the mock only briefly in the global namespace, to get a handle
      // to the mocked fetch implementation.
      jasmine.Fetch.install();
      const MockFetch = window.fetch;
      const MockAbortController = window.AbortController;
      const MockHeaders = window.Headers;
      jasmine.Fetch.uninstall();
      // Now plug this mock into HttpRequest directly, so it does not interfere
      // with other requests, such as those made by karma frameworks like
      // source-map-support.
      shaka.net.HttpFetchPlugin['fetch_'] = MockFetch;
      shaka.net.HttpFetchPlugin['AbortController_'] = MockAbortController;
      shaka.net.HttpFetchPlugin['Headers_'] = MockHeaders;
    } else {
      // Install the mock only briefly in the global namespace, to get a handle
      // to the mocked XHR implementation.
      jasmine.Ajax.install();
      const JasmineXHRMock = window.XMLHttpRequest;
      jasmine.Ajax.uninstall();

      // Wrap event handlers to catch errors
      // eslint-disable-next-line no-restricted-syntax
      const MockXHR = function() {
        const instance = new JasmineXHRMock();
        // eslint-disable-next-line no-restricted-syntax
        const setRequestHeader = instance.setRequestHeader.bind(instance);
        instance.setRequestHeader = (key, value) => {
          if ([...value].some((c) => c.charCodeAt(0) > 255)) {
            throw new Error('Invalid character in header value');
          }
          setRequestHeader(key, value);
        };

        const events = ['abort', 'load', 'error', 'timeout', 'progress'];
        for (const eventName of events) {
          const eventHandlerName = 'on' + eventName;
          let eventHandler = null;

          Object.defineProperty(instance, eventHandlerName, {
            set: (callback) => {
              eventHandler = (event) => {
                // If an event handler throws, the test should fail, since
                // errors should be passed as reasons to `reject()`. Otherwise
                // we would leave the Promise in a pending state.
                try {
                  callback(event);
                } catch (error) {  // eslint-disable-line no-restricted-syntax
                  fail(
                      'Uncaught error in XMLHttpRequest#' + eventHandlerName +
                      ', ' + error.message);
                }
              };
            },
            get: () => eventHandler,
          });
        }

        return instance;
      };


      // Now plug this mock into HttpRequest directly, so it does not interfere
      // with other requests, such as those made by karma frameworks like
      // source-map-support.
      shaka.net.HttpXHRPlugin['Xhr_'] = MockXHR;
    }

    stubRequest('https://foo.bar/').andReturn({
      'response': new ArrayBuffer(10),
      'status': 200,
      'responseHeaders': {'FOO': 'BAR'},
    });
    stubRequest('https://foo.bar/202').andReturn({
      'response': new ArrayBuffer(0),
      'status': 202,
    });
    stubRequest('https://foo.bar/204').andReturn({
      'response': new ArrayBuffer(10),
      'status': 204,
      'responseHeaders': {'FOO': 'BAR'},
    });
    stubRequest('https://foo.bar/withemptyline').andReturn({
      'response': new ArrayBuffer(10),
      'status': 200,
      'responseHeaders': {'\nFOO': 'BAR'},
    });
    stubRequest('https://foo.bar/302').andReturn({
      'response': new ArrayBuffer(10),
      'status': 200,
      'responseHeaders': {'FOO': 'BAR'},
      'responseURL': 'https://foo.bar/after/302',
    });
    stubRequest('https://foo.bar/401').andReturn({
      'response': new ArrayBuffer(0),
      'status': 401,
    });
    stubRequest('https://foo.bar/403').andReturn({
      'response': new ArrayBuffer(0),
      'status': 403,
    });
    stubRequest('https://foo.bar/404').andReturn({
      'response': shaka.util.BufferUtils.toArrayBuffer(
          new Uint8Array([65, 66, 67])),  // "ABC"
      'status': 404,
      'responseHeaders': {'FOO': 'BAR'},
    });
    stubRequest('https://foo.bar/cache').andReturn({
      'response': new ArrayBuffer(0),
      'status': 200,
      'responseHeaders': {'X-Shaka-From-Cache': 'true'},
    });

    stubRequest('https://foo.bar/timeout').andTimeout();
    stubRequest('https://foo.bar/error').andError();

    retryParameters = shaka.net.NetworkingEngine.defaultRetryParameters();
    retryParameters.timeout = 4000;
  });

  afterAll(() => {
    if (usingFetch) {
      shaka.net.HttpFetchPlugin['fetch_'] = window.fetch;
      shaka.net.HttpFetchPlugin['AbortController_'] = window.AbortController;
      shaka.net.HttpFetchPlugin['Headers_'] = window.Headers;
    } else {
      shaka.net.HttpXHRPlugin['Xhr_'] = window.XMLHttpRequest;
    }
  });

  it('sets the correct fields', async () => {
    const request = shaka.net.NetworkingEngine.makeRequest(
        ['https://foo.bar/'], retryParameters);
    request.allowCrossSiteCredentials = true;
    request.method = 'POST';
    request.headers['BAZ'] = '123';

    await plugin(
        request.uris[0], request, requestType, progressUpdated, headersReceived,
        {})
        .promise;

    const actual = mostRecentRequest();
    expect(actual).toBeTruthy();
    expect(actual.url).toBe(request.uris[0]);
    expect(actual.method).toBe(request.method);
    expect(actual.withCredentials).toBe(true);
    // Headers are normalized into lowercase, so 'BAZ' becomes 'baz'.
    expect(actual.requestHeaders['baz']).toBe('123');
  });

  if (usingFetch) {
    // Regression test for an issue with Edge, where Fetch fails if the body
    // is set to null but succeeds on undefined.
    it('sets a request\'s null body to undefined', async () => {
      const request = shaka.net.NetworkingEngine.makeRequest(
          ['https://foo.bar/'], retryParameters);
      request.body = null;
      request.method = 'GET';

      await plugin(request.uris[0], request, requestType, progressUpdated,
          headersReceived, {}).promise;

      const actual = jasmine.Fetch.requests.mostRecent();
      expect(actual).toBeTruthy();
      expect(actual.body).toBeUndefined();
    });

    it('succeeds and triggers the chunked stream data callback', async () => {
      const uri = 'https://foo.bar/';
      // streamDataCallback should get called to handle the ReadableStream
      // chunked data.
      const streamDataCallback = jasmine.createSpy('streamDataCallback');

      const request = shaka.net.NetworkingEngine.makeRequest(
          [uri], retryParameters, Util.spyFunc(streamDataCallback));
      const response = await plugin(
          uri, request, requestType, progressUpdated, headersReceived, {})
          .promise;

      expect(mostRecentRequest().url).toBe(uri);
      expect(response).toBeTruthy();
      expect(streamDataCallback).toHaveBeenCalledTimes(1);
    });

    it('does not stream the body of an error response', async () => {
      // An error body (e.g. a 404 page for a low-latency segment requested
      // before it is available) is not media. The callback's state outlives
      // this attempt, so if a retry succeeds, the error body would be parsed
      // together with the real segment.
      const uri = 'https://foo.bar/404';
      const streamDataCallback = jasmine.createSpy('streamDataCallback');

      const request = shaka.net.NetworkingEngine.makeRequest(
          [uri], retryParameters, Util.spyFunc(streamDataCallback));
      const expected = new shaka.util.Error(
          shaka.util.Error.Severity.RECOVERABLE,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.BAD_HTTP_STATUS,
          uri, 404, 'ABC', {'foo': 'BAR'}, requestType, uri);
      await expectAsync(plugin(
          uri, request, requestType, progressUpdated, headersReceived, {})
          .promise).toBeRejectedWith(expected);

      expect(streamDataCallback).not.toHaveBeenCalled();
    });

    /**
     * Byte streams can be constructed since Chrome 89, but the plugin is
     * supported from Chrome 66.
     *
     * @return {boolean}
     */
    function byteStreams() {
      try {
        // eslint-disable-next-line no-new
        new ReadableStream({type: 'bytes'});
        return true;
      } catch (e) {  // eslint-disable-line no-restricted-syntax
        return false;
      }
    }
    const streams = () => shaka.net.HttpFetchPlugin.isSupported();

    filterDescribe('with a body in chunks', streams, () => {
      /** @type {function(string, !RequestInit)} */
      let mockFetch;
      /** @type {?} */
      let originalByobReader;
      /** @type {?jasmine.Spy} */
      let byobRead;

      /** @type {!Array<!Uint8Array>} */
      const chunks = [
        new Uint8Array([1, 2, 3]),
        new Uint8Array([4, 5]),
        new Uint8Array([6, 7, 8, 9]),
      ];
      const fullBody = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9]);

      // Fetch bodies are byte streams where BYOB readers are supported for
      // them.
      const byobSupported = !!window.ReadableStreamBYOBReader;

      beforeEach(() => {
        mockFetch = shaka.net.HttpFetchPlugin['fetch_'];
        originalByobReader =
            shaka.net.HttpFetchPlugin['ReadableStreamBYOBReader_'];
        byobRead = byobSupported ?
            spyOn(window.ReadableStreamBYOBReader['prototype'], 'read')
                .and.callThrough() :
            null;
      });

      afterEach(() => {
        shaka.net.HttpFetchPlugin['fetch_'] = mockFetch;
        shaka.net.HttpFetchPlugin['ReadableStreamBYOBReader_'] =
            originalByobReader;
      });

      /**
       * Makes fetch respond with |chunks|, one per pull.
       *
       * @param {?string} contentLength
       * @param {boolean} byteStream
       * @param {!Object<string, string>=} extraHeaders
       * @param {boolean=} ignoreByobOffset
       */
      function respondWithChunks(contentLength, byteStream, extraHeaders,
          ignoreByobOffset = false) {
        shaka.net.HttpFetchPlugin['fetch_'] = () => {
          let index = 0;
          /** @type {!ReadableStreamSource} */
          const source = {
            pull: (controller) => {
              if (index < chunks.length) {
                const byobRequest = controller['byobRequest'];
                if (ignoreByobOffset && byobRequest) {
                  const chunk = chunks[index++];
                  // Simulate a Fetch body that writes at byte zero but still
                  // reports the requested offset in the reader's result.
                  const BufferUtils = shaka.util.BufferUtils;
                  const view = /** @type {!ArrayBufferView} */ (
                    byobRequest.view);
                  const buffer = BufferUtils.getTransferredBuffer(view);
                  BufferUtils.toUint8(buffer).set(chunk);
                  byobRequest.respond(chunk.byteLength);
                  return;
                }
                // A byte stream transfers the chunks it is given.
                controller.enqueue(chunks[index++].slice());
              } else {
                controller.close();
                // A pending BYOB read only ends once it is responded to.
                const byobRequest = controller['byobRequest'];
                if (byobRequest) {
                  byobRequest.respond(0);
                }
              }
            },
          };
          if (byteStream) {
            source.type = 'bytes';
          }
          const body = new ReadableStream(source);
          const headers = new Headers(extraHeaders || {});
          if (contentLength != null) {
            headers.set('Content-Length', contentLength);
          }
          return Promise.resolve(new Response(body, {status: 200, headers}));
        };
      }

      /**
       * @param {?function(BufferSource):!Promise} streamDataCallback
       * @param {shaka.extern.ProgressUpdated=} progress
       * @return {!Promise<shaka.extern.Response>}
       */
      function download(streamDataCallback, progress) {
        const uri = 'https://foo.bar/chunks';
        const request = shaka.net.NetworkingEngine.makeRequest(
            [uri], retryParameters, streamDataCallback);
        return plugin(uri, request, requestType, progress || progressUpdated,
            headersReceived, {}).promise;
      }

      /** @param {boolean} expected */
      function expectByob(expected) {
        if (byobRead) {
          expect(byobRead.calls.any()).toBe(expected);
        }
      }

      for (const byteStream of [false, true]) {
        // A BYOB reader can only be used on a byte stream, and with a known
        // length.
        const usesByob = byteStream && byobSupported;

        const name = byteStream ? 'as a byte stream' : 'as a default stream';
        filterDescribe(name, byteStream ? byteStreams : streams, () => {
          it('joins the chunks when the length is known', async () => {
            respondWithChunks(String(fullBody.byteLength), byteStream);
            const response = await download(null);
            expect(shaka.util.BufferUtils.toUint8(response.data))
                .toEqual(fullBody);
            expect(response.data.byteLength).toBe(fullBody.byteLength);
            expectByob(usesByob);
          });

          it('joins the chunks when the length is unknown', async () => {
            respondWithChunks(null, byteStream);
            const response = await download(null);
            expect(shaka.util.BufferUtils.toUint8(response.data))
                .toEqual(fullBody);
            expectByob(false);
          });

          it('handles a body larger than the Content-Length', async () => {
            // As for a compressed response whose Content-Encoding is not
            // exposed, where Content-Length is the size before decoding.
            respondWithChunks('4', byteStream);
            const response = await download(null);
            expect(shaka.util.BufferUtils.toUint8(response.data))
                .toEqual(fullBody);
            expectByob(usesByob);
          });

          it('handles a body smaller than the Content-Length', async () => {
            respondWithChunks('100', byteStream);
            const response = await download(null);
            expect(shaka.util.BufferUtils.toUint8(response.data))
                .toEqual(fullBody);
            expect(response.data.byteLength).toBe(fullBody.byteLength);
            expectByob(usesByob);
          });

          it('streams the data before resolving', async () => {
            respondWithChunks(String(fullBody.byteLength), byteStream);
            /** @type {!Array<!Uint8Array>} */
            const streamed = [];
            const streamDataCallback = async (data) => {
              await Util.shortDelay();
              // Kept as given: it must stay valid after the next reads.
              streamed.push(shaka.util.BufferUtils.toUint8(data));
            };
            const response = await download(streamDataCallback);
            expect(shaka.util.Uint8ArrayUtils.concat(...streamed))
                .toEqual(fullBody);
            expect(shaka.util.BufferUtils.toUint8(response.data))
                .toEqual(fullBody);
          });

          it('reports all the bytes as progress', async () => {
            respondWithChunks(String(fullBody.byteLength), byteStream);
            let bytes = 0;
            let lastRemaining = -1;
            const progress = (time, chunkBytes, remaining) => {
              bytes += chunkBytes;
              lastRemaining = remaining;
            };
            await download(null, progress);
            expect(bytes).toBe(fullBody.byteLength);
            expect(lastRemaining).toBe(0);
          });

          it('ignores a system clock change during the download', async () => {
            // Date.now() follows the system clock, which can be set while a
            // segment downloads.  Set it 30 seconds forward once the headers
            // are in.  The download itself takes a few milliseconds.
            const stepMs = 30000;
            const realDateNow = Date.now;
            let offsetMs = 0;
            spyOn(Date, 'now').and.callFake(() => realDateNow() + offsetMs);

            respondWithChunks(String(fullBody.byteLength), byteStream);
            const fetchChunks = shaka.net.HttpFetchPlugin['fetch_'];
            shaka.net.HttpFetchPlugin['fetch_'] = async (uri, init) => {
              const response = await fetchChunks(uri, init);
              offsetMs = stepMs;
              return response;
            };

            let bytes = 0;
            let timeMs = 0;
            const progress = (time, chunkBytes, remaining) => {
              bytes += chunkBytes;
              timeMs += time;
            };
            await download(null, progress);
            expect(bytes).toBe(fullBody.byteLength);
            expect(timeMs).toBeLessThan(stepMs);
          });
        });
      }

      filterDescribe('with a byte stream', byteStreams, () => {
        it('reads all bytes when BYOB ignores the view offset', async () => {
          respondWithChunks(String(fullBody.byteLength), /* byteStream= */ true,
              {}, /* ignoreByobOffset= */ true);
          const response = await download(null);
          expect(shaka.util.BufferUtils.toUint8(response.data))
              .toEqual(fullBody);
          if (byobRead) {
            expect(byobRead).toHaveBeenCalledTimes(chunks.length + 1);
          }
        });

        it('does not use a BYOB reader for a compressed response', async () => {
          respondWithChunks('4', /* byteStream= */ true,
              {'Content-Encoding': 'gzip'});
          const response = await download(null);
          expect(shaka.util.BufferUtils.toUint8(response.data))
              .toEqual(fullBody);
          expectByob(false);
        });

        it('reads a byte stream without BYOB support', async () => {
          shaka.net.HttpFetchPlugin['ReadableStreamBYOBReader_'] = undefined;
          const length = String(fullBody.byteLength);
          respondWithChunks(length, /* byteStream= */ true);
          const response = await download(null);
          expect(shaka.util.BufferUtils.toUint8(response.data))
              .toEqual(fullBody);
          expectByob(false);
        });
      });
    });
  } else {
    it('ignores a system clock change during the download', async () => {
      // Date.now() follows the system clock, which can be set while a segment
      // downloads.  Set it 30 seconds forward once the request is sent.  The
      // download itself takes a few milliseconds.
      const stepMs = 30000;
      const realDateNow = Date.now;
      let offsetMs = 0;
      spyOn(Date, 'now').and.callFake(() => realDateNow() + offsetMs);

      const uri = 'https://foo.bar/';
      const oldXHRMock = shaka.net.HttpXHRPlugin['Xhr_'];
      // Jasmine-ajax progress events never report a length, so install a mock
      // that reports the whole body as one progress event.
      /** @constructor */
      function ClockStepXHRMock() {
        this.open = () => {};
        this.setRequestHeader = () => {};
        this.getAllResponseHeaders = () => '';

        /** @type {number} */
        this.readyState = 0;
        /** @type {number} */
        this.status = 0;
        /** @type {ArrayBuffer} */
        this.response = null;
        /** @type {string} */
        this.responseURL = uri;
        /** @type {function(!Object)} */
        this.onprogress;
        /** @type {function(!Object)} */
        this.onload;

        this.send = async () => {
          // Respond after the operation is set up, as a browser does.
          await Promise.resolve();
          offsetMs = stepMs;
          this.readyState = 4;
          this.status = 200;
          this.response = new ArrayBuffer(10);
          this.onprogress({lengthComputable: true, loaded: 10, total: 10});
          this.onload({});
        };
      }
      shaka.net.HttpXHRPlugin['Xhr_'] = ClockStepXHRMock;

      /** @type {!Array<number>} */
      const times = [];
      const progress = (time, bytes, bytesRemaining) => {
        times.push(time);
      };
      const request = shaka.net.NetworkingEngine.makeRequest(
          [uri], retryParameters);
      try {
        await plugin(uri, request, requestType, progress, headersReceived, {})
            .promise;
      } finally {
        shaka.net.HttpXHRPlugin['Xhr_'] = oldXHRMock;
      }
      expect(times.length).toBe(1);
      expect(times[0]).toBeLessThan(stepMs);
    });
  }

  it('succeeds with 204 status', async () => {
    await testSucceeds('https://foo.bar/204');
  });

  it('succeeds with empty line in response', async () => {
    await testSucceeds('https://foo.bar/withemptyline');
  });

  it('gets redirect URLs with 302 status', async () => {
    await testSucceeds('https://foo.bar/302', 'https://foo.bar/after/302');
  });

  it('fails with 202 status', async () => {
    const uri = 'https://foo.bar/202';
    const expected = new shaka.util.Error(
        shaka.util.Error.Severity.RECOVERABLE,
        shaka.util.Error.Category.NETWORK,
        shaka.util.Error.Code.BAD_HTTP_STATUS,
        uri, 202, '', jasmine.any(Object), requestType, uri);
    await testFails(uri, expected);
  });

  it('fails if non-2xx status', async () => {
    const uri = 'https://foo.bar/404';
    const expected = new shaka.util.Error(
        shaka.util.Error.Severity.RECOVERABLE,
        shaka.util.Error.Category.NETWORK,
        shaka.util.Error.Code.BAD_HTTP_STATUS,
        uri, 404, 'ABC', {'foo': 'BAR'}, requestType, uri);
    await testFails(uri, expected);
  });

  it('fails on timeout', async () => {
    const uri = 'https://foo.bar/timeout';
    const expected = new shaka.util.Error(
        shaka.util.Error.Severity.RECOVERABLE,
        shaka.util.Error.Category.NETWORK,
        shaka.util.Error.Code.TIMEOUT,
        uri, requestType);

    // The timeout handler for Jasmine requires the mock clock to be installed.
    jasmine.clock().install();
    try {
      await testFails(uri, expected);
    } finally {
      jasmine.clock().uninstall();
    }
  });

  it('fails on error', async () => {
    const uri = 'https://foo.bar/error';
    const expected = new shaka.util.Error(
        shaka.util.Error.Severity.RECOVERABLE,
        shaka.util.Error.Category.NETWORK,
        shaka.util.Error.Code.HTTP_ERROR,
        uri, jasmine.any(Object), requestType);
    await testFails(uri, expected);
  });

  it('detects cache headers', async () => {
    const request = shaka.net.NetworkingEngine.makeRequest(
        ['https://foo.bar/cache'], retryParameters);

    const response = await plugin(
        request.uris[0], request, requestType, progressUpdated, headersReceived,
        {})
        .promise;
    expect(response).toBeTruthy();
    expect(response.fromCache).toBe(true);
  });

  it('aborts the request when the operation is aborted', async () => {
    let requestPromise;
    let uri;
    const oldXHRMock = shaka.net.HttpXHRPlugin['Xhr_'];
    if (usingFetch) {
      uri = 'https://foo.bar/timeout';
      const request = shaka.net.NetworkingEngine.makeRequest(
          [uri], retryParameters);
      const operation = plugin(request.uris[0], request, requestType,
          progressUpdated, headersReceived, {});

      /** @type {jasmine.Fetch.RequestStub} */
      const actual = jasmine.Fetch.requests.mostRecent();

      requestPromise = operation.promise;

      expect(actual.aborted).toBe(false);
      await operation.abort();
      await Util.shortDelay();  // Delay for jasmine-fetch to detect the abort.
      expect(actual.aborted).toBe(true);
    } else {
      /** @type {shaka.extern.IAbortableOperation.<shaka.extern.Response>} */
      let operation;

      // Jasmine-ajax stubbed requests are purely synchronous, so we can't
      // actually insert a call to abort in the middle.
      // Instead, install a very elementary mock.
      /** @constructor */
      function NewXHRMock() {
        this.abort = Util.spyFunc(jasmine.createSpy('abort'));

        this.open = Util.spyFunc(jasmine.createSpy('open'));

        /** @type {function()} */
        this.onabort;

        this.send = async () => {
          // Delay the effects of send until after operation is defined.
          await Promise.resolve();
          expect(this.abort).not.toHaveBeenCalled();
          operation.abort();
          expect(this.abort).toHaveBeenCalled();
          this.onabort();
        };
      }
      shaka.net.HttpXHRPlugin['Xhr_'] = NewXHRMock;

      uri = 'https://foo.bar/';
      const request = shaka.net.NetworkingEngine.makeRequest(
          [uri], retryParameters);
      operation = plugin(request.uris[0], request, requestType, progressUpdated,
          headersReceived, {});
      requestPromise = operation.promise;
    }

    const expected = Util.jasmineError(new shaka.util.Error(
        shaka.util.Error.Severity.RECOVERABLE,
        shaka.util.Error.Category.NETWORK,
        shaka.util.Error.Code.OPERATION_ABORTED,
        uri, requestType));
    await expectAsync(requestPromise).toBeRejectedWith(expected);

    shaka.net.HttpXHRPlugin['Xhr_'] = oldXHRMock;
  });

  it('throws an error on invalid header', async () => {
    const uri = 'https://foo.bar/';
    const request = shaka.net.NetworkingEngine.makeRequest(
        [uri], retryParameters);
    // cspell: ignore Żółć
    request.headers['Invalid-Header'] = 'Żółć';
    const p = plugin(
        uri, request, requestType, progressUpdated, headersReceived, {})
        .promise;
    const expected = Util.jasmineError(new shaka.util.Error(
        shaka.util.Error.Severity.RECOVERABLE,
        shaka.util.Error.Category.NETWORK,
        shaka.util.Error.Code.HTTP_ERROR,
        uri, jasmine.anything(), requestType));
    await expectAsync(p).toBeRejectedWith(expected);
  });

  /**
   * @param {string} uri
   * @return {jasmine.Ajax.Stub|jasmine.Fetch.RequestStub}
   */
  function stubRequest(uri) {
    if (usingFetch) {
      return jasmine.Fetch.stubRequest(uri);
    } else {
      return jasmine.Ajax.stubRequest(uri);
    }
  }

  /**
   * @param {string} uri
   * @param {string=} overrideUri
   */
  async function testSucceeds(uri, overrideUri) {
    const request = shaka.net.NetworkingEngine.makeRequest(
        [uri], retryParameters);
    const response = await plugin(
        uri, request, requestType, progressUpdated, headersReceived, {})
        .promise;

    expect(mostRecentRequest().url).toBe(uri);
    expect(response).toBeTruthy();
    expect(response.uri).toBe(overrideUri || uri);
    expect(response.data).toBeTruthy();
    expect(response.data.byteLength).toBe(10);
    expect(response.fromCache).toBe(false);
    expect(response.headers).toBeTruthy();
    // Returned header names are in lowercase and should not contain empty lines
    expect(response.headers['foo']).toBe('BAR');
  }

  /**
   * @param {string} uri
   * @param {shaka.util.Error} expected
   */
  async function testFails(uri, expected) {
    const request = shaka.net.NetworkingEngine.makeRequest(
        [uri], retryParameters);

    const p = plugin(
        uri, request, requestType, progressUpdated, headersReceived, {})
        .promise;
    if (expected.code == shaka.util.Error.Code.TIMEOUT) {
      jasmine.clock().tick(5000);
    }
    await expectAsync(p).toBeRejectedWith(expected);
  }

  /**
   * @return {jasmine.Ajax.RequestStub}
   */
  function mostRecentRequest() {
    if (usingFetch) {
      const mostRecent = jasmine.Fetch.requests.mostRecent();
      if (mostRecent) {
        // Convert from jasmine.Fetch.RequestStub to jasmine.Ajax.RequestStub
        return /** @type {jasmine.Ajax.RequestStub} */({
          url: mostRecent.url,
          query: mostRecent.query,
          data: mostRecent.data,
          method: mostRecent.method,
          requestHeaders: mostRecent.requestHeaders,
          withCredentials: mostRecent.withCredentials,
        });
      }
    }
    return jasmine.Ajax.requests.mostRecent();
  }
}

describe('HttpXHRPlugin', () => httpPluginTests(false));
describe('HttpFetchPlugin', () => httpPluginTests(true));
