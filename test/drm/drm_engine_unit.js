/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// cspell:words abar vbar

describe('DrmEngine', () => {
  const Util = shaka.test.Util;

  const originalRequestMediaKeySystemAccess =
      navigator.requestMediaKeySystemAccess;
  const originalLogError = shaka.log.error;
  const originalBatchTime = shaka.drm.DrmEngine.KEY_STATUS_BATCH_TIME;
  const originalDecodingInfo = navigator.mediaCapabilities.decodingInfo;

  /** @type {!jasmine.Spy} */
  let decodingInfoSpy;
  /** @type {!jasmine.Spy} */
  let logErrorSpy;
  /** @type {!jasmine.Spy} */
  let onErrorSpy;
  /** @type {!jasmine.Spy} */
  let onKeyStatusSpy;
  /** @type {!jasmine.Spy} */
  let onExpirationSpy;
  /** @type {!jasmine.Spy} */
  let onEventSpy;

  /** @type {!shaka.test.FakeNetworkingEngine} */
  let fakeNetEngine;
  /** @type {!shaka.drm.DrmEngine} */
  let drmEngine;
  /** @type {shaka.extern.Manifest} */
  let manifest;
  /** @type {shaka.extern.DrmConfiguration} */
  let config;

  let mockMediaKeySystemAccess;
  let mockMediaKeys;
  /** @type {!shaka.test.FakeVideo} */
  let mockVideo;

  let session1;
  let session2;
  let session3;

  const containing = jasmine.objectContaining;

  beforeAll(() => {
    shaka.drm.DrmEngine.KEY_STATUS_BATCH_TIME = 0;
  });

  afterAll(() => {
    shaka.drm.DrmEngine.KEY_STATUS_BATCH_TIME = originalBatchTime;
  });

  beforeEach(() => {
    decodingInfoSpy = jasmine.createSpy('decodingInfo');
    navigator.mediaCapabilities.decodingInfo =
        shaka.test.Util.spyFunc(decodingInfoSpy);

    logErrorSpy = jasmine.createSpy('shaka.log.error');
    shaka.log.error = shaka.test.Util.spyFunc(logErrorSpy);

    onErrorSpy = jasmine.createSpy('onError');
    onKeyStatusSpy = jasmine.createSpy('onKeyStatus');
    onExpirationSpy = jasmine.createSpy('onExpirationUpdated');
    onEventSpy = jasmine.createSpy('onEvent');

    manifest = shaka.test.ManifestGenerator.generate((manifest) => {
      manifest.addVariant(0, (variant) => {
        variant.addVideo(1, (stream) => {
          stream.encrypted = true;
          stream.addDrmInfo('drm.abc');
          stream.addDrmInfo('drm.def');
          stream.mime('video/foo', 'vbar');
        });
        variant.addAudio(2, (stream) => {
          stream.encrypted = true;
          stream.addDrmInfo('drm.abc');
          stream.addDrmInfo('drm.def');
          stream.mime('audio/foo', 'abar');
        });
      });
    });

    // By default, error logs and callbacks result in failure.
    onErrorSpy.and.callFake(fail);
    logErrorSpy.and.callFake(fail);

    // By default, allow keysystem drm.abc
    setDecodingInfoSpy(['drm.abc']);

    mockVideo = new shaka.test.FakeVideo();

    session1 = createMockSession();
    session2 = createMockSession();
    session3 = createMockSession();

    mockMediaKeySystemAccess = createMockMediaKeySystemAccess();

    mockMediaKeys = createMockMediaKeys();
    mockMediaKeys.createSession.and.callFake(() => {
      const index = mockMediaKeys.createSession.calls.count() - 1;
      return [session1, session2, session3][index];
    });
    mockMediaKeys.setServerCertificate.and.returnValue(Promise.resolve());

    fakeNetEngine = new shaka.test.FakeNetworkingEngine();

    const license = new Uint8Array(0);
    fakeNetEngine.setResponseValue('http://abc.drm/license', license);

    const playerInterface = {
      netEngine: fakeNetEngine,
      onError: shaka.test.Util.spyFunc(onErrorSpy),
      onKeyStatus: shaka.test.Util.spyFunc(onKeyStatusSpy),
      onExpirationUpdated: shaka.test.Util.spyFunc(onExpirationSpy),
      onEvent: shaka.test.Util.spyFunc(onEventSpy),
    };

    drmEngine = new shaka.drm.DrmEngine(playerInterface);

    config = shaka.util.PlayerConfiguration.createDefault().drm;
    config.servers = {
      'drm.abc': 'http://abc.drm/license',
      'drm.def': 'http://def.drm/license',
    };
    // Some platforms, such as Xbox, default to parseInbandPssh: true, which
    // ignores encrypted events.  So set it explicitly to false, and let
    // individual tests set it to true where relevant.
    config.parseInbandPsshEnabled = false;

    drmEngine.configure(config);
  });

  afterEach(async () => {
    await drmEngine.destroy();

    navigator.requestMediaKeySystemAccess =
        originalRequestMediaKeySystemAccess;
    navigator.mediaCapabilities.decodingInfo = originalDecodingInfo;
    shaka.log.error = originalLogError;
  });


  describe('createOrLoad', () => {
    it('does not hang when given empty init data for offline', async () => {
      tweakDrmInfos((drmInfos) => {
        // An empty uint8array, like we make for fairplay content.
        drmInfos[0].initData = [
          {initData: new Uint8Array(0), initDataType: 'cenc', keyId: null},
        ];
      });
      await drmEngine.initForStorage(
          manifest.variants, /* usePersistentLicenses= */ false);
      await drmEngine.createOrLoad();
      expect(drmEngine.initialized()).toBe(true);
    }, /* timeout= */ 1000);
  });

  describe('init', () => {
    it('stops on first available key system', async () => {
      // Accept both drm.abc and drm.def.  Only one can be chosen.
      setDecodingInfoSpy(['drm.abc', 'drm.def']);

      const variants = manifest.variants;
      await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);
      expect(drmEngine.initialized()).toBe(true);
      expect(shaka.drm.DrmUtils.keySystem(drmEngine.getDrmInfo()))
          .toBe('drm.abc');
    });

    it('tries to get the key systems in the order they appear in', async () => {
      // Fail both key systems.
      setDecodingInfoSpy([]);

      const variants = manifest.variants;
      await expectAsync(drmEngine.initForPlayback(variants,
          manifest.offlineSessionIds)).toBeRejected();

      expect(decodingInfoSpy).toHaveBeenCalledTimes(2);
      expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
        keySystemConfiguration: containing({keySystem: 'drm.abc'}),
      }));

      expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
        keySystemConfiguration: containing({keySystem: 'drm.def'}),
      }));
    });

    it('tries the second key system if the first fails', async () => {
      // Accept drm.def, but not drm.abc.
      setDecodingInfoSpy(['drm.def']);

      const variants = manifest.variants;
      await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);
      expect(drmEngine.initialized()).toBe(true);
      expect(shaka.drm.DrmUtils.keySystem(drmEngine.getDrmInfo()))
          .toBe('drm.def');
    });

    it('chooses systems by configured preferredKeySystems', async () => {
      // Accept both drm.abc and drm.def.  Only one can be chosen.
      setDecodingInfoSpy(['drm.abc', 'drm.def']);
      config.preferredKeySystems = ['drm.def'];
      drmEngine.configure(config);
      logErrorSpy.and.stub();

      const variants = manifest.variants;
      await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);

      // should be only one variant, as preferredKeySystems is propagated
      // to getDecodingInfos
      expect(variants[0].decodingInfos.length).toBe(1);
      expect(shaka.drm.DrmUtils.keySystem(drmEngine.getDrmInfo()))
          .toBe('drm.def');
    });

    it('chooses systems with configured license servers', async () => {
      // Accept both drm.abc and drm.def.  Only one can be chosen.
      setDecodingInfoSpy(['drm.abc', 'drm.def']);

      // Remove the server URI for drm.abc.
      delete config.servers['drm.abc'];
      drmEngine.configure(config);
      // Ignore error logs, which we expect to occur due to the missing server.
      logErrorSpy.and.stub();

      const variants = manifest.variants;
      await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);

      expect(variants[0].decodingInfos.length).toBe(2);
      expect(shaka.drm.DrmUtils.keySystem(drmEngine.getDrmInfo()))
          .toBe('drm.def');
    });

    it('overrides manifest with configured license server', async () => {
      // Accept both drm.abc and drm.def.  Only one can be chosen.
      setDecodingInfoSpy(['drm.abc', 'drm.def']);

      // Add manifest-supplied license servers for both.
      tweakDrmInfos((drmInfos) => {
        for (const drmInfo of drmInfos) {
          if (drmInfo.keySystem == 'drm.abc') {
            drmInfo.licenseServerUri = 'http://foo.bar/abc';
          } else if (drmInfo.keySystem == 'drm.def') {
            drmInfo.licenseServerUri = 'http://foo.bar/def';
          }

          // Make sure we didn't somehow choose manifest-supplied values that
          // match the config.  This would invalidate parts of the test.
          const configServer = config.servers[drmInfo.keySystem];
          expect(drmInfo.licenseServerUri).not.toBe(configServer);
        }
      });

      // Override the server URI for drm.abc from config.
      config.servers['drm.abc'] = 'override.drm.abc';
      drmEngine.configure(config);

      // Ignore error logs, which we expect to occur due to the missing server.
      logErrorSpy.and.stub();

      const variants = manifest.variants;
      await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);

      expect(variants[0].decodingInfos.length).toBe(2);
      const selectedDrmInfo = drmEngine.getDrmInfo();
      expect(selectedDrmInfo).not.toBe(null);
      expect(selectedDrmInfo.keySystem).toBe('drm.abc');
      expect(selectedDrmInfo.licenseServerUri).toBe(config.servers['drm.abc']);
    });

    it('overrides manifest Clear Key license server with configured one',
        async () => {
          setDecodingInfoSpy(['org.w3.clearkey']);

          // A Clear Key license server from the manifest (e.g. dashif:Laurl).
          tweakDrmInfos((drmInfos) => {
            drmInfos[0].keySystem = 'org.w3.clearkey';
            drmInfos[0].licenseServerUri = 'http://manifest.drm/license';
          });

          config.servers['org.w3.clearkey'] = 'http://clearkey.drm/license';
          config.advanced['org.w3.clearkey'] = {
            distinctiveIdentifierRequired: false,
            persistentStateRequired: false,
            videoRobustness: [''],
            audioRobustness: [''],
            serverCertificate: new Uint8Array(0),
            serverCertificateUri: 'http://clearkey.drm/cert',
            individualizationServer: '',
            sessionType: '',
            headers: {},
          };
          drmEngine.configure(config);
          fakeNetEngine.setResponseValue(
              'http://clearkey.drm/cert', new Uint8Array(1));

          const variants = manifest.variants;
          await drmEngine.initForPlayback(
              variants, manifest.offlineSessionIds);

          const selectedDrmInfo = drmEngine.getDrmInfo();
          expect(selectedDrmInfo).not.toBe(null);
          expect(selectedDrmInfo.keySystem).toBe('org.w3.clearkey');
          expect(selectedDrmInfo.licenseServerUri)
              .toBe('http://clearkey.drm/license');
          expect(selectedDrmInfo.serverCertificateUri)
              .toBe('http://clearkey.drm/cert');
          fakeNetEngine.expectRequest(
              'http://clearkey.drm/cert',
              shaka.net.NetworkingEngine.RequestType.SERVER_CERTIFICATE);
        });

    it('does not override Clear Key raw keys with configured server',
        async () => {
          setDecodingInfoSpy(['org.w3.clearkey']);

          const rawKeysUri = 'data:application/json;base64,' +
              window.btoa(JSON.stringify({keys: []}));
          tweakDrmInfos((drmInfos) => {
            drmInfos[0].keySystem = 'org.w3.clearkey';
            drmInfos[0].licenseServerUri = rawKeysUri;
          });

          config.servers['org.w3.clearkey'] = 'http://clearkey.drm/license';
          drmEngine.configure(config);

          const variants = manifest.variants;
          await drmEngine.initForPlayback(
              variants, manifest.offlineSessionIds);

          const selectedDrmInfo = drmEngine.getDrmInfo();
          expect(selectedDrmInfo).not.toBe(null);
          expect(selectedDrmInfo.keySystem).toBe('org.w3.clearkey');
          expect(selectedDrmInfo.licenseServerUri).toBe(rawKeysUri);
        });

    it('fails to initialize if no key systems are available', async () => {
      // Accept no key systems.
      setDecodingInfoSpy([]);

      const expected = Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.REQUESTED_KEY_SYSTEM_CONFIG_UNAVAILABLE));
      const variants = manifest.variants;
      await expectAsync(
          drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
          .toBeRejectedWith(expected);

      expect(drmEngine.initialized()).toBe(false);

      expect(variants[0].decodingInfos.length).toBe(2);
    });

    it('does not error for unencrypted assets with no EME', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.mime('video/foo', 'vbar');
          });
          variant.addAudio(2, (stream) => {
            stream.mime('audio/foo', 'abar');
          });
        });
      });

      // Accept no key systems, simulating a lack of EME.
      setDecodingInfoSpy([]);

      const variants = manifest.variants;
      // All that matters here is that we don't throw.
      await expectAsync(
          drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
          .not.toBeRejected();
    });

    it('fails to initialize if no key systems are recognized', async () => {
      // Simulate the DASH parser inserting a blank placeholder when only
      // unrecognized custom schemes are found.
      tweakDrmInfos((drmInfos) => {
        drmInfos[0].keySystem = '';
        drmInfos[1].keySystem = '';
      });

      const expected = Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.NO_RECOGNIZED_KEY_SYSTEMS));
      const variants = manifest.variants;
      await expectAsync(
          drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
          .toBeRejectedWith(expected);

      expect(drmEngine.initialized()).toBe(false);

      expect(variants[0].decodingInfos.length).toBe(1);
      expect(variants[0].decodingInfos[0].keySystemAccess).toBeFalsy();
    });

    it('fails to initialize if the CDM cannot be created', async () => {
      // The query succeeds, but we fail to create the CDM.
      mockMediaKeySystemAccess.createMediaKeys.and.throwError('whoops!');

      const expected = Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.FAILED_TO_CREATE_CDM,
          'whoops!'));
      const variants = manifest.variants;
      await expectAsync(
          drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
          .toBeRejectedWith(expected);

      expect(drmEngine.initialized()).toBe(false);
      expect(variants[0].decodingInfos.length).toBe(2);
    });

    it('queries audio/video capabilities', async () => {
      setDecodingInfoSpy([]);

      const variants = manifest.variants;
      await expectAsync(
          drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
          .toBeRejected();

      expect(drmEngine.initialized()).toBe(false);

      const decodingConfig1 = containing({
        video: containing({
          contentType: 'video/foo; codecs="vbar"',
        }),
        audio: containing({
          contentType: 'audio/foo; codecs="abar"',
        }),
        keySystemConfiguration: containing({
          keySystem: 'drm.abc',
          persistentState: 'optional',
          distinctiveIdentifier: 'optional',
          sessionTypes: ['temporary'],
          initDataType: 'cenc',
        }),
      });

      const decodingConfig2 = containing({
        video: containing({
          contentType: 'video/foo; codecs="vbar"',
        }),
        audio: containing({
          contentType: 'audio/foo; codecs="abar"',
        }),
        keySystemConfiguration: containing({
          keySystem: 'drm.def',
          persistentState: 'optional',
          distinctiveIdentifier: 'optional',
          sessionTypes: ['temporary'],
          initDataType: 'cenc',
        }),
      });
      expect(decodingInfoSpy).toHaveBeenCalledTimes(2);
      expect(decodingInfoSpy).toHaveBeenCalledWith(decodingConfig1);
      expect(decodingInfoSpy).toHaveBeenCalledWith(decodingConfig2);
    });

    it('asks for persistent state and license for offline', async () => {
      setDecodingInfoSpy([]);

      const variants = manifest.variants;
      await expectAsync(
          drmEngine.initForStorage(variants, /* usePersistentLicense= */ true))
          .toBeRejected();

      expect(drmEngine.initialized()).toBe(false);

      expect(decodingInfoSpy).toHaveBeenCalledTimes(2);
      expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
        keySystemConfiguration: containing({
          keySystem: 'drm.abc',
          distinctiveIdentifier: 'optional',
          persistentState: 'required',
          sessionTypes: ['persistent-license'],
          initDataType: 'cenc',
        }),
      }),
      );

      expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
        keySystemConfiguration: containing({
          keySystem: 'drm.def',
          distinctiveIdentifier: 'optional',
          persistentState: 'required',
          sessionTypes: ['persistent-license'],
          initDataType: 'cenc',
        }),
      }),
      );
    });

    it('honors distinctive identifier and persistent state', async () => {
      setDecodingInfoSpy([]);
      tweakDrmInfos((drmInfos) => {
        drmInfos[0].distinctiveIdentifierRequired = true;
        drmInfos[1].persistentStateRequired = true;
      });

      const variants = manifest.variants;
      await expectAsync(
          drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
          .toBeRejected();

      expect(drmEngine.initialized()).toBe(false);

      expect(decodingInfoSpy).toHaveBeenCalledTimes(2);
      expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
        keySystemConfiguration: containing({
          keySystem: 'drm.abc',
          distinctiveIdentifier: 'required',
          persistentState: 'optional',
          sessionTypes: ['temporary'],
        }),
      }),
      );

      expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
        keySystemConfiguration: containing({
          keySystem: 'drm.def',
          distinctiveIdentifier: 'optional',
          persistentState: 'required',
          sessionTypes: ['temporary'],
        }),
      }),
      );
    });

    it('makes no queries for key systems with clear content if no key config',
        async () => {
          setDecodingInfoSpy([]);
          manifest.variants[0].video.drmInfos = [];
          manifest.variants[0].audio.drmInfos = [];
          config.servers = {};
          config.advanced = {};

          drmEngine.configure(config);
          const variants = manifest.variants;
          await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);

          // Gets decodingInfo for clear content with no keySystemAccess.
          expect(variants[0].decodingInfos.length).toBe(1);
          expect(variants[0].decodingInfos[0].keySystemAccess).toBeFalsy();
          expect(
              shaka.drm.DrmUtils.keySystem(drmEngine.getDrmInfo())).toBe('');
          expect(drmEngine.initialized()).toBe(true);
        });

    it('makes queries for clear content if key is configured', async () => {
      setDecodingInfoSpy(['drm.abc']);
      manifest.variants[0].video.drmInfos = [];
      manifest.variants[0].audio.drmInfos = [];
      config.servers = {
        'drm.abc': 'http://abc.drm/license',
      };

      drmEngine.configure(config);
      const variants = manifest.variants;
      await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);
      expect(drmEngine.initialized()).toBe(true);
      expect(shaka.drm.DrmUtils.keySystem(drmEngine.getDrmInfo()))
          .toBe('drm.abc');
      expect(variants[0].decodingInfos.length).toBe(1);
    });

    it('uses advanced config to fill in DrmInfo, single robustness',
        async () => {
          // Leave only one drmInfo
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(0, (variant) => {
              variant.addVideo(1, (stream) => {
                stream.encrypted = true;
                stream.addDrmInfo('drm.abc');
              });
              variant.addAudio(2, (stream) => {
                stream.encrypted = true;
                stream.addDrmInfo('drm.abc');
              });
            });
          });

          setDecodingInfoSpy([]);

          config.advanced['drm.abc'] = {
            audioRobustness: ['good'],
            videoRobustness: ['really_really_ridiculously_good'],
            serverCertificate: null,
            serverCertificateUri: '',
            sessionType: 'persistent-license',
            individualizationServer: '',
            distinctiveIdentifierRequired: true,
            persistentStateRequired: true,
            headers: {},
          };
          drmEngine.configure(config);

          const variants = manifest.variants;
          await expectAsync(
              drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
              .toBeRejected();

          expect(drmEngine.initialized()).toBe(false);
          expect(decodingInfoSpy).toHaveBeenCalledTimes(1);
          expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
            keySystemConfiguration: containing({
              keySystem: 'drm.abc',
              distinctiveIdentifier: 'required',
              persistentState: 'required',
              sessionTypes: ['persistent-license'],
              initDataType: 'cenc',
              audio: containing({
                robustness: 'good',
              }),
              video: containing({
                robustness: 'really_really_ridiculously_good',
              }),
            }),
          }));
        });

    it('uses advanced config to fill in DrmInfo, single robustness, default',
        async () => {
          // Leave only one drmInfo
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(0, (variant) => {
              variant.addVideo(1, (stream) => {
                stream.encrypted = true;
                stream.addDrmInfo('drm.abc');
              });
              variant.addAudio(2, (stream) => {
                stream.encrypted = true;
                stream.addDrmInfo('drm.abc');
              });
            });
          });

          setDecodingInfoSpy([]);

          config.advanced['drm.abc'] = {
            audioRobustness: [],
            videoRobustness: [],
            serverCertificate: null,
            serverCertificateUri: '',
            sessionType: 'persistent-license',
            individualizationServer: '',
            distinctiveIdentifierRequired: true,
            persistentStateRequired: true,
            headers: {},
          };
          drmEngine.configure(config);

          const variants = manifest.variants;
          await expectAsync(
              drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
              .toBeRejected();

          expect(drmEngine.initialized()).toBe(false);
          expect(decodingInfoSpy).toHaveBeenCalledTimes(1);
          expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
            keySystemConfiguration: containing({
              keySystem: 'drm.abc',
              distinctiveIdentifier: 'required',
              persistentState: 'required',
              sessionTypes: ['persistent-license'],
              initDataType: 'cenc',
            }),
          }));
          expect(decodingInfoSpy).not.toHaveBeenCalledWith(containing({
            keySystemConfiguration: containing({
              keySystem: 'drm.abc',
              audio: containing({
                robustness: '',
              }),
              video: containing({
                robustness: '',
              }),
            }),
          }));
        });

    it('uses advanced config to fill in DrmInfo, multiple video robustness',
        async () => {
          // Leave only one drmInfo
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(0, (variant) => {
              variant.addVideo(1, (stream) => {
                stream.encrypted = true;
                stream.addDrmInfo('drm.abc');
              });
              variant.addAudio(2, (stream) => {
                stream.encrypted = true;
                stream.addDrmInfo('drm.abc');
              });
            });
          });

          setDecodingInfoSpy([]);

          config.advanced['drm.abc'] = {
            audioRobustness: ['good'],
            videoRobustness: [
              'really_ridiculously_good', 'a_mid_one', 'another_worse_one',
            ],
            serverCertificate: null,
            serverCertificateUri: '',
            sessionType: 'persistent-license',
            individualizationServer: '',
            distinctiveIdentifierRequired: true,
            persistentStateRequired: true,
            headers: {},
          };
          drmEngine.configure(config);

          const variants = manifest.variants;
          await expectAsync(
              drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
              .toBeRejected();

          expect(drmEngine.initialized()).toBe(false);
          expect(decodingInfoSpy).toHaveBeenCalledTimes(3);
          expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
            keySystemConfiguration: containing({
              keySystem: 'drm.abc',
              distinctiveIdentifier: 'required',
              persistentState: 'required',
              sessionTypes: ['persistent-license'],
              initDataType: 'cenc',
              audio: containing({
                robustness: 'good',
              }),
              video: containing({
                robustness: 'really_ridiculously_good',
              }),
            }),
          }));
          expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
            keySystemConfiguration: containing({
              keySystem: 'drm.abc',
              distinctiveIdentifier: 'required',
              persistentState: 'required',
              sessionTypes: ['persistent-license'],
              initDataType: 'cenc',
              audio: containing({
                robustness: 'good',
              }),
              video: containing({
                robustness: 'a_mid_one',
              }),
            }),
          }));
          expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
            keySystemConfiguration: containing({
              keySystem: 'drm.abc',
              distinctiveIdentifier: 'required',
              persistentState: 'required',
              sessionTypes: ['persistent-license'],
              initDataType: 'cenc',
              audio: containing({
                robustness: 'good',
              }),
              video: containing({
                robustness: 'another_worse_one',
              }),
            }),
          }));
        });

    it('uses advanced config to fill in DrmInfo, multiple audio robustness',
        async () => {
          // Leave only one drmInfo
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addVariant(0, (variant) => {
              variant.addVideo(1, (stream) => {
                stream.encrypted = true;
                stream.addDrmInfo('drm.abc');
              });
              variant.addAudio(2, (stream) => {
                stream.encrypted = true;
                stream.addDrmInfo('drm.abc');
              });
            });
          });

          setDecodingInfoSpy([]);

          config.advanced['drm.abc'] = {
            audioRobustness: [
              'really_ridiculously_good', 'a_mid_one', 'another_worse_one',
            ],
            videoRobustness: ['good'],
            serverCertificate: null,
            serverCertificateUri: '',
            sessionType: 'persistent-license',
            individualizationServer: '',
            distinctiveIdentifierRequired: true,
            persistentStateRequired: true,
            headers: {},
          };
          drmEngine.configure(config);

          const variants = manifest.variants;
          await expectAsync(
              drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
              .toBeRejected();

          expect(drmEngine.initialized()).toBe(false);
          expect(decodingInfoSpy).toHaveBeenCalledTimes(3);
          expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
            keySystemConfiguration: containing({
              keySystem: 'drm.abc',
              distinctiveIdentifier: 'required',
              persistentState: 'required',
              sessionTypes: ['persistent-license'],
              initDataType: 'cenc',
              audio: containing({
                robustness: 'really_ridiculously_good',
              }),
              video: containing({
                robustness: 'good',
              }),
            }),
          }));
          expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
            keySystemConfiguration: containing({
              keySystem: 'drm.abc',
              distinctiveIdentifier: 'required',
              persistentState: 'required',
              sessionTypes: ['persistent-license'],
              initDataType: 'cenc',
              audio: containing({
                robustness: 'a_mid_one',
              }),
              video: containing({
                robustness: 'good',
              }),
            }),
          }));
          expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
            keySystemConfiguration: containing({
              keySystem: 'drm.abc',
              distinctiveIdentifier: 'required',
              persistentState: 'required',
              sessionTypes: ['persistent-license'],
              initDataType: 'cenc',
              audio: containing({
                robustness: 'another_worse_one',
              }),
              video: containing({
                robustness: 'good',
              }),
            }),
          }));
        });

    it('prefers advanced config from manifest if present', async () => {
      // Leave only one drmInfo
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.encrypted = true;
            stream.addDrmInfo('drm.abc');
          });
          variant.addAudio(2, (stream) => {
            stream.encrypted = true;
            stream.addDrmInfo('drm.abc');
          });
        });
      });

      setDecodingInfoSpy([]);

      // DrmInfo directly sets advanced settings.
      tweakDrmInfos((drmInfos) => {
        drmInfos[0].distinctiveIdentifierRequired = true;
        drmInfos[0].persistentStateRequired = true;
        drmInfos[0].audioRobustness = 'good';
        drmInfos[0].videoRobustness = 'really_really_ridiculously_good';
        drmInfos[0].encryptionScheme = 'bad';
      });

      config.advanced['drm.abc'] = {
        audioRobustness: ['bad'],
        videoRobustness: ['so_bad_it_hurts'],
        serverCertificate: null,
        serverCertificateUri: '',
        sessionType: '',
        individualizationServer: '',
        distinctiveIdentifierRequired: false,
        persistentStateRequired: false,
        headers: {},
      };
      drmEngine.configure(config);

      const variants = manifest.variants;
      await expectAsync(
          drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
          .toBeRejected();

      expect(drmEngine.initialized()).toBe(false);

      expect(decodingInfoSpy).toHaveBeenCalledTimes(1);
      expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
        keySystemConfiguration: containing({
          keySystem: 'drm.abc',
          audio: containing({
            encryptionScheme: 'bad',
            robustness: 'good',
          }),
          video: containing({
            encryptionScheme: 'bad',
            robustness: 'really_really_ridiculously_good',
          }),
          distinctiveIdentifier: 'required',
          persistentState: 'required',
          initDataType: 'cenc',
        }),
      }));
    });

    it('sets unique initDataTypes if specified from the initData', async () => {
      tweakDrmInfos((drmInfos) => {
        drmInfos[0].initData = [
          {initDataType: 'very_nice', initData: new Uint8Array(5), keyId: null},
          {initDataType: 'very_nice', initData: new Uint8Array(5), keyId: null},
        ];
      });

      drmEngine.configure(config);

      const variants = manifest.variants;

      await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);

      expect(drmEngine.initialized()).toBe(true);
      expect(decodingInfoSpy).toHaveBeenCalledTimes(2);
      expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
        keySystemConfiguration: containing({
          keySystem: 'drm.abc',
          initDataType: 'very_nice',
        }),
      }),
      );
    });

    it('fails if license server is not configured', async () => {
      setDecodingInfoSpy(['drm.abc']);

      config.servers = {};
      drmEngine.configure(config);

      const expected = Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.NO_LICENSE_SERVER_GIVEN,
          'drm.abc'));
      const variants = manifest.variants;
      await expectAsync(
          drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
          .toBeRejectedWith(expected);
    });

    it('uses key system IDs from keySystemsMapping config', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.encrypted = true;
            stream.addDrmInfo('drm.abc');
          });
        });
      });

      setDecodingInfoSpy([]);

      config.keySystemsMapping['drm.abc'] = 'drm.def';
      drmEngine.configure(config);

      const variants = manifest.variants;
      await expectAsync(
          drmEngine.initForPlayback(variants, manifest.offlineSessionIds))
          .toBeRejected();

      expect(drmEngine.initialized()).toBe(false);
      expect(decodingInfoSpy).toHaveBeenCalledTimes(1);
      expect(decodingInfoSpy).toHaveBeenCalledWith(containing({
        keySystemConfiguration: containing({
          keySystem: 'drm.def',
        }),
      }));
    });

    it('maps TS MIME types through the transmuxer', async () => {
      const originalIsSupported =
          shaka.transmuxer.TransmuxerEngine.isSupported;
      const originalConvertCodecs =
          shaka.transmuxer.TransmuxerEngine.convertCodecs;

      try {
        // Mock out isSupported on Transmuxer so that we don't have to care
        // about what MediaSource supports under that.  All we really care about
        // is the translation of MIME types.
        shaka.transmuxer.TransmuxerEngine.isSupported =
            (mimeType, contentType) => {
              return mimeType.startsWith('video/mp2t');
            };
        shaka.transmuxer.TransmuxerEngine.convertCodecs =
            (contentType, mimeType) => {
              let newMimeType = mimeType.replace('mp2t', 'mp4');
              if (contentType == 'audio') {
                newMimeType = newMimeType.replace('video', 'audio');
              }
              return newMimeType;
            };

        // The default mock for this is so unrealistic, some of our test
        // conditions would always fail.  Make it realistic enough for this
        // test case by returning the same types we are supposed to be querying
        // for.
        mockMediaKeySystemAccess.getConfiguration.and.callFake(() => {
          return {
            audioCapabilities: [{contentType: 'audio/mp4; codecs="abar"'}],
            videoCapabilities: [{contentType: 'video/mp4; codecs="vbar"'}],
          };
        });

        setDecodingInfoSpy(['drm.abc']);

        for (const variant of manifest.variants) {
          for (const stream of [variant.video, variant.audio]) {
            if (stream) {
              stream.mimeType = stream.mimeType.replace('/foo', '/mp4');
              const newFullMimeTypes = new Set();
              for (const fullMimeType of stream.fullMimeTypes) {
                newFullMimeTypes.add(fullMimeType.replace('/foo', '/mp4'));
              }
              stream.fullMimeTypes = newFullMimeTypes;
            }
          }
        }

        const variants = manifest.variants;
        variants[0].video.mimeType = 'video/mp2t';
        variants[0].audio.mimeType = 'video/mp2t';

        await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);
        expect(drmEngine.initialized()).toBe(true);

        const decodingConfig = containing({
          video: containing({
            contentType: 'video/mp4; codecs="vbar"',
          }),
          audio: containing({
            contentType: 'audio/mp4; codecs="abar"',
          }),
        });
        expect(decodingInfoSpy).toHaveBeenCalledTimes(2);
        expect(decodingInfoSpy).toHaveBeenCalledWith(decodingConfig);
      } finally {
        // Restore the mock.
        shaka.transmuxer.TransmuxerEngine.isSupported = originalIsSupported;
        shaka.transmuxer.TransmuxerEngine.convertCodecs =
            originalConvertCodecs;
      }
    });
  });  // describe('init')

  describe('attach', () => {
    beforeEach(() => {
      // Both audio and video with the same key system:
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.encrypted = true;
            stream.addDrmInfo('drm.abc');
          });
          variant.addAudio(2, (stream) => {
            stream.encrypted = true;
            stream.addDrmInfo('drm.abc');
          });
        });
      });
    });

    it('does nothing for unencrypted content', async () => {
      setDecodingInfoSpy([]);
      manifest.variants[0].video.drmInfos = [];
      manifest.variants[0].audio.drmInfos = [];
      config.servers = {};
      config.advanced = {};

      await initAndAttach();
      expect(mockVideo.setMediaKeys).not.toHaveBeenCalled();
    });

    it('sets server certificate if present in config', async () => {
      const cert = new Uint8Array(1);
      config.advanced['drm.abc'] = createAdvancedConfig(cert);
      config.advanced['drm.abc'].serverCertificateUri =
          'https://drm-service.com/certificate';
      drmEngine.configure(config);

      const variants = manifest.variants;
      await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);

      expect(fakeNetEngine.request).not.toHaveBeenCalled();
      // Should be set merely after init, without waiting for attach.
      expect(mockMediaKeys.setServerCertificate).toHaveBeenCalledWith(cert);
    });

    it('fetches and sets server certificate from uri', async () => {
      const cert = new Uint8Array(0);
      const serverCertificateUri = 'https://drm-service.com/certificate';
      config.advanced['drm.abc'] = createAdvancedConfig(cert);
      config.advanced['drm.abc'].serverCertificateUri = serverCertificateUri;

      fakeNetEngine.setResponseValue(
          serverCertificateUri,
          shaka.util.BufferUtils.toArrayBuffer(new Uint8Array(1)));

      drmEngine.configure(config);

      const variants = manifest.variants;
      await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);

      fakeNetEngine.expectRequest(
          serverCertificateUri,
          shaka.net.NetworkingEngine.RequestType.SERVER_CERTIFICATE);

      // Should be set merely after init, without waiting for attach.
      expect(mockMediaKeys.setServerCertificate).toHaveBeenCalledWith(
          new Uint8Array(1));
    });

    it('ignores a server certificate received after destroy', async () => {
      const uri = 'https://drm-service.com/certificate';
      config.advanced['drm.abc'] = createAdvancedConfig(new Uint8Array(0));
      config.advanced['drm.abc'].serverCertificateUri = uri;
      drmEngine.configure(config);

      fakeNetEngine.setResponse(uri, async () => {
        await drmEngine.destroy();
        return new ArrayBuffer(1);
      });

      const init = drmEngine.initForPlayback(
          manifest.variants, manifest.offlineSessionIds);
      await expectAsync(init).toBeRejectedWith(
          Util.jasmineError(shaka.util.Destroyer.destroyedError()));
      expect(mockMediaKeys.setServerCertificate).not.toHaveBeenCalled();
    });

    it('fetches server certificate from uri and triggers error', async () => {
      const cert = new Uint8Array(0);
      const serverCertificateUri = 'https://drm-service.com/certificate';
      config.advanced['drm.abc'] = createAdvancedConfig(cert);
      config.advanced['drm.abc'].serverCertificateUri = serverCertificateUri;

      // Simulate a permission error from the web server.
      const netError = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.BAD_HTTP_STATUS,
          serverCertificateUri, 403);
      const operation = shaka.util.AbortableOperation.failed(netError);
      fakeNetEngine.request.and.returnValue(operation);

      drmEngine.configure(config);

      const expected = Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.SERVER_CERTIFICATE_REQUEST_FAILED,
          netError));

      await expectAsync(initAndAttach()).toBeRejectedWith(expected);

      fakeNetEngine.expectRequest(
          serverCertificateUri,
          shaka.net.NetworkingEngine.RequestType.SERVER_CERTIFICATE);

      // Should be set merely after init, without waiting for attach.
      expect(mockMediaKeys.setServerCertificate).not.toHaveBeenCalled();
    });

    it('prefers server certificate from DrmInfo', async () => {
      const cert1 = new Uint8Array(5);
      const cert2 = new Uint8Array(1);
      tweakDrmInfos((drmInfos) => {
        drmInfos[0].serverCertificate = cert1;
      });

      config.advanced['drm.abc'] = createAdvancedConfig(cert2);
      drmEngine.configure(config);

      await initAndAttach();
      expect(mockMediaKeys.setServerCertificate).toHaveBeenCalledWith(cert1);
    });

    it('does not set server certificate if absent', async () => {
      await initAndAttach();
      expect(mockMediaKeys.setServerCertificate).not.toHaveBeenCalled();
    });

    it('creates sessions for init data overrides', async () => {
      // Set up init data overrides in the manifest:
      /** @type {!Uint8Array} */
      const initData1 = new Uint8Array(5);
      /** @type {!Uint8Array} */
      const initData2 = new Uint8Array(1);
      /** @type {!Uint8Array} */
      const initData3 = new Uint8Array(10);

      tweakDrmInfos((drmInfos) => {
        drmInfos[0].initData = [
          {initData: initData1, initDataType: 'cenc', keyId: null},
          {initData: initData2, initDataType: 'webm', keyId: null},
          {initData: initData3, initDataType: 'cenc', keyId: null},
        ];
      });

      await initAndAttach();
      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(3);
      expect(session1.generateRequest)
          .toHaveBeenCalledWith('cenc', initData1);
      expect(session2.generateRequest)
          .toHaveBeenCalledWith('webm', initData2);
      expect(session3.generateRequest)
          .toHaveBeenCalledWith('cenc', initData3);
    });

    it('ignores duplicate init data overrides', async () => {
      // Set up init data overrides in the manifest;
      // The second initData has a different keyId from the first,
      // but the same initData.
      // The third initData has a different initData from the first,
      // but the same keyId.
      // Both should be discarded as duplicates.
      /** @type {!Uint8Array} */
      const initData1 = new Uint8Array(1);
      const initData2 = new Uint8Array(1);
      const initData3 = new Uint8Array(10);

      tweakDrmInfos((drmInfos) => {
        drmInfos[0].initData = [
          {initData: initData1, initDataType: 'cenc', keyId: 'abc'},
          {initData: initData2, initDataType: 'cenc', keyId: 'def'},
          {initData: initData3, initDataType: 'cenc', keyId: 'abc'},
        ];
      });

      await initAndAttach();
      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
      expect(session1.generateRequest)
          .toHaveBeenCalledWith('cenc', initData1);
    });

    // https://github.com/shaka-project/shaka-player/issues/2754
    it('ignores duplicate init data from newInitData', async () => {
      /** @type {!Uint8Array} */
      const initData = new Uint8Array(1);

      tweakDrmInfos((drmInfos) => {
        drmInfos[0].initData =
            [{initData: initData, initDataType: 'cenc', keyId: 'abc'}];
      });

      await drmEngine.initForPlayback(
          manifest.variants, manifest.offlineSessionIds);
      drmEngine.newInitData('cenc', initData);
      await drmEngine.attach(mockVideo);

      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
      expect(session1.generateRequest).toHaveBeenCalledWith('cenc', initData);
    });

    it('updates mediaTypes from updateCurrentDrmInfo', async () => {
      let expectedMediaTypes = ['text/plain'];
      tweakDrmInfos((drmInfos) => {
        drmInfos[0].mediaTypes = expectedMediaTypes;
      });
      await drmEngine.initForPlayback(
          manifest.variants, manifest.offlineSessionIds);
      expect(drmEngine.getDrmInfo().mediaTypes).toEqual(expectedMediaTypes);

      await drmEngine.attach(mockVideo);
      expectedMediaTypes = ['image/jpeg'];
      const expectedDrmInfo = drmEngine.getDrmInfo();
      expectedDrmInfo.mediaTypes = expectedMediaTypes;
      drmEngine.updateCurrentDrmInfo(expectedDrmInfo);

      expect(drmEngine.getDrmInfo().mediaTypes).toEqual(expectedMediaTypes);
    });

    it('uses clearKeys config to override DrmInfo', async () => {
      tweakDrmInfos((drmInfos) => {
        drmInfos[0].keySystem = 'com.fake.NOT.clearkey';
      });

      setDecodingInfoSpy(['org.w3.clearkey']);

      // Configure clear keys (map of hex key IDs to keys)
      config.clearKeys = {
        'deadbeefdeadbeefdeadbeefdeadbeef': '18675309186753091867530918675309',
        '02030507011013017019023029031037': '03050701302303204201080425098033',
      };
      drmEngine.configure(config);

      const session = createMockSession();
      mockMediaKeys.createSession.and.callFake(() => {
        expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
        return session;
      });

      await initAndAttach();
      const Uint8ArrayUtils = shaka.util.Uint8ArrayUtils;

      tweakDrmInfos((drmInfos) => {
        expect(drmInfos.length).toBe(1);
        expect(drmInfos[0].keySystem).toBe('org.w3.clearkey');
      });

      expect(session.generateRequest)
          .toHaveBeenCalledWith('keyids', jasmine.any(Uint8Array));

      const initData = /** @type {{kids: !Array<string>}} */(JSON.parse(
          shaka.util.StringUtils.fromUTF8(
              session.generateRequest.calls.argsFor(0)[1])));
      const keyId1 = Uint8ArrayUtils.toHex(
          Uint8ArrayUtils.fromBase64(initData.kids[0]));
      const keyId2 = Uint8ArrayUtils.toHex(
          Uint8ArrayUtils.fromBase64(initData.kids[1]));
      expect(keyId1).toBe('deadbeefdeadbeefdeadbeefdeadbeef');
      expect(keyId2).toBe('02030507011013017019023029031037');
    });

    // Regression test for #2139, in which we suppressed errors if drmInfos was
    // empty and clearKeys config was given
    it('fails if clearKeys config fails', async () => {
      manifest.variants[0].video.drmInfos = [];
      manifest.variants[0].audio.drmInfos = [];

      // Make it so that clear key setup fails by pretending we don't have it.
      // In reality, it was failing because of missing codec info, but any
      // failure should do for testing purposes.
      setDecodingInfoSpy([]);

      // Configure clear keys (map of hex key IDs to keys)
      config.clearKeys = {
        'deadbeefdeadbeefdeadbeefdeadbeef': '18675309186753091867530918675309',
        '02030507011013017019023029031037': '03050701302303204201080425098033',
      };
      drmEngine.configure(config);

      const variants = manifest.variants;

      const expected = Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.REQUESTED_KEY_SYSTEM_CONFIG_UNAVAILABLE));
      await expectAsync(drmEngine.initForPlayback(variants, []))
          .toBeRejectedWith(expected);
    });

    it('fails with an error if setMediaKeys fails', async () => {
      // Fail setMediaKeys.
      mockVideo.setMediaKeys.and.returnValue(Promise.reject(
          new Error('whoops!')));

      tweakDrmInfos((drmInfos) => {
        drmInfos[0].initData = [
          {initData: new Uint8Array(1), initDataType: 'cenc', keyId: null},
        ];
      });

      onErrorSpy.and.stub();

      await initAndAttach();

      expect(onErrorSpy).toHaveBeenCalled();
      const error = onErrorSpy.calls.argsFor(0)[0];
      shaka.test.Util.expectToEqualError(error, new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.FAILED_TO_ATTACH_TO_VIDEO,
          'whoops!'));
    });

    it('fails with an error if setServerCertificate fails', async () => {
      const cert = new Uint8Array(1);
      config.advanced['drm.abc'] = createAdvancedConfig(cert);
      drmEngine.configure(config);

      // Fail setServerCertificate.
      mockMediaKeys.setServerCertificate.and.returnValue(Promise.reject(
          new Error('whoops!')));

      const expected = Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.INVALID_SERVER_CERTIFICATE,
          'whoops!'));
      await expectAsync(initAndAttach()).toBeRejectedWith(expected);
    });

    it('dispatches an error if generateRequest fails', async () => {
      // Set up an init data override in the manifest to get an immediate call
      // to generateRequest:
      const initData1 = new Uint8Array(5);

      tweakDrmInfos((drmInfos) => {
        drmInfos[0].initData = [
          {initData: initData1, initDataType: 'cenc', keyId: null},
        ];
      });

      // Fail generateRequest.
      const session1 = createMockSession();
      const message = 'whoops!';
      const nativeError = new Error(message);
      session1.generateRequest.and.returnValue(Promise.reject(nativeError));
      mockMediaKeys.createSession.and.returnValue(session1);

      onErrorSpy.and.stub();
      await initAndAttach();
      expect(onErrorSpy).toHaveBeenCalled();
      const error = onErrorSpy.calls.argsFor(0)[0];
      shaka.test.Util.expectToEqualError(error, new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.FAILED_TO_GENERATE_LICENSE_REQUEST,
          message, nativeError, undefined));
    });

    it('closes a session whose generateRequest fails', async () => {
      // Set up an init data override in the manifest to get an immediate call
      // to generateRequest:
      const initData1 = new Uint8Array(5);

      tweakDrmInfos((drmInfos) => {
        drmInfos[0].initData = [
          {initData: initData1, initDataType: 'cenc', keyId: null},
        ];
      });

      // Fail generateRequest.
      const session1 = createMockSession();
      session1.generateRequest.and.returnValue(
          Promise.reject(new Error('whoops!')));
      mockMediaKeys.createSession.and.returnValue(session1);

      onErrorSpy.and.stub();
      await initAndAttach();
      await Util.shortDelay();

      // The failed session is dropped.  Dropping it must close it, since
      // destroy() only closes the sessions it still tracks.
      expect(onErrorSpy).toHaveBeenCalled();
      expect(session1.close).toHaveBeenCalled();
    });

    it('should throw a OFFLINE_SESSION_REMOVED error', async () => {
      // Given persistent session is not available
      session1.load.and.returnValue(false);

      onErrorSpy.and.stub();

      await drmEngine.initForPlayback(
          manifest.variants, ['persistent-session-id']);
      await drmEngine.attach(mockVideo);

      expect(drmEngine.initialized()).toBe(true);

      await Util.shortDelay();

      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
      expect(mockMediaKeys.createSession)
          .toHaveBeenCalledWith('persistent-license');
      expect(session1.load).toHaveBeenCalledWith('persistent-session-id');

      expect(onErrorSpy).toHaveBeenCalled();
      const error = onErrorSpy.calls.argsFor(0)[0];
      shaka.test.Util.expectToEqualError(error, new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.OFFLINE_SESSION_REMOVED));
    });

    it('uses persistent session ids when available', async () => {
      const Uint8ArrayUtils = shaka.util.Uint8ArrayUtils;

      const keyId1 = makeKeyId(1);
      const keyId2 = makeKeyId(2);

      /** @type {!Uint8Array} */
      const initData1 = new Uint8Array(5);

      // Key IDs in manifest
      tweakDrmInfos((drmInfos) => {
        drmInfos[0].keyIds = new Set([
          Uint8ArrayUtils.toHex(keyId1), Uint8ArrayUtils.toHex(keyId2),
        ]);
        drmInfos[0].initData = [
          {initData: initData1, initDataType: 'cenc', keyId: null},
        ];
      });

      // Given persistent session is available
      session1.load.and.returnValue(true);

      config.persistentSessionOnlinePlayback = true;
      config.persistentSessionsMetadata = [{
        sessionId: 'persistent-session-id',
        initData: initData1,
        initDataType: 'cenc'}];

      drmEngine.configure(config);

      await initAndAttach();

      await Util.shortDelay();

      session1.keyStatuses.forEach.and.callFake((callback) => {
        callback(keyId1, 'usable');
        callback(keyId2, 'usable');
      });

      session1.on['keystatuseschange']({target: session1});

      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
      expect(mockMediaKeys.createSession)
          .toHaveBeenCalledWith('persistent-license');
      expect(session1.load).toHaveBeenCalledWith('persistent-session-id');

      expect(session2.generateRequest).not.toHaveBeenCalled();
    });

    it(
        'tries persistent session ids before requesting a license',
        async () => {
          const Uint8ArrayUtils = shaka.util.Uint8ArrayUtils;

          const keyId1 = makeKeyId(1);

          /** @type {!Uint8Array} */
          const initData1 = new Uint8Array(5);

          // Key IDs in manifest
          tweakDrmInfos((drmInfos) => {
            drmInfos[0].keyIds = new Set([
              Uint8ArrayUtils.toHex(keyId1),
            ]);
            drmInfos[0].sessionType = 'temporary';
            drmInfos[0].initData = [
              {initData: initData1, initDataType: 'cenc', keyId: null},
            ];
          });

          // Given persistent sessions aren't available
          session1.load.and.returnValue(Promise.resolve(false));
          session2.load.and.returnValue(
              Promise.reject(new Error('This should be a recoverable error')));

          manifest.offlineSessionIds = ['persistent-session-id-1'];

          config.persistentSessionsMetadata = [{
            sessionId: 'persistent-session-id-2',
            initData: initData1,
            initDataType: 'cenc'}];
          config.persistentSessionOnlinePlayback = true;

          drmEngine.configure(config);

          onErrorSpy.and.stub();

          await initAndAttach();

          await Util.shortDelay();

          shaka.test.Util.expectToEqualError(
              onErrorSpy.calls.argsFor(0)[0],
              new shaka.util.Error(
                  shaka.util.Error.Severity.RECOVERABLE,
                  shaka.util.Error.Category.DRM,
                  shaka.util.Error.Code.OFFLINE_SESSION_REMOVED));

          shaka.test.Util.expectToEqualError(
              onErrorSpy.calls.argsFor(1)[0],
              new shaka.util.Error(
                  shaka.util.Error.Severity.RECOVERABLE,
                  shaka.util.Error.Category.DRM,
                  shaka.util.Error.Code.FAILED_TO_CREATE_SESSION,
                  'This should be a recoverable error'));

          // We need to go through the whole license request / update,
          // otherwise the DrmEngine will be destroyed while waiting for
          // sessions to be marked as loaded, throwing an unhandled exception
          const operation = shaka.util.AbortableOperation.completed(
              new Uint8Array(0));
          fakeNetEngine.request.and.returnValue(operation);

          await Util.shortDelay();

          expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(2);
          expect(mockMediaKeys.createSession)
              .toHaveBeenCalledWith('persistent-license');
          expect(session1.load)
              .toHaveBeenCalledWith('persistent-session-id-1');

          expect(mockMediaKeys.createSession)
              .toHaveBeenCalledWith('persistent-license');
          expect(session2.load)
              .toHaveBeenCalledWith('persistent-session-id-2');
        });
  });  // describe('attach')

  describe('events', () => {
    describe('encrypted', () => {
      it('is listened for', async () => {
        await initAndAttach();
        expect(mockVideo.addEventListener).toHaveBeenCalledWith(
            'encrypted', jasmine.any(Function), jasmine.anything());
      });

      it('is not listened for if parseInbandPsshEnabled is true', async () => {
        config.parseInbandPsshEnabled = true;
        drmEngine.configure(config);
        await initAndAttach();
        expect(mockVideo.addEventListener).not.toHaveBeenCalledWith(
            'encrypted', jasmine.any(Function), jasmine.anything());
      });

      it('triggers the creation of a session', async () => {
        await initAndAttach();
        const initData1 = new Uint8Array(1);
        const initData2 = new Uint8Array(2);

        await sendEncryptedEvent('webm', initData1);
        await sendEncryptedEvent('cenc', initData2);

        expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(2);
        expect(session1.generateRequest)
            .toHaveBeenCalledWith('webm', initData1);
        expect(session2.generateRequest)
            .toHaveBeenCalledWith('cenc', initData2);
      });

      it('suppresses duplicate initDatas', async () => {
        await initAndAttach();

        const initData1 = new Uint8Array(1);

        await sendEncryptedEvent('webm', initData1);
        await sendEncryptedEvent('cenc'); // identical to webm initData

        expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
        expect(session1.generateRequest)
            .toHaveBeenCalledWith('webm', initData1);
      });

      it('set media keys when not already done at startup', async () => {
        await initAndAttach();
        await sendEncryptedEvent();

        expect(mockVideo.setMediaKeys).toHaveBeenCalledTimes(1);
        expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
      });

      it('dispatches an error if createSession fails', async () => {
        mockMediaKeys.createSession.and.throwError('whoops!');
        onErrorSpy.and.stub();

        await initAndAttach();
        await sendEncryptedEvent();

        expect(onErrorSpy).toHaveBeenCalled();
        const error = onErrorSpy.calls.argsFor(0)[0];
        shaka.test.Util.expectToEqualError(error, new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.DRM,
            shaka.util.Error.Code.FAILED_TO_CREATE_SESSION,
            'whoops!'));
      });

      it('dispatches an error if manifest says unencrypted', async () => {
        manifest.variants[0].video.drmInfos = [];
        manifest.variants[0].audio.drmInfos = [];
        config.servers = {};
        config.advanced = {};

        onErrorSpy.and.stub();

        await initAndAttach();
        await sendEncryptedEvent();

        expect(onErrorSpy).toHaveBeenCalled();
        const error = onErrorSpy.calls.argsFor(0)[0];
        shaka.test.Util.expectToEqualError(error, new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.DRM,
            shaka.util.Error.Code.ENCRYPTED_CONTENT_WITHOUT_DRM_INFO));
      });
    });  // describe('encrypted')

    describe('message', () => {
      it('is listened for', async () => {
        await initAndAttach();
        await sendEncryptedEvent();

        expect(session1.addEventListener).toHaveBeenCalledWith(
            'message', jasmine.any(Function), jasmine.anything());
      });

      it('triggers a license request', async () => {
        await sendMessageTest(
            'http://abc.drm/license',
            /* messageType= */ undefined,
            /* mediaTypes= */ ['text/plain']);
      });

      it('prefers a license server URI from configuration', async () => {
        tweakDrmInfos((drmInfos) => {
          drmInfos[0].licenseServerUri = 'http://foo.bar/drm';
        });
        await sendMessageTest('http://abc.drm/license');
      });

      it('handles "individualization-request" messages special', async () => {
        config.advanced['drm.abc'] = createAdvancedConfig(null);
        config.advanced['drm.abc'].individualizationServer =
            'http://foo.bar/drm';
        expect(config.servers['drm.abc']).not.toBe('http://foo.bar/drm');

        await sendMessageTest(
            'http://foo.bar/drm', 'individualization-request');
      });

      it('uses license server for "individualization-request" by default',
          async () => {
            config.advanced['drm.abc'] = createAdvancedConfig(null);
            config.advanced['drm.abc'].individualizationServer = '';

            await sendMessageTest(
                'http://abc.drm/license', 'individualization-request');
          });

      it('dispatches an error if license request fails', async () => {
        onErrorSpy.and.stub();

        await initAndAttach();
        await sendEncryptedEvent();

        // Simulate a permission error from the web server.
        const netError = new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.NETWORK,
            shaka.util.Error.Code.BAD_HTTP_STATUS,
            'http://abc.drm/license', 403);
        const operation = shaka.util.AbortableOperation.failed(netError);
        fakeNetEngine.request.and.returnValue(operation);

        const message = new Uint8Array(0);
        session1.on['message']({target: session1, message: message});
        await shaka.test.Util.shortDelay();

        expect(onErrorSpy).toHaveBeenCalled();
        const error = onErrorSpy.calls.argsFor(0)[0];
        shaka.test.Util.expectToEqualError(error, new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.DRM,
            shaka.util.Error.Code.LICENSE_REQUEST_FAILED,
            jasmine.objectContaining({
              category: shaka.util.Error.Category.NETWORK,
              code: shaka.util.Error.Code.BAD_HTTP_STATUS,
              data: ['http://abc.drm/license', 403],
            }),
            jasmine.objectContaining({
              sessionId: undefined,
              sessionType: 'temporary',
              initDataType: 'cenc',
            })));
      });

      it('closes a session whose license request fails while others are open',
          async () => {
            await initAndAttach();
            await sendEncryptedEvent('cenc', new Uint8Array(1));
            await sendEncryptedEvent('cenc', new Uint8Array(2));

            const netError = new shaka.util.Error(
                shaka.util.Error.Severity.CRITICAL,
                shaka.util.Error.Category.NETWORK,
                shaka.util.Error.Code.BAD_HTTP_STATUS,
                'http://abc.drm/license', 403);
            const operation = shaka.util.AbortableOperation.failed(netError);
            fakeNetEngine.request.and.returnValue(operation);

            const message = new Uint8Array(0);
            session1.on['message']({target: session1, message: message});
            await shaka.test.Util.shortDelay();

            // Another session is still open, so the failure is not dispatched
            // and the failed session is dropped.  Dropping it must close it,
            // since destroy() only closes the sessions it still tracks.
            expect(onErrorSpy).not.toHaveBeenCalled();
            expect(session1.close).toHaveBeenCalled();
            expect(session2.close).not.toHaveBeenCalled();
          });

      /**
       * @param {string=} expectedUrl
       * @param {string=} messageType
       * @param {!Array<string>=} mediaTypes
       * @return {!Promise}
       */
      async function sendMessageTest(
          expectedUrl,
          messageType = 'license-request',
          mediaTypes = undefined) {
        if (mediaTypes) {
          tweakDrmInfos((drmInfos) => {
            drmInfos[0].mediaTypes = mediaTypes;
          });
        }
        await initAndAttach();
        await sendEncryptedEvent();

        const operation = shaka.util.AbortableOperation.completed({});
        fakeNetEngine.request.and.returnValue(operation);
        const message = new Uint8Array(0);
        session1.on['message'](
            {target: session1, message: message, messageType: messageType});

        expect(fakeNetEngine.request).toHaveBeenCalledWith(
            shaka.net.NetworkingEngine.RequestType.LICENSE,
            jasmine.objectContaining({
              uris: [expectedUrl],
              method: 'POST',
              body: message,
              licenseRequestType: messageType,
              drmInfo: drmEngine.getDrmInfo(),
            }), jasmine.anything());
        expect(drmEngine.getDrmInfo().mediaTypes).toEqual(mediaTypes);
      }
    });  // describe('message')

    describe('keystatuseschange', () => {
      it('is listened for', async () => {
        await initAndAttach();
        await sendEncryptedEvent();

        expect(session1.addEventListener).toHaveBeenCalledWith(
            'keystatuseschange', jasmine.any(Function), jasmine.anything());
      });

      it('triggers callback', async () => {
        await initAndAttach();
        await sendEncryptedEvent();

        const keyId1 = makeKeyId(1);
        const keyId2 = makeKeyId(2);
        const status1 = 'usable';
        const status2 = 'expired';
        session1.keyStatuses.forEach.and.callFake((callback) => {
          callback(keyId1, status1);
          callback(keyId2, status2);
        });

        onKeyStatusSpy.and.callFake((statusMap) => {
          expect(statusMap).toEqual({
            '01': status1,
            '02': status2,
          });
        });

        session1.on['keystatuseschange']({target: session1});
        await Util.shortDelay();
        expect(onKeyStatusSpy).toHaveBeenCalled();
      });

      // See https://github.com/shaka-project/shaka-player/issues/1541
      it('does not update public key statuses before callback', async () => {
        await initAndAttach();
        await sendEncryptedEvent();

        const keyId1 = makeKeyId(1);
        const keyId2 = makeKeyId(2);
        const status1 = 'usable';
        const status2 = 'expired';
        session1.keyStatuses.forEach.and.callFake((callback) => {
          callback(keyId1, status1);
          callback(keyId2, status2);
        });

        session1.on['keystatuseschange']({target: session1});

        // The callback waits for some time to pass, to batch up status changes.
        expect(onKeyStatusSpy).not.toHaveBeenCalled();

        // The publicly-accessible key statuses should not show these new
        // changes yet.  This shows that we have solved the race between the
        // callback and any polling done by any other component.
        let keyIds = Object.keys(drmEngine.getKeyStatuses());
        expect(keyIds.length).toBe(0);

        // Wait for the callback to occur, then end the test.
        await new Promise((resolve) => {
          onKeyStatusSpy.and.callFake(resolve);
        });

        // Now key statuses are available.
        keyIds = Object.keys(drmEngine.getKeyStatuses());
        expect(keyIds.length).toBe(2);
      });

      it('rechecks keys after DRM discovery with duplicate init data',
          async () => {
            const initData = new Uint8Array([1]);
            tweakDrmInfos((drmInfos) => {
              drmInfos[0].initData = [{initDataType: 'cenc', initData}];
            });
            await initAndAttach();
            session1.keyStatuses.forEach.and.callFake((callback) => {
              callback('usable', makeKeyId(3));
            });
            session1.on['keystatuseschange']({target: session1});
            await Util.shortDelay();
            expect(drmEngine.getKeyStatuses()).toEqual({'03': 'usable'});
            onKeyStatusSpy.calls.reset();

            // A lazy playlist reveals a different key but the same init data.
            const stream = manifest.variants[0].video;
            const info = shaka.util.ManifestParserUtils.createDrmInfo(
                'drm.abc', 'cenc', [
                  {initDataType: 'cenc', initData: initData.slice()},
                ]);
            info.keyIds.add('04');
            stream.keyIds = info.keyIds;
            stream.drmInfos = [info];
            const filterer = new shaka.media.ManifestFilterer(
                shaka.util.PlayerConfiguration.createDefault(),
                {width: Infinity, height: Infinity}, drmEngine);
            filterer.processDrmInfos('drm.abc', stream);

            // Switching must wait until the parser has finished with the index.
            expect(onKeyStatusSpy).not.toHaveBeenCalled();
            expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
            expect(session1.generateRequest).toHaveBeenCalledTimes(1);
            await Util.shortDelay();
            expect(onKeyStatusSpy).toHaveBeenCalledWith({'03': 'usable'});
            expect(drmEngine.getKeyStatuses()['04']).toBeUndefined();
          });

      for (const order of ['before', 'after']) {
        it('updates sessions started ' + order + ' a DRM discovery recheck',
            async () => {
              await initAndAttach();
              await sendEncryptedEvent();
              session1.keyStatuses.forEach.and.callFake((callback) => {
                callback('usable', makeKeyId(1));
              });
              session1.on['keystatuseschange']({target: session1});
              await Util.shortDelay();
              expect(drmEngine.getKeyStatuses()).toEqual({'01': 'usable'});
              onKeyStatusSpy.calls.reset();

              if (order == 'before') {
                drmEngine.newInitData('cenc', new Uint8Array(2));
              }
              drmEngine.updateCurrentDrmInfo(
                  manifest.variants[0].video.drmInfos[0]);
              if (order == 'after') {
                drmEngine.newInitData('cenc', new Uint8Array(2));
              }
              session2.keyStatuses.forEach.and.callFake((callback) => {
                callback('status-pending', makeKeyId(2));
              });
              session2.on['keystatuseschange']({target: session2});
              await Util.shortDelay();
              // An already queued notification may include the pending key.
              // Keep the known usable key and await the new session's result.
              expect(drmEngine.getKeyStatuses()['01']).toBe('usable');
              expect(drmEngine.getKeyStatuses()['02']).not.toBe('usable');

              session2.keyStatuses.forEach.and.callFake((callback) => {
                callback('usable', makeKeyId(2));
              });
              session2.on['keystatuseschange']({target: session2});
              await Util.shortDelay();
              expect(onKeyStatusSpy).toHaveBeenCalledWith({
                '01': 'usable', '02': 'usable',
              });
              expect(drmEngine.getKeyStatuses()).toEqual({
                '01': 'usable', '02': 'usable',
              });
            });
      }

      describe('FairPlay with a silent session', () => {
        async function setup({keyIds = ['01'], keySystem = 'com.apple.fps',
          initDataType = 'sinf', sessionType = 'temporary',
          silent = session2, device = new shaka.device.AppleBrowser()} = {}) {
          config.servers[keySystem] = 'https://example.com/license';
          setDecodingInfoSpy([keySystem]);
          tweakDrmInfos((infos) => {
            infos[0].keySystem = keySystem;
            infos[0].keyIds = new Set(keyIds);
            infos[0].sessionType = sessionType;
          });
          await initAndAttach();
          spyOn(shaka.device.DeviceFactory, 'getDevice')
              .and.returnValue(device);
          silent.generateRequest.and.returnValue(new Promise(() => {}));
          await sendEncryptedEvent(initDataType, new Uint8Array([1]));
          await sendEncryptedEvent(initDataType, new Uint8Array([2]));
          expect(silent.generateRequest).toHaveBeenCalled();
        }

        function report(session, status, id = 1) {
          session.keyStatuses.forEach.and.callFake((callback) => {
            if (status) {
              callback(status, makeKeyId(id));
            }
          });
          session.on['keystatuseschange']({target: session});
        }

        for (const status of ['usable', 'output-restricted', 'expired']) {
          it('announces ' + status + ' for the only known key', async () => {
            await setup();
            if (status == 'expired') {
              onErrorSpy.and.stub();
            }
            report(session1, status);
            await Util.shortDelay();
            expect(onKeyStatusSpy).toHaveBeenCalledWith({'01': status});
            expect(drmEngine.getKeyStatuses()).toEqual({'01': status});
            if (status == 'expired') {
              expect(onErrorSpy).toHaveBeenCalledWith(containing({
                code: shaka.util.Error.Code.EXPIRED,
              }));
            }
          });
        }

        it('also works when the first session is silent', async () => {
          await setup({silent: session1});
          report(session2, 'usable');
          await Util.shortDelay();
          expect(onKeyStatusSpy).toHaveBeenCalledWith({'01': 'usable'});
        });

        for (const [name, options] of Object.entries({
          'a default browser': {device: new shaka.device.DefaultBrowser()},
          'multiple keys': {keyIds: ['01', '02']},
          'an unknown key': {keyIds: []},
          'a mismatched key': {keyIds: ['02']},
          'another key system': {keySystem: 'drm.abc'},
          'legacy FairPlay': {keySystem: 'com.apple.fps.1_0'},
          'other init data': {initDataType: 'skd'},
          'a persistent session': {sessionType: 'persistent-license'},
        })) {
          it('keeps waiting with ' + name, async () => {
            await setup(options);
            report(session1, 'usable');
            await Util.shortDelay();
            expect(onKeyStatusSpy).not.toHaveBeenCalled();
          });
        }

        it('waits with an extra key in the status map', async () => {
          await setup();
          report(session1, 'usable', 2);
          report(session1, 'usable');
          await Util.shortDelay();
          expect(onKeyStatusSpy).not.toHaveBeenCalled();
        });

        it('rechecks pending statuses during batching', async () => {
          await setup();
          jasmine.clock().install();
          shaka.drm.DrmEngine.KEY_STATUS_BATCH_TIME = 0.5;
          try {
            report(session1, 'usable');
            jasmine.clock().tick(100);
            report(session2, 'status-pending');
            jasmine.clock().tick(600);
            expect(onKeyStatusSpy).not.toHaveBeenCalled();
            expect(drmEngine.getKeyStatuses()).toEqual({});

            report(session1, 'usable');
            jasmine.clock().tick(400);
            report(session2, null);
            expect(onKeyStatusSpy).not.toHaveBeenCalled();
            jasmine.clock().tick(200);
            expect(onKeyStatusSpy).toHaveBeenCalledWith({'01': 'usable'});
          } finally {
            jasmine.clock().uninstall();
            shaka.drm.DrmEngine.KEY_STATUS_BATCH_TIME = 0;
          }
        });
      });

      // See https://github.com/shaka-project/shaka-player/issues/1541
      it('does not invoke callback until all sessions are loaded', async () => {
        // Set up init data overrides in the manifest so that we get multiple
        // sessions.
        const initData1 = new Uint8Array(10);
        const initData2 = new Uint8Array(11);

        tweakDrmInfos((drmInfos) => {
          drmInfos[0].initData = [
            {initData: initData1, initDataType: 'cenc', keyId: null},
            {initData: initData2, initDataType: 'cenc', keyId: null},
          ];
        });

        const keyId1 = makeKeyId(1);
        const keyId2 = makeKeyId(2);
        session1.keyStatuses.forEach.and.callFake((callback) => {
          callback(keyId1, 'usable');
        });
        session2.keyStatuses.forEach.and.callFake((callback) => {
          callback(keyId2, 'usable');
        });

        await initAndAttach();

        // The callback waits for some time to pass, to batch up status changes.
        // But even after some time has passed, we should not have invoked the
        // callback, because we don't have a status for session2 yet.
        session1.on['keystatuseschange']({target: session1});
        await shaka.test.Util.shortDelay();
        expect(onKeyStatusSpy).not.toHaveBeenCalled();

        // After both sessions have been loaded, we will finally invoke the
        // callback.
        session2.on['keystatuseschange']({target: session2});
        await shaka.test.Util.shortDelay();
        expect(onKeyStatusSpy).toHaveBeenCalled();
      });

      it('causes an EXPIRED error when all keys expire', async () => {
        onErrorSpy.and.stub();

        await initAndAttach();
        expect(onErrorSpy).not.toHaveBeenCalled();

        await sendEncryptedEvent();

        const keyId1 = makeKeyId(1);
        const keyId2 = makeKeyId(2);

        // Expire one key.
        session1.keyStatuses.forEach.and.callFake((callback) => {
          callback(keyId1, 'usable');
          callback(keyId2, 'expired');
        });

        await new Promise((resolve) => {
          onKeyStatusSpy.and.callFake(resolve);
          session1.on['keystatuseschange']({target: session1});
        });

        // One key is still usable.
        expect(onErrorSpy).not.toHaveBeenCalled();

        // Expire both keys.
        session1.keyStatuses.forEach.and.callFake((callback) => {
          callback(keyId1, 'expired');
          callback(keyId2, 'expired');
        });

        await new Promise((resolve) => {
          onKeyStatusSpy.and.callFake(resolve);
          session1.on['keystatuseschange']({target: session1});
        });

        // Both keys are expired, so we should have an error.
        expect(onErrorSpy).toHaveBeenCalled();
        // There should be exactly one error.
        expect(onErrorSpy).toHaveBeenCalledTimes(1);
        const error = onErrorSpy.calls.argsFor(0)[0];
        shaka.test.Util.expectToEqualError(error, new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.DRM,
            shaka.util.Error.Code.EXPIRED));
      });

      it('causes only one error when two keys expire at once', async () => {
        onErrorSpy.and.stub();

        await initAndAttach();
        expect(onErrorSpy).not.toHaveBeenCalled();

        await sendEncryptedEvent();

        const keyId1 = makeKeyId(1);
        const keyId2 = makeKeyId(2);

        // Expire both keys at once.
        session1.keyStatuses.forEach.and.callFake((callback) => {
          callback(keyId1, 'expired');
          callback(keyId2, 'expired');
        });

        await new Promise((resolve) => {
          onKeyStatusSpy.and.callFake(resolve);

          // Fire change events for both keys.
          session1.on['keystatuseschange']({target: session1});
          session1.on['keystatuseschange']({target: session1});
        });

        // Both keys are expired, so we should have an error.
        expect(onErrorSpy).toHaveBeenCalled();
        // There should be exactly one error.
        expect(onErrorSpy).toHaveBeenCalledTimes(1);
        const error = onErrorSpy.calls.argsFor(0)[0];
        shaka.test.Util.expectToEqualError(error, new shaka.util.Error(
            shaka.util.Error.Severity.CRITICAL,
            shaka.util.Error.Category.DRM,
            shaka.util.Error.Code.EXPIRED));

        // Ignore the next key status event, sleep for one second, then
        // check to see if another error fired.
        onKeyStatusSpy.and.stub();
        await shaka.test.Util.shortDelay();
        // Still only one error.
        expect(onErrorSpy).toHaveBeenCalledTimes(1);
      });
    });  // describe('keystatuseschange')
  });  // describe('events')

  describe('update', () => {
    it('receives a license', async () => {
      const license = new Uint8Array(0);

      await initAndAttach();
      await sendEncryptedEvent();

      fakeNetEngine.setResponseValue('http://abc.drm/license', license);
      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      session1.update.and.returnValue(Promise.resolve());

      await shaka.test.Util.shortDelay();
      expect(session1.update).toHaveBeenCalledWith(license);
    });

    it('uses clearKeys config to override DrmInfo', async () => {
      tweakDrmInfos((drmInfos) => {
        drmInfos[0].keySystem = 'com.fake.NOT.clearkey';
      });
      setDecodingInfoSpy(['org.w3.clearkey']);

      // Configure clear keys (map of hex key IDs to keys)
      config.clearKeys = {
        'deadbeefdeadbeefdeadbeefdeadbeef': '18675309186753091867530918675309',
        '02030507011013017019023029031037': '03050701302303204201080425098033',
      };
      drmEngine.configure(config);

      // Not mocked.  Run data through real data URI parser to ensure that it is
      // correctly formatted.
      fakeNetEngine.request.and.callFake((type, request, context) => {
        const requestType = shaka.net.NetworkingEngine.RequestType.LICENSE;

        // A dummy progress callback.
        const progressUpdated = (elapsedMs, bytes, bytesRemaining) => {};

        return shaka.net.DataUriPlugin.parse(
            request.uris[0], request, requestType, progressUpdated);
      });

      await initAndAttach();
      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      session1.update.and.returnValue(Promise.resolve());

      await shaka.test.Util.shortDelay();
      expect(session1.update).toHaveBeenCalledTimes(1);
      const licenseBuffer = session1.update.calls.argsFor(0)[0];
      const licenseJson =
          shaka.util.StringUtils.fromBytesAutoDetect(licenseBuffer);
      const license = JSON.parse(licenseJson);
      expect(license).toEqual({
        keys: [
          {kid: '3q2-796tvu_erb7v3q2-7w',
            k: 'GGdTCRhnUwkYZ1MJGGdTCQ', kty: 'oct'},
          // cspell: disable-next-line
          {kid: 'AgMFBwEQEwFwGQIwKQMQNw',
            // cspell: disable-next-line
            k: 'AwUHATAjAyBCAQgEJQmAMw', kty: 'oct'},
        ],
      });
    });

    it('publishes an event if update succeeds', async () => {
      await initAndAttach();
      await sendEncryptedEvent();

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      session1.update.and.returnValue(Promise.resolve());

      await shaka.test.Util.shortDelay();
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining({type: 'drmsessionupdate'}));
    });

    it('dispatches an error if update fails', async () => {
      onErrorSpy.and.stub();

      const license = new Uint8Array(0);

      await initAndAttach();
      await sendEncryptedEvent();

      fakeNetEngine.setResponseValue('http://abc.drm/license', license);
      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      session1.update.and.throwError('whoops!');

      await shaka.test.Util.shortDelay();
      expect(onErrorSpy).toHaveBeenCalled();
      const error = onErrorSpy.calls.argsFor(0)[0];
      shaka.test.Util.expectToEqualError(error, new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.LICENSE_RESPONSE_REJECTED,
          'whoops!'));
    });
  });  // describe('update')

  describe('destroy', () => {
    it('ignores session creation throughout teardown', async () => {
      await initAndAttach();
      await sendEncryptedEvent();

      const closing = Promise.withResolvers();
      const detaching = Promise.withResolvers();
      const detachStarted = Promise.withResolvers();
      session1.close.and.returnValue(closing.promise);
      mockVideo.setMediaKeys.and.callFake(() => {
        detachStarted.resolve();
        return detaching.promise;
      });
      mockMediaKeys.createSession.calls.reset();

      const checkSessionCreation = () => {
        const initData = new Uint8Array([1, 2, 3]);
        expect(() => drmEngine.newInitData('cenc', initData)).not.toThrow();
        expect(drmEngine.createSession('cenc', initData, 'temporary'))
            .toBeNull();
        expect(mockMediaKeys.createSession).not.toHaveBeenCalled();
      };

      const destroying = drmEngine.destroy();
      try {
        // MediaKeys still exist while the event manager has been released.
        expect(session1.close).toHaveBeenCalled();
        expect(drmEngine.getMediaKeys()).toBe(mockMediaKeys);
        checkSessionCreation();

        closing.resolve();
        await detachStarted.promise;
        expect(drmEngine.getMediaKeys()).toBe(mockMediaKeys);
        checkSessionCreation();
      } finally {
        closing.resolve();
        detaching.resolve();
        await destroying;
      }

      checkSessionCreation();
    });

    it('tears down MediaKeys and active sessions', async () => {
      await initAndAttach();

      await sendEncryptedEvent('webm');
      await sendEncryptedEvent('cenc', new Uint8Array(2));

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      session1.update.and.returnValue(Promise.resolve());
      session2.on['message']({target: session2, message: message});
      session2.update.and.returnValue(Promise.resolve());

      await shaka.test.Util.shortDelay();
      mockVideo.setMediaKeys.calls.reset();
      await drmEngine.destroy();
      expect(session1.close).toHaveBeenCalled();
      expect(session1.remove).not.toHaveBeenCalled();
      expect(session2.close).toHaveBeenCalled();
      expect(session2.remove).not.toHaveBeenCalled();
      expect(mockVideo.setMediaKeys).toHaveBeenCalledWith(null);
    });

    it('tears down & removes active persistent sessions', async () => {
      config.advanced['drm.abc'] = createAdvancedConfig(null);
      config.advanced['drm.abc'].sessionType = 'persistent-license';

      drmEngine.configure(config);

      await initAndAttach();
      await sendEncryptedEvent('webm');
      await sendEncryptedEvent('cenc', new Uint8Array(2));

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      session1.update.and.returnValue(Promise.resolve());
      session2.on['message']({target: session2, message: message});
      session2.update.and.returnValue(Promise.resolve());

      await shaka.test.Util.shortDelay();
      mockVideo.setMediaKeys.calls.reset();
      await drmEngine.destroy();

      expect(session1.close).not.toHaveBeenCalled();
      expect(session1.remove).toHaveBeenCalled();

      expect(session2.close).not.toHaveBeenCalled();
      expect(session2.remove).toHaveBeenCalled();
    });

    it(
        // eslint-disable-next-line @stylistic/max-len
        'tears down & does not remove active persistent sessions based on configuration flag',
        async () => {
          config.advanced['drm.abc'] = createAdvancedConfig(null);
          config.advanced['drm.abc'].sessionType = 'persistent-license';
          config.persistentSessionOnlinePlayback = true;

          drmEngine.configure(config);

          await initAndAttach();
          await sendEncryptedEvent('cenc', new Uint8Array(2));

          const message = new Uint8Array(0);
          session1.on['message']({target: session1, message: message});
          session1.update.and.returnValue(Promise.resolve());

          await shaka.test.Util.shortDelay();
          mockVideo.setMediaKeys.calls.reset();
          await drmEngine.destroy();

          expect(session1.close).toHaveBeenCalled();
          expect(session1.remove).not.toHaveBeenCalled();
        });

    it('swallows errors when closing sessions', async () => {
      await initAndAttach();
      await sendEncryptedEvent('webm');
      await sendEncryptedEvent('cenc', new Uint8Array(2));

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      session1.update.and.returnValue(Promise.resolve());
      session2.on['message']({target: session2, message: message});
      session2.update.and.returnValue(Promise.resolve());

      await shaka.test.Util.shortDelay();
      session1.close.and.returnValue(Promise.reject(new Error('')));
      session2.close.and.returnValue(Promise.reject(new Error('')));
      await drmEngine.destroy();
    });

    it('swallows errors when clearing MediaKeys', async () => {
      await initAndAttach();
      await sendEncryptedEvent('webm');
      await sendEncryptedEvent('cenc', new Uint8Array(2));

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      session1.update.and.returnValue(Promise.resolve());
      session2.on['message']({target: session2, message: message});
      session2.update.and.returnValue(Promise.resolve());

      await shaka.test.Util.shortDelay();
      mockVideo.setMediaKeys.and.returnValue(Promise.reject(new Error('')));
      await drmEngine.destroy();
    });

    it('interrupts failing MediaKeys queries', async () => {
      // Hold the MediaKeys query.
      /** @type {!Promise.PromiseWithResolvers} */
      const p = Promise.withResolvers();
      decodingInfoSpy.and.returnValue(p.promise);

      const variants = manifest.variants;
      const init = drmEngine.initForPlayback(
          variants, manifest.offlineSessionIds);

      // This flow should still return "success" when DrmEngine is destroyed.
      await shaka.test.Util.shortDelay();

      expect(variants[0].decodingInfos.length).toBe(0);
      await drmEngine.destroy();
      p.reject(new Error(''));  // Fail drm.abc.
      await expectAsync(init).toBeRejected();
      expect(drmEngine.initialized()).toBe(false);
    });

    it('interrupts successful MediaKeys queries', async () => {
      // Hold the MediaKeys query:
      /** @type {!Promise.PromiseWithResolvers} */
      const p = Promise.withResolvers();
      decodingInfoSpy.and.returnValue(p.promise);

      const variants = manifest.variants;
      const init = drmEngine.initForPlayback(
          variants, manifest.offlineSessionIds);

      await shaka.test.Util.shortDelay();
      expect(variants[0].decodingInfos.length).toBe(0);
      await drmEngine.destroy();
      p.resolve();  // Success for drm.abc.
      await expectAsync(init).toBeRejected();
      // Due to the interruption, we never created MediaKeys.
      expect(shaka.drm.DrmUtils.keySystem(drmEngine.getDrmInfo())).toBe('');
      expect(drmEngine.initialized()).toBe(false);
    });

    it('interrupts successful calls to createMediaKeys', async () => {
      // Hold createMediaKeys:
      /** @type {!Promise.PromiseWithResolvers} */
      const p = Promise.withResolvers();
      mockMediaKeySystemAccess.createMediaKeys.and.returnValue(p.promise);

      const variants = manifest.variants;
      const init = drmEngine.initForPlayback(
          variants, manifest.offlineSessionIds);

      await shaka.test.Util.shortDelay();
      // We are blocked on createMediaKeys:
      expect(mockMediaKeySystemAccess.createMediaKeys).toHaveBeenCalled();
      await drmEngine.destroy();
      p.resolve();  // Success for createMediaKeys().
      await expectAsync(init).toBeRejected();
      // Due to the interruption, we never finished initialization.
      expect(drmEngine.initialized()).toBe(false);
    });

    it('interrupts failed calls to setMediaKeys', async () => {
      // Hold setMediaKeys:
      /** @type {!Promise.PromiseWithResolvers} */
      const p1 = Promise.withResolvers();
      mockVideo.setMediaKeys.and.returnValue(p1.promise);

      onErrorSpy.and.stub();

      tweakDrmInfos((drmInfos) => {
        drmInfos[0].initData = [
          {initData: new Uint8Array(1), initDataType: 'cenc', keyId: null},
        ];
      });

      const init = expectAsync(initAndAttach()).toBeRejected();

      await shaka.test.Util.shortDelay();
      // We are now blocked on setMediaKeys:
      expect(mockVideo.setMediaKeys).toHaveBeenCalledTimes(1);
      // DrmEngine.destroy also calls setMediaKeys.
      /** @type {!Promise.PromiseWithResolvers} */
      const p2 = Promise.withResolvers();
      mockVideo.setMediaKeys.and.returnValue(p2.promise);

      const destroy = drmEngine.destroy();
      const fail = async () => {
        await shaka.test.Util.shortDelay();
        shaka.log.warning('fail');
        p1.reject(new Error('titi'));
      };
      const success = async () => {
        await shaka.test.Util.shortDelay();
        shaka.log.warning('success');
        p2.resolve();
      };
      await Promise.all([init, destroy, fail(), success()]);
    });

    it('interrupts successful calls to setMediaKeys', async () => {
      // Hold setMediaKeys:
      /** @type {!Promise.PromiseWithResolvers} */
      const p1 = Promise.withResolvers();
      mockVideo.setMediaKeys.and.returnValue(p1.promise);

      tweakDrmInfos((drmInfos) => {
        drmInfos[0].initData = [
          {initData: new Uint8Array(1), initDataType: 'cenc', keyId: null},
        ];
      });

      const init = expectAsync(initAndAttach()).toBeRejected();

      await shaka.test.Util.shortDelay();
      // We are now blocked on setMediaKeys:
      expect(mockVideo.setMediaKeys).toHaveBeenCalledTimes(1);
      // DrmEngine.destroy also calls setMediaKeys.
      /** @type {!Promise.PromiseWithResolvers} */
      const p2 = Promise.withResolvers();
      mockVideo.setMediaKeys.and.returnValue(p2.promise);

      const destroy = drmEngine.destroy();
      const resolve1 = async () => {
        await shaka.test.Util.shortDelay();
        p1.resolve();
      };
      const resolve2 = async () => {
        await shaka.test.Util.shortDelay();
        p2.resolve();
      };
      await Promise.all([init, destroy, resolve1(), resolve2()]);

      // Due to the interruption, we never listened for 'encrypted' events.
      expect(mockVideo.on['encrypted']).toBe(undefined);
    });

    it('interrupts failed calls to setServerCertificate', async () => {
      const cert = new Uint8Array(1);
      config.advanced['drm.abc'] = createAdvancedConfig(cert);
      drmEngine.configure(config);

      // Hold setServerCertificate:
      /** @type {!Promise.PromiseWithResolvers}} */
      const p = Promise.withResolvers();
      mockMediaKeys.setServerCertificate.and.returnValue(p.promise);

      const init = initAndAttach();

      await shaka.test.Util.shortDelay();
      // We are now blocked on setServerCertificate:
      expect(mockMediaKeys.setServerCertificate).toHaveBeenCalledTimes(1);
      await drmEngine.destroy();

      p.reject(new Error(''));  // Fail setServerCertificate.
      await expectAsync(init).toBeRejected();
    });

    it('interrupts successful calls to setServerCertificate', async () => {
      const cert = new Uint8Array(1);
      config.advanced['drm.abc'] = createAdvancedConfig(cert);
      drmEngine.configure(config);

      // Hold setServerCertificate:
      /** @type {!Promise.PromiseWithResolvers}} */
      const p = Promise.withResolvers();
      mockMediaKeys.setServerCertificate.and.returnValue(p.promise);

      // This chain should still return "success" when DrmEngine is destroyed.
      const init = initAndAttach();

      await shaka.test.Util.shortDelay();
      // We are now blocked on setServerCertificate:
      expect(mockMediaKeys.setServerCertificate).toHaveBeenCalledTimes(1);
      await drmEngine.destroy();

      p.resolve();  // Success for setServerCertificate.
      await expectAsync(init).toBeRejected();

      // Due to the interruption, we never listened for 'encrypted' events.
      expect(mockVideo.on['encrypted']).toBe(undefined);
    });

    it('does not trigger errors if it fails generateRequest', async () => {
      /** @type {!Promise.PromiseWithResolvers}} */
      const p = Promise.withResolvers();
      session1.generateRequest.and.returnValue(p.promise);

      await initAndAttach();
      await sendEncryptedEvent();

      // We are now blocked on generateRequest:
      expect(session1.generateRequest).toHaveBeenCalledTimes(1);

      await drmEngine.destroy();

      p.reject(new Error('Fail'));  // Fail generateRequest.
      await Util.shortDelay();  // Wait for any delayed errors.
      // onError is a failure by default.
    });

    it('interrupts successful license requests', async () => {
      /** @type {!Promise.PromiseWithResolvers}} */
      const p = Promise.withResolvers();
      const operation = shaka.util.AbortableOperation.notAbortable(p.promise);
      fakeNetEngine.request.and.returnValue(operation);

      await initAndAttach();
      await sendEncryptedEvent();

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      session1.update.and.returnValue(Promise.resolve());

      // We are now blocked on the license request:
      expect(fakeNetEngine.request).toHaveBeenCalledTimes(1);
      expect(fakeNetEngine.request).toHaveBeenCalledWith(
          shaka.net.NetworkingEngine.RequestType.LICENSE,
          jasmine.anything(), jasmine.anything());

      await drmEngine.destroy();

      // Unblock the license request.
      p.resolve({data: new Uint8Array(0)});
      await Util.shortDelay();  // Ensure request is handled.

      // Due to the interruption, we never updated the session.
      expect(session1.update).not.toHaveBeenCalled();
    });

    it('interrupts failed license requests', async () => {
      /** @type {!Promise.PromiseWithResolvers}} */
      const p = Promise.withResolvers();
      const operation = shaka.util.AbortableOperation.notAbortable(p.promise);
      fakeNetEngine.request.and.returnValue(operation);

      await initAndAttach();
      await sendEncryptedEvent();

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      session1.update.and.returnValue(Promise.resolve());

      // We are now blocked on the license request:
      expect(fakeNetEngine.request).toHaveBeenCalledTimes(1);
      expect(fakeNetEngine.request).toHaveBeenCalledWith(
          shaka.net.NetworkingEngine.RequestType.LICENSE,
          jasmine.anything(), jasmine.anything());

      await drmEngine.destroy();

      // Fail the license request.
      p.reject(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.HTTP_ERROR));
      await Util.shortDelay();
    });

    it('does not trigger errors if it fails update', async () => {
      /** @type {!Promise.PromiseWithResolvers}} */
      const p = Promise.withResolvers();
      session1.update.and.returnValue(p.promise);

      await initAndAttach();
      await sendEncryptedEvent();

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});

      await shaka.test.Util.shortDelay();

      // We are now blocked on update:
      expect(session1.update).toHaveBeenCalledTimes(1);
      await drmEngine.destroy();

      // Fail the update.
      p.reject(new Error('Fail'));
      await Util.shortDelay();
    });

    it('still completes if session is not callable', async () => {
      // Before, we would use |session.closed| as part of destroy().  However,
      // this doesn't work if the session is not callable (no license request
      // sent).  So |session.closed| should never resolve and |session.close()|
      // should be rejected and destroy() should still succeed.
      // https://github.com/shaka-project/shaka-player/issues/664
      await initAndAttach();
      session1.closed = new Promise(() => {});
      session2.closed = new Promise(() => {});

      // Since this won't be attached to anything until much later, we must
      // silence unhandled rejection errors.
      const rejected = Promise.reject(new Error(''));
      rejected.catch(() => {});

      session1.close.and.returnValue(rejected);
      session2.close.and.returnValue(rejected);

      await sendEncryptedEvent('webm');
      await sendEncryptedEvent('cenc', new Uint8Array(2));

      // Still resolve these since we are mocking close and closed.  This
      // ensures DrmEngine is in the correct state.
      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      session1.update.and.returnValue(Promise.resolve());
      session2.on['message']({target: session2, message: message});
      session2.update.and.returnValue(Promise.resolve());

      await shaka.test.Util.shortDelay();
      await drmEngine.destroy();
    });
  });  // describe('destroy')

  describe('getDrmInfo', () => {
    it('includes correct info', async () => {
      // Leave only one drmInfo
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.encrypted = true;
            stream.addDrmInfo('drm.abc');
          });
          variant.addAudio(2, (stream) => {
            stream.encrypted = true;
            stream.addDrmInfo('drm.abc');
          });
        });
      });
      setDecodingInfoSpy(['drm.abc']);

      // Key IDs in manifest
      tweakDrmInfos((drmInfos) => {
        drmInfos[0].keyIds = new Set(['deadbeefdeadbeefdeadbeefdeadbeef']);
      });

      config.advanced['drm.abc'] = {
        audioRobustness: ['good'],
        videoRobustness: ['really_really_ridiculously_good'],
        distinctiveIdentifierRequired: true,
        serverCertificate: null,
        serverCertificateUri: '',
        sessionType: '',
        individualizationServer: '',
        persistentStateRequired: true,
        headers: {},
      };
      drmEngine.configure(config);

      const variants = manifest.variants;
      await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);
      expect(drmEngine.initialized()).toBe(true);
      const drmInfo = drmEngine.getDrmInfo();
      expect(drmInfo).toEqual({
        keySystem: 'drm.abc',
        encryptionScheme: '',
        licenseServerUri: 'http://abc.drm/license',
        distinctiveIdentifierRequired: true,
        persistentStateRequired: true,
        audioRobustness: 'good',
        videoRobustness: 'really_really_ridiculously_good',
        serverCertificate: undefined,
        serverCertificateUri: '',
        sessionType: 'temporary',
        initData: [],
        keyIds: new Set(['deadbeefdeadbeefdeadbeefdeadbeef']),
        mediaTypes: undefined,
      });
    });
  });  // describe('getDrmInfo')

  describe('configure', () => {
    it('delays initial license requests if configured to', async () => {
      config.delayLicenseRequestUntilPlayed = true;
      drmEngine.configure(config);
      mockVideo.paused = true;

      await initAndAttach();
      await sendEncryptedEvent();

      const operation = shaka.util.AbortableOperation.completed({});
      fakeNetEngine.request.and.returnValue(operation);
      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});

      expect(fakeNetEngine.request).not.toHaveBeenCalled();

      mockVideo.on['play']();

      expect(fakeNetEngine.request).toHaveBeenCalledWith(
          shaka.net.NetworkingEngine.RequestType.LICENSE,
          jasmine.objectContaining({
            uris: ['http://abc.drm/license'],
            method: 'POST',
            body: message,
          }), jasmine.anything());
    });

    it('does not delay license renewal requests', async () => {
      config.delayLicenseRequestUntilPlayed = true;
      drmEngine.configure(config);
      mockVideo.paused = true;

      await initAndAttach();
      await sendEncryptedEvent();

      const operation = shaka.util.AbortableOperation.completed({});
      fakeNetEngine.request.and.returnValue(operation);
      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});

      expect(fakeNetEngine.request).not.toHaveBeenCalled();

      mockVideo.on['play']();

      expect(fakeNetEngine.request).toHaveBeenCalledWith(
          shaka.net.NetworkingEngine.RequestType.LICENSE,
          jasmine.objectContaining({
            uris: ['http://abc.drm/license'],
            method: 'POST',
            body: message,
          }), jasmine.anything());

      fakeNetEngine.request.calls.reset();

      mockVideo.paused = true;
      session1.on['message']({target: session1, message: message});

      expect(fakeNetEngine.request).toHaveBeenCalledWith(
          shaka.net.NetworkingEngine.RequestType.LICENSE,
          jasmine.objectContaining({
            uris: ['http://abc.drm/license'],
            method: 'POST',
            body: message,
          }), jasmine.anything());
      expect(fakeNetEngine.request).toHaveBeenCalledTimes(1);
    });
  }); // describe('configure')

  describe('removeSession', () => {
    /** @type {!Promise.PromiseWithResolvers}} */
    let updatePromise;

    beforeEach(async () => {
      session1.load.and.returnValue(Promise.resolve(true));

      // When remove() is called, it should resolve quickly and raise a
      // 'message' event of type 'license-release'.  The removeSessions method
      // should wait until update() is complete with the response.
      updatePromise = Promise.withResolvers();
      session1.remove.and.callFake(() => {
        // Raise the event synchronously, even though it doesn't normally.
        session1.on['message']({target: session1, message: new ArrayBuffer(0)});
        session1.update.and.returnValue(updatePromise.promise);
        return Promise.resolve();
      });

      const variants = manifest.variants;
      await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);
    });

    it('waits until update() is complete', async () => {
      const update = async () => {
        await shaka.test.Util.shortDelay();
        updatePromise.resolve();
      };

      await Promise.all([drmEngine.removeSession('abc'), update()]);
      expect(session1.update).toHaveBeenCalled();
    });

    it('is rejected when network request fails', async () => {
      const p = fakeNetEngine.delayNextRequest();
      const networkError = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.BAD_HTTP_STATUS);
      p.reject(networkError);
      onErrorSpy.and.stub();

      const expected = Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL, shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.LICENSE_REQUEST_FAILED, networkError,
          containing({sessionType: 'persistent-license'})));
      await expectAsync(drmEngine.removeSession('abc'))
          .toBeRejectedWith(expected);
      expect(session1.update).not.toHaveBeenCalled();
    });

    it('is rejected when update() is rejected', async () => {
      updatePromise.reject(new Error('Error'));
      onErrorSpy.and.stub();

      const expected = Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL, shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.LICENSE_RESPONSE_REJECTED, 'Error'));
      await expectAsync(drmEngine.removeSession('abc'))
          .toBeRejectedWith(expected);
    });

    it('is rejected when the session cannot be loaded', async () => {
      // A CDM can refuse to load a persistent session, as one does when it was
      // persisted under different robustness levels.  Reporting success would
      // let the caller drop its record of a session the CDM still holds.
      session1.load.and.returnValue(
          Promise.reject(new Error('Operation aborted')));
      onErrorSpy.and.stub();

      const expected = Util.jasmineError(new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL, shaka.util.Error.Category.DRM,
          shaka.util.Error.Code.FAILED_TO_CREATE_SESSION,
          'Failed to load session for removal: abc'));
      await expectAsync(drmEngine.removeSession('abc'))
          .toBeRejectedWith(expected);
      expect(session1.remove).not.toHaveBeenCalled();
    });

    // Regression test for #3534
    it('does not remove the same session again on destroy', async () => {
      updatePromise.resolve();
      expect(session1.remove).not.toHaveBeenCalled();
      await drmEngine.removeSession('abc');
      expect(session1.remove).toHaveBeenCalled();
      session1.remove.calls.reset();
      await drmEngine.destroy();
      // The session should only be removed ONCE. If it's double-removed, it
      // will make a (non-fatal) DOMException.
      expect(session1.remove).not.toHaveBeenCalled();
    });
  });

  describe('expiration', () => {
    beforeEach(async () => {
      session1.sessionId = 'abc';
      session1.expiration = NaN;

      await initAndAttach();
      await sendEncryptedEvent();

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      session1.update.and.returnValue(Promise.resolve());
    });

    it('calls the callback when the expiration changes', () => {
      onExpirationSpy.calls.reset();

      session1.expiration = 10000;
      checkExpiration();
      expect(onExpirationSpy).toHaveBeenCalledTimes(1);
      expect(onExpirationSpy).toHaveBeenCalledWith(session1.sessionId, 10000);
      onExpirationSpy.calls.reset();

      session1.expiration = 50;
      checkExpiration();
      expect(onExpirationSpy).toHaveBeenCalledTimes(1);
      expect(onExpirationSpy).toHaveBeenCalledWith(session1.sessionId, 50);
      onExpirationSpy.calls.reset();

      session1.expiration = NaN;
      checkExpiration();
      expect(onExpirationSpy).toHaveBeenCalledTimes(1);
      expect(onExpirationSpy)
          .toHaveBeenCalledWith(session1.sessionId, Infinity);
    });

    it('gets the current expiration times', () => {
      session1.expiration = NaN;
      expect(drmEngine.getExpiration()).toBe(Infinity);
      session1.expiration = 12345;
      expect(drmEngine.getExpiration()).toBe(12345);
    });

    /** @suppress {accessControls} */
    function checkExpiration() {
      drmEngine.expirationTimer_.tickNow();
    }
  });

  describe('license renewal', () => {
    beforeEach(async () => {
      session1.sessionId = 'abc';
      session1.expiration = NaN;
      session1.update.and.returnValue(Promise.resolve());

      session2.sessionId = 'def';
      session2.update.and.returnValue(Promise.resolve());

      setDecodingInfoSpy(['drm.abc']);
      await initAndAttach();
      await sendEncryptedEvent();

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      await Util.shortDelay();
    });

    it('triggers manual renewal and dispatches event', async () => {
      /** @suppress {accessControls} */
      const drmInfo = drmEngine.getDrmInfo();
      drmInfo.keySystem = 'com.apple.fps';
      drmEngine.renewLicense(session1.sessionId);

      await shaka.test.Util.shortDelay();

      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining({
            'type': 'licenserenewal',
            'oldSessionMetadata': jasmine.objectContaining({
              sessionId: session1.sessionId,
            }),
            'newSessionMetadata': jasmine.objectContaining({
              sessionId: session1.sessionId,
            }),
          }));
    });

    it('sends "renew" message for FairPlay', () => {
      /** @suppress {accessControls} */
      const drmInfo = drmEngine.getDrmInfo();
      drmInfo.keySystem = 'com.apple.fps';
      session1.update.calls.reset();

      drmEngine.renewLicense();

      expect(session1.update).toHaveBeenCalled();
      const args = session1.update.calls.mostRecent().args[0];
      const message = shaka.util.StringUtils.fromUTF8(args);
      expect(message).toBe('renew');
    });

    it('re-requests license for PlayReady', async () => {
      /** @suppress {accessControls} */
      const drmInfo = drmEngine.getDrmInfo();
      drmInfo.keySystem = 'com.microsoft.playready';

      // Set initData for renewal request
      /** @suppress {accessControls} */
      const metadata = drmEngine.activeSessions_.get(session1);
      metadata.initData = new Uint8Array([1, 2, 3]);
      metadata.initDataType = 'cenc';

      onEventSpy.calls.reset();
      fakeNetEngine.request.calls.reset();

      drmEngine.renewLicense();

      await Util.shortDelay();

      const message = new Uint8Array(0);
      session2.on['message']({target: session2, message: message});

      // Should make a network request for license renewal
      await Util.shortDelay();
      expect(fakeNetEngine.request).toHaveBeenCalled();

      const requestCall = fakeNetEngine.request.calls.mostRecent();
      const request = requestCall.args[1];
      expect(request.licenseRequestType).toBe('license-renewal');

      // Should dispatch the licenserenewal event
      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining({
            'type': 'licenserenewal',
            'oldSessionMetadata': jasmine.objectContaining({
              sessionId: session1.sessionId,
            }),
            'newSessionMetadata': jasmine.any(Object), // New session object
          }));
    });

    it('does not dispatch event for Widevine', () => {
      /** @suppress {accessControls} */
      const drmInfo = drmEngine.getDrmInfo();
      drmInfo.keySystem = 'com.widevine.alpha';
      session1.update.calls.reset();
      onEventSpy.calls.reset();

      drmEngine.renewLicense();

      expect(session1.update).not.toHaveBeenCalled();
      expect(onEventSpy).not.toHaveBeenCalled();
    });

    it('triggers auto renewal when interval passes', async () => {
      // Must use a supported key system for auto-renewal to trigger
      /** @suppress {accessControls} */
      const drmInfo = drmEngine.getDrmInfo();
      drmInfo.keySystem = 'com.apple.fps';

      config.renewalIntervalSec = 10;
      drmEngine.configure(config);

      const now = Date.now();
      const spy = spyOn(Date, 'now').and.returnValue(now + 15000);
      onEventSpy.calls.reset();

      /** @suppress {accessControls} */
      function forcePoll() {
        drmEngine.pollExpiration_();
      }
      forcePoll();

      await Util.shortDelay();

      expect(onEventSpy).toHaveBeenCalledWith(
          jasmine.objectContaining({'type': 'licenserenewal'}));

      spy.and.callThrough();
    });
  });

  describe('retryLicensing', () => {
    beforeEach(async () => {
      session1.sessionId = 'abc';
      session1.expiration = NaN;
      session1.update.and.returnValue(Promise.resolve());

      setDecodingInfoSpy(['drm.abc']);
      await initAndAttach();
      await sendEncryptedEvent();

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});
      await Util.shortDelay();
    });

    it('retries licensing by recreating session', async () => {
      const sessionMetadata = {
        sessionId: session1.sessionId,
        sessionType: 'temporary',
        initData: new Uint8Array(5),
        initDataType: 'webm',
      };

      const result = await drmEngine.retryLicensing(sessionMetadata);

      expect(result).toBe(true);
      expect(session1.close).toHaveBeenCalled();
    });

    it('returns false for non-existent session', async () => {
      const sessionMetadata = {
        sessionId: 'non-existent-session-id',
        sessionType: 'temporary',
        initData: new Uint8Array(5),
        initDataType: 'webm',
      };

      const result = await drmEngine.retryLicensing(sessionMetadata);

      expect(result).toBe(false);
    });

    it('handles retry delay', async () => {
      const sessionMetadata = {
        sessionId: session1.sessionId,
        sessionType: 'temporary',
        initData: new Uint8Array(5),
        initDataType: 'webm',
      };

      const startTime = Date.now();
      await drmEngine.retryLicensing(sessionMetadata, 0.1);
      const endTime = Date.now();

      // Should have waited at least 90ms (allowing some margin)
      expect(endTime - startTime).toBeGreaterThanOrEqual(90);
    });
  });

  describe('failureCallback', () => {
    beforeEach(() => {
      session1.sessionId = 'test-session';
      session1.update.and.returnValue(Promise.resolve());
      // Allow errors for these tests since we're testing error handling
      onErrorSpy.and.stub();
    });

    it('calls failureCallback on LICENSE_REQUEST_FAILED', async () => {
      const failureCallback = jasmine.createSpy('failureCallback');
      config.failureCallback = /** @type {?} */ (failureCallback);
      drmEngine.configure(config);

      await initAndAttach();
      await sendEncryptedEvent();

      const netError = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.BAD_HTTP_STATUS,
          'http://abc.drm/license', 404);
      const operation = shaka.util.AbortableOperation.failed(netError);
      fakeNetEngine.request.and.returnValue(operation);

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});

      await Util.shortDelay();

      expect(failureCallback).toHaveBeenCalledWith(
          jasmine.objectContaining({
            category: shaka.util.Error.Category.DRM,
            code: shaka.util.Error.Code.LICENSE_REQUEST_FAILED,
          }));
    });

    it('prevents error propagation when handled is set', async () => {
      const failureCallback = jasmine.createSpy('failureCallback')
          .and.callFake((error) => {
            error.handled = true;
          });
      config.failureCallback = /** @type {?} */ (failureCallback);
      drmEngine.configure(config);

      await initAndAttach();
      await sendEncryptedEvent();

      const netError = new shaka.util.Error(
          shaka.util.Error.Severity.CRITICAL,
          shaka.util.Error.Category.NETWORK,
          shaka.util.Error.Code.BAD_HTTP_STATUS,
          'http://abc.drm/license', 404);
      const operation = shaka.util.AbortableOperation.failed(netError);
      fakeNetEngine.request.and.returnValue(operation);

      const message = new Uint8Array(0);
      session1.on['message']({target: session1, message: message});

      await Util.shortDelay();

      expect(failureCallback).toHaveBeenCalled();
      // onError should not be called when error.handled is true
      expect(onErrorSpy).not.toHaveBeenCalled();

      // A later usable key must not surface the handled failure again.
      session1.keyStatuses = new Map([[makeKeyId(1), 'usable']]);
      session1.on['keystatuseschange']({target: session1});
      await expectAsync(drmEngine.waitForActiveRequests()).toBeResolved();
    });
  });

  describe('parseInbandPssh', () => {
    const WIDEVINE_PSSH =
        '00000028' +                          // atom size
        '70737368' +                          // atom type='pssh'
        '00000000' +                          // v0, flags=0
        'edef8ba979d64acea3c827dcd51d21ed' +  // system id (Widevine)
        '00000008' +                          // data size
        '0102030405060708';                   // data

    const PLAYREADY_PSSH =
        '00000028' +                          // atom size
        '70737368' +                          // atom type 'pssh'
        '00000000' +                          // v0, flags=0
        '9a04f07998404286ab92e65be0885f95' +  // system id (PlayReady)
        '00000008' +                          // data size
        '0102030405060708';                   // data

    const SEGMENT =
        '00000058' + // atom size = 28x + 28x + 8x
        '6d6f6f66' + // atom type 'moof'
        WIDEVINE_PSSH +
        PLAYREADY_PSSH;

    const binarySegment = shaka.util.Uint8ArrayUtils.fromHex(SEGMENT);

    it('calls newInitData when enabled', async () => {
      config.parseInbandPsshEnabled = true;
      await initAndAttach();

      /** @type {!jasmine.Spy} */
      const newInitDataSpy = jasmine.createSpy('newInitData');
      drmEngine.newInitData = shaka.test.Util.spyFunc(newInitDataSpy);

      await drmEngine.parseInbandPssh(
          shaka.util.ManifestParserUtils.ContentType.VIDEO, binarySegment);
      const expectedInitData = shaka.util.Uint8ArrayUtils.fromHex(
          WIDEVINE_PSSH + PLAYREADY_PSSH);
      expect(newInitDataSpy).toHaveBeenCalledWith('cenc', expectedInitData);
    });

    it('does not call newInitData when disabled', async () => {
      config.parseInbandPsshEnabled = false;
      await initAndAttach();

      /** @type {!jasmine.Spy} */
      const newInitDataSpy = jasmine.createSpy('newInitData');
      drmEngine.newInitData = shaka.test.Util.spyFunc(newInitDataSpy);
      await drmEngine.parseInbandPssh(
          shaka.util.ManifestParserUtils.ContentType.VIDEO, binarySegment);
      expect(newInitDataSpy).not.toHaveBeenCalled();
    });
  });

  describe('MediaKeySessionClosedReason', () => {
    it('recreates session after hardware-context-reset', async () => {
      await initAndAttach();

      const closedPromise = Promise.withResolvers();
      session1.closed = closedPromise.promise;

      mockMediaKeys.createSession.calls.reset();

      await sendEncryptedEvent('webm');
      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);

      closedPromise.resolve('hardware-context-reset');
      await shaka.test.Util.shortDelay();

      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(2);
    });

    it('handles internal-error correctly', async () => {
      let capturedError = null;
      onErrorSpy.and.callFake((error) => {
        capturedError = error;
      });
      logErrorSpy.and.stub();

      await initAndAttach();

      const closedPromise = Promise.withResolvers();
      session1.closed = closedPromise.promise;

      await sendEncryptedEvent('webm');

      closedPromise.resolve('internal-error');
      await shaka.test.Util.shortDelay();

      expect(onErrorSpy).toHaveBeenCalled();
      expect(capturedError).toBeTruthy();
      expect(capturedError.severity).toBe(shaka.util.Error.Severity.CRITICAL);
      expect(capturedError.category).toBe(shaka.util.Error.Category.DRM);
    });

    it('logs closed-by-application normally', async () => {
      await initAndAttach();

      const closedPromise = Promise.withResolvers();
      session1.closed = closedPromise.promise;

      mockMediaKeys.createSession.calls.reset();

      await sendEncryptedEvent('webm');
      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);

      closedPromise.resolve('closed-by-application');
      await shaka.test.Util.shortDelay();

      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
    });

    it('logs resource-evicted as warning', async () => {
      await initAndAttach();

      const closedPromise = Promise.withResolvers();
      session1.closed = closedPromise.promise;

      mockMediaKeys.createSession.calls.reset();

      await sendEncryptedEvent('webm');
      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);

      closedPromise.resolve('resource-evicted');
      await shaka.test.Util.shortDelay();

      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
    });
  });

  filterDescribe('session locator', isBigIntSupported, () => {
    it('creates a new session when defaultSessionLocator returns null',
        async () => {
          const locatorSpy = spyOn(
              shaka.drm.SessionLocator, 'defaultSessionLocator')
              .and.returnValue(null);
          config.useSessionLocator = true;
          drmEngine.configure(config);

          await initAndAttach();

          const initData1 = new Uint8Array([1, 2, 3]);
          await sendEncryptedEvent('cenc', initData1);

          expect(locatorSpy).toHaveBeenCalledTimes(1);
          expect(locatorSpy).toHaveBeenCalledWith('cenc', initData1, []);
          expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
          expect(session1.generateRequest)
              .toHaveBeenCalledWith('cenc', initData1);
          expect(session1.update).not.toHaveBeenCalled();
        });

    it('updates parent session when defaultSessionLocator returns one',
        async () => {
          const initData1 = new Uint8Array([1]);
          const initData2 = new Uint8Array([2]);

          const locatorSpy = spyOn(
              shaka.drm.SessionLocator, 'defaultSessionLocator')
              .and.callFake((initDataType, initData, sessions) => {
                if (shaka.util.BufferUtils.equal(initData, initData2)) {
                  return sessions[0] || null;
                }
                return null;
              });
          config.useSessionLocator = true;
          drmEngine.configure(config);

          await initAndAttach();

          await sendEncryptedEvent('cenc', initData1);
          expect(locatorSpy).toHaveBeenCalledWith('cenc', initData1, []);
          expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
          expect(session1.generateRequest)
              .toHaveBeenCalledWith('cenc', initData1);

          await sendEncryptedEvent('cenc', initData2);
          expect(locatorSpy)
              .toHaveBeenCalledWith('cenc', initData2, [session1]);
          expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
          expect(session1.update).toHaveBeenCalledWith(initData2);
          expect(onEventSpy).toHaveBeenCalledWith(
              jasmine.objectContaining({type: 'drmsessionupdate'}));
        });

    it('handles manifest init data followed by encrypted event', async () => {
      const initData1 = new Uint8Array([10]);
      const initData2 = new Uint8Array([20]);

      tweakDrmInfos((drmInfos) => {
        drmInfos[0].initData = [
          {initData: initData1, initDataType: 'cenc', keyId: null},
        ];
      });

      const locatorSpy = spyOn(
          shaka.drm.SessionLocator, 'defaultSessionLocator')
          .and.callFake((initDataType, initData, sessions) => {
            if (shaka.util.BufferUtils.equal(initData, initData2)) {
              return sessions[0] || null;
            }
            return null;
          });
      config.useSessionLocator = true;
      drmEngine.configure(config);

      await initAndAttach();

      expect(locatorSpy).toHaveBeenCalledWith('cenc', initData1, []);
      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
      expect(session1.generateRequest)
          .toHaveBeenCalledWith('cenc', initData1);

      await sendEncryptedEvent('cenc', initData2);
      expect(locatorSpy)
          .toHaveBeenCalledWith('cenc', initData2, [session1]);
      expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
      expect(session1.update).toHaveBeenCalledWith(initData2);
    });
  });

  it('ignores the session locator on platforms without BigInt', async () => {
    spyOn(shaka.drm.SessionLocator, 'isSupported').and.returnValue(false);
    const locatorSpy = spyOn(shaka.drm.SessionLocator, 'defaultSessionLocator');
    config.useSessionLocator = true;
    drmEngine.configure(config);

    await initAndAttach();

    const initData1 = new Uint8Array([1, 2, 3]);
    await sendEncryptedEvent('cenc', initData1);

    expect(locatorSpy).not.toHaveBeenCalled();
    expect(mockMediaKeys.createSession).toHaveBeenCalledTimes(1);
    expect(session1.generateRequest).toHaveBeenCalledWith('cenc', initData1);
  });

  async function initAndAttach() {
    const variants = manifest.variants;
    await drmEngine.initForPlayback(variants, manifest.offlineSessionIds);
    await drmEngine.attach(mockVideo);
  }

  function setDecodingInfoSpy(acceptableKeySystems) {
    decodingInfoSpy.and.callFake((config) => {
      const keySystem = config && config.keySystemConfiguration ?
          config.keySystemConfiguration.keySystem : null;
      let res;
      if (!config.keySystemConfiguration) {
        // Unencrypted content, return supported decodingInfo.
        res = {supported: true};
      } else if (!acceptableKeySystems.includes(keySystem)) {
        res = {supported: false};
      } else if (acceptableKeySystems.length <= 1) {
        // Use the mockMediaKeySystemAccess if there's only one key system.
        mockMediaKeySystemAccess.keySystem = keySystem;
        res = {
          supported: true,
          keySystemAccess: mockMediaKeySystemAccess,
        };
      } else {
        // Create new mediaKeySystemAccess objects for multiple key systems.
        const mediaKeySystemAccess = createMockMediaKeySystemAccess();
        mediaKeySystemAccess.keySystem = keySystem;
        res = {
          supported: true,
          keySystemAccess: mediaKeySystemAccess,
        };
      }
      return Promise.resolve(res);
    });
  }

  function createMockMediaKeySystemAccess() {
    const mksa = {
      keySystem: '',
      getConfiguration: jasmine.createSpy('getConfiguration'),
      createMediaKeys: jasmine.createSpy('createMediaKeys'),
    };
    mksa.getConfiguration.and.callFake(() => {
      return {
        audioCapabilities: [{contentType: 'audio/webm'}],
        videoCapabilities: [{contentType: 'video/mp4; codecs="fake"'}],
      };
    });
    mksa.createMediaKeys.and.callFake(() => {
      return Promise.resolve(mockMediaKeys);
    });
    return mksa;
  }

  function createMockMediaKeys() {
    return {
      createSession: jasmine.createSpy('createSession'),
      setServerCertificate: jasmine.createSpy('setServerCertificate'),
    };
  }

  function createMockSession() {
    const session = {
      expiration: NaN,
      closed: Promise.resolve(),
      keyStatuses: {
        forEach: jasmine.createSpy('forEach'),
      },
      generateRequest: jasmine.createSpy('generateRequest'),
      load: jasmine.createSpy('load'),
      update: jasmine.createSpy('update'),
      close: jasmine.createSpy('close'),
      remove: jasmine.createSpy('remove'),
      addEventListener: jasmine.createSpy('addEventListener'),
      removeEventListener: jasmine.createSpy('removeEventListener'),
      dispatchEvent: jasmine.createSpy('dispatchEvent'),
      on: {},  // event listeners
    };
    session.generateRequest.and.returnValue(Promise.resolve());
    session.close.and.returnValue(Promise.resolve());
    session.update.and.returnValue(Promise.resolve());
    session.addEventListener.and.callFake((name, callback) => {
      session.on[name] = callback;
    });
    return session;
  }

  /**
   * @param {Uint8Array} serverCert
   * @return {shaka.extern.AdvancedDrmConfiguration}
   */
  function createAdvancedConfig(serverCert) {
    return {
      audioRobustness: [],
      distinctiveIdentifierRequired: false,
      persistentStateRequired: false,
      serverCertificate: serverCert,
      serverCertificateUri: '',
      individualizationServer: '',
      sessionType: '',
      videoRobustness: [],
      headers: {},
    };
  }

  /**
   * @param {number} id
   * @return {!ArrayBuffer}
   */
  function makeKeyId(id) {
    return shaka.util.BufferUtils.toArrayBuffer(new Uint8Array([id]));
  }

  /**
   * @param {function(!Array<shaka.extern.DrmInfo>)} callback
   */
  function tweakDrmInfos(callback) {
    if (manifest.variants[0].video.encrypted) {
      callback(manifest.variants[0].video.drmInfos);
    }
    if (manifest.variants[0].audio.encrypted) {
      callback(manifest.variants[0].audio.drmInfos);
    }
  }

  /**
   *
   * @param {string} initDataType
   * @param {Uint8Array} initData
   * @param {string|null} keyId
   */
  async function sendEncryptedEvent(
      initDataType = 'cenc', initData = new Uint8Array(1), keyId = null) {
    // For some platforms, such as Xbox, where parseInbandPssh defaults to
    // true, this listener may never be set.
    if (mockVideo.on['encrypted']) {
      mockVideo.on['encrypted']({initDataType, initData, keyId});
    }

    await Util.shortDelay();
  }
});
