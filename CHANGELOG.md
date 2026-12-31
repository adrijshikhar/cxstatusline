# Changelog

All notable changes to this project will be documented in this file.
Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.29.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.28.0...v0.29.0) (2026-12-31)


### Features

* run the Codex footer and terminal editor in Rust ([#296](https://github.com/adrijshikhar/cxstatusline/issues/296)) ([d2565d1](https://github.com/adrijshikhar/cxstatusline/commit/d2565d14308006577927badddd29cfcac96fee8e))

## [0.28.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.27.2...v0.28.0) (2026-12-29)


### Features

* take over a footer with cxstatusline import, and edit it directly in the documentation ([#287](https://github.com/adrijshikhar/cxstatusline/issues/287)) ([5044503](https://github.com/adrijshikhar/cxstatusline/commit/504450352ae7aafd0c5dac7cf5ae8959943963bb))

## [0.27.2](https://github.com/adrijshikhar/cxstatusline/compare/v0.27.1...v0.27.2) (2026-12-27)


### Bug Fixes

* make the width setting and Powerline fonts reachable in the editor ([#282](https://github.com/adrijshikhar/cxstatusline/issues/282)) ([1a875e1](https://github.com/adrijshikhar/cxstatusline/commit/1a875e1a251acda42f61ea85c212effdfb2f99d8))

## [0.27.1](https://github.com/adrijshikhar/cxstatusline/compare/v0.27.0...v0.27.1) (2026-12-27)


### Bug Fixes

* ask about an old Codex before moving, and keep Codex homes apart ([#279](https://github.com/adrijshikhar/cxstatusline/issues/279)) ([4522552](https://github.com/adrijshikhar/cxstatusline/commit/45225520b9eac826384246b7d8a2f6099cd23201))
* start new users with the website's layout, limit reset first ([#281](https://github.com/adrijshikhar/cxstatusline/issues/281)) ([50ab15c](https://github.com/adrijshikhar/cxstatusline/commit/50ab15c88122cfd8ccd2471bb32e97467ca18bd1))

## [0.27.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.26.0...v0.27.0) (2026-12-27)


### Features

* show the footer through Codex's own status line ([#276](https://github.com/adrijshikhar/cxstatusline/issues/276)) ([e8699c6](https://github.com/adrijshikhar/cxstatusline/commit/e8699c6881e061cbb587467870e67ee8dab1a1b4))


### Bug Fixes

* clarify wrapper restore hook message ([#273](https://github.com/adrijshikhar/cxstatusline/issues/273)) ([cc244d9](https://github.com/adrijshikhar/cxstatusline/commit/cc244d933f052e42711d7f0f68a17b43eb6e4028))

## [0.26.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.25.0...v0.26.0) (2026-12-24)


### Features

* support Codex 0.180.0 ([#268](https://github.com/adrijshikhar/cxstatusline/issues/268)) ([6967aee](https://github.com/adrijshikhar/cxstatusline/commit/6967aee1f1efaa35b5bc06b66728f7472e83da9f))


### Bug Fixes

* drop sccache wrapper in assembleEnv when TMPDIR risks SUN_LEN ([#272](https://github.com/adrijshikhar/cxstatusline/issues/272)) ([cb93769](https://github.com/adrijshikhar/cxstatusline/commit/cb9376992f250bf808b00a5d0cd3105c46006f1d))
* remove state_db arg from 0.180.0 background_requests test ([#271](https://github.com/adrijshikhar/cxstatusline/issues/271)) ([1205d1c](https://github.com/adrijshikhar/cxstatusline/commit/1205d1cb12cbb5798e12d85823060e12510cd474))

## [0.25.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.24.0...v0.25.0) (2026-12-23)


### Features

* support Codex 0.179.0 ([#260](https://github.com/adrijshikhar/cxstatusline/issues/260)) ([2df1a64](https://github.com/adrijshikhar/cxstatusline/commit/2df1a6468363a84ea01d709312e3d6d43bd332b7))


### Bug Fixes

* add supports_modifier_key_reporting to 0.179.0 footer test ([#263](https://github.com/adrijshikhar/cxstatusline/issues/263)) ([6cc90f2](https://github.com/adrijshikhar/cxstatusline/commit/6cc90f2d7a619df3710de0c8a5edfb9111992c86))
* upgrade tar to 8.1.12 to resolve 23 Dependabot alerts ([#267](https://github.com/adrijshikhar/cxstatusline/issues/267)) ([c29d30d](https://github.com/adrijshikhar/cxstatusline/commit/c29d30d7defbc99fe5fa8148e4e4a6ce647fe731))

## [0.24.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.23.0...v0.24.0) (2026-12-17)


### Features

* support Codex 0.174.0 ([c1f3968](https://github.com/adrijshikhar/cxstatusline/commit/c1f39683383cb15a4b7ee9d184ab5c945c413226))
* support Codex 0.175.0 ([#250](https://github.com/adrijshikhar/cxstatusline/issues/250)) ([c724456](https://github.com/adrijshikhar/cxstatusline/commit/c724456023c10320922f7de9b68dd7246945a8a0))
* support Codex 0.176.0 ([#249](https://github.com/adrijshikhar/cxstatusline/issues/249)) ([edba3c3](https://github.com/adrijshikhar/cxstatusline/commit/edba3c30f2dac0c6e7d463f73d7e1d565f5dd21c))
* support Codex 0.177.0 ([#248](https://github.com/adrijshikhar/cxstatusline/issues/248)) ([47fde39](https://github.com/adrijshikhar/cxstatusline/commit/47fde3979aef689dce53bea67fc74bab5d061f80))
* support Codex 0.177.4 ([f8c7ce5](https://github.com/adrijshikhar/cxstatusline/commit/f8c7ce5b3f2630fa949dd55c00a5cc2821364f6d))
* support Codex 0.178.0 ([#254](https://github.com/adrijshikhar/cxstatusline/issues/254)) ([219ed33](https://github.com/adrijshikhar/cxstatusline/commit/219ed3336d14ed27b1cd9a24adae20ab51e09f51))


### Bug Fixes

* check has_codex_backend_auth and RateLimitSource::Account for CxStatusLine ([#258](https://github.com/adrijshikhar/cxstatusline/issues/258)) ([f290c4e](https://github.com/adrijshikhar/cxstatusline/commit/f290c4edccda46fd80be93f13e1843ea5c0cec39))
* include missing insta snapshot files in 0.174.0 and 0.177.4 patches ([43eac5c](https://github.com/adrijshikhar/cxstatusline/commit/43eac5cbd26ab548ffee24e88e7b87cc72ce2b1a))
* update Codex 0.177.4 patch for upstream TUI test refactors ([da0b478](https://github.com/adrijshikhar/cxstatusline/commit/da0b478ea34489d300c882e6ec1a067f8b3d73af))
* update Codex 0.178.0 patch for rate limit refresh refactor ([#256](https://github.com/adrijshikhar/cxstatusline/issues/256)) ([d5ae6d5](https://github.com/adrijshikhar/cxstatusline/commit/d5ae6d50c2383faa0e83fa55778b68e11b132370))
* update Codex 0.178.0 patch for RateLimitsLoaded test types ([#257](https://github.com/adrijshikhar/cxstatusline/issues/257)) ([a5b7800](https://github.com/adrijshikhar/cxstatusline/commit/a5b7800bccdcc61a0fdcba3c0c934a0cb02e1175))

## [0.23.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.22.0...v0.23.0) (2026-12-03)


### Features

* support Codex 0.173.0 ([3b41eae](https://github.com/adrijshikhar/cxstatusline/commit/3b41eaecb1e03579fc725f6bd1969f9d35e9f7ac))

## [0.22.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.21.0...v0.22.0) (2026-11-24)


### Features

* support Codex 0.172.0 ([#222](https://github.com/adrijshikhar/cxstatusline/issues/222)) ([e361322](https://github.com/adrijshikhar/cxstatusline/commit/e3613228fa8327a271c1b6ab8671ea306feff65d))


### Bug Fixes

* update current_cwd to PathUri in Codex 0.172.0 test ([#225](https://github.com/adrijshikhar/cxstatusline/issues/225)) ([09039fb](https://github.com/adrijshikhar/cxstatusline/commit/09039fba5a76ed9c4c215383f926c8a07963c233))

## [0.21.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.20.0...v0.21.0) (2026-11-20)


### Features

* support Codex 0.169.0 ([#210](https://github.com/adrijshikhar/cxstatusline/issues/210)) ([#213](https://github.com/adrijshikhar/cxstatusline/issues/213)) ([95fc6e5](https://github.com/adrijshikhar/cxstatusline/commit/95fc6e57f3b62551c23fdb9188b23b319fe24cfc))
* support Codex 0.170.0 ([#214](https://github.com/adrijshikhar/cxstatusline/issues/214)) ([543a537](https://github.com/adrijshikhar/cxstatusline/commit/543a53774104b7536b4f18d54fcb70a5229cda20))
* support Codex 0.171.0 ([#216](https://github.com/adrijshikhar/cxstatusline/issues/216)) ([edcbdca](https://github.com/adrijshikhar/cxstatusline/commit/edcbdca554fefe18d71053c760c6121f819282b2))


### Bug Fixes

* resolve permission profile compilation in Codex 0.171.0 patch ([0a7355d](https://github.com/adrijshikhar/cxstatusline/commit/0a7355d12944413fc0367470dba1b0f3ec5536f0))
* restrict auto prebuilt detection to manifest-covered versions ([#211](https://github.com/adrijshikhar/cxstatusline/issues/211)) ([e346947](https://github.com/adrijshikhar/cxstatusline/commit/e3469470a6188699178cb21d5f126b16ee2ca07c))
* update FooterMode::ShortcutOverlay in 0.171.0 warning tests ([486a3a1](https://github.com/adrijshikhar/cxstatusline/commit/486a3a10843949f47bc785c7b8583dad6758a9ef))

## [0.20.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.19.0...v0.20.0) (2026-11-13)


### Features

* port upstream ccstatusline v2.2.34 parity ([#207](https://github.com/adrijshikhar/cxstatusline/issues/207)) ([65a12bf](https://github.com/adrijshikhar/cxstatusline/commit/65a12bf4a8ddae72fe5fce9cdb5cb1a4c9699bae))
* support Codex 0.167.0 ([#197](https://github.com/adrijshikhar/cxstatusline/issues/197)) ([174d4ae](https://github.com/adrijshikhar/cxstatusline/commit/174d4aeadb43a5cace5d320fbbfb7b3c101b381a))
* support Codex 0.167.2 ([#206](https://github.com/adrijshikhar/cxstatusline/issues/206)) ([9094345](https://github.com/adrijshikhar/cxstatusline/commit/9094345fcc451279edef185114aa16433231fae4))
* support Codex 0.168.0 ([#208](https://github.com/adrijshikhar/cxstatusline/issues/208)) ([76c2b80](https://github.com/adrijshikhar/cxstatusline/commit/76c2b80785f03635fca375b85ca594cc76e0d1ad))


### Bug Fixes

* remove obsolete set_status_line_hyperlink in 0.167.0 patch ([#200](https://github.com/adrijshikhar/cxstatusline/issues/200)) ([819a366](https://github.com/adrijshikhar/cxstatusline/commit/819a366a340c3b74ce971907d4677ac7aca9e7b4))
* report network and rate-limit errors in prebuilt discovery ([#201](https://github.com/adrijshikhar/cxstatusline/issues/201)) ([ba55efb](https://github.com/adrijshikhar/cxstatusline/commit/ba55efba922f2f34c3db4fa61c42d8b385e52a89))

## [0.19.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.18.0...v0.19.0) (2026-11-04)


### Features

* port upstream ccstatusline v2.2.33 parity ([#195](https://github.com/adrijshikhar/cxstatusline/issues/195)) ([110f70c](https://github.com/adrijshikhar/cxstatusline/commit/110f70c5bf6223f6601a4da4c880b584dd226684))

## [0.18.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.17.0...v0.18.0) (2026-10-30)


### Features

* support Codex 0.166.0 ([#190](https://github.com/adrijshikhar/cxstatusline/issues/190)) ([8cabf0f](https://github.com/adrijshikhar/cxstatusline/commit/8cabf0fac13ef98aee828ea10d5cca147dfdf668))

## [0.17.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.16.0...v0.17.0) (2026-10-28)


### Features

* decouple prebuilt upgrades from local manifest gating and improve CLI resilience ([#189](https://github.com/adrijshikhar/cxstatusline/issues/189)) ([5209b05](https://github.com/adrijshikhar/cxstatusline/commit/5209b053b6776e6c49029481c198750a658d7745))
* support Codex 0.165.0 ([#187](https://github.com/adrijshikhar/cxstatusline/issues/187)) ([07341f2](https://github.com/adrijshikhar/cxstatusline/commit/07341f2213ad5395044c7b61584d2d5874708d90))


### Bug Fixes

* **prebuilt:** resolve HTTP 504 upstream detection failure with triple-layer fallback ([#185](https://github.com/adrijshikhar/cxstatusline/issues/185)) ([7e86886](https://github.com/adrijshikhar/cxstatusline/commit/7e86886d8f87333ca7445196493e2e3f43c35db2))

## [0.16.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.15.0...v0.16.0) (2026-10-23)


### Features

* support Codex 0.164.0 ([#173](https://github.com/adrijshikhar/cxstatusline/issues/173)) ([62b8c89](https://github.com/adrijshikhar/cxstatusline/commit/62b8c891d9af60df82b1977ab14116d84e756912))


### Bug Fixes

* **prebuilt:** use cxstatusline asset naming prefix in release verification ([#176](https://github.com/adrijshikhar/cxstatusline/issues/176)) ([3925ebb](https://github.com/adrijshikhar/cxstatusline/commit/3925ebb58d03a0dff88063aed11f19f8e8dde6ec))
* resolve Codex 0.164.0 TUI test compilation in statusline patch ([#175](https://github.com/adrijshikhar/cxstatusline/issues/175)) ([b28e7b5](https://github.com/adrijshikhar/cxstatusline/commit/b28e7b5b889da89791720f71368e7bbc50a8ca6e))
* update tool bun argument order and display version in tui header ([#171](https://github.com/adrijshikhar/cxstatusline/issues/171)) ([9b7bc9e](https://github.com/adrijshikhar/cxstatusline/commit/9b7bc9ea93cb0befd70db84031ac27f4b9f6fd2b))

## [0.15.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.14.0...v0.15.0) (2026-10-20)


### Features

* port upstream ccstatusline v2.2.32 parity ([#169](https://github.com/adrijshikhar/cxstatusline/issues/169)) ([f753d44](https://github.com/adrijshikhar/cxstatusline/commit/f753d4439bc60ae133c68c3909e7ca0421497344))

## [0.14.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.13.1...v0.14.0) (2026-10-20)


### Features

* support Codex 0.160.1 ([#153](https://github.com/adrijshikhar/cxstatusline/issues/153)) ([31abea4](https://github.com/adrijshikhar/cxstatusline/commit/31abea486984cf7176ec2d66ba671a8a582d1ae4))
* support Codex 0.161.0 ([#164](https://github.com/adrijshikhar/cxstatusline/issues/164)) ([b89e93f](https://github.com/adrijshikhar/cxstatusline/commit/b89e93fc1bdfdabe5e00a5278fa1923198502f3f))
* support Codex 0.162.0 ([#165](https://github.com/adrijshikhar/cxstatusline/issues/165)) ([8c10d1e](https://github.com/adrijshikhar/cxstatusline/commit/8c10d1e6b9001da0f44f5e74087e8d7a7fa1de49))
* support Codex 0.163.0 ([#161](https://github.com/adrijshikhar/cxstatusline/issues/161)) ([37ef38f](https://github.com/adrijshikhar/cxstatusline/commit/37ef38fdab0b8a2bf1368ec73139714e88d70262))


### Bug Fixes

* add recursion_limit to codex-0.162.0 tui main.rs ([#168](https://github.com/adrijshikhar/cxstatusline/issues/168)) ([ba42ac3](https://github.com/adrijshikhar/cxstatusline/commit/ba42ac37b7ce04b97d9028ab91325d97c53b37b9))
* handle macOS keychain access in headless Docker prebuilt builds ([#162](https://github.com/adrijshikhar/cxstatusline/issues/162)) ([dcb6b69](https://github.com/adrijshikhar/cxstatusline/commit/dcb6b698a3c6abd0c757896205bffa4088b847a8))
* remove copied bin symlinks before creating docker credential shims ([#163](https://github.com/adrijshikhar/cxstatusline/issues/163)) ([f878657](https://github.com/adrijshikhar/cxstatusline/commit/f8786576cd1f5b6e08db591f9f0e199c3ba73c22))
* **watch:** add retry mechanism and gh api fallback for upstream release fetching ([#151](https://github.com/adrijshikhar/cxstatusline/issues/151)) ([d1ae61a](https://github.com/adrijshikhar/cxstatusline/commit/d1ae61a0a31873b779a12cf0153e28eba55fd944))

## [0.13.1](https://github.com/adrijshikhar/cxstatusline/compare/v0.13.0...v0.13.1) (2026-10-04)


### Bug Fixes

* update last-release-sha in release-please config ([#149](https://github.com/adrijshikhar/cxstatusline/issues/149)) ([46f3e9f](https://github.com/adrijshikhar/cxstatusline/commit/46f3e9f31c710af5effd78fdac20ca1d2376c48d))

## [0.13.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.12.0...v0.13.0) (2026-10-02)


### Features

* support Codex 0.160.0 ([#143](https://github.com/adrijshikhar/cxstatusline/issues/143)) ([c21c3bc](https://github.com/adrijshikhar/cxstatusline/commit/c21c3bc63c78c56f0568881373e86ad93a6125bd))

## [0.12.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.11.0...v0.12.0) (2026-10-01)


### Features

* support Codex 0.159.3 ([#127](https://github.com/adrijshikhar/cxstatusline/issues/127)) ([d618615](https://github.com/adrijshikhar/cxstatusline/commit/d6186157b4dc096cf2f26619ba0e2fe4a558f043))


### Bug Fixes

* allow backing up legacy schema prebuilts during release replacement ([#137](https://github.com/adrijshikhar/cxstatusline/issues/137)) ([1ae73ce](https://github.com/adrijshikhar/cxstatusline/commit/1ae73cef7c6dd7f92461137df471866a1c769ba6))
* allow superseding legacy non-arm64 platforms during prebuilt replacement ([#134](https://github.com/adrijshikhar/cxstatusline/issues/134)) ([414d26d](https://github.com/adrijshikhar/cxstatusline/commit/414d26dc29078fa6d7bb9dae2fdc6928a936e257))
* default Codex installation to latest supported release ([#135](https://github.com/adrijshikhar/cxstatusline/issues/135)) ([05d52ef](https://github.com/adrijshikhar/cxstatusline/commit/05d52ef878b246d0ec607114829e3688b8ec8afe))
* skip daemon start smoke probe for Codex versions prior to 0.156.0 ([#139](https://github.com/adrijshikhar/cxstatusline/issues/139)) ([c2e5f89](https://github.com/adrijshikhar/cxstatusline/commit/c2e5f89b8382026496d38d8d9ed237b1a35389e0))

## [0.11.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.10.1...v0.11.0) (2026-10-01)


### Features

* ship Codex generations as upstream's package directory (app-server daemon support) ([#124](https://github.com/adrijshikhar/cxstatusline/issues/124)) ([79d3973](https://github.com/adrijshikhar/cxstatusline/commit/79d3973490ae8864d7d13cabd46373365e4adec4))
* support Codex 0.157.0 and 0.158.0 ([#117](https://github.com/adrijshikhar/cxstatusline/issues/117)) ([ab1df91](https://github.com/adrijshikhar/cxstatusline/commit/ab1df912fd47fa44c5c96979978d9acb268e02b2))
* support Codex 0.159.0 ([#123](https://github.com/adrijshikhar/cxstatusline/issues/123)) ([7f76a42](https://github.com/adrijshikhar/cxstatusline/commit/7f76a423785c48725843b83e5d4dfb8f21c9569a))


### Bug Fixes

* **patches:** update rate limit test setup for Codex 0.157+ app-server network policy ([#120](https://github.com/adrijshikhar/cxstatusline/issues/120)) ([9d8974e](https://github.com/adrijshikhar/cxstatusline/commit/9d8974e0558f2b92c2cd302d8e08f80df4d49fb4))
* persist session-average token speed across idle periods ([#130](https://github.com/adrijshikhar/cxstatusline/issues/130)) ([91d52f0](https://github.com/adrijshikhar/cxstatusline/commit/91d52f0bedd5cde2f1699e638ce8d8b567745dae))

## [0.10.1](https://github.com/adrijshikhar/cxstatusline/compare/v0.10.0...v0.10.1) (2026-09-25)


### Bug Fixes

* detect when installed Codex is already up to date on upgrade ([#114](https://github.com/adrijshikhar/cxstatusline/issues/114)) ([55130c1](https://github.com/adrijshikhar/cxstatusline/commit/55130c17791a6ad56391845436aa729e170fa83c))

## [0.10.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.9.1...v0.10.0) (2026-09-25)


### Features

* separate update for tool and upgrade for codex binaries ([#112](https://github.com/adrijshikhar/cxstatusline/issues/112)) ([55c2cee](https://github.com/adrijshikhar/cxstatusline/commit/55c2cee0261c0d334f34c006fb0471ca2011b8e6))

## [0.9.1](https://github.com/adrijshikhar/cxstatusline/compare/v0.9.0...v0.9.1) (2026-09-24)


### Bug Fixes

* restore existing M5 prebuilt environment setup ([#106](https://github.com/adrijshikhar/cxstatusline/issues/106)) ([ca863ed](https://github.com/adrijshikhar/cxstatusline/commit/ca863ed1f08f38cb2e176d8e6d684c3b5607c875))
* restore original prebuilt compiler parallelism ([#108](https://github.com/adrijshikhar/cxstatusline/issues/108)) ([e54d47d](https://github.com/adrijshikhar/cxstatusline/commit/e54d47d2c8c28665981dfe5c457499f4b8253388))

## [0.9.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.8.0...v0.9.0) (2026-09-24)


### Features

* add IndexNow host verification key and submission workflow ([#97](https://github.com/adrijshikhar/cxstatusline/issues/97)) ([1e1090a](https://github.com/adrijshikhar/cxstatusline/commit/1e1090ae41160ba6e5c419934c08398817f00cfb))
* use inline Ink workflows for install and update ([#102](https://github.com/adrijshikhar/cxstatusline/issues/102)) ([64bc901](https://github.com/adrijshikhar/cxstatusline/commit/64bc901e7dfee8d5b863934c0cb30205991b5f21))
* version Rust patches by supported Codex releases ([#103](https://github.com/adrijshikhar/cxstatusline/issues/103)) ([8388d32](https://github.com/adrijshikhar/cxstatusline/commit/8388d327ab2aa64b0f9ae2b1f9f5afdd88c64466))


### Bug Fixes

* audit Codex release gaps and safely replace prebuilts ([#104](https://github.com/adrijshikhar/cxstatusline/issues/104)) ([220fdef](https://github.com/adrijshikhar/cxstatusline/commit/220fdef56c4efe7bda6c819cbac0cc8026d88429))
* update prebuilts directly and preserve multiline footer ([#100](https://github.com/adrijshikhar/cxstatusline/issues/100)) ([4cd201b](https://github.com/adrijshikhar/cxstatusline/commit/4cd201bb97a0f6f00a30298beb1a162d445f4b7c))

## [0.8.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.7.0...v0.8.0) (2026-09-23)


### Features

* **cli:** live GitHub prebuilt discovery, smart version selector, and update fallback ([#91](https://github.com/adrijshikhar/cxstatusline/issues/91)) ([bdb48b6](https://github.com/adrijshikhar/cxstatusline/commit/bdb48b657fcbe8658cedbcf4ca8e072efb1325fa))
* support Codex 0.156.1 ([#86](https://github.com/adrijshikhar/cxstatusline/issues/86)) ([51e2098](https://github.com/adrijshikhar/cxstatusline/commit/51e2098b7f9b8d3f4643cd0efeb819de49cc1138))


### Bug Fixes

* **patch:** resolve test signature and struct fields for codex 0.156.1 ([#90](https://github.com/adrijshikhar/cxstatusline/issues/90)) ([c3fe5ba](https://github.com/adrijshikhar/cxstatusline/commit/c3fe5ba81a812346da5c969b65029271f2bb9b1f))
* **prebuilt:** strip credsStore in temporary DOCKER_CONFIG for headless builds ([#88](https://github.com/adrijshikhar/cxstatusline/issues/88)) ([ac005c8](https://github.com/adrijshikhar/cxstatusline/commit/ac005c8b6eae355f7535955fefe4983c38981c5f))
* **widgets:** align widget hideable states, decorative collapsing, and Codex session branding with upstream ([#84](https://github.com/adrijshikhar/cxstatusline/issues/84)) ([5b02aec](https://github.com/adrijshikhar/cxstatusline/commit/5b02aec30ba7871af63f5ff8d15bddefc64d95a8))

## [0.7.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.6.0...v0.7.0) (2026-09-23)


### Features

* **ci:** support multi-platform darwin-arm64 and linux-arm64 builds on self-hosted runner ([1a70319](https://github.com/adrijshikhar/cxstatusline/commit/1a70319e1f0f27ff1f4ca01944aff933f5dfff0b))
* direct version sync, live GitHub probe, and update policy configuration ([#74](https://github.com/adrijshikhar/cxstatusline/issues/74)) ([6b4092b](https://github.com/adrijshikhar/cxstatusline/commit/6b4092bf59bdabe033ab051432aaca6a8ad87eea))
* **docker:** add local Docker build script and Dockerfile for Linux prebuilts ([8f37feb](https://github.com/adrijshikhar/cxstatusline/commit/8f37febf9231b39bfcb8108a21f33c35a9ba8057))
* **docker:** set CARGO_BUILD_JOBS to 8 for 20GB memory limit ([0ec65cd](https://github.com/adrijshikhar/cxstatusline/commit/0ec65cd89ad077d61e09c4c6a8d8098110a019e8))
* support Codex 0.155.1 ([#71](https://github.com/adrijshikhar/cxstatusline/issues/71)) ([018bb21](https://github.com/adrijshikhar/cxstatusline/commit/018bb214ac7dfb5fc19f114a33ee825ec493147d))
* **upstream:** add port-cc-to-cx skill and port ccstatusline v2.2.30 ([#66](https://github.com/adrijshikhar/cxstatusline/issues/66)) ([042bcf5](https://github.com/adrijshikhar/cxstatusline/commit/042bcf594fd99ff084fcd52a8b08ddfd5ca8505f))
* **website:** add search console verification, Cloudflare analytics, and SEO drift monitoring ([#73](https://github.com/adrijshikhar/cxstatusline/issues/73)) ([0476eb5](https://github.com/adrijshikhar/cxstatusline/commit/0476eb5d83eae688f6acddef9beb99a5bb7abd7a))
* **website:** implement SEO, Open Graph, JSON-LD schema, and GEO citability ([#72](https://github.com/adrijshikhar/cxstatusline/issues/72)) ([c7db496](https://github.com/adrijshikhar/cxstatusline/commit/c7db49689ce7d1a9dc51be5e4d1e66af41a21398))


### Bug Fixes

* **ci:** ensure cargo-about is installed with cli feature on Linux runners ([f93a255](https://github.com/adrijshikhar/cxstatusline/commit/f93a255487ab6763a2c65a92b0cdca10d85f025e))
* **ci:** handle non-publishing dry runs gracefully and suppress issue creation ([df1f7a5](https://github.com/adrijshikhar/cxstatusline/commit/df1f7a5a5763fc4f258584b8fb99440c1339c4f5))
* **ci:** wrap step if expressions in valid YAML syntax ([5fd734e](https://github.com/adrijshikhar/cxstatusline/commit/5fd734eaafc8a3fa07af9a0c96422eb0fd135bee))
* **distribution:** allow local-docker run url in release manifest validation ([ee4e738](https://github.com/adrijshikhar/cxstatusline/commit/ee4e7387f32c7cc669ca763b3e7eea75861d428a))
* **docker:** ensure full system PATH in build-prebuilt-docker.sh ([cb98069](https://github.com/adrijshikhar/cxstatusline/commit/cb98069459fcd3dd5708f0944bffbdba7d22d6bd))
* **docker:** limit CARGO_BUILD_JOBS=4 to avoid container OOM ([cb8db8f](https://github.com/adrijshikhar/cxstatusline/commit/cb8db8f6adda3e8a3b840d5ae4e79f902371ca86))
* **doctor:** decouple cx_version, add codex_target diagnostic, and refine backoff messaging ([#80](https://github.com/adrijshikhar/cxstatusline/issues/80)) ([0806390](https://github.com/adrijshikhar/cxstatusline/commit/080639075a81ce13d4d58dbd6312a9820a61397e))
* **prebuilt:** allow appending missing platform assets to published releases ([3cd67af](https://github.com/adrijshikhar/cxstatusline/commit/3cd67afa51cb9519b6739f848ceb3b254c232dfc))
* **prebuilt:** deduplicate release notes title heading and update platforms on partial publish ([#82](https://github.com/adrijshikhar/cxstatusline/issues/82)) ([f8df26e](https://github.com/adrijshikhar/cxstatusline/commit/f8df26e79c4d962abe4fc09341a0dbee1f56c765))
* **prebuilt:** default WORKFLOW_URL in docker build when outside GHA ([9ad098e](https://github.com/adrijshikhar/cxstatusline/commit/9ad098e7057311f6f3d934c8673da3136806e216))
* **prebuilt:** import rmSync in release.ts ([c937e9c](https://github.com/adrijshikhar/cxstatusline/commit/c937e9cff3720974bed9cc340e4adc5951510292))
* resumable prebuilt downloads, stream idle timeout, and terminal progress cursor handling ([#78](https://github.com/adrijshikhar/cxstatusline/issues/78)) ([6e5f7c9](https://github.com/adrijshikhar/cxstatusline/commit/6e5f7c940467db5c11a2320f76079891d8860182))
* **security:** resolve dependabot vulnerabilities and harden prebuilt workflow ([#69](https://github.com/adrijshikhar/cxstatusline/issues/69)) ([e87edb4](https://github.com/adrijshikhar/cxstatusline/commit/e87edb4282b9d9547ffd439f4abc94dabac42beb))
* **verify:** check dynamic section and NEEDED in readelf -d output for ELF verification ([42e0ca3](https://github.com/adrijshikhar/cxstatusline/commit/42e0ca330c8f3320abf528c703939d698d7f9a5b))
* **website:** guard process in terminal utils and test production preview in playwright ([#70](https://github.com/adrijshikhar/cxstatusline/issues/70)) ([f5c5d4e](https://github.com/adrijshikhar/cxstatusline/commit/f5c5d4e623ac1b17a403c9d70e7a5da1585e71dd))
* **widgets:** port full speed widget architecture, window editor, and metrics from upstream ccstatusline ([#81](https://github.com/adrijshikhar/cxstatusline/issues/81)) ([cf914ac](https://github.com/adrijshikhar/cxstatusline/commit/cf914ac0fbdae49263cf921ab4f6cc313e0c5b31))

## [0.6.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.5.1...v0.6.0) (2026-09-18)


### Features

* **distribution:** add Linux support ([#31](https://github.com/adrijshikhar/cxstatusline/issues/31)) ([#60](https://github.com/adrijshikhar/cxstatusline/issues/60)) ([a6089fb](https://github.com/adrijshikhar/cxstatusline/commit/a6089fb14a4a0090b382cb7ea6fc5b8d98d5c108))
* **distribution:** independent prebuilt versioning ([#53](https://github.com/adrijshikhar/cxstatusline/issues/53)) ([52db4de](https://github.com/adrijshikhar/cxstatusline/commit/52db4de94bf2fff3214b3df2ed2f6257064a2399))
* **install:** allow selecting Codex version via CLI flag and interactive prompt ([#57](https://github.com/adrijshikhar/cxstatusline/issues/57)) ([dbc47d5](https://github.com/adrijshikhar/cxstatusline/commit/dbc47d5a6c56e2fa6e7d4fa7b179bf292f0cbbdc))
* **website:** landing page simplification and playground refinements ([#58](https://github.com/adrijshikhar/cxstatusline/issues/58)) ([57ca195](https://github.com/adrijshikhar/cxstatusline/commit/57ca195439a2103e61863c1f8f54207eb7899375))
* **widgets:** add five-hour usage and reset timer widgets ([#59](https://github.com/adrijshikhar/cxstatusline/issues/59)) ([a8a6bc6](https://github.com/adrijshikhar/cxstatusline/commit/a8a6bc6b0e413aeb7a44912dd52c417745449981))

## [0.5.1](https://github.com/adrijshikhar/cxstatusline/compare/v0.5.0...v0.5.1) (2026-09-18)


### Bug Fixes

* **prebuilt:** default REQUESTED_PLATFORMS to arm64 when self_hosted is true ([#49](https://github.com/adrijshikhar/cxstatusline/issues/49)) ([6d16711](https://github.com/adrijshikhar/cxstatusline/commit/6d16711584ff5c9786d600798a69ca59098a3901))
* **prebuilt:** scope validate step test to ./test ./src ([#52](https://github.com/adrijshikhar/cxstatusline/issues/52)) ([f2e6a8d](https://github.com/adrijshikhar/cxstatusline/commit/f2e6a8d9a060489794389137fd7f89a1d02bf152))

## [0.5.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.4.1...v0.5.0) (2026-09-18)


### Features

* support Codex 0.155.0 ([#44](https://github.com/adrijshikhar/cxstatusline/issues/44)) ([08b4928](https://github.com/adrijshikhar/cxstatusline/commit/08b4928b4eb90a69398f533cd6f822b59c9614f3))
* **upstream-watch:** include changelog and highlighted relevant changes in issues and PRs ([#46](https://github.com/adrijshikhar/cxstatusline/issues/46)) ([c476a32](https://github.com/adrijshikhar/cxstatusline/commit/c476a3214e99f193c5ee68390f9f2f06fbf7fabe))

## [0.4.1](https://github.com/adrijshikhar/cxstatusline/compare/v0.4.0...v0.4.1) (2026-09-15)


### Bug Fixes

* calculate live working tree diff in git-changes widget ([#26](https://github.com/adrijshikhar/cxstatusline/issues/26)) ([cc3b56b](https://github.com/adrijshikhar/cxstatusline/commit/cc3b56bf74885b3d6c8aeef64d25da36ddae15e5))

## [0.4.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.3.0...v0.4.0) (2026-09-14)


### Features

* add user-defined widgets (custom text, symbol, command) ([06796b7](https://github.com/adrijshikhar/cxstatusline/commit/06796b7ea4573ed22ccb0193081b9f263c717b63))
* cache custom command output and refresh it in the background ([#17](https://github.com/adrijshikhar/cxstatusline/issues/17)) ([46f7841](https://github.com/adrijshikhar/cxstatusline/commit/46f78417e7c84d4044c0d954359b94d2594ae785))
* upstream parity catch-up to ccstatusline v2.2.29 ([#21](https://github.com/adrijshikhar/cxstatusline/issues/21)) ([a1a4f56](https://github.com/adrijshikhar/cxstatusline/commit/a1a4f563aaefee638ea15fc6a9cf5415575fa3b2))


### Bug Fixes

* **tui:** keep widget edits when navigating back ([#18](https://github.com/adrijshikhar/cxstatusline/issues/18)) ([a663f6a](https://github.com/adrijshikhar/cxstatusline/commit/a663f6af78dd031a1eb0608070a4dcdb1b8bbb00))

## [0.3.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.2.0...v0.3.0) (2026-09-12)


### Features

* **cli:** bring premium TUI look to install and doctor commands ([#7](https://github.com/adrijshikhar/cxstatusline/issues/7)) ([9cb7a9f](https://github.com/adrijshikhar/cxstatusline/commit/9cb7a9f2584f5f793c573312dfe03bbf8d07ab50))
* **ui:** add live progress bar for prebuilt downloads and compile stages ([9398583](https://github.com/adrijshikhar/cxstatusline/commit/9398583d73a5ce97ff0f87e68c701a3e02bf536d))


### Bug Fixes

* **doctor:** clarify cx_version diagnostic label as cli vs generation ([#9](https://github.com/adrijshikhar/cxstatusline/issues/9)) ([c1aa110](https://github.com/adrijshikhar/cxstatusline/commit/c1aa1101e965224ca4f845d0b19a95d90e09ab8b))
* **doctor:** condense multiline compiler traces to single line summary ([#8](https://github.com/adrijshikhar/cxstatusline/issues/8)) ([b8e4fd1](https://github.com/adrijshikhar/cxstatusline/commit/b8e4fd160157f790004ca37f9d2391b8e27ecd02))
* **patch:** add recursion limit and local settings fix for codex 0.154.0 ([b2fa290](https://github.com/adrijshikhar/cxstatusline/commit/b2fa290d2249834d2eeda2bd4cfa5489f843fa47))
* **prebuilt:** allow appending missing assets to existing release ([7d899f5](https://github.com/adrijshikhar/cxstatusline/commit/7d899f5fa093ed4b709248da6ca108464c31ad16))
* **version:** read version from package.json instead of hardcoded fallback ([4d395bd](https://github.com/adrijshikhar/cxstatusline/commit/4d395bd75b4a2ab5c66aeecf3cf8472b8d57769c))

## [0.2.0](https://github.com/adrijshikhar/cxstatusline/compare/v0.1.1...v0.2.0) (2026-09-11)


### Features

* add exact prebuilt release validation (distribution.ts) ([8d57ca9](https://github.com/adrijshikhar/cxstatusline/commit/8d57ca93b4e399470d23dc909e5183575099bcab))
* audit Rust dependency licenses and ship generated notices in the archive ([97da0da](https://github.com/adrijshikhar/cxstatusline/commit/97da0dafe0b9fd2f3b2bf8f917a291cea837b7e2))
* bound the staged codex version probe with a timeout ([1cc222f](https://github.com/adrijshikhar/cxstatusline/commit/1cc222fe6c4e27a1c5ccb85d815c6f0388ce376a))
* build darwin-x64 on hosted runners and publish multi-archive releases ([7265084](https://github.com/adrijshikhar/cxstatusline/commit/72650843cf523975e2ac88e4ce59f6f7b1d72c98))
* build, package and verify the arm64 prebuilt release artifact ([fcd617c](https://github.com/adrijshikhar/cxstatusline/commit/fcd617cb1014ffc90f3f42c56703cebff624166d))
* download and stage an untrusted prebuilt archive safely ([e379d45](https://github.com/adrijshikhar/cxstatusline/commit/e379d454ca4b1026bb68422cb26b8777be7cfe3d))
* initial cxstatusline 0.1.0 ([b339608](https://github.com/adrijshikhar/cxstatusline/commit/b339608c83ce9207ecf3c4120caff2217dc8aab2))
* make one generation the unit of activation ([1b1e2c7](https://github.com/adrijshikhar/cxstatusline/commit/1b1e2c7972afdc9dbe0ad23d42ef224c259b2c70))
* make prebuilt download the default install and compilation explicit ([d17471e](https://github.com/adrijshikhar/cxstatusline/commit/d17471e04397b1b2af6e65de45828ef35161aa2e))
* name the newest supported Codex candidate in the patch manifest ([2a11b1c](https://github.com/adrijshikhar/cxstatusline/commit/2a11b1ccb5dbcb44f994cfcc9ca6e86815539635))
* polish README and add a repeatable terminal demo ([0459063](https://github.com/adrijshikhar/cxstatusline/commit/04590632e460935c759df495708f03cb82fa6b32))
* publish the prebuilt release atomically and report failures ([735f325](https://github.com/adrijshikhar/cxstatusline/commit/735f3251eb9a72631ea67a5d6b0f9e82e7f7214e))
* report actual installation health in doctor ([cdf2d85](https://github.com/adrijshikhar/cxstatusline/commit/cdf2d85f94a0d6f9ed40272d6f0650ff43e1550d))
* support Codex 0.153.4 ([f237f61](https://github.com/adrijshikhar/cxstatusline/commit/f237f612b34ca5cc8188f80ce3c50286c5f88381))
* support Codex 0.154.0 ([#6](https://github.com/adrijshikhar/cxstatusline/issues/6)) ([387e923](https://github.com/adrijshikhar/cxstatusline/commit/387e9236a2dfebe4f8ea5a6c0e522180ea58ec4f))
* warn and stop before updating codex if prebuilt binaries are unavailable ([72c5f00](https://github.com/adrijshikhar/cxstatusline/commit/72c5f00cada425dd684cea43fa35944fccaa0f58))


### Bug Fixes

* file blocked-detect issues correctly, capture failure logs, hash patches from the frozen commit ([fe49f7d](https://github.com/adrijshikhar/cxstatusline/commit/fe49f7daf6101ae5fc19d8e5c22ec901c3703768))
* guard doctor digest reads and share generation containment check ([1a399a1](https://github.com/adrijshikhar/cxstatusline/commit/1a399a179e5b24b09188e8d9ed450332fad4208e))
* **patch:** configure verified OpenAI Codex V8 dependencies before local cargo build ([1dcc2e2](https://github.com/adrijshikhar/cxstatusline/commit/1dcc2e2e8e6a024a7af5b1592f7a11750b2e55e9))
* persist upstream_bin on activation, validate installation.json fully, make ensureWrapper generation-aware ([884d06b](https://github.com/adrijshikhar/cxstatusline/commit/884d06bcfee95a3c9c3fed573a46dbeb82085efd))
* record the real prebuilt failure reason; reserve release-unavailable for not-found ([e6e2511](https://github.com/adrijshikhar/cxstatusline/commit/e6e251120df7b938a762614a09cb48565f2698d0))
* refuse to reset an upstream or staging directory we did not create ([97bd7fb](https://github.com/adrijshikhar/cxstatusline/commit/97bd7fb965eb9124e8db56ae75930181e466e973))
* report the issue writes that completed before a reporter API failure ([313efbb](https://github.com/adrijshikhar/cxstatusline/commit/313efbba65ab3d5fc710044897f8e07c47706a1c))
* stamp the frozen source commit into the release manifest ([8785a26](https://github.com/adrijshikhar/cxstatusline/commit/8785a264b7c199269506f0e75aa2ddedd361c393))
* stream prebuilt packaging, narrow detect exit codes, add build caches ([aa68439](https://github.com/adrijshikhar/cxstatusline/commit/aa68439f83a1cd38df0cfca6cc7cf44d51c2c3d2))
* verify the selected artifact, clean staging debris, bound the gh download ([9ca8b33](https://github.com/adrijshikhar/cxstatusline/commit/9ca8b33343e7422869f7d5902801d39a8918ef98))

## 0.1.1 — 2026-09-11

### Added
- Prebuilt native Codex distribution for macOS Apple Silicon (`darwin-arm64`) and Intel (`darwin-x64`).
- Immutable generation directory layout (`~/.local/libexec/cxstatusline/generations/<id>/`) with atomic symlink activation.
- Exact-version release manifest schema (`manifest.json`) and checksum validation (`SHA256SUMS`).
- Automated upstream detection and daily scheduled build pipeline in GitHub Actions.
- Rust dependency license audit via `cargo deny` and generated notices via `cargo about`.
- Standalone multi-platform merge and verification tools for release packaging.
- Automated npm and source-release publication pipeline with provenance in GitHub Actions.

### Changed
- `cxstatusline install` defaults to downloading verified prebuilt pairs; compilation is now explicit via `cxstatusline install --compile`.
- `cxstatusline update` downloads prebuilt releases matching updated Codex versions.
- `cxstatusline doctor` reports generation status, active source, release digest, and binary health.
- Prebuilt release archive standardized to exactly five files: `codex`, `codex-code-mode-host`, `LICENSE`, `NOTICE`, and `THIRD_PARTY_NOTICES.md`.

## 0.1.0

### Added
- Initial release: configurable one-to-three-row statusline for OpenAI Codex CLI.
- Interactive configuration TUI with live previews and Powerline theme support.
- Native widgets: model, context, Git branch/status, session duration, and usage timers.
- Presets import/export compatible with ccstatusline layouts.
- SessionStart hook integration for background update checks.
- Diagnostic commands (`cxstatusline doctor`, `cxstatusline revert`).
