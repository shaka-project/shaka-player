/*! @license
 * Shaka Player
 * Copyright 2016 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

// Karma configuration
// Install required modules by running "npm install"

// lodash is an indirect dependency, depended on by Karma
const _ = require('lodash');
const fs = require('fs');
const glob = require('glob');
const Jimp = require('jimp');
const rimraf = require('rimraf');
const {ssim} = require('ssim.js');
const util = require('karma/common/util');
const which = require('which');
const yaml = require('js-yaml');

/**
 * Like Object.assign, but recursive and doesn't clobber objects and arrays.
 * If two arrays are merged, they are concatenated.
 * Ex:
 *   mergeConfigs({ foo: 'bar', args: [1, 2, 3] },
 *                { baz: 'blah', args: [4, 5, 6] })
 *       => { foo: 'bar', baz: 'blah', args: [1, 2, 3, 4, 5, 6] }
 *
 * @param {Object} first
 * @param {Object} second
 * @return {Object}
 */
function mergeConfigs(first, second) {
  return _.mergeWith(
      first,
      second,
      (firstValue, secondValue) => {
        // Merge arrays by concatenation.
        if (Array.isArray(firstValue)) {
          return firstValue.concat(secondValue);
        }
        // Use lodash's default merge behavior for everything else.
        return undefined;
      });
}

/**
 * @param {Object} config
 */
module.exports = (config) => {
  const SHAKA_LOG_MAP = {
    none: 0,
    error: 1,
    warning: 2,
    info: 3,
    debug: 4,
    v1: 5,
    v2: 6,
  };

  const KARMA_LOG_MAP = {
    disable: config.LOG_DISABLE,
    error: config.LOG_ERROR,
    warn: config.LOG_WARN,
    info: config.LOG_INFO,
    debug: config.LOG_DEBUG,
  };

  // Find the settings JSON object in the command arguments
  const args = process.argv;
  const settingsIndex = args.indexOf('--settings');
  const settings =
      settingsIndex >= 0 ? JSON.parse(args[settingsIndex + 1]) : {};

  if (settings.grid_config) {
    const gridBrowserMetadata =
        yaml.load(fs.readFileSync(settings.grid_config, 'utf8'));
    const customLaunchers = {};
    const [gridHostname, gridPort] = settings.grid_address.split(':');
    console.log(`Using Selenium grid at ${gridHostname}:${gridPort}`);

    // By default, run on all grid browsers instead of the platform-specific
    // default.  This does not disable local browsers, though.  Users can still
    // specify a mix of grid and local browsers explicitly.
    settings.default_browsers = [];

    for (const name in gridBrowserMetadata) {
      if (name == 'vars') {
        // Skip variable defs in the YAML file
        continue;
      }

      const metadata = gridBrowserMetadata[name];

      const launcher = {};
      customLaunchers[name] = launcher;

      // Disabled-by-default browsers are still defined, but not put in the
      // default list.  A user can ask for one explicitly.  This allows us to
      // disable a browser that is down for some reason in the lab, but still
      // ask for it manually if we want to test it before re-enabling it for
      // everyone.
      if (!metadata.disabled) {
        settings.default_browsers.push(name);
      }

      // Add standard WebDriver configs.
      mergeConfigs(launcher, {
        base: 'WebDriver',
        config: {hostname: gridHostname, port: gridPort},
        pseudoActivityInterval: 20000,
        browserName: metadata.browser,
        platform: metadata.os,
        version: metadata.version,
      });

      if (metadata.extra_configs) {
        for (const config of metadata.extra_configs) {
          mergeConfigs(launcher, config);
        }
      }
    }

    config.set({
      customLaunchers: customLaunchers,
    });
  }

  if (settings.browsers && settings.browsers.length == 1 &&
      settings.browsers[0] == 'help') {
    console.log('Available browsers:');
    console.log('===================');
    for (const name of allUsableBrowserLaunchers(config)) {
      console.log('  ' + name);
    }
    process.exit(1);
  }

  // Resolve the set of browsers we will use.
  const browserSet = new Set(settings.browsers && settings.browsers.length ?
      settings.browsers : settings.default_browsers);
  if (settings.exclude_browsers) {
    for (const excluded of settings.exclude_browsers) {
      browserSet.delete(excluded);
    }
  }

  let browsers = Array.from(browserSet).sort();
  if (settings.no_browsers) {
    console.warn(
        '--no-browsers: In this mode, you must connect browsers to Karma.');
    browsers = null;
  } else {
    console.warn('Running tests on: ' + browsers.join(', '));
  }

  config.set({
    // base path that will be used to resolve all patterns (eg. files, exclude)
    basePath: '.',

    // frameworks to use
    // available frameworks: https://npmjs.org/browse/keyword/karma-adapter
    frameworks: [
      'jasmine-ajax',
      'jasmine',
    ],

    middleware: [
      // An expressjs middleware, essentially a component that handles requests
      // in Karma's webserver.  This one is custom, and will let us take
      // screenshots of browsers connected through WebDriver.
      'webdriver-screenshot',

      // A "middleware" that lets us hook and augment the reporters with
      // additional information.
      'augment-reporters',
    ],

    plugins: [
      'karma-*',  // default plugins
      '@*/karma-*', // default scoped plugins

      {
        // An inline plugin which supplies the webdriver-screenshot middleware.
        'middleware:webdriver-screenshot': [
          'factory', WebDriverScreenshotMiddlewareFactory,
        ],

        // An inline plugin which augments the Reporter to add additional
        // information.
        'middleware:augment-reporters': [
          'factory', AugmentReportersFactory,
        ],
      },
    ],

    // list of files / patterns to load in the browser
    files: [
      // The Cast boot file must come first, to start the SDK and respond as
      // quickly as possible to the Cast platform.  Without this up front, we
      // tend to see the Chromecast time out and shut down the receiver that
      // hosts our tests.
      'test/test/cast-boot.js',

      // Polyfills before anything else, primarily for older TVs:
      //   Promise polyfill, required since we test uncompiled code on IE11
      'node_modules/es6-promise-polyfill/promise.js',
      //   Babel polyfill, required for async/await
      'node_modules/@babel/polyfill/dist/polyfill.js',

      // LCEVC decoder libraries (.wasm & .js).  These are loaded on demand by
      // the LCEVC tests, since the decoder takes enough memory at startup to
      // crash low-memory devices that can't run those tests anyway.
      {
        pattern: 'node_modules/lcevc_dec.js/dist/liblcevc_dpi.wasm',
        included: false,
      },
      {
        pattern: 'node_modules/lcevc_dec.js/dist/lcevc_dec.min.js',
        included: false,
      },

      // load closure base, the deps tree, and the uncompiled library
      'test/test/closure-boot.js',
      'node_modules/google-closure-library/closure/goog/base.js',
      'dist/deps.js',
      'shaka-player.uncompiled.js',

      // cajon module (an AMD variant of requirejs) next
      'node_modules/cajon/cajon.js',

      // The test setup files (test utilities, etc.) use the library when they
      // load, so test/test/boot.js loads them once the library is loaded.
      // See setupFiles below.

      // bootstrapping for the test suite last; this will load the actual tests
      'test/test/boot.js',

      // if --test-custom-asset *is not* present, we will add unit tests.
      // if --quick *is not* present, we will add integration tests.
      // if --external *is* present, we will add external asset tests.

      // source files - these are only watched and served.
      // anything not listed here can't be dynamically loaded by other scripts.
      {pattern: 'lib/**/*.js', included: false},
      {pattern: 'ui/**/*.js', included: false},
      {pattern: 'ui/**/*.less', included: false},
      {pattern: 'third_party/**/*.js', included: false},
      {pattern: 'test/**/*.js', included: false},
      {pattern: 'test/test/assets/*', included: false},
      {pattern: 'test/test/assets/mkv/*', included: false},
      {pattern: 'test/test/assets/audio-iamf/*', included: false},
      {pattern: 'test/test/assets/clear-encrypted/*', included: false},
      {pattern: 'test/test/assets/clear-encrypted-hls/*', included: false},
      {pattern: 'test/test/assets/dash-event-callback/*', included: false},
      // eslint-disable-next-line @stylistic/max-len
      {pattern: 'test/test/assets/dash-event-callback-urlparam/*', included: false},
      {pattern: 'test/test/assets/dash-multi-codec/*', included: false},
      {pattern: 'test/test/assets/dash-multi-codec-ec3/*', included: false},
      {pattern: 'test/test/assets/dash-multitype-variant/*', included: false},
      {pattern: 'test/test/assets/dash-svta-2053-2/*', included: false},
      {pattern: 'test/test/assets/3675/*', included: false},
      {pattern: 'test/test/assets/7401/*', included: false},
      {pattern: 'test/test/assets/10480/*', included: false},
      {pattern: 'test/test/assets/6339/*', included: false},
      {pattern: 'test/test/assets/dash-aes-128/*', included: false},
      {pattern: 'test/test/assets/dash-audio-ac3/*', included: false},
      {pattern: 'test/test/assets/dash-clearkey/*', included: false},
      {pattern: 'test/test/assets/dash-cmcd/*', included: false},
      {pattern: 'test/test/assets/dash-mpd-alternate/*', included: false},
      {pattern: 'test/test/assets/dash-vr/*', included: false},
      {pattern: 'test/test/assets/dv-p10-1-av1/*', included: false},
      {pattern: 'test/test/assets/dv-p10-4-av1/*', included: false},
      {pattern: 'test/test/assets/dv-p8-1-hevc/*', included: false},
      {pattern: 'test/test/assets/dv-p8-4-hevc/*', included: false},
      {pattern: 'test/test/assets/hls-aes-256/*', included: false},
      {pattern: 'test/test/assets/hls-audio-only-variant/*', included: false},
      {pattern: 'test/test/assets/hls-chapters/*', included: false},
      {pattern: 'test/test/assets/hls-gap/*', included: false},
      {pattern: 'test/test/assets/hls-iframe-only/*', included: false},
      {pattern: 'test/test/assets/hls-interstitial/*', included: false},
      {pattern: 'test/test/assets/hls-mp4-muxed-aac-h264/*', included: false},
      {pattern: 'test/test/assets/hls-multivideo/*', included: false},
      {pattern: 'test/test/assets/hls-muxed-mp4-ts/*', included: false},
      {pattern: 'test/test/assets/hls-raw-aac/*', included: false},
      {pattern: 'test/test/assets/hls-raw-ac3/*', included: false},
      {pattern: 'test/test/assets/hls-raw-ec3/*', included: false},
      {pattern: 'test/test/assets/hls-raw-mp3/*', included: false},
      {pattern: 'test/test/assets/hls-sample-aes/*', included: false},
      {pattern: 'test/test/assets/hls-svta-2053-2/*', included: false},
      // eslint-disable-next-line @stylistic/max-len
      {pattern: 'test/test/assets/hls-text-no-discontinuity/*', included: false},
      {pattern: 'test/test/assets/hls-text-offset/*', included: false},
      {pattern: 'test/test/assets/hls-ts-aac/*', included: false},
      // eslint-disable-next-line @stylistic/max-len
      {pattern: 'test/test/assets/hls-ts-audio-muxed-in-video/*', included: false},
      {pattern: 'test/test/assets/hls-ts-ac3/*', included: false},
      {pattern: 'test/test/assets/hls-ts-av1/*', included: false},
      {pattern: 'test/test/assets/hls-ts-b-frames/*', included: false},
      {pattern: 'test/test/assets/hls-ts-ec3/*', included: false},
      {pattern: 'test/test/assets/hls-ts-h264/*', included: false},
      // eslint-disable-next-line @stylistic/max-len
      {pattern: 'test/test/assets/hls-ts-h264-gop-spans-segments/*', included: false},
      {pattern: 'test/test/assets/hls-ts-h265/*', included: false},
      // eslint-disable-next-line @stylistic/max-len
      {pattern: 'test/test/assets/hls-ts-h265-gop-spans-segments/*', included: false},
      {pattern: 'test/test/assets/hls-ts-mp3/*', included: false},
      {pattern: 'test/test/assets/hls-ts-muxed-aac-h264/*', included: false},
      // eslint-disable-next-line @stylistic/max-len
      {pattern: 'test/test/assets/hls-ts-muxed-aac-h264-with-overflow-nalus/*', included: false},
      // eslint-disable-next-line @stylistic/max-len
      {pattern: 'test/test/assets/hls-ts-muxed-aac-h264-with-overflow-samples/*', included: false},
      {pattern: 'test/test/assets/hls-ts-muxed-aac-h265/*', included: false},
      // eslint-disable-next-line @stylistic/max-len
      {pattern: 'test/test/assets/hls-ts-muxed-and-separate-audio/*', included: false},
      {pattern: 'test/test/assets/hls-ts-muxed-ac3-h264/*', included: false},
      {pattern: 'test/test/assets/hls-ts-muxed-mp3-h264/*', included: false},
      {pattern: 'test/test/assets/hls-ts-muxed-ec3-h264/*', included: false},
      {pattern: 'test/test/assets/hls-ts-muxed-opus-h264/*', included: false},
      // eslint-disable-next-line @stylistic/max-len
      {pattern: 'test/test/assets/hls-ts-muxed-opus-h264-2880/*', included: false},
      {pattern: 'test/test/assets/hls-ts-raw-aac/*', included: false},
      {pattern: 'test/test/assets/hls-ts-rollover/*', included: false},
      {pattern: 'test/test/assets/lcevc-sei/*', included: false},
      {pattern: 'test/test/assets/lcevc-sei-ts/*', included: false},
      {pattern: 'test/test/assets/lcevc-dual-track/*', included: false},
      {pattern: 'test/test/assets/text-positioning/*', included: false},
      {pattern: 'dist/shaka-player.experimental.js', included: false},
      {pattern: 'dist/shaka-player.transmuxer-worker.js', included: false},
      // eslint-disable-next-line @stylistic/max-len
      {pattern: 'dist/shaka-player.transmuxer-worker.debug.js', included: false},
      {pattern: 'dist/locales.js', included: false},
      {pattern: 'demo/**/*.js', included: false},
      {pattern: 'demo/locales/en.json', included: false},
      {pattern: 'demo/locales/source.json', included: false},
      {pattern: 'node_modules/sprintf-js/src/sprintf.js', included: false},
      {pattern: 'node_modules/less/dist/less.js', included: false},
      {
        pattern: 'node_modules/fontfaceonload/dist/fontfaceonload.js',
        included: false,
      },
    ],

    // NOTE: Do not use proxies at all!  They cannot be used with the --hostname
    // option, which is necessary for some of our lab testing.
    proxies: {},

    // to avoid DISCONNECTED messages on Safari:
    browserDisconnectTimeout: 10 * 1000,  // 10s to reconnect
    browserDisconnectTolerance: 1,  // max of 1 disconnect is OK
    browserNoActivityTimeout: 5 * 60 * 1000,  // disconnect after 5m silence
    processKillTimeout: 5 * 1000,  // allow up to 5s for process to shut down
    captureTimeout: settings.capture_timeout,
    // https://support.saucelabs.com/customer/en/portal/articles/2440724

    client: {
      // Hide the list of connected clients in Karma, to make screenshots more
      // stable.
      clientDisplayNone: true,
      // Run directly in the top frame, instead of in an iframe.  This makes it
      // easier to work around cross-origin frame issues or frame permissions
      // issues when testing platforms like Chromecast, where there is already
      // an iframe involved in the test framework.
      useIframe: false,  // No iframe
      runInParent: true,  // No new window
      // Only capture the client's logs if the settings want logging.
      captureConsole: !!settings.logging && settings.logging != 'none',
      // |args| must be an array; pass a key-value map as the sole client
      // argument.
      args: [{
        // Run Player integration tests against external assets.
        // Skipped by default.
        external: !!settings.external,

        // Run Player integration tests against DRM license servers.
        // Skipped by default.
        drm: !!settings.drm,

        // Run quarantined tests which do not consistently pass.
        // Skipped by default.
        quarantined: !!settings.quarantined,

        // Run Player integration tests with uncompiled code for debugging.
        uncompiled: !!settings.uncompiled,

        // Limit which tests to run. If undefined, all tests should run.
        filter: settings.filter,

        // Set what level of logs for the player to print.
        logLevel: SHAKA_LOG_MAP[settings.logging],

        // Delay tests to aid in debugging async failures that pollute
        // subsequent tests.
        delayTests: settings.delay_tests,

        // Run playback tests on a custom manifest URI.
        testCustomAsset: settings.test_custom_asset,
        testCustomLicenseServer: settings.test_custom_license_server,

        // Overrides the default test timeout value.
        testTimeout: settings.test_timeout,

        // True if the test.py --grid_config option was used.
        runningInLab: !!settings.grid_config,

        // True if the test.py --running_in_vm option was used.
        runningInVM: !!settings.running_in_vm,
      }],
    },

    // Specify the hostname to be used when capturing browsers.
    hostname: settings.hostname,

    // Specify the port where the server runs.
    port: settings.port,

    // Set which browsers to run on. If this is null, then Karma will wait for
    // an incoming connection.
    browsers,

    // Enable / disable colors in the output (reporters and logs). Defaults
    // to true.
    colors: settings.colors,

    // Set Karma's level of logging.
    logLevel: KARMA_LOG_MAP[settings.log_level],

    // Should Karma execute tests whenever a file changes?
    autoWatch: settings.auto_watch,

    // Do a single run of the tests on captured browsers and then quit.
    // This is required when running tests without Karma's iframe.
    // (See useIframe above.)
    singleRun: true,

    // Set the time limit (ms) that should be used to identify slow tests.
    reportSlowerThan: settings.report_slower_than,

    // Force failure when running empty test-suites.
    failOnEmptyTestSuite: true,

    specReporter: {
      suppressSkipped: true,
      showBrowser: true,
    },
  });

  if (settings.babel) {
    config.set({
      preprocessors: {
        // Use babel to convert ES6 to ES5 so we can still run tests everywhere.
        // Use sourcemap to read inline source maps from babel into karma.
        'demo/**/*.js': ['babel', 'sourcemap'],
        'lib/**/*.js': ['babel', 'sourcemap'],
        'ui/**/*.js': ['babel', 'sourcemap'],
        'test/**/*.js': ['babel', 'sourcemap'],
        'third_party/**/*.js': ['babel', 'sourcemap'],
        // Since v4.6.0, the less browser bundle ships ES6+
        // (classes, arrow functions), which older platforms such as Tizen 3
        // cannot parse.  The AMD module would then never register and
        // test/test/util/ui_utils.js would fail with "less is not defined".
        'node_modules/less/dist/less.js': ['babel'],
      },

      babelPreprocessor: {
        // Cache results in .babel-cache
        cachePath: '.babel-cache',
        // Per-file override (the preprocessor calls this with the karma file
        // object).  We only want backtraces into our own code, and the inline
        // map for the less bundle would be ~1.4MB of extra payload to ship to
        // slow devices on every run.
        sourceMap: (file) =>
          file.originalPath.includes('/node_modules/') ? false : 'inline',
        options: {
          presets: ['@babel/preset-env'],
          // Add source maps so that backtraces refer to the original code.
          // Babel will output inline source maps, and the 'sourcemap'
          // preprocessor will read them and feed them to Karma.  Karma will
          // then use them to reformat stack traces in errors.
          sourceMap: 'inline',
          // Add instrumentation for code coverage.
          plugins: [
            ['istanbul', {
              // Don't instrument these parts of the codebase.
              exclude: [
                'demo/**/*.js',
                'lib/(debug|deprecate|polyfill)/*.js',
                'test/**/*.js',
                'third_party/**/*.js',
                'node_modules/**/*.js',
              ],
            }],
          ],
        },
      },
    });
  }

  const clientArgs = config.client.args[0];

  // These are loaded in order by boot.js, after the library and before the
  // tests.
  clientArgs.setupFiles = resolveGlobs([
    // the demo's config tab will register with shakaDemoMain, and will be
    // tested in test/demo/demo_unit.js
    'demo/config.js',

    // define the test namespace next (shaka.test)
    'test/test/namespace.js',

    // test utilities next, which fill in that namespace
    'test/test/util/*.js',

    // validate_cmcd_keys.js builds Sets at module-eval time from CMCD_KEYS.
    // CMCD_KEYS (cmcd_keys.js) is not required by the main library. Load it
    // explicitly here, before the cml-cmcd test utilities, so the Sets are
    // built correctly. Its transitive deps (CMCD_V1_KEYS, CMCD_REQUEST_KEYS,
    // CMCD_RESPONSE_KEYS, CMCD_EVENT_KEYS) are already loaded by
    // cmcd_manager.
    'third_party/cml-cmcd/cmcd_keys.js',

    // cml-cmcd test-only helpers (CmcdReportRecorder, validateCmcd, etc.)
    // These use goog.provide so must be loaded before the integration tests.
    'test/test/util/cml-cmcd/*.js',
  ]);

  if (settings.test_custom_asset || settings.external) {
    // The external asset tests read the demo asset list while their describe()
    // blocks run.  Load it as a setup file, so it is in place before any test
    // file loads.  Loading it with the test files would race against
    // test/demo/demo_unit.js, whose goog.require() loads the same files, and
    // whichever ran second would throw "Namespace already declared".
    clientArgs.setupFiles.push(...resolveGlobs([
      'demo/common/asset.js',
      'demo/common/assets.js',
    ]));
  }

  clientArgs.testFiles = [];

  if (settings.test_custom_asset) {
    // If testing custom assets, we don't serve other unit or integration tests.
    // External asset tests are the basis for custom asset testing, so this file
    // is automatically included.
    clientArgs.testFiles.push('test/player_external.js');
  } else {
    // In a normal test run, we serve unit tests.
    clientArgs.testFiles.push('test/**/*_unit.js');

    if (!settings.quick) {
      // If --quick is present, we don't serve integration tests.
      clientArgs.testFiles.push('test/**/*_integration.js');
    }
    if (settings.external) {
      // If --external is present, we serve external asset tests.
      clientArgs.testFiles.push('test/**/*_external.js');
    }
  }

  // These are the test files that will be dynamically loaded by boot.js.
  clientArgs.testFiles = resolveGlobs(clientArgs.testFiles);

  const reporters = [];

  if (settings.reporters) {
    // Explicit reporters, use these.
    reporters.push(...settings.reporters);
  } else if (settings.logging && settings.logging != 'none') {
    // With logging, default to 'spec', which makes logs easier to associate
    // with individual tests.
    reporters.push('spec');
  } else {
    // Without logging, default to 'progress'.
    reporters.push('progress');
  }

  if (settings.html_coverage_report) {
    // Wipe out any old coverage reports to avoid confusion.
    rimraf.sync('coverage', {});  // Like rm -rf

    config.set({
      coverageReporter: {
        includeAllSources: true,
        reporters: [
          {type: 'html', dir: 'coverage'},
          {type: 'cobertura', dir: 'coverage', file: 'coverage.xml'},
          {type: 'json-summary', dir: 'coverage', file: 'coverage.json'},
          {type: 'json', dir: 'coverage', file: 'coverage-details.json'},
        ],
      },
    });

    // The report requires the 'coverage' reporter to be added to the list.
    reporters.push('coverage');
  }

  config.set({reporters: reporters});

  if (reporters.includes('spec') && settings.spec_hide_passed) {
    config.set({specReporter: {suppressPassed: true}});
  }

  if (settings.random) {
    // If --seed was specified use that value, else generate a seed so that the
    // exact order can be reproduced if it catches an issue.
    const seed = settings.seed == null ? new Date().getTime() : settings.seed;

    // Run tests in a random order.
    clientArgs.random = true;
    clientArgs.seed = seed;

    console.log('Using a random test order (--random) with --seed=' + seed);
  }

  if (settings.tls_key && settings.tls_cert) {
    config.set({
      protocol: 'https',
      httpsServerOptions: {
        key: fs.readFileSync(settings.tls_key),
        cert: fs.readFileSync(settings.tls_cert),
      },
    });
  }
};

/**
 * Resolves a list of paths using globs into a list of explicit paths.
 * Paths are all relative to the source directory.
 *
 * @param {!Array<string>} list
 * @return {!Array<string>}
 */
function resolveGlobs(list) {
  const options = {
    cwd: __dirname,
  };

  const resolved = [];
  for (const path of list) {
    for (const resolvedPath of glob.sync(path, options)) {
      resolved.push(resolvedPath);
    }
  }
  return resolved;
}

/**
 * Determines which launchers and customLaunchers can be used and returns an
 * array of strings.
 *
 * @param {!Object} config
 * @return {!Array<string>}
 */
function allUsableBrowserLaunchers(config) {
  const browsers = [];

  // Load all launcher plugins.
  // The format of the items in this list is something like:
  // {
  //   'launcher:foo1': ['type', Function],
  //   'launcher:foo2': ['type', Function],
  // }
  // Where the launchers grouped together into one item were defined by a single
  // plugin, and the Functions in the inner array are the constructors for those
  // launchers.
  const plugins = require('karma/lib/plugin').resolve(['karma-*-launcher']);
  for (const map of plugins) {
    for (const name in map) {
      // Launchers should all start with 'launcher:', but occasionally we also
      // see 'test' come up for some reason.
      if (!name.startsWith('launcher:')) {
        continue;
      }

      const browserName = name.split(':')[1];
      const pluginConstructor = map[name][1];

      // Most launchers requiring configuration through customLaunchers have
      // no DEFAULT_CMD.  Some launchers have DEFAULT_CMD, but not for this
      // platform.  Finally, WebDriver has DEFAULT_CMD, but still requires
      // configuration, so we simply reject it by name.
      // eslint-disable-next-line no-restricted-syntax
      const DEFAULT_CMD = pluginConstructor.prototype.DEFAULT_CMD;
      if (!DEFAULT_CMD || !DEFAULT_CMD[process.platform]) {
        continue;
      }
      if (browserName == 'WebDriver') {
        continue;
      }

      // Now that we've filtered out the browsers that can't be launched without
      // custom config or that can't be launched on this platform, we filter out
      // the browsers you don't have installed.
      // eslint-disable-next-line no-restricted-syntax
      const ENV_CMD = pluginConstructor.prototype.ENV_CMD;
      const browserPath = process.env[ENV_CMD] || DEFAULT_CMD[process.platform];

      if (!fs.existsSync(browserPath) &&
          // cspell: disable-next-line
          !which.sync(browserPath, {nothrow: true})) {
        continue;
      }

      browsers.push(browserName);
    }
  }

  // Once we've found the names of all the standard launchers, add to that list
  // the names of any custom launcher configurations.
  if (config.customLaunchers) {
    browsers.push(...Object.keys(config.customLaunchers));
  }

  return browsers.sort();
}

/**
 * This is a factory for a "middleware" component that handles requests in
 * Karma's webserver.  This one will let us take screenshots of browsers
 * connected through WebDriver.  The factory uses Karma's dependency injection
 * system to get a reference to the launcher module, which we will use to get
 * access to the remote browsers.
 *
 * @param {karma.Launcher} launcher
 * @return {karma.Middleware}
 */
function WebDriverScreenshotMiddlewareFactory(launcher) {
  return screenshotMiddleware;

  /**
   * Extract URL params from the request.
   *
   * @param {express.Request} request
   * @return {!Object<string, string>}
   */
  function getParams(request) {
    // This can be null for manually-connected browsers.
    if (!request._parsedUrl.search) {
      return {};
    }
    return util.parseQueryParams(request._parsedUrl.search);
  }

  /**
   * Find the browser associated with the "id" parameter of the request.
   * This ID was assigned by Karma when the browser was launched, and passed to
   * the web server from the Jasmine tests.
   *
   * If the browser is not found, this function will return null.
   *
   * @param {?string} id
   * @return {karma.Launcher.Browser|null}
   */
  function getBrowser(id) {
    if (!id) {
      // No ID parameter?  No such browser.
      return null;
    }
    const browser = launcher._browsers.find((b) => b.id == id);
    if (!browser) {
      return null;
    }
    return browser;
  }

  /**
   * @param {?karma.Launcher.Browser} browser
   * @return {wd.remote|null} A WebDriver client, an object from the "wd"
   *   package, created by "wd.remote()".
   */
  function getWebDriverClient(browser) {
    if (!browser) {
      // If we didn't launch the browser, then there's definitely no WebDriver
      // client for it.
      return null;
    }

    // If this browser was launched by the WebDriver launcher, the launcher's
    // browser object has a WebDriver client in the "browser" field.  Yes, this
    // looks weird.
    const webDriverClient = browser.browser;

    // To make sure we have an actual WebDriver client and to screen out other
    // launchers who may also have a "browser" field in their browser object,
    // we check to make sure it has a screenshot method.
    if (webDriverClient && webDriverClient.takeScreenshot) {
      return webDriverClient;
    }
    return null;
  }

  /**
   * Sends a W3C WebDriver command on the session of a "wd" client.
   *
   * The "wd" client has no methods for many W3C commands, so these are sent
   * through its generic call.  Its callbacks only understand JSON wire
   * responses, which have a "status" field, so W3C responses are checked here
   * instead: an error has an "error" field in its value.
   *
   * @param {wd.remote} webDriverClient
   * @param {string} method
   * @param {string} relPath The path of the command, relative to the session.
   * @param {Object=} data
   * @return {!Promise<*>} The value of the response.
   */
  function w3cCall(webDriverClient, method, relPath, data) {
    return new Promise((resolve, reject) => {
      webDriverClient._jsonWireCall({
        method,
        relPath,
        data,
        cb: (error, responseText) => {
          if (error) {
            reject(error);
            return;
          }
          let response = null;
          try {
            response = JSON.parse(responseText);
          } catch (parseError) {
            reject(new Error('Unparseable response: ' + responseText));
            return;
          }
          const value = response ? response.value : null;
          if (value && value.error) {
            reject(new Error(value.error + ': ' + value.message));
          } else {
            resolve(value);
          }
        },
      });
    });
  }

  /**
   * Enlarges a browser window as much as the screen allows, trying the W3C
   * WebDriver commands first, then the older JSON wire protocol ones, which
   * the "wd" client uses.  Drivers vary in which they support.
   *
   * @param {wd.remote} webDriverClient
   * @param {number} width The available width of the screen.
   * @param {number} height The available height of the screen.
   * @return {!Promise<{resized: boolean, method: ?string,
   *                    errors: !Array<string>}>}
   */
  async function maximizeWindow(webDriverClient, width, height) {
    const w3c = (method, relPath, data) =>
      w3cCall(webDriverClient, method, relPath, data);

    // Setting an explicit size comes first, as its result is predictable.  A
    // maximize can report success without resizing anything, for example with
    // no window manager on Linux.
    const haveSize = width > 0 && height > 0;
    const attempts = [];
    if (haveSize) {
      attempts.push(['W3C set rect', () => w3c('POST', '/window/rect',
          {x: 0, y: 0, width, height})]);
      attempts.push(['JSON wire set size',
        () => callWebDriver(webDriverClient, 'setWindowSize', width, height)]);
    }
    attempts.push(['W3C maximize',
      () => w3c('POST', '/window/maximize', {})]);
    attempts.push(['JSON wire maximize',
      () => callWebDriver(webDriverClient, 'maximize', 'current')]);

    const errors = [];
    for (const [method, attempt] of attempts) {
      try {
        // eslint-disable-next-line no-await-in-loop
        await attempt();
        return {resized: true, method, errors};
      } catch (error) {
        errors.push(method + ': ' + (error.message || String(error)));
      }
    }
    return {resized: false, method: null, errors};
  }

  /**
   * Puts the page in fullscreen, and locks the screen to landscape.
   *
   * ChromeDriver doesn't support the WebDriver orientation command.  The web
   * APIs work, but the lock requires fullscreen, and fullscreen requires a user
   * gesture, which only DevTools can fake.
   *
   * @param {wd.remote} webDriverClient
   * @return {!Promise}
   */
  async function enterLandscape(webDriverClient) {
    const expression = `(async () => {
      await document.documentElement.requestFullscreen();
      await screen.orientation.lock('landscape');
    })()`;
    const response = await w3cCall(
        webDriverClient, 'POST', '/goog/cdp/execute', {
          cmd: 'Runtime.evaluate',
          params: {expression, awaitPromise: true, userGesture: true},
        });
    if (response && response.exceptionDetails) {
      const {exception, text} = response.exceptionDetails;
      throw new Error((exception && exception.description) || text);
    }
  }

  /**
   * Calls a WebDriver command that takes a callback, and returns a Promise.
   *
   * @param {wd.remote} webDriverClient
   * @param {string} command The name of a method of the client.
   * @param {...*} args The arguments of the command, before the callback.
   * @return {!Promise<*>} The result of the command.
   */
  function callWebDriver(webDriverClient, command, ...args) {
    return new Promise((resolve, reject) => {
      webDriverClient[command](...args, (error, result) => {
        if (error) {
          reject(error);
        } else {
          resolve(result);
        }
      });
    });
  }

  /**
   * @param {karma.Launcher.Browser.spec} spec
   * @param {wd.remote} webDriverClient A WebDriver client, an object from the
   *   "wd" package, created by "wd.remote()".
   * @return {!Promise<!Buffer>} A Buffer containing a PNG screenshot
   */
  function getScreenshot(spec, webDriverClient) {
    return new Promise((resolve, reject) => {
      webDriverClient.takeScreenshot((error, pngBase64) => {
        if (error) {
          reject(error);
        } else if (pngBase64.error) {
          // In some failure cases, pngBase64 is an object with "error",
          // "message", and "stacktrace" fields.  This happens, for example,
          // with a timeout from the screenshot command.  This is not an
          // expected situation, so log it.  The extra newlines keep this from
          // being overwritten on the terminal when running tests against many
          // browsers at once.
          console.log('\n\nUnexpected screenshot failure:\n' +
              `  Error: ${JSON.stringify(pngBase64)}\n` +
              `  WebDriver spec: ${JSON.stringify(spec)}\n\n\n`);
          reject(pngBase64);
        } else {
          // Convert the screenshot to a binary buffer.
          resolve(Buffer.from(pngBase64, 'base64'));
        }
      });
    });
  }

  /**
   * Take a screenshot, write it to disk, and diff it against the old one.
   * Write the diff to disk, as well.
   *
   * @param {karma.Launcher.Browser} browser
   * @param {!Object<string, string>} params
   * @return {!Promise<number>} A similarity score between 0 and 1.
   */
  async function diffScreenshot(browser, params) {
    const webDriverClient = getWebDriverClient(browser);
    if (!webDriverClient) {
      throw new Error('No screenshot support!');
    }

    /** @type {!Buffer} */
    const fullPageScreenshotData =
        await getScreenshot(browser.spec, webDriverClient);

    // Crop the screenshot to the dimensions specified in the test.
    // Jimp is picky about types, so convert these strings to numbers.
    const x = parseFloat(params.x);
    const y = parseFloat(params.y);
    const width = parseFloat(params.width);
    const height = parseFloat(params.height);
    const bodyWidth = parseFloat(params.bodyWidth);
    const bodyHeight = parseFloat(params.bodyHeight);

    /** @type {!Jimp.image} */
    const fullScreenshot = (await Jimp.read(fullPageScreenshotData));

    // Because WebDriver may screenshot at a different resolution than we
    // saw in JS, convert the crop region coordinates to the screenshot scale,
    // then crop, then resize.  This order produces the most accurate cropped
    // screenshot.

    // Scaling by height breaks everything on Android, which has screenshots
    // that are taller than expected based on the body size.  So use width only.
    const scale = fullScreenshot.bitmap.width / bodyWidth;

    /** @type {!Jimp.image} */
    const newScreenshot = fullScreenshot.clone()
        .crop(
            // Sub-pixel rendering in browsers makes this much trickier than you
            // might expect.  Offsets are not necessarily integers even before
            // we scale them, but the image has been quantized into pixels at
            // that scale.  Experimentation with different rounding methods has
            // led to the conclusion that rounding up is the only way to get
            // consistent results.
            Math.ceil(x * scale),
            Math.ceil(y * scale),
            Math.ceil(width * scale),
            Math.ceil(height * scale))
        .resize(width, height, Jimp.RESIZE_BICUBIC);

    // Get the WebDriver spec (including browser name, platform, etc)
    const spec = browser.spec;
    // Compute the folder for the screenshots for this platform.
    const baseFolder = `${__dirname}/test/test/assets/screenshots`;
    let folder = `${baseFolder}/${spec.browserName}`;
    if (spec.platform) {
      folder += `-${spec.platform}`;
    }

    const oldScreenshotPath = `${folder}/${params.name}.png`;
    const fullScreenshotPath = `${folder}/${params.name}.png-full`;
    const newScreenshotPath = `${folder}/${params.name}.png-new`;
    const diffScreenshotPath = `${folder}/${params.name}.png-diff`;

    // Write the full screenshot to disk.  This should be done early in case a
    // later stage fails and we need to analyze what happened.
    fs.mkdirSync(folder, {recursive: true});
    fs.writeFileSync(
        fullScreenshotPath, await fullScreenshot.getBufferAsync('image/png'));

    // Write the cropped screenshot to disk next.  This is used in review
    // changes and to update the "official" screenshot when needed.
    fs.writeFileSync(
        newScreenshotPath, await newScreenshot.getBufferAsync('image/png'));

    /** @type {!Jimp.image} */
    let oldScreenshot;
    if (!fs.existsSync(oldScreenshotPath)) {
      // If the "official" screenshot doesn't exist yet, create a blank image
      // in memory.
      oldScreenshot = new Jimp(width, height);
    } else {
      oldScreenshot = await Jimp.read(oldScreenshotPath);
    }

    // Compare the new screenshot to the old one and produce a diff image.
    // Initially, the image data will be raw pixels, 4 bytes per pixel.
    // The threshold parameter affects the sensitivity of individual pixel
    // comparisons.  This diff is only used for visual review, not for
    // automated similarity checks, so the threshold setting is not so critical
    // as it used to be.
    const threshold = 0.10;
    const diff = Jimp.diff(oldScreenshot, newScreenshot, threshold);

    // Write the diff to disk.  This is used to review when there are changes.
    const fullSizeDiff =
        diff.image.clone().resize(width, height, Jimp.RESIZE_BICUBIC);
    fs.writeFileSync(
        diffScreenshotPath, await fullSizeDiff.getBufferAsync('image/png'));

    // Compare with a structural similarity algorithm.  This produces a
    // similarity score that we will use to pass or fail the test.
    const ssimResult = ssim(oldScreenshot.bitmap, newScreenshot.bitmap);
    return ssimResult.mssim;  // A score between 0 and 1.
  }

  /**
   * Takes a screenshot of one element, with the W3C Take Element Screenshot
   * command.  This transfers and decodes less than a screenshot of the whole
   * viewport, and needs no cropping.
   *
   * @param {wd.remote} webDriverClient
   * @param {string} selector A CSS selector for the element.
   * @return {!Promise<!Jimp>}
   */
  async function takeElementScreenshot(webDriverClient, selector) {
    const found = await w3cCall(webDriverClient, 'POST', '/element',
        {using: 'css selector', value: selector});
    // W3C drivers return the element under this key.  JSON wire drivers use
    // "ELEMENT".
    const elementId = found &&
        (found['element-6066-11e4-a52e-4f735466cecf'] || found['ELEMENT']);
    if (!elementId) {
      throw new Error('Element not found: ' + JSON.stringify(found));
    }
    const pngBase64 = await w3cCall(
        webDriverClient, 'GET', `/element/${elementId}/screenshot`);
    if (typeof pngBase64 != 'string' || !pngBase64) {
      throw new Error('No element screenshot: ' + JSON.stringify(pngBase64));
    }
    return Jimp.read(Buffer.from(pngBase64, 'base64'));
  }

  /**
   * Takes a screenshot of an element, and finds the boxes and the text painted
   * in it.  Writes the screenshot to disk, for review.
   *
   * @param {karma.Launcher.Browser} browser
   * @param {wd.remote} webDriverClient
   * @param {!Object<string, string>} params
   * @return {!Promise<!Object>}
   */
  async function measureScreenshot(browser, webDriverClient, params) {
    // The rect of the element in CSS pixels, and the width of the viewport in
    // CSS pixels, used to crop a screenshot of the viewport if a screenshot of
    // the element can't be taken.
    const x = parseFloat(params.x);
    const y = parseFloat(params.y);
    const width = parseFloat(params.width);
    const height = parseFloat(params.height);
    const viewportWidth = parseFloat(params.viewportWidth);

    const errors = [];
    let method = null;
    let image = null;

    try {
      image = await takeElementScreenshot(webDriverClient, params.selector);
      method = 'element';
      // Trust it only if it has the shape of the element.  Some drivers
      // capture something else, such as the visible part of it.
      const expectedRatio = height / width;
      const actualRatio = image.bitmap.height / image.bitmap.width;
      if (Math.abs(actualRatio - expectedRatio) > 0.02 * expectedRatio) {
        errors.push(`element: ${image.bitmap.width}x${image.bitmap.height} ` +
            `does not have the shape of ${width}x${height}`);
        image = null;
        method = null;
      }
    } catch (error) {
      errors.push('element: ' + (error.message || JSON.stringify(error)));
    }

    if (!image) {
      // Crop a screenshot of the viewport.  Scale by width only: on Android,
      // screenshots are taller than the viewport.
      const full =
          await Jimp.read(await getScreenshot(browser.spec, webDriverClient));
      const viewportScale = full.bitmap.width / viewportWidth;
      const left = Math.round(x * viewportScale);
      const top = Math.round(y * viewportScale);
      image = full.crop(left, top,
          Math.min(Math.round(width * viewportScale), full.bitmap.width - left),
          Math.min(Math.round(height * viewportScale),
              full.bitmap.height - top));
      method = 'viewport';
    }

    // Write the screenshot to disk early, in case a later stage fails.  These
    // are not reference images: they are only for reviewing what the test
    // measured.
    const spec = browser.spec;
    const baseFolder = `${__dirname}/test/test/assets/screenshots`;
    let folder = `${baseFolder}/${spec.browserName}`;
    if (spec.platform) {
      folder += `-${spec.platform}`;
    }
    fs.mkdirSync(folder, {recursive: true});
    fs.writeFileSync(`${folder}/${params.name}.png-new`,
        await image.getBufferAsync('image/png'));

    // Convert from pixels of the screenshot to CSS pixels.
    const scale = image.bitmap.width / width;
    const toCss = (bounds) => {
      return {
        left: bounds.left / scale,
        top: bounds.top / scale,
        right: bounds.right / scale,
        bottom: bounds.bottom / scale,
      };
    };
    const boxes = findTextBoxes(image).map((box) => {
      return {
        ...toCss(box),
        text: box.text ? toCss(box.text) : null,
        rows: box.rows.map(toCss),
        columns: box.columns.map(toCss),
        color: box.color,
        backgroundColor: box.backgroundColor,
      };
    });

    return {
      method,
      errors,
      scale,
      captureWidth: image.bitmap.width,
      captureHeight: image.bitmap.height,
      boxes,
    };
  }

  /**
   * Finds the painted boxes in a screenshot, and the text in them.  The test
   * paints everything behind the boxes green, the boxes black, and the text
   * white.
   *
   * A pixel is part of a box if it isn't the background color, which includes
   * the text, and is text if it is also bright.  Pixels that touch, including
   * diagonally, are in the same box.
   *
   * The background is whatever color is the most common in the image, since the
   * green of a video varies with the browser's color conversion.  The boxes can
   * be a darker green rather than black, since the caption settings of macOS
   * make them translucent, whatever the page asks for.
   *
   * @param {!Jimp} image
   * @return {!Array<!Object>} For each box, its bounds, the bounds of its text
   *   (or null), and the bounds of the text in each of its rows and columns.
   *   Rows and columns are separated by a gap in the text all the way across
   *   the box.  Bounds are in pixels of the image, and exclude their right and
   *   bottom.  Also the most common color of its text, and of the rest of it,
   *   as [r, g, b] (or null).
   */
  function findTextBoxes(image) {
    const {width, height, data} = image.bitmap;

    const BACKGROUND = 0;
    const BOX = 1;
    const TEXT = 2;
    const pixels = new Uint8Array(width * height);

    // Find the most common color.
    const counts = new Map();
    let background = 0;
    for (let i = 0; i < pixels.length; i++) {
      const color = (data[i * 4] << 16) | (data[i * 4 + 1] << 8) |
          data[i * 4 + 2];
      counts.set(color, (counts.get(color) || 0) + 1);
      if (counts.get(color) > (counts.get(background) || 0)) {
        background = color;
      }
    }
    const backgroundR = background >> 16;
    const backgroundG = (background >> 8) & 0xff;
    const backgroundB = background & 0xff;

    // How far each channel of the background may vary.  A half-transparent
    // black box is more than twice as far from it.
    const tolerance = 24;

    for (let i = 0; i < pixels.length; i++) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      if (Math.abs(r - backgroundR) <= tolerance &&
          Math.abs(g - backgroundG) <= tolerance &&
          Math.abs(b - backgroundB) <= tolerance) {
        pixels[i] = BACKGROUND;
      } else {
        pixels[i] = (r + g + b) / 3 > 128 ? TEXT : BOX;
      }
    }

    // Boxes of a few pixels are noise.
    const minPixels = 16;

    const boxes = [];
    const visited = new Uint8Array(pixels.length);
    // Each pixel is pushed at most once.
    const stack = new Int32Array(pixels.length);
    for (let start = 0; start < pixels.length; start++) {
      if (visited[start] || pixels[start] == BACKGROUND) {
        continue;
      }
      visited[start] = 1;
      let stackSize = 0;
      let count = 0;
      stack[stackSize++] = start;
      const box = {left: width, top: height, right: 0, bottom: 0};
      const textPixels = [];
      const textColors = new Map();
      const boxColors = new Map();
      while (stackSize > 0) {
        const i = stack[--stackSize];
        const px = i % width;
        const py = (i - px) / width;
        count++;
        extend(box, px, py);
        if (pixels[i] == TEXT) {
          textPixels.push([px, py]);
        }
        const colors = pixels[i] == TEXT ? textColors : boxColors;
        const color = (data[i * 4] << 16) | (data[i * 4 + 1] << 8) |
            data[i * 4 + 2];
        colors.set(color, (colors.get(color) || 0) + 1);
        for (let ny = Math.max(py - 1, 0);
          ny <= Math.min(py + 1, height - 1); ny++) {
          for (let nx = Math.max(px - 1, 0);
            nx <= Math.min(px + 1, width - 1); nx++) {
            const n = ny * width + nx;
            if (!visited[n] && pixels[n] != BACKGROUND) {
              visited[n] = 1;
              stack[stackSize++] = n;
            }
          }
        }
      }
      if (count < minPixels) {
        continue;
      }

      const text = {left: width, top: height, right: 0, bottom: 0};
      for (const [px, py] of textPixels) {
        extend(text, px, py);
      }
      boxes.push({
        ...box,
        text: textPixels.length ? text : null,
        rows: groupTextPixels(textPixels, 1),
        columns: groupTextPixels(textPixels, 0),
        color: mostCommonColor(textColors),
        backgroundColor: mostCommonColor(boxColors),
      });
    }
    return boxes;
  }

  /**
   * @param {!Map<number, number>} counts The number of pixels of each color.
   * @return {?Array<number>} The red, green, and blue of the color with the
   *   most pixels, or null if there are none.
   */
  function mostCommonColor(counts) {
    let color = null;
    let max = 0;
    for (const [candidate, count] of counts) {
      if (count > max) {
        color = candidate;
        max = count;
      }
    }
    return color === null ? null :
        [color >> 16, (color >> 8) & 0xff, color & 0xff];
  }

  /**
   * Extends some bounds to include a pixel.
   *
   * @param {{left: number, top: number, right: number, bottom: number}} bounds
   * @param {number} x
   * @param {number} y
   */
  function extend(bounds, x, y) {
    bounds.left = Math.min(bounds.left, x);
    bounds.top = Math.min(bounds.top, y);
    bounds.right = Math.max(bounds.right, x + 1);
    bounds.bottom = Math.max(bounds.bottom, y + 1);
  }

  /**
   * Splits pixels into groups wherever there is a gap between them along an
   * axis, and finds the bounds of each group.
   *
   * @param {!Array<!Array<number>>} pixels The x and y of each pixel.
   * @param {number} axis 0 to split along x, or 1 to split along y.
   * @return {!Array<{left: number, top: number, right: number,
   *                  bottom: number}>}
   */
  function groupTextPixels(pixels, axis) {
    const groups = [];
    let last = -Infinity;
    const sorted = pixels.slice().sort((a, b) => a[axis] - b[axis]);
    for (const pixel of sorted) {
      if (pixel[axis] > last + 1) {
        groups.push({left: Infinity, top: Infinity, right: 0, bottom: 0});
      }
      last = pixel[axis];
      extend(groups[groups.length - 1], pixel[0], pixel[1]);
    }
    return groups;
  }

  /**
   * This function is the middleware.  It gets request and response objects and
   * a next() callback which passes control off to the next middleware in the
   * system.  This is similar to how expressjs works.
   *
   * @param {karma.MiddleWare.Request} request
   * @param {karma.MiddleWare.Response} response
   * @param {function()} next
   */
  async function screenshotMiddleware(request, response, next) {
    const pathname = request._parsedUrl.pathname;

    if (pathname == '/screenshot/isSupported') {
      const params = getParams(request);
      const browser = getBrowser(params.id);
      const webDriverClient = getWebDriverClient(browser);

      let isSupported = false;
      if (webDriverClient) {
        // Some platforms in our Selenium grid can't take screenshots.  We don't
        // have a good way to check for this in the platform capabilities
        // reported by Selenium, so we have to take a screenshot to find out.
        // The result is cached for the sake of performance.
        if (webDriverClient.canTakeScreenshot === undefined) {
          try {
            await getScreenshot(browser.spec, webDriverClient);
            webDriverClient.canTakeScreenshot = true;
          } catch (error) {
            webDriverClient.canTakeScreenshot = false;
          }
        }

        isSupported = webDriverClient.canTakeScreenshot;
      }

      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(isSupported));
    } else if (pathname == '/screenshot/diff') {
      const params = getParams(request);
      const browser = getBrowser(params.id);
      if (!browser) {
        response.writeHead(404);
        response.end('No such browser!');
        return;
      }

      // Check the URL parameters.
      const requiredParams = [
        'x', 'y', 'width', 'height', 'bodyWidth', 'bodyHeight', 'name',
      ];
      for (const k of requiredParams) {
        if (!params[k]) {
          response.writeHead(400);
          response.end(`Screenshot param ${k} is missing!`);
          return;
        }
      }

      // To avoid creating an open HTTP endpoint where anyone can write to any
      // path on the filesystem, only accept alphanumeric names (plus
      // underscore and dash).  No colons, periods, forward slashes, or
      // backslashes should ever be added to this regex, as any of those could
      // be used on some platform to write outside of the screenshots folder.
      if (!/^[a-zA-Z0-9_-]+$/.test(params.name)) {
        response.writeHead(400);
        response.end(`Screenshot name not valid: "${params.name}"`);
        return;
      }

      try {
        const pixelsChanged = await diffScreenshot(browser, params);
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(pixelsChanged));
      } catch (error) {
        console.error(error);
        response.writeHead(500);
        response.end('Screenshot error: ' + JSON.stringify(error));
      }
    } else if (pathname == '/screenshot/maximize') {
      // Enlarges the browser window as much as the screen allows.  Larger
      // windows can fit larger elements, which give more stable screenshots.
      // Windows that can't be resized, like those of mobile and CE devices,
      // are left as they are.
      const params = getParams(request);
      const browser = getBrowser(params.id);
      const webDriverClient = getWebDriverClient(browser);

      // Only desktop browsers have windows to resize.  Mobile and CE devices
      // would only reject the commands, so they aren't sent.
      const spec = browser ? browser.spec : null;
      const browserName = spec ? String(spec.browserName).toLowerCase() : '';
      const platform = spec ? String(spec.platform).toLowerCase() : '';
      const isDesktop =
          ['chrome', 'msedge', 'firefox', 'safari', 'opera']
              .includes(browserName) && platform != 'android';

      let result = {resized: false, method: null, errors: []};
      if (!webDriverClient) {
        result.errors.push('Not launched by WebDriver');
      } else if (!isDesktop) {
        result.errors.push('Not a desktop browser');
      } else {
        result = await maximizeWindow(webDriverClient,
            parseInt(params.width, 10), parseInt(params.height, 10));
      }

      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(result));
    } else if (pathname == '/screenshot/landscape') {
      // Turns a phone sideways, so that a larger 16:9 element fits in the
      // viewport.  The page can undo this by leaving fullscreen.
      const params = getParams(request);
      const browser = getBrowser(params.id);
      const webDriverClient = getWebDriverClient(browser);

      const spec = browser ? browser.spec : null;
      const isChromeAndroid = spec &&
          String(spec.browserName).toLowerCase() == 'chrome' &&
          String(spec.platform).toLowerCase() == 'android';

      const result = {rotated: false, error: null};
      if (webDriverClient && isChromeAndroid) {
        try {
          await enterLandscape(webDriverClient);
          result.rotated = true;
        } catch (error) {
          result.error = error.message || JSON.stringify(error);
        }
      }

      response.setHeader('Content-Type', 'application/json');
      response.end(JSON.stringify(result));
    } else if (pathname == '/screenshot/measure') {
      // Takes a screenshot of an element, and returns the boxes and the text
      // painted in it, in CSS pixels relative to the element.
      const params = getParams(request);
      const browser = getBrowser(params.id);
      const webDriverClient = getWebDriverClient(browser);
      if (!webDriverClient) {
        response.writeHead(404);
        response.end('No such browser, or no screenshot support!');
        return;
      }

      const requiredParams = [
        'selector', 'x', 'y', 'width', 'height', 'viewportWidth', 'name',
      ];
      for (const k of requiredParams) {
        if (!params[k]) {
          response.writeHead(400);
          response.end(`Screenshot param ${k} is missing!`);
          return;
        }
      }

      // To avoid creating an open HTTP endpoint where anyone can write to any
      // path on the filesystem, only accept alphanumeric names (plus
      // underscore and dash).  No colons, periods, forward slashes, or
      // backslashes should ever be added to this regex, as any of those could
      // be used on some platform to write outside of the screenshots folder.
      if (!/^[a-zA-Z0-9_-]+$/.test(params.name)) {
        response.writeHead(400);
        response.end(`Screenshot name not valid: "${params.name}"`);
        return;
      }

      try {
        const result =
            await measureScreenshot(browser, webDriverClient, params);
        response.setHeader('Content-Type', 'application/json');
        response.end(JSON.stringify(result));
      } catch (error) {
        console.error(error);
        response.writeHead(500);
        response.end('Screenshot error: ' +
            (error.message || JSON.stringify(error)));
      }
    } else {
      // Requests for paths that we don't handle are passed on to the next
      // middleware in the system.
      next();
    }
  }
}
WebDriverScreenshotMiddlewareFactory.$inject = ['launcher'];

/**
 * This is a factory for a "middleware" component that handles requests in
 * Karma's webserver.  We don't handle any actual requests here, but we use this
 * plugin to get access to the reporters through dependency injection and
 * augment them to display the number of tests left to be processed.
 *
 * This is useful when running tests locally on many browsers, since you can
 * see more clearly which browsers are still working and which are done.
 *
 * It also labels each browser with the name it was requested by (such as
 * "ChromeWindows"), keeps the live status block in the order of the requested
 * browsers, and shows browsers which have not connected or have failed to
 * launch.  Without this, a browser which fails to launch is only mentioned in
 * an error log far above the status block, and only by a generic name such as
 * "chrome via Remote WebDriver".
 *
 * This could have been done through a fork of Karma itself, but this plugin
 * was clearer in some ways than using a fork of a now-extinct project.
 *
 * @param {!Array<karma.Reporter>} reporters
 * @param {string} settingsJson
 * @param {karma.Launcher} launcher
 * @param {!EventEmitter} emitter
 * @param {?Array<string>} browserNames
 * @param {boolean} useColors
 * @return {karma.Middleware}
 */
function AugmentReportersFactory(
    reporters, settingsJson, launcher, emitter, browserNames, useColors) {
  const settings = JSON.parse(settingsJson);
  browserNames = browserNames || [];

  const red = (colors, text) => colors ? `\x1B[31m${text}\x1B[39m` : text;

  // Karma's launcher only knows browsers by generic names like "chrome via
  // Remote WebDriver".  But it creates one launcher instance per requested
  // browser, in the order of config.browsers, so we can recover the requested
  // name from an instance's position.  (If any browser failed to load, Karma
  // exits before running anything, so the positions can't drift in practice.)
  const getRequestedName = (id) => {
    const index = launcher._browsers.findIndex((b) => b.id == id);
    return index >= 0 ? browserNames[index] || null : null;
  };

  // The position of a requested browser name, for sorting things into the
  // requested order.  Anything else goes at the end.
  const rank = (name) => {
    const index = browserNames.indexOf(name);
    return index < 0 ? browserNames.length : index;
  };

  // Only the progress reporter has a live status block which it redraws.
  const hasLiveStatus = (reporter) => typeof reporter._refresh == 'function';

  /** @type {!Array<{name: string, error: string}>} */
  const launchFailures = [];

  // Label each connected browser with its requested name.  Every reporter
  // prints browsers through toString(), which returns the name, so this shows
  // up everywhere, while keeping the browser version for debugging.
  emitter.on('browser_register', (browser) => {
    if (browser.requestedName) {
      // Already labeled; this is a reconnection.
      return;
    }
    const name = getRequestedName(browser.id);
    if (name) {
      browser.requestedName = name;
      browser.name = `${name} - ${browser.name}`;
    }
  });

  // Karma emits this once per browser, after its last retry has failed.
  emitter.on('browser_process_failure', (browserLauncher) => {
    const name = getRequestedName(browserLauncher.id) || browserLauncher.name;
    const error = browserLauncher.error || 'unknown error';
    launchFailures.push({name, error});

    for (const reporter of reporters) {
      if (!hasLiveStatus(reporter)) {
        continue;
      }
      const placeholder = reporter._browsers.find(
          (b) => b.isPlaceholder && b.requestedName == name);
      if (placeholder) {
        placeholder.error = error;
        reporter.write(reporter._refresh());
      }
    }
  });

  // Repeat any launch failures at the very end of the output, after the
  // reporters are done.  Karma doesn't print a total at all in this case.
  emitter.on('run_complete', () => {
    if (!launchFailures.length) {
      return;
    }
    const lines = launchFailures
        .sort((a, b) => rank(a.name) - rank(b.name))
        .map((f) => `  ${f.name} (${f.error})`);
    lines.unshift('FAILED TO LAUNCH:');
    process.stdout.write(
        lines.map((line) => red(useColors, line) + '\n').join(''));
  });

  // Augment each reporter in the list.
  for (const reporter of reporters) {
    // Fill the live status block with placeholders for each requested browser
    // up front, so that browsers appear in the requested order instead of the
    // order they happen to connect in.
    // The source we are patching: https://github.com/karma-runner/karma/blob/d8cf806e/lib/reporters/progress.js
    const origRunStart = reporter.onRunStart;
    reporter.onRunStart = (...args) => {
      origRunStart.apply(reporter, args);
      if (hasLiveStatus(reporter)) {
        for (const name of browserNames) {
          reporter._browsers.push({
            isPlaceholder: true,
            requestedName: name,
            error: null,
          });
        }
      }
    };

    // When a browser starts, replace its placeholder (or its previous entry,
    // if it was restarted) in place.
    const origBrowserStart = reporter.onBrowserStart;
    reporter.onBrowserStart = (browser, ...args) => {
      const index = hasLiveStatus(reporter) && browser.requestedName ?
          reporter._browsers.findIndex(
              (b) => b.requestedName == browser.requestedName) : -1;
      if (index < 0) {
        // Not one we know about, such as a manually-connected browser.
        origBrowserStart.apply(reporter, [browser, ...args]);
        return;
      }
      // The number of lines in the status block doesn't change, so we can
      // just redraw it.
      reporter._browsers[index] = browser;
      reporter.write(reporter._refresh());
    };

    // Put the final summary (used by the spec reporter) in the requested order,
    // too.  Reporters only use map() and length on this collection, so an
    // array of the same browsers works in its place.
    const origRunComplete = reporter.onRunComplete;
    reporter.onRunComplete = (browsers, ...args) => {
      // This is a BrowserCollection, which has no sort() and is neither
      // iterable nor array-like (so Array.from() yields only undefined).
      // map() gives us a plain array copy to sort, leaving Karma's alone.
      const sorted = browsers.map((b) => b)
          .sort((a, b) => rank(a.requestedName) - rank(b.requestedName));
      origRunComplete.apply(reporter, [sorted, ...args]);
    };

    // Shim the renderBrowser function to add the number of test cases not yet
    // processed (passed, failed, or skipped), and to render placeholders.
    // The source we are patching: https://github.com/karma-runner/karma/blob/d8cf806e/lib/reporters/base.js#L37
    const orig = reporter.renderBrowser;
    reporter.renderBrowser = (browser) => {
      if (browser.isPlaceholder) {
        const name = browser.requestedName;
        if (browser.error) {
          return red(reporter.USE_COLORS,
              `${name} - failed to launch (${browser.error})`);
        }
        return `${name} - not connected`;
      }

      const results = browser.lastResult;
      const processed = results.success + results.failed + results.skipped;
      const left = results.total - processed;
      return orig(browser) + ` (${left} left)`;
    };

    // If we're not filtering explicitly, log any skipped tests.
    if (!settings.filter) {
      reporter.specSkipped = (browser, result) => {
        reporter.writeCommonMsg(result.fullName + ' SKIPPED\n');
      };
    }
  }

  // Return a dummy middleware that does nothing and chains to the next
  // middleware.
  return (request, response, next) => next();
}
AugmentReportersFactory.$inject = [
  'reporter._reporters',
  'config.settings',
  'launcher',
  'emitter',
  'config.browsers',
  'config.colors',
];
