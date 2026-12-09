/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

describe('StreamUtils', () => {
  const Util = shaka.test.Util;
  const StreamUtils = shaka.util.StreamUtils;

  let manifest;
  /** @type {!jasmine.Spy} */
  let decodingInfoSpy;

  const originalDecodingInfo = navigator.mediaCapabilities.decodingInfo;

  beforeEach(() => {
    decodingInfoSpy = jasmine.createSpy('decodingInfo');
  });

  afterEach(() => {
    navigator.mediaCapabilities.decodingInfo = originalDecodingInfo;
  });

  describe('filterStreamsByLanguageAndRole', () => {
    it('chooses text streams in user\'s preferred language', () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addTextStream(1, (stream) => {
          stream.language = 'en';
        });
        manifest.addTextStream(2, (stream) => {
          stream.language = 'es';
        });
        manifest.addTextStream(3, (stream) => {
          stream.language = 'en';
        });
      });

      const chosen = StreamUtils.filterStreamsByLanguageAndRole(
          manifest.textStreams,
          'en',
          '',
          false);
      expect(chosen.length).toBe(2);
      expect(chosen[0]).toBe(manifest.textStreams[0]);
      expect(chosen[1]).toBe(manifest.textStreams[2]);
    });

    it('chooses text streams in user\'s preferred forced language', () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addTextStream(1, (stream) => {
          stream.language = 'en';
        });
        manifest.addTextStream(2, (stream) => {
          stream.language = 'es';
        });
        manifest.addTextStream(3, (stream) => {
          stream.language = 'en';
          stream.forced = true;
        });
      });

      const chosen = StreamUtils.filterStreamsByLanguageAndRole(
          manifest.textStreams,
          'en',
          '',
          true);
      expect(chosen.length).toBe(1);
      expect(chosen[0]).toBe(manifest.textStreams[2]);
    });

    it('no chooses text streams if there are not forced language', () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addTextStream(1, (stream) => {
          stream.language = 'en';
        });
        manifest.addTextStream(2, (stream) => {
          stream.language = 'es';
        });
      });

      const chosen = StreamUtils.filterStreamsByLanguageAndRole(
          manifest.textStreams,
          'es',
          '',
          true);
      expect(chosen.length).toBe(0);
    });

    it('chooses text streams in preferred language and role', () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addTextStream(1, (stream) => {
          stream.language = 'en';
          stream.roles = ['main', 'commentary'];
        });
        manifest.addTextStream(2, (stream) => {
          stream.language = 'es';
        });
        manifest.addTextStream(3, (stream) => {
          stream.language = 'en';
          stream.roles = ['caption'];
        });
      });

      const chosen = StreamUtils.filterStreamsByLanguageAndRole(
          manifest.textStreams,
          'en',
          'main',
          false);
      expect(chosen.length).toBe(1);
      expect(chosen[0]).toBe(manifest.textStreams[0]);
    });

    it('prefers no-role streams if there is no preferred role', () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addTextStream(0, (stream) => {
          stream.language = 'en';
          stream.roles = ['commentary'];
        });
        manifest.addTextStream(1, (stream) => {
          stream.language = 'en';
        });
        manifest.addTextStream(2, (stream) => {
          stream.language = 'en';
          stream.roles = ['secondary'];
        });
      });

      const chosen = StreamUtils.filterStreamsByLanguageAndRole(
          manifest.textStreams,
          'en',
          '',
          false);
      expect(chosen.length).toBe(1);
      expect(chosen[0].roles.length).toBe(0); // Pick a stream with no role.
    });

    // Regression test for https://github.com/shaka-project/shaka-player/issues/9993
    it('chooses nothing if the preferred role is not present', () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addTextStream(0, (stream) => {
          stream.language = 'en';
          stream.roles = ['commentary'];
        });
        manifest.addTextStream(1, (stream) => {
          stream.language = 'en';
        });
        manifest.addTextStream(2, (stream) => {
          stream.language = 'en';
          stream.roles = ['secondary'];
        });
      });

      const chosen = StreamUtils.filterStreamsByLanguageAndRole(
          manifest.textStreams,
          'en',
          'main', false); // A role that is not present.
      expect(chosen.length).toBe(0);
    });

    it('chooses only one role, even if none is preferred', () => {
      // Regression test for https://github.com/shaka-project/shaka-player/issues/949
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addTextStream(0, (stream) => {
          stream.language = 'en';
          stream.roles = ['commentary'];
        });
        manifest.addTextStream(1, (stream) => {
          stream.language = 'en';
          stream.roles = ['commentary'];
        });
        manifest.addTextStream(2, (stream) => {
          stream.language = 'en';
          stream.roles = ['secondary'];
        });
        manifest.addTextStream(3, (stream) => {
          stream.language = 'en';
          stream.roles = ['secondary'];
        });
        manifest.addTextStream(4, (stream) => {
          stream.language = 'en';
          stream.roles = ['main'];
        });
        manifest.addTextStream(5, (stream) => {
          stream.language = 'en';
          stream.roles = ['main'];
        });
      });

      const chosen = StreamUtils.filterStreamsByLanguageAndRole(
          manifest.textStreams,
          'en',
          '', false);
      // Which role is chosen is an implementation detail.
      // Each role is found on two text streams, so we should have two.
      expect(chosen.length).toBe(2);
      expect(chosen[0].roles[0]).toBe(chosen[1].roles[0]);
    });

    it('chooses a role from best language match, in spite of primary',
        () => {
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addTextStream(0, (stream) => {
              stream.language = 'en';
              stream.primary = true;
              stream.roles = ['commentary'];
            });
            manifest.addTextStream(1, (stream) => {
              stream.language = 'en';
              stream.primary = true;
              stream.roles = ['commentary'];
            });
            manifest.addTextStream(2, (stream) => {
              stream.language = 'zh';
              stream.roles = ['secondary'];
            });
            manifest.addTextStream(3, (stream) => {
              stream.language = 'zh';
              stream.roles = ['secondary'];
            });
            manifest.addTextStream(4, (stream) => {
              stream.language = 'en';
              stream.primary = true;
              stream.roles = ['main'];
            });
            manifest.addTextStream(5, (stream) => {
              stream.language = 'en';
              stream.primary = true;
              stream.roles = ['main'];
            });
          });

          const chosen = StreamUtils.filterStreamsByLanguageAndRole(
              manifest.textStreams,
              'zh',
              '',
              false);
          expect(chosen.length).toBe(2);
          expect(chosen[0].language).toBe('zh');
          expect(chosen[1].language).toBe('zh');
          expect(chosen[0].primary).toBe(false);
          expect(chosen[1].primary).toBe(false);
        });
  });

  describe('filterStreamsByTextPreferences', () => {
    beforeEach(() => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addTextStream(1, (stream) => {
          stream.language = 'en';
        });
        manifest.addTextStream(2, (stream) => {
          stream.language = 'es';
        });
      });
    });

    it('uses the first preference that matches', () => {
      const chosen = StreamUtils.filterStreamsByTextPreferences(
          manifest.textStreams, [
            {language: 'fi', role: '', format: '', forced: false},
            {language: 'es', role: '', format: '', forced: false},
          ]);
      expect(chosen.length).toBe(1);
      expect(chosen[0]).toBe(manifest.textStreams[1]);
    });

    it('supports preferences without role and forced', () => {
      const chosen = StreamUtils.filterStreamsByTextPreferences(
          manifest.textStreams, [
            /** @type {shaka.extern.TextPreference} */ ({language: 'en'}),
          ]);
      expect(chosen.length).toBe(1);
      expect(chosen[0]).toBe(manifest.textStreams[0]);
    });

    it('skips preferences without a language', () => {
      const chosen = StreamUtils.filterStreamsByTextPreferences(
          manifest.textStreams, [
            {language: '', role: 'caption', format: '', forced: false},
            {language: 'en', role: '', format: '', forced: false},
          ]);
      expect(chosen.length).toBe(1);
      expect(chosen[0]).toBe(manifest.textStreams[0]);
    });

    it('returns nothing when no preference matches', () => {
      const chosen = StreamUtils.filterStreamsByTextPreferences(
          manifest.textStreams, [
            {language: 'fi', role: '', format: '', forced: false},
          ]);
      expect(chosen.length).toBe(0);
    });

    // https://github.com/shaka-project/shaka-player/issues/11055
    describe('accessibility purpose', () => {
      const HARD_OF_HEARING =
          shaka.media.ManifestParser.AccessibilityPurpose.HARD_OF_HEARING;

      beforeEach(() => {
        // The hard of hearing stream comes first, so it is not chosen by
        // order.
        manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addTextStream(1, (stream) => {
            stream.language = 'it';
            stream.accessibilityPurpose = HARD_OF_HEARING;
          });
          manifest.addTextStream(2, (stream) => {
            stream.language = 'it';
          });
        });
      });

      it('chooses the preferred accessibility purpose', () => {
        const chosen = StreamUtils.filterStreamsByTextPreferences(
            manifest.textStreams, [{
              language: 'it',
              role: '',
              format: '',
              forced: false,
              accessibilityPurpose: HARD_OF_HEARING,
            }]);
        expect(chosen).toEqual([manifest.textStreams[0]]);
      });

      it('avoids an accessibility purpose when none is preferred', () => {
        const chosen = StreamUtils.filterStreamsByTextPreferences(
            manifest.textStreams, [{
              language: 'it',
              role: '',
              format: '',
              forced: false,
              accessibilityPurpose: '',
            }]);
        expect(chosen).toEqual([manifest.textStreams[1]]);
      });

      it('falls back to an accessibility purpose if nothing else', () => {
        manifest.textStreams.pop();
        const chosen = StreamUtils.filterStreamsByTextPreferences(
            manifest.textStreams, [{
              language: 'it',
              role: '',
              format: '',
              forced: false,
              accessibilityPurpose: '',
            }]);
        expect(chosen).toEqual([manifest.textStreams[0]]);
      });

      it('tries the next preference if the purpose does not match', () => {
        manifest.textStreams.shift();
        const chosen = StreamUtils.filterStreamsByTextPreferences(
            manifest.textStreams, [{
              language: 'it',
              role: '',
              format: '',
              forced: false,
              accessibilityPurpose: HARD_OF_HEARING,
            }, {
              language: 'it',
              role: '',
              format: '',
              forced: false,
              accessibilityPurpose: '',
            }]);
        expect(chosen).toEqual([manifest.textStreams[0]]);
      });
    });

    // Regression test for https://github.com/shaka-project/shaka-player/issues/9993
    it('returns nothing when the language matches but the role does not',
        () => {
          manifest = shaka.test.ManifestGenerator.generate((manifest) => {
            manifest.addTextStream(1, (stream) => {
              stream.language = 'sv';
              stream.roles = ['caption'];
            });
          });

          const chosen = StreamUtils.filterStreamsByTextPreferences(
              manifest.textStreams, [
                {language: 'sv', role: 'main', format: '', forced: false},
              ]);
          expect(chosen.length).toBe(0);
        });

    it('falls back to the next preference if a role does not match', () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addTextStream(1, (stream) => {
          stream.language = 'sv';
          stream.roles = ['caption'];
        });
      });

      const chosen = StreamUtils.filterStreamsByTextPreferences(
          manifest.textStreams, [
            {language: 'sv', role: 'main', format: '', forced: false},
            {language: 'sv', role: '', format: '', forced: false},
          ]);
      expect(chosen.length).toBe(1);
      expect(chosen[0]).toBe(manifest.textStreams[0]);
    });

    it('returns nothing without preferences', () => {
      const chosen = StreamUtils.filterStreamsByTextPreferences(
          manifest.textStreams, []);
      expect(chosen.length).toBe(0);
    });
  });

  describe('getDecodingInfosForVariants', () => {
    it('for multiplexed content', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.mime('video/mp2t', 'avc1.4d400d,mp4a.40.2');
          });
        });
      });

      await StreamUtils.getDecodingInfosForVariants(manifest.variants,
          /* usePersistentLicenses= */false, /* srcEquals= */ false,
          /* preferredKeySystems= */ []);
      expect(manifest.variants.length).toBeTruthy();
      expect(manifest.variants[0].decodingInfos.length).toBe(1);
      expect(manifest.variants[0].decodingInfos[0].supported).toBeTruthy();
    });

    it('for srcEquals content', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.mime('video/mp4', 'avc1.4d400d');
          });
        });
      });

      await StreamUtils.getDecodingInfosForVariants(manifest.variants,
          /* usePersistentLicenses= */false, /* srcEquals= */ true,
          /* preferredKeySystems= */ []);
      expect(manifest.variants.length).toBeTruthy();
      expect(manifest.variants[0].decodingInfos.length).toBe(1);
      expect(manifest.variants[0].decodingInfos[0].supported).toBeTruthy();
    });

    it('handles decodingInfo exception', async () => {
      navigator.mediaCapabilities.decodingInfo =
          shaka.test.Util.spyFunc(decodingInfoSpy);
      // If decodingInfo() fails, setDecodingInfo should finish without throwing
      // an exception, and the variant should have no decodingInfo result.
      decodingInfoSpy.and.throwError('MediaCapabilities.decodingInfo failed.');

      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.mime('video/mp4', 'avc1');
            stream.encrypted = true;
            stream.mime('video/mp4', 'avc1.4d400d');
          });
          variant.addAudio(2, (stream) => {
            stream.mime('audio/mp4', 'mp4a.40.2');
            stream.encrypted = true;
            stream.addDrmInfo('com.widevine.alpha');
          });
        });
      });

      await StreamUtils.getDecodingInfosForVariants(manifest.variants,
          /* usePersistentLicenses= */false, /* srcEquals= */ false,
          /* preferredKeySystems= */ []);
      expect(manifest.variants.length).toBe(1);
      expect(manifest.variants[0].decodingInfos.length).toBe(0);
    });

    it('includes transferFunction in config when hdr', async () => {
      const originalDecodingInfo = navigator.mediaCapabilities.decodingInfo;

      try {
        navigator.mediaCapabilities.decodingInfo =
            shaka.test.Util.spyFunc(decodingInfoSpy);

        manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.addVideo(0, (stream) => {
              stream.mime('video/mp4', 'avc1.640028');
              stream.hdr = 'SDR';
            });
          });
          manifest.addVariant(1, (variant) => {
            variant.addVideo(1, (stream) => {
              stream.mime('video/mp4', 'hvc1.2.4.L150.90');
              stream.hdr = 'PQ';
            });
          });
          manifest.addVariant(2, (variant) => {
            variant.addVideo(2, (stream) => {
              stream.mime('video/mp4', 'hvc1.2.4.L153.B0');
              stream.hdr = 'HLG';
            });
          });
        });

        await StreamUtils.getDecodingInfosForVariants(manifest.variants,
            /* usePersistentLicenses= */ false, /* srcEquals= */ false,
            /* preferredKeySystems= */ []);
        expect(decodingInfoSpy.calls.argsFor(0)[0].video.transferFunction)
            .toBeUndefined();
        expect(decodingInfoSpy.calls.argsFor(1)[0].video.transferFunction)
            .toBe('pq');
        expect(decodingInfoSpy.calls.argsFor(2)[0].video.transferFunction)
            .toBe('hlg');
      } finally {
        navigator.mediaCapabilities.decodingInfo = originalDecodingInfo;
      }
    });

    it('includes streams only with preferred key system', async () => {
      const originalDecodingInfo = navigator.mediaCapabilities.decodingInfo;

      try {
        navigator.mediaCapabilities.decodingInfo =
            shaka.test.Util.spyFunc(decodingInfoSpy);

        manifest = shaka.test.ManifestGenerator.generate((manifest) => {
          manifest.addVariant(0, (variant) => {
            variant.addVideo(1, (stream) => {
              stream.mime('video/mp4', 'avc1.4d400d');
              stream.encrypted = true;
              stream.addDrmInfo('com.widevine.alpha');
              stream.addDrmInfo('com.microsoft.playready');
            });
          });
        });

        await StreamUtils.getDecodingInfosForVariants(manifest.variants,
            /* usePersistentLicenses= */ false, /* srcEquals= */ false,
            /* preferredKeySystems= */ ['com.microsoft.playready']);

        expect(decodingInfoSpy).toHaveBeenCalledTimes(2);
        expect(decodingInfoSpy.calls.argsFor(0)[0].keySystemConfiguration
            .keySystem)
            .toBe('com.microsoft.playready');
      } finally {
        navigator.mediaCapabilities.decodingInfo = originalDecodingInfo;
      }
    });
  });

  describe('filterManifest', () => {
    let fakeDrmEngine;

    beforeAll(() => {
      fakeDrmEngine = new shaka.test.FakeDrmEngine();
    });

    it('filters text streams with the full MIME type', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addTextStream(1, (stream) => {
          stream.mimeType = 'text/vtt';
        });
        manifest.addTextStream(2, (stream) => {
          stream.mime('application/mp4', 'wvtt');
        });
        manifest.addTextStream(3, (stream) => {
          stream.mimeType = 'text/bogus';
        });
        manifest.addTextStream(4, (stream) => {
          stream.mime('application/mp4', 'bogus');
        });
      });

      await shaka.util.StreamUtils.filterManifest(fakeDrmEngine, manifest);

      // Covers a regression in which we would remove streams with codecs.
      // The last two streams should be removed because their full MIME types
      // are bogus.
      expect(manifest.textStreams.length).toBe(2);
      expect(manifest.textStreams[0].id).toBe(1);
      expect(manifest.textStreams[1].id).toBe(2);
    });

    it('filters image streams', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addImageStream(1, (stream) => {
          stream.mimeType = 'image/svg+xml';
        });
        manifest.addImageStream(2, (stream) => {
          stream.mimeType = 'image/png';
        });
        manifest.addImageStream(3, (stream) => {
          stream.mimeType = 'image/jpg';
        });
        manifest.addImageStream(4, (stream) => {
          stream.mimeType = 'image/jpeg';
        });
        manifest.addImageStream(5, (stream) => {
          stream.mimeType = 'image/bogus';
        });
        manifest.addImageStream(6, (stream) => {
          stream.mimeType = 'image/avif';
        });
        manifest.addImageStream(7, (stream) => {
          stream.mimeType = 'image/webp';
        });
      });

      await shaka.util.StreamUtils.filterManifest(fakeDrmEngine, manifest);

      // Covers a regression in which we would remove streams with codecs.
      // The first 4 streams should be there because they are always supported.
      // The 5th stream should be removed because the MIME type is bogus.
      // The 6th and 7th streams may be there, based on platform support.
      expect(manifest.imageStreams).toContain(
          jasmine.objectContaining({id: 1}));
      expect(manifest.imageStreams).toContain(
          jasmine.objectContaining({id: 2}));
      expect(manifest.imageStreams).toContain(
          jasmine.objectContaining({id: 3}));
      expect(manifest.imageStreams).toContain(
          jasmine.objectContaining({id: 4}));
      expect(manifest.imageStreams).not.toContain(
          jasmine.objectContaining({id: 5}));
    });

    it('does not filter manifest when codec switching is enabled', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.addAudio(10, (stream) => {
            stream.codecs = 'mp4a.69';
          });
          variant.addVideo(11, (stream) => {
            stream.codecs = 'avc1';
          });
        });
      });

      const originalFilterManifestByCurrentVariant =
          shaka.util.StreamUtils.filterManifestByCurrentVariant;

      try {
        const filterManifestByCurrentVariantSpy =
          jasmine.createSpy('filterManifestByCurrentVariant');
        shaka.util.StreamUtils.filterManifestByCurrentVariant =
          shaka.test.Util.spyFunc(filterManifestByCurrentVariantSpy);

        await shaka.util.StreamUtils.filterManifest(fakeDrmEngine, manifest);

        expect(filterManifestByCurrentVariantSpy).not.toHaveBeenCalled();
      } finally {
        shaka.util.StreamUtils.filterManifestByCurrentVariant =
          originalFilterManifestByCurrentVariant;
      }
    });

    it('filters transport streams', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.language = 'en';
          variant.addVideo(1, (stream) => {
            stream.mime('video/mp2t', 'avc1.42c00d');
          });
          variant.addAudio(2, (stream) => {
            stream.mime('video/mp2t', 'mp4a.40.2');
          });
        });
      });

      await shaka.util.StreamUtils.filterManifest(fakeDrmEngine, manifest);

      // Covers a regression in which we would remove streams with codecs.
      // The last two streams should be removed because their full MIME types
      // are bogus.
      expect(manifest.variants.length).toBe(1);
      expect(manifest.variants[0].video.id).toBe(1);
      expect(manifest.variants[0].audio.id).toBe(2);
    });

    // MediaCapabilities decodingInfo requires valid bandwidth, frameRate,
    // width, height as part of the input. Fill in default values if those info
    // are not available from the manifest.
    it('tolerates empty bandwidth, frameRate, width, height', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.language = 'en';
          variant.addVideo(1, (stream) => {
            stream.codecs = 'avc1.4d401f';
          });
          variant.addAudio(2, (stream) => {
            stream.codecs = 'mp4a.40.2';
          });
        });
      });

      await shaka.util.StreamUtils.filterManifest(fakeDrmEngine, manifest);
      expect(manifest.variants.length).toBe(1);
    });

    it('supports VP9 codec', async () => {
      if (!await Util.isTypeSupported('video/webm; codecs="vp9"')) {
        pending('Codec VP9 is not supported by the platform.');
      }
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.mime('video/webm', 'vp9');
          });
        });
      });

      await shaka.util.StreamUtils.filterManifest(fakeDrmEngine, manifest);

      expect(manifest.variants.length).toBe(1);
    });

    it('supports fLaC codec', async () => {
      if (!await Util.isTypeSupported('audio/mp4; codecs="flac"')) {
        pending('Codec fLaC is not supported by the platform.');
      }
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addAudio(1, (stream) => {
            stream.mime('audio/mp4', 'fLaC');
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addAudio(3, (stream) => {
            stream.mime('audio/mp4', 'flac');
          });
        });
      });

      await shaka.util.StreamUtils.filterManifest(fakeDrmEngine, manifest);

      expect(manifest.variants.length).toBe(2);
    });

    it('supports Opus codec', async () => {
      if (!await Util.isTypeSupported('audio/mp4; codecs="opus"')) {
        pending('Codec Opus is not supported by the platform.');
      }
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addAudio(1, (stream) => {
            stream.mime('audio/mp4', 'Opus');
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addAudio(3, (stream) => {
            stream.mime('audio/mp4', 'opus');
          });
        });
      });

      await shaka.util.StreamUtils.filterManifest(fakeDrmEngine, manifest);

      expect(manifest.variants.length).toBe(2);
    });

    it('supports legacy AVC1 codec', async () => {
      if (!await Util.isTypeSupported('video/mp4; codecs="avc1.42001e"')) {
        pending('Codec avc1.42001e is not supported by the platform.');
      }
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.mime('video/mp4', 'avc1.66.30');
          });
        });
      });

      await shaka.util.StreamUtils.filterManifest(fakeDrmEngine, manifest);

      expect(manifest.variants.length).toBe(1);
    });
  });

  describe('chooseCodecsAndFilterManifest', () => {
    const addVariant720Avc1 = (manifest) => {
      manifest.addVariant(0, (variant) => {
        variant.bandwidth = 5058558;
        variant.addAudio(1, (stream) => {
          stream.bandwidth = 129998;
          stream.mime('audio/mp4', 'mp4a.40.2');
        });
        variant.addVideo(2, (stream) => {
          stream.bandwidth = 4928560;
          stream.size(1280, 720);
          stream.mime('video/mp4', 'avc1.640028');
        });
      });
    };

    const addVariant720Vp9 = (manifest) => {
      manifest.addVariant(3, (variant) => {
        variant.bandwidth = 4911000;
        variant.addAudio(4, (stream) => {
          stream.bandwidth = 129998;
          stream.mime('audio/webm', 'vorbis');
        });
        variant.addVideo(5, (stream) => {
          stream.bandwidth = 4781002;
          stream.size(1280, 720);
          stream.mime('video/webm', 'vp9');
        });
      });
    };

    const addVariant1080Vp9 = (manifest) => {
      manifest.addVariant(6, (variant) => {
        variant.bandwidth = 10850316;
        variant.addAudio(1, (stream) => {
          stream.bandwidth = 129998;
          stream.mime('audio/mp4', 'mp4a.40.2');
        });
        variant.addVideo(8, (stream) => {
          stream.bandwidth = 10784324;
          stream.size(1920, 1080);
          stream.mime('video/webm', 'vp9');
        });
      });
    };

    const addVariant1080HEVC = (manifest) => {
      manifest.addVariant(9, (variant) => {
        variant.bandwidth = 4811000;
        variant.addAudio(1, (stream) => {
          stream.bandwidth = 129998;
          stream.mime('audio/mp4', 'mp4a.40.2');
        });
        variant.addVideo(10, (stream) => {
          stream.bandwidth = 4681002;
          stream.size(1920, 1080);
          stream.mime('video/mp4', 'hvc1.1.6.L93.90');
        });
      });
    };

    const addTextStreamVTT = (manifest) => {
      manifest.addTextStream(0, (stream) => {
        stream.mimeType = 'text/vtt';
      });
    };

    const addTextStreamTTML = (manifest) => {
      manifest.addTextStream(1, (stream) => {
        stream.mimeType = 'application/ttml+xml';
      });
    };

    it('should filter variants by the best available bandwidth' +
        ' for video resolution', () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.bandwidth = 4058558;
          variant.addVideo(1, (stream) => {
            stream.bandwidth = 300000;
            stream.size(10, 10);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.bandwidth = 4781002;
          variant.addVideo(3, (stream) => {
            stream.bandwidth = 400000;
            stream.size(10, 10);
          });
        });
        manifest.addVariant(4, (variant) => {
          variant.addVideo(5, (stream) => {
            stream.bandwidth = 500000;
            stream.size(20, 20);
          });
        });
      });

      shaka.util.StreamUtils.chooseCodecsAndFilterManifest(manifest,
          /* preferredVideoCodecs= */[],
          /* preferredAudioCodecs= */[],
          /* preferredDecodingAttributes= */[],
          /* preferredTextFormats= */ []);

      expect(manifest.variants.length).toBe(3);
      expect(manifest.variants.every((v) => [300000, 400000, 500000].includes(
          v.video.bandwidth))).toBeTruthy();
    });

    it('should keep variants where the lower resolution bandwidth' +
      ' is greater than the higher resolution bandwidth', () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.bandwidth = 4000000;
            stream.size(1920, 1080);
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.bandwidth = 5000000;
            stream.size(1280, 720);
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.bandwidth = 3000000;
            stream.size(640, 360);
          });
        });
      });

      shaka.util.StreamUtils.chooseCodecsAndFilterManifest(manifest,
          /* preferredVideoCodecs= */[],
          /* preferredAudioCodecs= */[],
          /* preferredDecodingAttributes= */[],
          /* preferredTextFormats= */ []);

      expect(manifest.variants.length).toBe(3);
    });

    it('should allow multiple codecs for codec switching', async () => {
      if (!await Util.isTypeSupported('video/webm; codecs="vp9"')) {
        pending('Codec VP9 is not supported by the platform.');
      }
      if (!await Util.isTypeSupported('audio/webm; codecs="vorbis"')) {
        pending('Codec vorbis is not supported by the platform.');
      }
      if (!await Util.isTypeSupported('video/mp4; codecs="hvc1.1.6.L93.90"')) {
        pending('Codec HEVC is not supported by the platform.');
      }
      // This test is flaky in some Tizen devices, due to codec restrictions.
      if (deviceDetected.getDeviceName() === 'Tizen') {
        pending('Skip flaky test in Tizen');
      }
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        addVariant720Avc1(manifest);
        addVariant720Vp9(manifest);
        addVariant1080Vp9(manifest);
        addVariant1080HEVC(manifest);
      });

      manifest.variants[0].video.bandwidth = 1;

      shaka.util.StreamUtils.chooseCodecsAndFilterManifest(manifest,
          /* preferredVideoCodecs= */[],
          /* preferredAudioCodecs= */[],
          /* preferredDecodingAttributes= */[],
          /* preferredTextFormats= */ []);

      expect(manifest.variants.length).toBe(2);
      expect(manifest.variants[0].video.codecs)
          .not.toBe(manifest.variants[1].video.codecs);
    });

    it('chooses preferred audio and video codecs', async () => {
      if (!await Util.isTypeSupported('video/webm; codecs="vp9"')) {
        pending('Codec VP9 is not supported by the platform.');
      }
      if (!await Util.isTypeSupported('audio/webm; codecs="vorbis"')) {
        pending('Codec vorbis is not supported by the platform.');
      }
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        addVariant720Avc1(manifest);
        addVariant720Vp9(manifest);
        addVariant1080Vp9(manifest);
      });
      const variants =
          shaka.util.StreamUtils.choosePreferredCodecs(manifest.variants,
              /* preferredVideoCodecs= */['vp9'],
              /* preferredAudioCodecs= */['mp4a']);

      expect(variants.length).toBe(1);
      expect(variants[0].video.codecs).toBe('vp9');
      expect(variants[0].audio.codecs).toBe('mp4a.40.2');
    });

    it('chooses preferred video codecs', async () => {
      if (!await Util.isTypeSupported('video/webm; codecs="vp9"')) {
        pending('Codec VP9 is not supported by the platform.');
      }
      if (!await Util.isTypeSupported('audio/webm; codecs="vorbis"')) {
        pending('Codec vorbis is not supported by the platform.');
      }
      // If no preferred audio codecs is specified or can be found, choose the
      // variants with preferred video codecs.
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        addVariant720Avc1(manifest);
        addVariant720Vp9(manifest);
        addVariant1080Vp9(manifest);
      });
      const variants =
          shaka.util.StreamUtils.choosePreferredCodecs(manifest.variants,
              /* preferredVideoCodecs= */['vp9'],
              /* preferredAudioCodecs= */[]);

      expect(variants.length).toBe(2);
      expect(variants[0].video.codecs).toBe('vp9');
      expect(variants[0].audio.codecs).toBe('vorbis');
      expect(variants[1].video.codecs).toBe('vp9');
      expect(variants[1].audio.codecs).toBe('mp4a.40.2');
    });

    it('chooses preferred audio codecs', async () => {
      if (!await Util.isTypeSupported('video/webm; codecs="vp9"')) {
        pending('Codec VP9 is not supported by the platform.');
      }
      if (!await Util.isTypeSupported('audio/webm; codecs="vorbis"')) {
        pending('Codec vorbis is not supported by the platform.');
      }
      // If no preferred video codecs is specified or can be found, choose the
      // variants with preferred audio codecs.
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        addVariant720Avc1(manifest);
        addVariant720Vp9(manifest);
        addVariant1080Vp9(manifest);
      });
      const variants =
          shaka.util.StreamUtils.choosePreferredCodecs(manifest.variants,
              /* preferredVideoCodecs= */['foo'],
              /* preferredAudioCodecs= */['mp4a.40.2']);

      expect(variants.length).toBe(2);
      expect(variants[0].video.codecs).toBe('avc1.640028');
      expect(variants[0].audio.codecs).toBe('mp4a.40.2');
      expect(variants[1].video.codecs).toBe('vp9');
      expect(variants[1].audio.codecs).toBe('mp4a.40.2');
    });

    it('choose better codec at same bitrate and same resolution', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.bandwidth = 4000000;
            stream.size(1920, 1080);
            stream.mime('video/mp4', 'vp9');
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.bandwidth = 4000000;
            stream.size(1920, 1080);
            stream.mime('video/mp4', 'avc1.42E01E');
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.bandwidth = 4000000;
            stream.size(1920, 1080);
            stream.mime('video/mp4', 'dvh1.05.03');
          });
        });
      });
      navigator.mediaCapabilities.decodingInfo =
          shaka.test.Util.spyFunc(decodingInfoSpy);
      decodingInfoSpy.and.callFake((config) => {
        return Promise.resolve({supported: true, smooth: true});
      });

      await StreamUtils.getDecodingInfosForVariants(manifest.variants,
          /* usePersistentLicenses= */false, /* srcEquals= */ false,
          /* preferredKeySystems= */ []);

      shaka.util.StreamUtils.chooseCodecsAndFilterManifest(manifest,
          /* preferredVideoCodecs= */[],
          /* preferredAudioCodecs= */[],
          /* preferredDecodingAttributes= */[],
          /* preferredTextFormats= */ []);
      expect(manifest.variants.length).toBe(1);
      expect(manifest.variants[0].video.codecs).toBe('dvh1.05.03');
    });

    it('allow different video roles', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.bandwidth = 4000000;
            stream.size(1920, 1080);
            stream.mime('video/mp4', 'av01.0.04M.10.0.111.09.16.09.0');
            stream.roles = ['main'];
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.bandwidth = 4000000;
            stream.size(1920, 1080);
            stream.mime('video/mp4', 'av01.0.04M.10.0.111.09.16.09.0');
            stream.roles = ['sign'];
          });
        });
      });
      navigator.mediaCapabilities.decodingInfo =
          shaka.test.Util.spyFunc(decodingInfoSpy);
      decodingInfoSpy.and.callFake((config) => {
        return Promise.resolve({supported: true, smooth: true});
      });

      await StreamUtils.getDecodingInfosForVariants(manifest.variants,
          /* usePersistentLicenses= */false, /* srcEquals= */ false,
          /* preferredKeySystems= */ []);

      shaka.util.StreamUtils.chooseCodecsAndFilterManifest(manifest,
          /* preferredVideoCodecs= */[],
          /* preferredAudioCodecs= */[],
          /* preferredDecodingAttributes= */[],
          /* preferredTextFormats= */ []);
      expect(manifest.variants.length).toBe(2);
      expect(manifest.variants[0].video.roles).toContain('main');
      expect(manifest.variants[1].video.roles).toContain('sign');
    });

    it('choose Dolby Vision at same bitrate and same resolution', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.bandwidth = 4000000;
            stream.size(1920, 1080);
            stream.mime('video/mp4', 'av01.0.04M.10.0.111.09.16.09.0');
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.bandwidth = 4000000;
            stream.size(1920, 1080);
            stream.mime('video/mp4', 'dav1.10.01');
          });
        });
      });
      navigator.mediaCapabilities.decodingInfo =
          shaka.test.Util.spyFunc(decodingInfoSpy);
      decodingInfoSpy.and.callFake((config) => {
        return Promise.resolve({supported: true, smooth: true});
      });

      await StreamUtils.getDecodingInfosForVariants(manifest.variants,
          /* usePersistentLicenses= */false, /* srcEquals= */ false,
          /* preferredKeySystems= */ []);

      shaka.util.StreamUtils.chooseCodecsAndFilterManifest(manifest,
          /* preferredVideoCodecs= */[],
          /* preferredAudioCodecs= */[],
          /* preferredDecodingAttributes= */[],
          /* preferredTextFormats= */ []);
      expect(manifest.variants.length).toBe(1);
      expect(manifest.variants[0].video.codecs).toBe('dav1.10.01');
    });

    it('prefer Dolby Vision p5 over Dolby Vision p8', async () => {
      // Dolby Vision profile 5 has a proprietary color space that produces a
      // better image than Dolby Vision profile 8 which must be backward
      // compatible with HEVC.
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(1, (variant) => {
          variant.addVideo(2, (stream) => {
            stream.bandwidth = 4000000;
            stream.size(1920, 1080);
            stream.mime('video/mp4', 'dvh1.08.06');
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.bandwidth = 4000000;
            stream.size(1920, 1080);
            stream.mime('video/mp4', 'dvh1.05.06');
          });
        });
      });
      navigator.mediaCapabilities.decodingInfo =
          shaka.test.Util.spyFunc(decodingInfoSpy);
      decodingInfoSpy.and.callFake((config) => {
        return Promise.resolve({supported: true, smooth: true});
      });

      await StreamUtils.getDecodingInfosForVariants(manifest.variants,
          /* usePersistentLicenses= */false, /* srcEquals= */ false,
          /* preferredKeySystems= */ []);

      shaka.util.StreamUtils.chooseCodecsAndFilterManifest(manifest,
          /* preferredVideoCodecs= */[],
          /* preferredAudioCodecs= */[],
          /* preferredDecodingAttributes= */[],
          /* preferredTextFormats= */ []);
      expect(manifest.variants.length).toBe(1);
      expect(manifest.variants[0].video.codecs).toBe('dvh1.05.06');
    });

    it('chooses variants by decoding attributes', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.bandwidth = 4058558;
          variant.addVideo(1, (stream) => {
            stream.mime('video', 'notsmooth');
          });
        });
        manifest.addVariant(1, (variant) => {
          variant.bandwidth = 4781002;
          variant.addVideo(2, (stream) => {
            stream.mime('video', 'smooth');
          });
        });
        manifest.addVariant(3, (variant) => {
          variant.addVideo(4, (stream) => {
            variant.bandwidth = 5058558;
            stream.mime('video', 'smooth-2');
          });
        });
      });
      navigator.mediaCapabilities.decodingInfo =
          shaka.test.Util.spyFunc(decodingInfoSpy);
      decodingInfoSpy.and.callFake((config) => {
        const res = config.video.contentType.includes('notsmooth') ?
           {supported: true, smooth: false} :
           {supported: true, smooth: true};
        return Promise.resolve(res);
      });

      await StreamUtils.getDecodingInfosForVariants(manifest.variants,
          /* usePersistentLicenses= */false, /* srcEquals= */ false,
          /* preferredKeySystems= */ []);

      shaka.util.StreamUtils.chooseCodecsAndFilterManifest(manifest,
          /* preferredVideoCodecs= */[],
          /* preferredAudioCodecs= */[],
          /* preferredDecodingAttributes= */
          [shaka.util.StreamUtils.DecodingAttributes.SMOOTH],
          /* preferredTextFormats= */ []);
      // 2 video codecs are smooth. Choose the one with the lowest bandwidth.
      expect(manifest.variants.length).toBe(1);
      expect(manifest.variants[0].id).toBe(1);
      expect(manifest.variants[0].video.id).toBe(2);
    });

    it('keeps audio-only variants when choosing a video codec', () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.mime('video/mp4', 'hvc1.1.6.L93.90');
          });
          variant.addAudio(2);
        });
        manifest.addVariant(3, (variant) => {
          variant.addVideo(4, (stream) => {
            stream.mime('video/mp4', 'avc1.4d401f');
          });
          variant.addAudio(2);
        });
        manifest.addVariant(5, (variant) => {
          variant.addAudio(6);
        });
      });

      shaka.util.StreamUtils.chooseCodecsAndFilterManifest(manifest,
          /* preferredVideoCodecs= */['avc1'],
          /* preferredAudioCodecs= */[],
          /* preferredDecodingAttributes= */[],
          /* preferredTextFormats= */ []);

      expect(manifest.variants.map((v) => v.id)).toEqual([3, 5]);
    });

    it('chooses decoding attributes with audio-only variants', async () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addAudio(1);
        });
        manifest.addVariant(2, (variant) => {
          variant.addAudio(3);
        });
      });
      navigator.mediaCapabilities.decodingInfo =
          shaka.test.Util.spyFunc(decodingInfoSpy);
      decodingInfoSpy.and.returnValue(
          Promise.resolve({supported: true, smooth: true}));

      await StreamUtils.getDecodingInfosForVariants(manifest.variants,
          /* usePersistentLicenses= */false, /* srcEquals= */ false,
          /* preferredKeySystems= */ []);

      shaka.util.StreamUtils.chooseCodecsAndFilterManifest(manifest,
          /* preferredVideoCodecs= */[],
          /* preferredAudioCodecs= */[],
          /* preferredDecodingAttributes= */
          [shaka.util.StreamUtils.DecodingAttributes.SMOOTH],
          /* preferredTextFormats= */ []);
      expect(manifest.variants.length).toBe(2);
    });

    it('chooses preferred text format', () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        addVariant720Avc1(manifest);
        addTextStreamVTT(manifest);
        addTextStreamTTML(manifest);
      });

      shaka.util.StreamUtils.chooseCodecsAndFilterManifest(manifest,
          /* preferredVideoCodecs= */[],
          /* preferredAudioCodecs= */[],
          /* preferredDecodingAttributes= */[],
          /* preferredTextFormats= */ ['text/vtt']);

      expect(manifest.variants.length).toBe(1);
      expect(manifest.textStreams.length).toBe(1);
      expect(manifest.textStreams[0].id).toBe(0);
      expect(manifest.textStreams[0].mimeType).toBe('text/vtt');
    });
  });

  describe('isPlayable', () => {
    /** @type {shaka.extern.Variant} */
    const variant = {
      id: 1,
      language: 'es',
      disabledUntilTime: 0,
      video: null,
      audio: null,
      primary: false,
      bandwidth: 2000,
      allowedByApplication: true,
      allowedByKeySystem: true,
      decodingInfos: [],
    };

    it('returns false if variant is disabled', () => {
      variant.allowedByApplication = true;
      variant.allowedByKeySystem = true;
      variant.disabledUntilTime = 1234;

      expect(shaka.util.StreamUtils.isPlayable(variant)).toBe(false);
    });
  });

  describe('overrideDolbyVisionCodecs', () => {
    it('overrides Dolby Vision codecs', () => {
      manifest = shaka.test.ManifestGenerator.generate((manifest) => {
        manifest.addVariant(0, (variant) => {
          variant.addVideo(1, (stream) => {
            stream.mime('video/mp4', 'dvav.05.03');
          });
        });
        manifest.addVariant(2, (variant) => {
          variant.addVideo(3, (stream) => {
            stream.mime('video/mp4', 'dva1.05.03');
          });
        });
        manifest.addVariant(4, (variant) => {
          variant.addVideo(5, (stream) => {
            stream.mime('video/mp4', 'dvhe.05.03');
          });
        });
        manifest.addVariant(6, (variant) => {
          variant.addVideo(7, (stream) => {
            stream.mime('video/mp4', 'dvh1.05.03');
          });
        });
      });

      shaka.util.StreamUtils.overrideDolbyVisionCodecs(manifest.variants);

      expect(manifest.variants[0].video.codecs).toBe('avc3.05.03');
      expect(manifest.variants[1].video.codecs).toBe('avc1.05.03');
      expect(manifest.variants[2].video.codecs).toBe('hev1.05.03');
      expect(manifest.variants[3].video.codecs).toBe('hvc1.05.03');
    });
  });

  describe('html5TextTrackToTrack', () => {
    it('should convert a TextTrack to a Shaka TextTrack', () => {
      /** @type {!TextTrack} */
      const textTrack = /** @type {!TextTrack} */ ({
        id: 'tt1',
        mode: 'showing',
        language: 'en',
        label: 'English Subtitles',
        kind: 'subtitles',
      });
      const result = StreamUtils.html5TextTrackToTrack(textTrack);
      expect(result).toEqual(jasmine.objectContaining({
        id: jasmine.any(Number),
        type: 'text',
        language: 'en',
        label: 'English Subtitles',
        kind: 'subtitles',
        mimeType: 'text/vtt',
        forced: false,
        originalTextId: 'tt1',
      }));
    });

    it('should handle kind "subtitles"', () => {
      /** @type {!TextTrack} */
      const textTrack = /** @type {!TextTrack} */ ({
        id: 'sub1',
        mode: 'showing',
        language: 'en',
        label: 'English Subtitles',
        kind: 'subtitles',
      });
      const result = StreamUtils.html5TextTrackToTrack(textTrack);
      expect(result).toEqual(jasmine.objectContaining({
        mimeType: 'text/vtt',
        roles: ['subtitles'],
        originalTextId: 'sub1',
      }));
    });

    it('should handle kind "captions"', () => {
      /** @type {!TextTrack} */
      const textTrack = /** @type {!TextTrack} */ ({
        id: 'cap1',
        mode: 'showing',
        language: 'en',
        label: 'English Captions',
        kind: 'captions',
      });
      const result = StreamUtils.html5TextTrackToTrack(textTrack);
      expect(result).toEqual(jasmine.objectContaining({
        mimeType: 'unknown',
        roles: ['captions'],
        originalTextId: 'cap1',
      }));
    });

    it('should normalize ISO 639-3 language code', () => {
      /** @type {!TextTrack} */
      const textTrack = /** @type {!TextTrack} */ ({
        id: 'tt6393',
        mode: 'showing',
        language: 'eng',
        label: 'English ENG',
        kind: 'subtitles',
      });
      const result = StreamUtils.html5TextTrackToTrack(textTrack);
      expect(result).toEqual(jasmine.objectContaining({
        language: 'en',
        originalLanguage: 'eng',
        originalTextId: 'tt6393',
      }));
    });
  });

  describe('html5TextTrackToChapterTrack', () => {
    it('should convert a TextTrack to a ChapterTrack', () => {
      /** @type {!TextTrack} */
      const textTrack = /** @type {!TextTrack} */ ({
        id: 'chap1',
        language: 'es',
      });
      const result = StreamUtils.html5TextTrackToChapterTrack(textTrack);
      expect(result).toEqual(jasmine.objectContaining({
        id: jasmine.any(Number),
        type: 'chapter',
        language: 'es',
        bandwidth: 0,
      }));
    });
  });

  describe('html5AudioTrackToTrack', () => {
    it('should convert an AudioTrack to a Shaka AudioTrack', () => {
      /** @type {!AudioTrack} */
      const audioTrack = /** @type {!AudioTrack} */ ({
        id: 'a1',
        enabled: true,
        language: 'fr',
        label: 'French Audio',
        kind: 'main',
        configuration: {
          codec: 'aac',
          sampleRate: 48000,
          numberOfChannels: 2,
        },
      });
      const result = StreamUtils.html5AudioTrackToTrack(audioTrack);
      expect(result).toEqual(jasmine.objectContaining({
        language: 'fr',
        label: 'French Audio',
        codecs: 'aac',
        channelsCount: 2,
        audioSamplingRate: 48000,
        primary: true,
        originalLanguage: 'fr',
      }));
    });

    it('should handle kind "description"', () => {
      /** @type {!AudioTrack} */
      const audioTrack = /** @type {!AudioTrack} */ ({
        id: 'a2',
        enabled: true,
        language: 'en',
        label: 'Descriptive Audio',
        kind: 'description',
        configuration: {
          codec: 'aac',
          sampleRate: 44100,
          numberOfChannels: 2,
        },
      });
      const result = StreamUtils.html5AudioTrackToTrack(audioTrack);
      expect(result).toEqual(jasmine.objectContaining({
        accessibilityPurpose:
            shaka.media.ManifestParser.AccessibilityPurpose.VISUALLY_IMPAIRED,
        roles: ['description'],
        originalLanguage: 'en',
        primary: false,
      }));
    });

    it('should handle missing configuration gracefully', () => {
      /** @type {!AudioTrack} */
      const audioTrack = /** @type {!AudioTrack} */ ({
        id: 'a3',
        enabled: true,
        language: 'de',
        label: 'German Audio',
        kind: 'main',
      });
      const result = StreamUtils.html5AudioTrackToTrack(audioTrack);
      expect(result).toEqual(jasmine.objectContaining({
        codecs: null,
        channelsCount: null,
        audioSamplingRate: null,
        originalLanguage: 'de',
        primary: true,
      }));
    });

    it('should normalize ISO 639-1 with locale', () => {
      /** @type {!AudioTrack} */
      const audioTrack = /** @type {!AudioTrack} */ ({
        id: 'a6391',
        enabled: true,
        language: 'en-us',
        label: 'English US',
        kind: 'main',
        configuration: {
          codec: 'aac',
          sampleRate: 48000,
          numberOfChannels: 2,
        },
      });
      const result = StreamUtils.html5AudioTrackToTrack(audioTrack);
      expect(result).toEqual(jasmine.objectContaining({
        language: 'en-US',
        originalLanguage: 'en-us',
        primary: true,
      }));
    });
  });

  describe('html5TrackToShakaTrack', () => {
    it('should convert audio and video tracks to a Shaka Track', () => {
      /** @type {!AudioTrack} */
      const audioTrack = /** @type {!AudioTrack} */ ({
        id: 'a4',
        enabled: true,
        language: 'en',
        label: 'English',
        kind: 'main',
        configuration: {
          codec: 'aac',
          bitrate: 128000,
          sampleRate: 44100,
          numberOfChannels: 2,
        },
      });
      /** @type {!VideoTrack} */
      const videoTrack = /** @type {!VideoTrack} */ ({
        id: 'v4',
        selected: true,
        configuration: {
          codec: 'avc1.42E01E',
          bitrate: 1000000,
          framerate: 30,
          width: 1920,
          height: 1080,
          colorSpace: {
            transfer: 'bt709',
          },
        },
      });
      const result = StreamUtils.html5TrackToShakaTrack(audioTrack, videoTrack);
      expect(result).toEqual(jasmine.objectContaining({
        originalAudioId: 'a4',
        originalVideoId: 'v4',
        audioCodec: 'aac',
        videoCodec: 'avc1.42E01E',
        bandwidth: 1128000,
        width: 1920,
        height: 1080,
        frameRate: 30,
        hdr: 'SDR',
        primary: true,
      }));
    });

    it('should convert only audio track to Shaka Track', () => {
      /** @type {!AudioTrack} */
      const audioTrack = /** @type {!AudioTrack} */ ({
        id: 'a5',
        enabled: true,
        language: 'es',
        label: 'Spanish Audio',
        kind: 'commentary',
        configuration: {
          codec: 'mp3',
          bitrate: 96000,
          sampleRate: 44100,
          numberOfChannels: 2,
        },
      });
      const result = StreamUtils.html5TrackToShakaTrack(audioTrack, null);
      expect(result).toEqual(jasmine.objectContaining({
        originalAudioId: 'a5',
        originalVideoId: null,
        audioCodec: 'mp3',
        videoCodec: null,
        bandwidth: 96000,
        primary: false,
      }));
    });

    it('should handle missing configuration in audio and video tracks', () => {
      /** @type {!AudioTrack} */
      const audioTrack = /** @type {!AudioTrack} */ ({
        id: 'a6',
        enabled: true,
        language: 'it',
        label: 'Italian Audio',
        kind: 'main',
      });
      /** @type {!VideoTrack} */
      const videoTrack = /** @type {!VideoTrack} */ ({
        id: 'v6',
        selected: true,
      });
      const result = StreamUtils.html5TrackToShakaTrack(audioTrack, videoTrack);
      expect(result).toEqual(jasmine.objectContaining({
        originalAudioId: 'a6',
        originalVideoId: 'v6',
        audioCodec: null,
        videoCodec: null,
        bandwidth: 0,
        primary: true,
      }));
    });
  });
});
