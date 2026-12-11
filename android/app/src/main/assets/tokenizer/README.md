# o200k_base

The bundled vocabulary is the same `o200k_base` from the workspace's existing
`js-tiktoken` 1.0.21 dependency. No Android or Node dependency is added.
It is used for approximate live receive speed only, never actual usage or billing.

`o200k_base.bpe` contains a gzip-compressed, big-endian stream. The neutral `.bpe`
suffix is intentional: Android's asset merger automatically decompresses `.gz`
files and strips that suffix, which would break the runtime asset path and gzip
reader. `NativeBpeCounter.ASSET_PATH` is shared by the App and JVM fixtures.

The Android regex engine is Unicode-aware by default. Do not pass the desktop
JVM's `Pattern.UNICODE_CHARACTER_CLASS` flag: Android rejects it. In addition to
JVM tests, validate asset loading and live counting on Android.

The stream contains:

1. UTF-8 regex byte length (int32), then the regex bytes (JSON double escapes decoded).
2. Vocabulary entry count (int32).
3. For each vocabulary entry: byte length (int32), token rank (int32), token bytes.

The vocabulary is derived from OpenAI tiktoken, MIT licensed; see LICENSE.tiktoken.
Source: https://github.com/openai/tiktoken

NativeBpeCounterTest records parity fixtures from the existing web encoder for
English, Chinese, code, emoji, multilingual text, whitespace and special-token-like
text (special-token interpretation disabled, as on the web).
